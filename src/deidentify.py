"""Step 3: De-identify normalized tables into clean_* tables and run privacy audit.

Usage:
    python src/deidentify.py [--db-path clinical.db] [--out-dir output] [--salt <key>] [--shift-dates]
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import sqlite3
import sys
import time
from functools import lru_cache
from pathlib import Path
from typing import Dict, List, Set, Tuple

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.ingest import CHUNK_SIZE, export_rejection_summary_csv

DIRECT_PII_COLUMNS: Set[str] = {
    "SSN", "DRIVERS", "PASSPORT",
    "PREFIX", "FIRST", "LAST", "SUFFIX", "MAIDEN",
    "ADDRESS", "CITY", "COUNTY", "ZIP", "LAT", "LON", "BIRTHPLACE",
}

_UUID_RE = re.compile(
    r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b",
    re.IGNORECASE,
)
_SSN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")


def _make_pseudonym_fn(salt: str):
    salt_bytes = salt.encode("utf-8")

    @lru_cache(maxsize=250_000)
    def pseudonym(prefix: str, raw_value: str) -> str:
        if not raw_value:
            return ""
        digest = hmac.new(salt_bytes, raw_value.encode("utf-8"), hashlib.sha256).hexdigest()[:12]
        return f"{prefix}_{digest}"

    return pseudonym


def _patient_date_offset_days(salt_bytes: bytes, raw_patient_id: str) -> int:
    """Deterministic per-patient date shift in [-180, 180] days."""
    digest = hmac.new(salt_bytes, f"date-shift:{raw_patient_id}".encode("utf-8"), hashlib.sha256).digest()
    return (int.from_bytes(digest[:4], "big") % 361) - 180


def _shift_date(date_str: str, offset_days: int) -> str:
    """Shift a YYYY-MM-DD calendar date by offset_days."""
    if not date_str or offset_days == 0:
        return date_str
    return (dt.date.fromisoformat(date_str) + dt.timedelta(days=offset_days)).isoformat()


def _scrub_rejected_rows(
    conn: sqlite3.Connection,
    patient_map: Dict[str, str],
    pseudonym_fn,
) -> int:
    """Redact/pseudonymize any raw identifiers or PII inside rejected_rows."""
    rows = conn.execute(
        "SELECT id, raw_row_json FROM rejected_rows ORDER BY id"
    ).fetchall()
    if not rows:
        return 0

    updates: List[Tuple[str, int]] = []
    for row_id, raw_json in rows:
        try:
            parsed = json.loads(raw_json)
        except json.JSONDecodeError:
            scrubbed = _UUID_RE.sub(lambda m: pseudonym_fn("ID", m.group(0)), raw_json)
            scrubbed = _SSN_RE.sub("[REDACTED_SSN]", scrubbed)
            updates.append((scrubbed, row_id))
            continue

        if isinstance(parsed, dict):
            cleaned: Dict[str, object] = {}
            for k, v in parsed.items():
                if k in DIRECT_PII_COLUMNS:
                    cleaned[k] = "[REDACTED]"
                elif k in ("Id", "PATIENT") and isinstance(v, str) and v:
                    cleaned[k] = patient_map.get(v) or pseudonym_fn("PAT", v)
                elif k == "ENCOUNTER" and isinstance(v, str) and v:
                    cleaned[k] = pseudonym_fn("ENC", v)
                elif k == "PAYER" and isinstance(v, str) and v:
                    cleaned[k] = pseudonym_fn("PAY", v)
                elif isinstance(v, str):
                    sv = _UUID_RE.sub(lambda m: pseudonym_fn("ID", m.group(0)), v)
                    sv = _SSN_RE.sub("[REDACTED_SSN]", sv)
                    cleaned[k] = sv
                else:
                    cleaned[k] = v
            updates.append((json.dumps(cleaned, ensure_ascii=False), row_id))
        elif isinstance(parsed, list):
            cleaned_list = []
            for item in parsed:
                if isinstance(item, str):
                    si = _UUID_RE.sub(lambda m: pseudonym_fn("ID", m.group(0)), item)
                    si = _SSN_RE.sub("[REDACTED_SSN]", si)
                    cleaned_list.append(si)
                else:
                    cleaned_list.append(item)
            updates.append((json.dumps(cleaned_list, ensure_ascii=False), row_id))

    conn.executemany("UPDATE rejected_rows SET raw_row_json = ? WHERE id = ?", updates)
    return len(updates)


def run_privacy_audit(
    conn: sqlite3.Connection,
    out_dir: str,
    sample_pii_tokens: Set[str],
) -> Dict[str, object]:
    """Scan clean_* tables, rejected_rows, and output files for any PII leakage."""
    checks: List[Dict[str, object]] = []

    def add_check(name: str, passed: bool, details: str) -> None:
        checks.append({"check": name, "status": "PASS" if passed else "FAIL", "details": details})

    # 1. Verify no PII columns exist on any clean_* table
    clean_tables = ["clean_patients", "clean_conditions", "clean_medications", "clean_observations"]
    found_pii_cols: List[str] = []
    for tbl in clean_tables:
        cols = {r[1] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
        overlap = sorted(cols & DIRECT_PII_COLUMNS)
        if overlap:
            found_pii_cols.append(f"{tbl}: {overlap}")
    add_check(
        "no_direct_pii_columns_in_clean_tables",
        len(found_pii_cols) == 0,
        "No PII columns present" if not found_pii_cols else f"Found PII columns: {found_pii_cols}",
    )

    # 2. Verify no staging/norm/lookup tables remain in DB
    all_tables = {
        r[0]
        for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    }
    leftover_raw = sorted(
        t for t in all_tables if t.startswith("stg_") or t.startswith("norm_") or "lookup" in t.lower()
    )
    add_check(
        "no_raw_staging_or_lookup_tables",
        len(leftover_raw) == 0,
        "Staging/norm/lookup tables removed" if not leftover_raw else f"Leftover tables: {leftover_raw}",
    )

    # 3. Verify all patient/encounter/payer IDs across clean_* use pseudonyms (zero raw UUIDs)
    bad_id_counts: Dict[str, int] = {
        "clean_patients.Id": conn.execute(
            'SELECT COUNT(*) FROM clean_patients WHERE "Id" NOT LIKE \'PAT_%\''
        ).fetchone()[0],
        "clean_conditions.PATIENT": conn.execute(
            'SELECT COUNT(*) FROM clean_conditions WHERE "PATIENT" NOT LIKE \'PAT_%\''
        ).fetchone()[0],
        "clean_medications.PATIENT": conn.execute(
            'SELECT COUNT(*) FROM clean_medications WHERE "PATIENT" NOT LIKE \'PAT_%\''
        ).fetchone()[0],
        "clean_observations.PATIENT": conn.execute(
            'SELECT COUNT(*) FROM clean_observations WHERE "PATIENT" NOT LIKE \'PAT_%\''
        ).fetchone()[0],
        "clean_observations.ENCOUNTER": conn.execute(
            'SELECT COUNT(*) FROM clean_observations WHERE "ENCOUNTER" != \'\' AND "ENCOUNTER" NOT LIKE \'ENC_%\''
        ).fetchone()[0],
    }
    total_bad_ids = sum(bad_id_counts.values())
    add_check(
        "all_clean_ids_pseudonymized",
        total_bad_ids == 0,
        f"Non-pseudonym ID count = {total_bad_ids}",
    )

    # 4. Scan clean_* table sample rows + rejected_rows for SSNs/UUIDs
    pattern_hits = 0
    for tbl in clean_tables:
        for row in conn.execute(f"SELECT * FROM {tbl} LIMIT 500"):
            joined = " ".join(str(x) for x in row if x is not None)
            if _UUID_RE.search(joined) or _SSN_RE.search(joined):
                pattern_hits += 1
    for (raw_json,) in conn.execute("SELECT raw_row_json FROM rejected_rows"):
        if _UUID_RE.search(raw_json) or _SSN_RE.search(raw_json):
            pattern_hits += 1
    add_check(
        "no_raw_uuid_or_ssn_patterns_in_db",
        pattern_hits == 0,
        f"Pattern matches in DB = {pattern_hits}",
    )

    # 5. Scan output files (normalization_report.json, rejection_summary.csv) for UUIDs, SSNs, and real PII tokens
    output_hits = 0
    scanned_files: List[str] = []
    for fname in ("normalization_report.json", "rejection_summary.csv"):
        fpath = os.path.join(out_dir, fname)
        if not os.path.isfile(fpath):
            continue
        scanned_files.append(fname)
        with open(fpath, "r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if _UUID_RE.search(line) or _SSN_RE.search(line):
                    output_hits += 1
                if sample_pii_tokens:
                    for tok in sample_pii_tokens:
                        if tok in line:
                            output_hits += 1
    add_check(
        "no_pii_or_raw_ids_in_output_files",
        output_hits == 0,
        f"Scanned {scanned_files}; matches = {output_hits}",
    )

    overall_pass = all(c["status"] == "PASS" for c in checks)
    return {
        "overall_status": "PASS" if overall_pass else "FAIL",
        "checks": checks,
    }


def deidentify_all(
    db_path: str = "clinical.db",
    out_dir: str = "output",
    salt: str = "clinical-platform-deid-salt-v1",
    shift_dates: bool = False,
) -> Dict[str, object]:
    """Read norm_* tables, write clean_* tables, scrub rejected_rows, and audit privacy."""
    if not os.path.isfile(db_path):
        raise FileNotFoundError(f"Normalized SQLite database not found: {db_path}")

    os.makedirs(out_dir, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")

    salt_bytes = salt.encode("utf-8")
    pseudonym = _make_pseudonym_fn(salt)
    patient_map: Dict[str, str] = {}
    shift_map: Dict[str, int] = {}
    sample_pii_tokens: Set[str] = set()

    try:
        # Collect a sample of real PII tokens in memory ONLY for post-audit verification
        for row in conn.execute(
            'SELECT "Id", "SSN", "FIRST", "LAST", "ADDRESS" FROM norm_patients LIMIT 200'
        ):
            for val in row:
                if val and len(val.strip()) >= 4:
                    sample_pii_tokens.add(val.strip())

        # --------------------------------------------------------------
        # 1. clean_patients (direct PII columns stripped)
        # --------------------------------------------------------------
        conn.execute("DROP TABLE IF EXISTS clean_patients")
        conn.execute(
            """
            CREATE TABLE clean_patients (
                "Id" TEXT PRIMARY KEY,
                "BIRTHDATE" TEXT NOT NULL,
                "DEATHDATE" TEXT,
                "MARITAL" TEXT,
                "RACE" TEXT,
                "ETHNICITY" TEXT,
                "GENDER" TEXT,
                "STATE" TEXT,
                "HEALTHCARE_EXPENSES" TEXT,
                "HEALTHCARE_COVERAGE" TEXT
            )
            """
        )

        p_batch: List[tuple] = []
        cur = conn.execute(
            'SELECT "Id", "BIRTHDATE", "DEATHDATE", "MARITAL", "RACE", "ETHNICITY", '
            '"GENDER", "STATE", "HEALTHCARE_EXPENSES", "HEALTHCARE_COVERAGE" '
            "FROM norm_patients"
        )
        while True:
            rows = cur.fetchmany(CHUNK_SIZE)
            if not rows:
                break
            for raw_id, bdate, ddate, marital, race, eth, gender, state, exp, cov in rows:
                pid = pseudonym("PAT", raw_id)
                patient_map[raw_id] = pid
                offset = _patient_date_offset_days(salt_bytes, raw_id) if shift_dates else 0
                shift_map[raw_id] = offset
                p_batch.append(
                    (
                        pid,
                        _shift_date(bdate, offset),
                        _shift_date(ddate, offset),
                        marital,
                        race,
                        eth,
                        gender,
                        state,
                        exp,
                        cov,
                    )
                )
            conn.executemany("INSERT INTO clean_patients VALUES (?,?,?,?,?,?,?,?,?,?)", p_batch)
            p_batch.clear()

        # --------------------------------------------------------------
        # 2. clean_conditions
        # --------------------------------------------------------------
        conn.execute("DROP TABLE IF EXISTS clean_conditions")
        conn.execute(
            """
            CREATE TABLE clean_conditions (
                "START" TEXT NOT NULL,
                "STOP" TEXT,
                "PATIENT" TEXT NOT NULL,
                "ENCOUNTER" TEXT,
                "CODE" TEXT NOT NULL,
                "DESCRIPTION" TEXT NOT NULL
            )
            """
        )

        c_batch: List[tuple] = []
        cur = conn.execute(
            'SELECT "START", "STOP", "PATIENT", "ENCOUNTER", "CODE", "DESCRIPTION" FROM norm_conditions'
        )
        while True:
            rows = cur.fetchmany(CHUNK_SIZE)
            if not rows:
                break
            for start, stop, patient, enc, code, desc in rows:
                offset = shift_map.get(patient, 0)
                c_batch.append(
                    (
                        _shift_date(start, offset),
                        _shift_date(stop, offset),
                        patient_map[patient],
                        pseudonym("ENC", enc),
                        code,
                        desc,
                    )
                )
            conn.executemany("INSERT INTO clean_conditions VALUES (?,?,?,?,?,?)", c_batch)
            c_batch.clear()

        # --------------------------------------------------------------
        # 3. clean_medications
        # --------------------------------------------------------------
        conn.execute("DROP TABLE IF EXISTS clean_medications")
        conn.execute(
            """
            CREATE TABLE clean_medications (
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

        m_batch: List[tuple] = []
        cur = conn.execute(
            'SELECT "START", "STOP", "PATIENT", "PAYER", "ENCOUNTER", "CODE", "DESCRIPTION", '
            '"GENERIC_NAME", "BASE_COST", "PAYER_COVERAGE", "DISPENSES", "TOTALCOST", '
            '"REASONCODE", "REASONDESCRIPTION" FROM norm_medications'
        )
        while True:
            rows = cur.fetchmany(CHUNK_SIZE)
            if not rows:
                break
            for (
                start, stop, patient, payer, enc, code, desc,
                gname, base_cost, payer_cov, disp, totalcost, rcode, rdesc
            ) in rows:
                offset = shift_map.get(patient, 0)
                m_batch.append(
                    (
                        _shift_date(start, offset),
                        _shift_date(stop, offset),
                        patient_map[patient],
                        pseudonym("PAY", payer),
                        pseudonym("ENC", enc),
                        code,
                        desc,
                        gname,
                        base_cost,
                        payer_cov,
                        disp,
                        totalcost,
                        rcode,
                        rdesc,
                    )
                )
            conn.executemany(
                "INSERT INTO clean_medications VALUES (" + ",".join(["?"] * 14) + ")",
                m_batch,
            )
            m_batch.clear()

        # --------------------------------------------------------------
        # 4. clean_observations (chunked processing for 1.47M+ rows)
        # --------------------------------------------------------------
        conn.execute("DROP TABLE IF EXISTS clean_observations")
        conn.execute(
            """
            CREATE TABLE clean_observations (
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

        o_batch: List[tuple] = []
        cur = conn.execute(
            'SELECT "DATE", "PATIENT", "ENCOUNTER", "CODE", "DESCRIPTION", "VALUE", "UNITS", "TYPE" '
            "FROM norm_observations"
        )
        while True:
            rows = cur.fetchmany(CHUNK_SIZE)
            if not rows:
                break
            for obs_date, patient, enc, code, desc, val, units, obs_type in rows:
                offset = shift_map.get(patient, 0)
                o_batch.append(
                    (
                        _shift_date(obs_date, offset),
                        patient_map[patient],
                        pseudonym("ENC", enc),
                        code,
                        desc,
                        val,
                        units,
                        obs_type,
                    )
                )
            conn.executemany("INSERT INTO clean_observations VALUES (?,?,?,?,?,?,?,?)", o_batch)
            o_batch.clear()

        # Create query indexes on clean_* tables
        conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_cond_pat_code ON clean_conditions ("PATIENT", "CODE")')
        conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_cond_code_pat ON clean_conditions ("CODE", "PATIENT")')
        conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_med_pat_gname ON clean_medications ("PATIENT", "GENERIC_NAME")')
        conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_med_gname_pat ON clean_medications ("GENERIC_NAME", "PATIENT")')
        conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_obs_pat_code_date ON clean_observations ("PATIENT", "CODE", "DATE")')
        conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_obs_code_type_units_val ON clean_observations ("CODE", "TYPE", "UNITS", "PATIENT", "VALUE")')

        # Scrub raw identifiers in rejected_rows & re-export output/rejection_summary.csv
        scrubbed_rej = _scrub_rejected_rows(conn, patient_map, pseudonym)

        # Drop raw/staging/normalized PII tables and any unprefixed legacy tables
        for tbl in (
            "stg_patients", "stg_conditions", "stg_medications", "stg_observations",
            "norm_patients", "norm_conditions", "norm_medications", "norm_observations",
            "patients", "conditions", "medications", "observations",
        ):
            conn.execute(f"DROP TABLE IF EXISTS {tbl}")

        conn.commit()
        export_rejection_summary_csv(conn, os.path.join(out_dir, "rejection_summary.csv"))

        audit = run_privacy_audit(conn, out_dir, sample_pii_tokens)
        sample_pii_tokens.clear()
        patient_map.clear()
        shift_map.clear()

        clean_counts = {
            t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            for t in ("clean_patients", "clean_conditions", "clean_medications", "clean_observations")
        }

        samples: Dict[str, List[Dict[str, object]]] = {}
        for t in ("clean_patients", "clean_conditions", "clean_medications", "clean_observations"):
            scur = conn.execute(f"SELECT * FROM {t} LIMIT 5")
            scols = [d[0] for d in scur.description]
            samples[t] = [dict(zip(scols, r)) for r in scur.fetchall()]

        return {
            "db_path": db_path,
            "shift_dates": shift_dates,
            "clean_table_counts": clean_counts,
            "scrubbed_rejected_rows": scrubbed_rej,
            "privacy_audit": audit,
            "samples": samples,
        }
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Step 3: De-identify normalized SQLite tables into clean_* tables."
    )
    parser.add_argument("--db-path", default="clinical.db", help="Path to SQLite database.")
    parser.add_argument("--out-dir", default="output", help="Directory containing output reports.")
    parser.add_argument(
        "--salt",
        default=os.environ.get("CLINICAL_DEID_SALT", "clinical-platform-deid-salt-v1"),
        help="Deterministic pseudonymization salt.",
    )
    parser.add_argument(
        "--shift-dates",
        action="store_true",
        help="Shift all dates per patient by a deterministic offset in [-180, 180] days.",
    )
    args = parser.parse_args()

    t0 = time.perf_counter()
    res = deidentify_all(
        db_path=args.db_path,
        out_dir=args.out_dir,
        salt=args.salt,
        shift_dates=args.shift_dates,
    )
    elapsed = round(time.perf_counter() - t0, 2)

    print(f"De-identification complete in {elapsed}s (shift_dates={res['shift_dates']}) -> {res['db_path']}")
    print("Clean table counts:", res["clean_table_counts"])
    print("Scrubbed rejected_rows entries:", res["scrubbed_rejected_rows"])
    print("\n=== PRIVACY AUDIT SUMMARY ===")
    print(f"OVERALL STATUS: {res['privacy_audit']['overall_status']}")
    for chk in res["privacy_audit"]["checks"]:
        print(f"  [{chk['status']}] {chk['check']}: {chk['details']}")

    print("\n=== 5-ROW ANONYMIZED SAMPLES ===")
    for tbl, rows in res["samples"].items():
        print(f"\n--- {tbl} ---")
        print(json.dumps(rows, indent=2))


if __name__ == "__main__":
    main()
