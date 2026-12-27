"""Step 2: Normalize staging tables, log rejections, and write normalization_report.json.

Usage:
    python -m src.normalize [--db-path clinical.db] [--out-dir output]
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import math
import os
import re
import sqlite3
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

# Support direct script execution: `python src/normalize.py`
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.ingest import CHUNK_SIZE, export_rejection_summary_csv, log_rejections

# Explicit canonical units per LOINC code (e.g., HbA1c 4548-4 MUST be '%')
CANONICAL_UNITS: Dict[str, str] = {
    "4548-4": "%",                      # Hemoglobin A1c/Hemoglobin.total in Blood
    "10834-0": "g/L",                   # Globulin [Mass/volume] in Serum
    "33914-3": "mL/min/{1.73_m2}",      # eGFR
    "6768-6": "U/L",                    # Alkaline phosphatase
    "1742-6": "U/L",                    # Alanine aminotransferase (ALT)
    "1920-8": "U/L",                    # Aspartate aminotransferase (AST)
}

# Verified safe unit conversions / aliases: (code_or_*, raw_unit) -> (canonical_unit, multiplier)
UNIT_CONVERSIONS: Dict[Tuple[str, str], Tuple[str, float]] = {
    ("*", "[iU]/L"): ("U/L", 1.0),
    ("33914-3", "mL/min"): ("mL/min/{1.73_m2}", 1.0),
    ("10834-0", "g/dL"): ("g/L", 10.0),
}

MIN_VALID_YEAR = 1900
MAX_VALID_YEAR = dt.date.today().year + 1

_DRUG_PREFIX_RE = re.compile(
    r"^(?:\d+\s*(?:HR|H|ML|ACTUAT|MG|MCG|UNT)\s+|NDA\d+\s+)+",
    re.IGNORECASE,
)
_BRACKET_RE = re.compile(r"\[[^\]]*\]")
_DOSAGE_SPLIT_RE = re.compile(
    r"\s+\d+(?:\.\d+)?\s*(?:MG|MCG|G|ML|L|UNT|%|MEQ|MMOL|ACTUAT|HR)\b",
    re.IGNORECASE,
)
_SALT_SUFFIX_RE = re.compile(
    r"\b(?:hydrochloride|hcl|sodium|potassium|succinate|tartrate|besylate|"
    r"calcium|maleate|fumarate|mesylate|acetate|propionate|monohydrate|"
    r"dipropionate|furoate|valerate|sulfate|phosphate|citrate|bromide|"
    r"human\s+isophane|isophane)\b",
    re.IGNORECASE,
)


def _row_digest(parts: Tuple[str, ...]) -> bytes:
    """Compact 16-byte blake2b digest for low-memory deduplication."""
    h = hashlib.blake2b(digest_size=16)
    for p in parts:
        h.update(p.encode("utf-8"))
        h.update(b"\x00")
    return h.digest()


def normalize_date(raw: str) -> Tuple[Optional[str], bool, Optional[str]]:
    """Standardize a date/timestamp string to YYYY-MM-DD, preserving calendar date.

    Returns (normalized_date, was_reformatted, error_reason).
    Blank input returns (None, False, None).
    """
    val = raw.strip()
    if not val:
        return None, False, None

    if len(val) == 10 and val[4] == "-" and val[7] == "-":
        try:
            parsed = dt.date.fromisoformat(val)
            if parsed.year < MIN_VALID_YEAR or parsed.year > MAX_VALID_YEAR:
                return None, False, f"impossible_date_out_of_range: {val}"
            return val, False, None
        except ValueError:
            return None, False, f"invalid_calendar_date: {val}"

    # ISO timestamp e.g. 2003-04-27T10:01:56Z -> preserve calendar date 2003-04-27
    if len(val) >= 10 and val[4] == "-" and val[7] == "-" and val[10] in ("T", " "):
        date_part = val[:10]
        try:
            parsed = dt.date.fromisoformat(date_part)
            if parsed.year < MIN_VALID_YEAR or parsed.year > MAX_VALID_YEAR:
                return None, False, f"impossible_date_out_of_range: {val}"
            return date_part, True, None
        except ValueError:
            return None, False, f"invalid_calendar_date: {val}"

    for fmt in ("%m/%d/%Y", "%Y/%m/%d", "%d-%m-%Y"):
        try:
            parsed = dt.datetime.strptime(val[:10], fmt).date()
            if parsed.year < MIN_VALID_YEAR or parsed.year > MAX_VALID_YEAR:
                return None, False, f"impossible_date_out_of_range: {val}"
            return parsed.isoformat(), True, None
        except ValueError:
            continue

    return None, False, f"unparseable_date: {val}"


def normalize_generic_drug_name(description: str) -> str:
    """Standardize a medication description to lowercase generic drug name(s)."""
    s = _BRACKET_RE.sub("", description).strip()
    s = _DRUG_PREFIX_RE.sub("", s).strip()

    parts = [p.strip() for p in s.split("/") if p.strip()]
    cleaned_parts: List[str] = []
    for part in parts:
        part = _DRUG_PREFIX_RE.sub("", part).strip()
        m = _DOSAGE_SPLIT_RE.search(part)
        if m:
            part = part[: m.start()].strip()
        part = _SALT_SUFFIX_RE.sub("", part)
        part = re.sub(r"\s+", " ", part).strip(" ,.-").lower()
        if part and part not in cleaned_parts:
            cleaned_parts.append(part)

    if not cleaned_parts:
        return re.sub(r"\s+", " ", description).strip().lower()
    return " / ".join(cleaned_parts)


def _determine_canonical_units(conn: sqlite3.Connection) -> Dict[str, str]:
    """Determine single canonical unit per LOINC code in stg_observations."""
    canonical: Dict[str, str] = dict(CANONICAL_UNITS)
    counts: Dict[str, Counter] = defaultdict(Counter)

    cur = conn.execute('SELECT "CODE", "UNITS" FROM stg_observations')
    while True:
        batch = cur.fetchmany(CHUNK_SIZE)
        if not batch:
            break
        for code, units in batch:
            if code and units:
                counts[code][units] += 1

    for code, unit_counter in counts.items():
        if code not in canonical and unit_counter:
            canonical[code] = unit_counter.most_common(1)[0][0]
    return canonical


def normalize_all(
    db_path: str = "clinical.db",
    out_dir: str = "output",
) -> Dict[str, object]:
    """Apply all 5 normalization rules to staging tables in SQLite."""
    if not os.path.isfile(db_path):
        raise FileNotFoundError(f"Ingested SQLite database not found: {db_path}")

    os.makedirs(out_dir, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")

    rules: Dict[str, Dict[str, object]] = {
        "rule_1_single_date_format": {
            "description": "Standardize all dates/timestamps to YYYY-MM-DD (preserving calendar dates); reject invalid/impossible dates.",
            "rows_reformatted": 0,
            "rows_rejected_invalid_date": 0,
            "total_rows_affected": 0,
        },
        "rule_2_generic_drug_names": {
            "description": "Standardize medication descriptions to generic drug names (e.g., metformin variants -> 'metformin').",
            "rows_standardized": 0,
            "total_rows_affected": 0,
        },
        "rule_3_single_unit_per_lab": {
            "description": "Standardize observation units to one canonical unit per LOINC test (4548-4 HbA1c -> '%'); reject incompatible/non-numeric units or values.",
            "rows_unit_standardized": 0,
            "rows_rejected_invalid_unit_or_value": 0,
            "total_rows_affected": 0,
        },
        "rule_4_duplicates_and_blanks": {
            "description": "Detect/remove duplicate rows and reject rows missing required non-blank fields.",
            "rows_rejected_blank_required": 0,
            "rows_removed_duplicate": 0,
            "total_rows_affected": 0,
        },
        "rule_5_referential_integrity": {
            "description": "Verify every condition, medication, and observation references a valid patient Id.",
            "rows_rejected_orphan": 0,
            "total_rows_affected": 0,
        },
    }

    rejected_batch: List[Tuple[str, int, str, str]] = []

    def flush_rejections() -> None:
        if rejected_batch:
            log_rejections(conn, rejected_batch)
            rejected_batch.clear()

    try:
        # Clear any prior normalization rejections so re-runs stay idempotent
        conn.execute(
            "DELETE FROM rejected_rows WHERE rejection_reason NOT LIKE 'malformed_column_count%' "
            "AND rejection_reason NOT LIKE 'empty_csv_row%' "
            "AND rejection_reason NOT LIKE 'missing_required_field%'"
        )

        # --------------------------------------------------------------
        # 1. Patients
        # --------------------------------------------------------------
        conn.execute("DROP TABLE IF EXISTS norm_patients")
        conn.execute(
            """
            CREATE TABLE norm_patients (
                "Id" TEXT PRIMARY KEY,
                "BIRTHDATE" TEXT NOT NULL,
                "DEATHDATE" TEXT,
                "SSN" TEXT, "DRIVERS" TEXT, "PASSPORT" TEXT,
                "PREFIX" TEXT, "FIRST" TEXT, "LAST" TEXT, "SUFFIX" TEXT, "MAIDEN" TEXT,
                "MARITAL" TEXT, "RACE" TEXT, "ETHNICITY" TEXT, "GENDER" TEXT,
                "BIRTHPLACE" TEXT, "ADDRESS" TEXT, "CITY" TEXT, "STATE" TEXT,
                "COUNTY" TEXT, "ZIP" TEXT, "LAT" TEXT, "LON" TEXT,
                "HEALTHCARE_EXPENSES" TEXT, "HEALTHCARE_COVERAGE" TEXT
            )
            """
        )

        valid_patient_ids = set()
        seen_patients = set()
        p_batch: List[tuple] = []

        cur = conn.execute("SELECT * FROM stg_patients")
        cols = [d[0] for d in cur.description]
        while True:
            rows = cur.fetchmany(CHUNK_SIZE)
            if not rows:
                break
            for row in rows:
                rec = dict(zip(cols, row))
                row_num = rec["_row_number"]
                pid = rec["Id"]
                bdate_raw = rec["BIRTHDATE"]
                ddate_raw = rec["DEATHDATE"]

                if not pid or not bdate_raw:
                    rules["rule_4_duplicates_and_blanks"]["rows_rejected_blank_required"] += 1
                    rejected_batch.append(
                        ("patients.csv", row_num, json.dumps({"Id": pid, "BIRTHDATE": bdate_raw}, ensure_ascii=False), "blank_required_field: Id or BIRTHDATE")
                    )
                    continue

                bdate, b_refmt, b_err = normalize_date(bdate_raw)
                if b_err or not bdate:
                    rules["rule_1_single_date_format"]["rows_rejected_invalid_date"] += 1
                    rejected_batch.append(
                        ("patients.csv", row_num, json.dumps({"Id": pid, "BIRTHDATE": bdate_raw}, ensure_ascii=False), b_err or "invalid_birthdate")
                    )
                    continue

                ddate, d_refmt, d_err = normalize_date(ddate_raw)
                if d_err:
                    rules["rule_1_single_date_format"]["rows_rejected_invalid_date"] += 1
                    rejected_batch.append(
                        ("patients.csv", row_num, json.dumps({"Id": pid, "DEATHDATE": ddate_raw}, ensure_ascii=False), d_err)
                    )
                    continue

                if b_refmt or d_refmt:
                    rules["rule_1_single_date_format"]["rows_reformatted"] += 1

                if pid in seen_patients:
                    rules["rule_4_duplicates_and_blanks"]["rows_removed_duplicate"] += 1
                    rejected_batch.append(
                        ("patients.csv", row_num, json.dumps({"Id": pid}, ensure_ascii=False), "duplicate_row")
                    )
                    continue

                seen_patients.add(pid)
                valid_patient_ids.add(pid)
                p_batch.append(
                    (
                        pid, bdate, ddate or "",
                        rec["SSN"], rec["DRIVERS"], rec["PASSPORT"],
                        rec["PREFIX"], rec["FIRST"], rec["LAST"], rec["SUFFIX"], rec["MAIDEN"],
                        rec["MARITAL"], rec["RACE"], rec["ETHNICITY"], rec["GENDER"],
                        rec["BIRTHPLACE"], rec["ADDRESS"], rec["CITY"], rec["STATE"],
                        rec["COUNTY"], rec["ZIP"], rec["LAT"], rec["LON"],
                        rec["HEALTHCARE_EXPENSES"], rec["HEALTHCARE_COVERAGE"],
                    )
                )
                if len(p_batch) >= CHUNK_SIZE:
                    conn.executemany(
                        "INSERT INTO norm_patients VALUES (" + ",".join(["?"] * 25) + ")",
                        p_batch,
                    )
                    p_batch.clear()

        if p_batch:
            conn.executemany(
                "INSERT INTO norm_patients VALUES (" + ",".join(["?"] * 25) + ")",
                p_batch,
            )
        seen_patients.clear()
        flush_rejections()

        # --------------------------------------------------------------
        # 2. Conditions
        # --------------------------------------------------------------
        conn.execute("DROP TABLE IF EXISTS norm_conditions")
        conn.execute(
            """
            CREATE TABLE norm_conditions (
                "START" TEXT NOT NULL,
                "STOP" TEXT,
                "PATIENT" TEXT NOT NULL,
                "ENCOUNTER" TEXT,
                "CODE" TEXT NOT NULL,
                "DESCRIPTION" TEXT NOT NULL
            )
            """
        )

        seen_conds = set()
        c_batch: List[tuple] = []
        cur = conn.execute(
            'SELECT _row_number, "START", "STOP", "PATIENT", "ENCOUNTER", "CODE", "DESCRIPTION" FROM stg_conditions'
        )
        while True:
            rows = cur.fetchmany(CHUNK_SIZE)
            if not rows:
                break
            for row_num, start_raw, stop_raw, patient, encounter, code, desc in rows:
                raw_obj = {
                    "START": start_raw, "STOP": stop_raw, "PATIENT": patient,
                    "ENCOUNTER": encounter, "CODE": code, "DESCRIPTION": desc,
                }
                if not patient or not start_raw or not code or not desc:
                    rules["rule_4_duplicates_and_blanks"]["rows_rejected_blank_required"] += 1
                    rejected_batch.append(
                        ("conditions.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), "blank_required_field")
                    )
                    continue

                if patient not in valid_patient_ids:
                    rules["rule_5_referential_integrity"]["rows_rejected_orphan"] += 1
                    rejected_batch.append(
                        ("conditions.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), "orphan_patient_id")
                    )
                    continue

                start, s_refmt, s_err = normalize_date(start_raw)
                if s_err or not start:
                    rules["rule_1_single_date_format"]["rows_rejected_invalid_date"] += 1
                    rejected_batch.append(
                        ("conditions.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), s_err or "invalid_start_date")
                    )
                    continue

                stop, st_refmt, st_err = normalize_date(stop_raw)
                if st_err:
                    rules["rule_1_single_date_format"]["rows_rejected_invalid_date"] += 1
                    rejected_batch.append(
                        ("conditions.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), st_err)
                    )
                    continue

                if s_refmt or st_refmt:
                    rules["rule_1_single_date_format"]["rows_reformatted"] += 1

                norm_tuple = (start, stop or "", patient, encounter, code, desc)
                digest = _row_digest(norm_tuple)
                if digest in seen_conds:
                    rules["rule_4_duplicates_and_blanks"]["rows_removed_duplicate"] += 1
                    rejected_batch.append(
                        ("conditions.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), "duplicate_row")
                    )
                    continue

                seen_conds.add(digest)
                c_batch.append(norm_tuple)
                if len(c_batch) >= CHUNK_SIZE:
                    conn.executemany("INSERT INTO norm_conditions VALUES (?,?,?,?,?,?)", c_batch)
                    c_batch.clear()
                if len(rejected_batch) >= CHUNK_SIZE:
                    flush_rejections()

        if c_batch:
            conn.executemany("INSERT INTO norm_conditions VALUES (?,?,?,?,?,?)", c_batch)
        seen_conds.clear()
        flush_rejections()

        # --------------------------------------------------------------
        # 3. Medications
        # --------------------------------------------------------------
        conn.execute("DROP TABLE IF EXISTS norm_medications")
        conn.execute(
            """
            CREATE TABLE norm_medications (
                "START" TEXT NOT NULL,
                "STOP" TEXT,
                "PATIENT" TEXT NOT NULL,
                "PAYER" TEXT,
                "ENCOUNTER" TEXT,
                "CODE" TEXT NOT NULL,
                "DESCRIPTION" TEXT NOT NULL,
                "GENERIC_NAME" TEXT NOT NULL,
                "BASE_COST" TEXT,
                "PAYER_COVERAGE" TEXT,
                "DISPENSES" TEXT,
                "TOTALCOST" TEXT,
                "REASONCODE" TEXT,
                "REASONDESCRIPTION" TEXT
            )
            """
        )

        seen_meds = set()
        m_batch: List[tuple] = []
        generic_cache: Dict[str, str] = {}
        cur = conn.execute(
            'SELECT _row_number, "START", "STOP", "PATIENT", "PAYER", "ENCOUNTER", '
            '"CODE", "DESCRIPTION", "BASE_COST", "PAYER_COVERAGE", "DISPENSES", '
            '"TOTALCOST", "REASONCODE", "REASONDESCRIPTION" FROM stg_medications'
        )
        while True:
            rows = cur.fetchmany(CHUNK_SIZE)
            if not rows:
                break
            for (
                row_num, start_raw, stop_raw, patient, payer, encounter,
                code, desc, base_cost, payer_cov, dispenses, totalcost, rcode, rdesc
            ) in rows:
                raw_obj = {
                    "START": start_raw, "STOP": stop_raw, "PATIENT": patient,
                    "ENCOUNTER": encounter, "CODE": code, "DESCRIPTION": desc,
                }
                if not patient or not start_raw or not code or not desc:
                    rules["rule_4_duplicates_and_blanks"]["rows_rejected_blank_required"] += 1
                    rejected_batch.append(
                        ("medications.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), "blank_required_field")
                    )
                    continue

                if patient not in valid_patient_ids:
                    rules["rule_5_referential_integrity"]["rows_rejected_orphan"] += 1
                    rejected_batch.append(
                        ("medications.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), "orphan_patient_id")
                    )
                    continue

                start, s_refmt, s_err = normalize_date(start_raw)
                if s_err or not start:
                    rules["rule_1_single_date_format"]["rows_rejected_invalid_date"] += 1
                    rejected_batch.append(
                        ("medications.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), s_err or "invalid_start_date")
                    )
                    continue

                stop, st_refmt, st_err = normalize_date(stop_raw)
                if st_err:
                    rules["rule_1_single_date_format"]["rows_rejected_invalid_date"] += 1
                    rejected_batch.append(
                        ("medications.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), st_err)
                    )
                    continue

                if s_refmt or st_refmt:
                    rules["rule_1_single_date_format"]["rows_reformatted"] += 1

                generic_name = generic_cache.get(desc)
                if generic_name is None:
                    generic_name = normalize_generic_drug_name(desc)
                    generic_cache[desc] = generic_name

                if generic_name != desc:
                    rules["rule_2_generic_drug_names"]["rows_standardized"] += 1

                digest = _row_digest(
                    (
                        start, stop or "", patient, payer, encounter, code, desc,
                        base_cost, payer_cov, dispenses, totalcost, rcode, rdesc,
                    )
                )
                if digest in seen_meds:
                    rules["rule_4_duplicates_and_blanks"]["rows_removed_duplicate"] += 1
                    rejected_batch.append(
                        ("medications.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), "duplicate_row")
                    )
                    continue

                seen_meds.add(digest)
                m_batch.append(
                    (
                        start, stop or "", patient, payer, encounter, code, desc,
                        generic_name, base_cost, payer_cov, dispenses, totalcost, rcode, rdesc,
                    )
                )
                if len(m_batch) >= CHUNK_SIZE:
                    conn.executemany(
                        "INSERT INTO norm_medications VALUES (" + ",".join(["?"] * 14) + ")",
                        m_batch,
                    )
                    m_batch.clear()
                if len(rejected_batch) >= CHUNK_SIZE:
                    flush_rejections()

        if m_batch:
            conn.executemany(
                "INSERT INTO norm_medications VALUES (" + ",".join(["?"] * 14) + ")",
                m_batch,
            )
        seen_meds.clear()
        flush_rejections()

        # --------------------------------------------------------------
        # 4. Observations
        # --------------------------------------------------------------
        canonical_units = _determine_canonical_units(conn)

        conn.execute("DROP TABLE IF EXISTS norm_observations")
        conn.execute(
            """
            CREATE TABLE norm_observations (
                "DATE" TEXT NOT NULL,
                "PATIENT" TEXT NOT NULL,
                "ENCOUNTER" TEXT,
                "CODE" TEXT NOT NULL,
                "DESCRIPTION" TEXT,
                "VALUE" TEXT NOT NULL,
                "UNITS" TEXT,
                "TYPE" TEXT
            )
            """
        )

        seen_obs = set()
        o_batch: List[tuple] = []
        cur = conn.execute(
            'SELECT _row_number, "DATE", "PATIENT", "ENCOUNTER", "CODE", "DESCRIPTION", "VALUE", "UNITS", "TYPE" '
            "FROM stg_observations"
        )
        while True:
            rows = cur.fetchmany(CHUNK_SIZE)
            if not rows:
                break
            for row_num, date_raw, patient, encounter, code, desc, value_raw, units_raw, obs_type in rows:
                raw_obj = {
                    "DATE": date_raw, "PATIENT": patient, "ENCOUNTER": encounter,
                    "CODE": code, "DESCRIPTION": desc, "VALUE": value_raw,
                    "UNITS": units_raw, "TYPE": obs_type,
                }
                if not patient or not date_raw or not code or not value_raw:
                    rules["rule_4_duplicates_and_blanks"]["rows_rejected_blank_required"] += 1
                    rejected_batch.append(
                        ("observations.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), "blank_required_field")
                    )
                    continue

                if patient not in valid_patient_ids:
                    rules["rule_5_referential_integrity"]["rows_rejected_orphan"] += 1
                    rejected_batch.append(
                        ("observations.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), "orphan_patient_id")
                    )
                    continue

                obs_date, d_refmt, d_err = normalize_date(date_raw)
                if d_err or not obs_date:
                    rules["rule_1_single_date_format"]["rows_rejected_invalid_date"] += 1
                    rejected_batch.append(
                        ("observations.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), d_err or "invalid_obs_date")
                    )
                    continue

                if d_refmt:
                    rules["rule_1_single_date_format"]["rows_reformatted"] += 1

                # Validate numeric value when TYPE == 'numeric'
                if obs_type == "numeric":
                    try:
                        parsed_val = float(value_raw)
                        if not math.isfinite(parsed_val):
                            raise ValueError("non-finite")
                    except ValueError:
                        rules["rule_3_single_unit_per_lab"]["rows_rejected_invalid_unit_or_value"] += 1
                        rejected_batch.append(
                            ("observations.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), f"non_numeric_value: {value_raw}")
                        )
                        continue

                canonical_unit = canonical_units.get(code, "")
                norm_units = units_raw
                norm_value = value_raw

                if canonical_unit:
                    if units_raw == canonical_unit:
                        pass
                    elif (code, units_raw) in UNIT_CONVERSIONS:
                        target_u, mult = UNIT_CONVERSIONS[(code, units_raw)]
                        norm_units = target_u
                        if mult != 1.0:
                            try:
                                norm_value = f"{float(value_raw) * mult:g}"
                            except ValueError:
                                rules["rule_3_single_unit_per_lab"]["rows_rejected_invalid_unit_or_value"] += 1
                                rejected_batch.append(
                                    ("observations.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), f"non_numeric_value_for_unit_conversion: {value_raw}")
                                )
                                continue
                        rules["rule_3_single_unit_per_lab"]["rows_unit_standardized"] += 1
                    elif ("*", units_raw) in UNIT_CONVERSIONS and UNIT_CONVERSIONS[("*", units_raw)][0] == canonical_unit:
                        norm_units = canonical_unit
                        rules["rule_3_single_unit_per_lab"]["rows_unit_standardized"] += 1
                    else:
                        rules["rule_3_single_unit_per_lab"]["rows_rejected_invalid_unit_or_value"] += 1
                        rejected_batch.append(
                            (
                                "observations.csv",
                                row_num,
                                json.dumps(raw_obj, ensure_ascii=False),
                                f"incompatible_or_invalid_unit: expected '{canonical_unit}', got '{units_raw}'",
                            )
                        )
                        continue

                norm_tuple = (obs_date, patient, encounter, code, desc, norm_value, norm_units, obs_type)
                digest = _row_digest(norm_tuple)
                if digest in seen_obs:
                    rules["rule_4_duplicates_and_blanks"]["rows_removed_duplicate"] += 1
                    rejected_batch.append(
                        ("observations.csv", row_num, json.dumps(raw_obj, ensure_ascii=False), "duplicate_row")
                    )
                    continue

                seen_obs.add(digest)
                o_batch.append(norm_tuple)
                if len(o_batch) >= CHUNK_SIZE:
                    conn.executemany("INSERT INTO norm_observations VALUES (?,?,?,?,?,?,?,?)", o_batch)
                    o_batch.clear()
                if len(rejected_batch) >= CHUNK_SIZE:
                    flush_rejections()

        if o_batch:
            conn.executemany("INSERT INTO norm_observations VALUES (?,?,?,?,?,?,?,?)", o_batch)
        seen_obs.clear()
        flush_rejections()

        # Finalize totals per rule
        rules["rule_1_single_date_format"]["total_rows_affected"] = (
            rules["rule_1_single_date_format"]["rows_reformatted"]
            + rules["rule_1_single_date_format"]["rows_rejected_invalid_date"]
        )
        rules["rule_2_generic_drug_names"]["total_rows_affected"] = (
            rules["rule_2_generic_drug_names"]["rows_standardized"]
        )
        rules["rule_3_single_unit_per_lab"]["total_rows_affected"] = (
            rules["rule_3_single_unit_per_lab"]["rows_unit_standardized"]
            + rules["rule_3_single_unit_per_lab"]["rows_rejected_invalid_unit_or_value"]
        )
        rules["rule_4_duplicates_and_blanks"]["total_rows_affected"] = (
            rules["rule_4_duplicates_and_blanks"]["rows_rejected_blank_required"]
            + rules["rule_4_duplicates_and_blanks"]["rows_removed_duplicate"]
        )
        rules["rule_5_referential_integrity"]["total_rows_affected"] = (
            rules["rule_5_referential_integrity"]["rows_rejected_orphan"]
        )

        normalized_counts = {
            "norm_patients": conn.execute("SELECT COUNT(*) FROM norm_patients").fetchone()[0],
            "norm_conditions": conn.execute("SELECT COUNT(*) FROM norm_conditions").fetchone()[0],
            "norm_medications": conn.execute("SELECT COUNT(*) FROM norm_medications").fetchone()[0],
            "norm_observations": conn.execute("SELECT COUNT(*) FROM norm_observations").fetchone()[0],
        }

        rej_breakdown_rows = conn.execute(
            """
            SELECT source_file, rejection_reason, COUNT(*)
            FROM rejected_rows
            GROUP BY source_file, rejection_reason
            ORDER BY COUNT(*) DESC
            """
        ).fetchall()
        total_rejected = sum(r[2] for r in rej_breakdown_rows)

        report = {
            "db_path": db_path,
            "normalized_table_counts": normalized_counts,
            "total_rejected_rows": total_rejected,
            "rejection_breakdown": [
                {"source_file": r[0], "rejection_reason": r[1], "count": r[2]}
                for r in rej_breakdown_rows
            ],
            "rules": rules,
        }

        conn.execute("DROP TABLE IF EXISTS normalization_report")
        conn.execute(
            """
            CREATE TABLE normalization_report (
                rule_name TEXT PRIMARY KEY,
                affected_rows INTEGER NOT NULL,
                details_json TEXT NOT NULL
            )
            """
        )
        conn.executemany(
            "INSERT INTO normalization_report (rule_name, affected_rows, details_json) VALUES (?, ?, ?)",
            [
                (rname, rdata["total_rows_affected"], json.dumps(rdata))
                for rname, rdata in rules.items()
            ],
        )
        conn.commit()

        export_rejection_summary_csv(conn, os.path.join(out_dir, "rejection_summary.csv"))

        report_path = os.path.join(out_dir, "normalization_report.json")
        with open(report_path, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2)

        return report
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Step 2: Normalize ingested clinical SQLite staging tables."
    )
    parser.add_argument("--db-path", default="clinical.db", help="Path to SQLite database.")
    parser.add_argument("--out-dir", default="output", help="Directory for normalization_report.json.")
    args = parser.parse_args()

    t0 = time.perf_counter()
    report = normalize_all(db_path=args.db_path, out_dir=args.out_dir)
    elapsed = round(time.perf_counter() - t0, 2)

    print(f"Normalization complete in {elapsed}s")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
