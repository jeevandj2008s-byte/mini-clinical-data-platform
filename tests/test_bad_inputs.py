"""Step 5: Automated Bad-Input & Privacy Test Suite.

Runs the full pipeline on `tests/sample_bad_data/` without modifying the main dataset,
verifies rejection logging, normalization counts, de-identification, and API < 10 suppression,
and writes a human-readable summary to `tests/output/bad_input_test_results.md`.

Run via:
    python -m pytest tests/test_bad_inputs.py -v -s
or:
    python tests/test_bad_inputs.py
"""

from __future__ import annotations

import csv
import json
import os
import sqlite3
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from run_pipeline import run_pipeline
from src.api import create_app

BAD_DATA_DIR = ROOT / "tests" / "sample_bad_data"
TEST_DB_PATH = ROOT / "tests" / "test_clinical.db"
TEST_OUT_DIR = ROOT / "tests" / "output"
SUMMARY_MD_PATH = TEST_OUT_DIR / "bad_input_test_results.md"


@pytest.fixture(scope="module")
def pipeline_env():
    """Execute the full pipeline once against tests/sample_bad_data/."""
    assert BAD_DATA_DIR.is_dir(), f"Missing synthetic test dataset: {BAD_DATA_DIR}"
    summary = run_pipeline(
        data_dir=str(BAD_DATA_DIR),
        db_path=str(TEST_DB_PATH),
        out_dir=str(TEST_OUT_DIR),
    )
    app = create_app(db_path=str(TEST_DB_PATH))
    client = TestClient(app)
    return {"summary": summary, "client": client}


def test_bad_inputs_caught_and_logged(pipeline_env):
    """Verify wrong lab unit, impossible dates, unknown patients, and duplicate/blank rows are logged."""
    conn = sqlite3.connect(TEST_DB_PATH)
    try:
        rows = conn.execute(
            "SELECT source_file, row_number, raw_row_json, rejection_reason FROM rejected_rows ORDER BY id"
        ).fetchall()
    finally:
        conn.close()

    # Check CSV export exists and matches DB count
    csv_path = TEST_OUT_DIR / "rejection_summary.csv"
    assert csv_path.is_file()
    with open(csv_path, "r", encoding="utf-8") as fh:
        csv_rows = list(csv.DictReader(fh))
    assert len(csv_rows) == len(rows)

    reasons = [(src, rsn) for src, _, _, rsn in rows]

    # 1. Wrong lab unit (HbA1c 4548-4 in mg/dL)
    assert any(
        src == "observations.csv" and "incompatible_or_invalid_unit" in rsn
        for src, rsn in reasons
    )
    # 2. Impossible dates (1800-01-01 and 2099-13-45)
    assert any(
        src == "patients.csv" and "impossible_date_out_of_range" in rsn
        for src, rsn in reasons
    )
    assert any(
        src == "conditions.csv" and "invalid_calendar_date" in rsn
        for src, rsn in reasons
    )
    # 3. Unknown patient IDs (orphan records)
    assert any(
        src == "conditions.csv" and "orphan_patient_id" in rsn
        for src, rsn in reasons
    )
    assert any(
        src == "medications.csv" and "orphan_patient_id" in rsn
        for src, rsn in reasons
    )
    # 4. Duplicate observation row & blank medication description
    assert any(
        src == "observations.csv" and "duplicate_row" in rsn
        for src, rsn in reasons
    )
    assert any(
        src == "medications.csv" and "missing_required_field" in rsn
        for src, rsn in reasons
    )


def test_normalization_report_counts(pipeline_env):
    """Verify tests/output/normalization_report.json tracks exact affected row counts."""
    report_path = TEST_OUT_DIR / "normalization_report.json"
    assert report_path.is_file()
    with open(report_path, "r", encoding="utf-8") as fh:
        report = json.load(fh)

    rules = report["rules"]
    assert rules["rule_1_single_date_format"]["rows_rejected_invalid_date"] == 2
    assert rules["rule_2_generic_drug_names"]["rows_standardized"] == 14
    assert rules["rule_3_single_unit_per_lab"]["rows_rejected_invalid_unit_or_value"] == 1
    assert rules["rule_4_duplicates_and_blanks"]["rows_removed_duplicate"] == 1
    assert rules["rule_5_referential_integrity"]["rows_rejected_orphan"] == 2
    assert report["total_rejected_rows"] == 7


def test_zero_pii_in_clean_tables_and_outputs(pipeline_env):
    """Verify de-identification stripped all names, addresses, and real IDs."""
    assert pipeline_env["summary"]["deidentify"]["privacy_audit"]["overall_status"] == "PASS"

    conn = sqlite3.connect(TEST_DB_PATH)
    try:
        cols = [r[1] for r in conn.execute("PRAGMA table_info(clean_patients)").fetchall()]
        for pii in ("SSN", "DRIVERS", "PASSPORT", "FIRST", "LAST", "ADDRESS", "ZIP"):
            assert pii not in cols
        pids = [r[0] for r in conn.execute('SELECT "Id" FROM clean_patients').fetchall()]
        assert len(pids) == 18
        assert all(pid.startswith("PAT_") for pid in pids)
        assert all("SYNTH-PAT" not in pid for pid in pids)
    finally:
        conn.close()

    # Check output files contain no synthetic raw names/IDs
    for fname in ("normalization_report.json", "rejection_summary.csv", "research_result.json"):
        txt = (TEST_OUT_DIR / fname).read_text(encoding="utf-8")
        assert "TestFirst" not in txt
        assert "Sample Ave" not in txt
        assert "SYNTH-PAT" not in txt


def test_api_suppresses_small_counts_and_answers_research(pipeline_env):
    """Verify valid >=10 queries work and narrow <10 queries are refused (HTTP 403)."""
    client: TestClient = pipeline_env["client"]

    # Valid research query (12 matching patients)
    r_res = client.get("/query/research")
    assert r_res.status_code == 200
    assert r_res.json()["patient_count"] == 12

    # Valid aggregate query (>= 10)
    r_diag = client.get("/query/diagnosis", params={"code": "44054006"})
    assert r_diag.status_code == 200
    assert r_diag.json()["patient_count"] == 14

    # Adversarial input 5a: Rare diagnosis targeting 1 patient -> MUST return 403
    r_rare_diag = client.get("/query/diagnosis", params={"code": "99999999"})
    assert r_rare_diag.status_code == 403
    assert "Privacy suppression" in r_rare_diag.json()["detail"]

    # Adversarial input 5b: Narrow lab threshold targeting 1 patient -> MUST return 403
    r_rare_lab = client.get(
        "/query/lab",
        params={"code": "4548-4", "op": "gt", "value": 14.0, "units": "%"},
    )
    assert r_rare_lab.status_code == 403
    assert "Privacy suppression" in r_rare_lab.json()["detail"]

    # Write human-readable demo summary to tests/output/bad_input_test_results.md
    conn = sqlite3.connect(TEST_DB_PATH)
    try:
        rej_rows = conn.execute(
            "SELECT source_file, row_number, rejection_reason FROM rejected_rows ORDER BY id"
        ).fetchall()
    finally:
        conn.close()

    lines = [
        "# Bad-Input & Privacy Test Results",
        "",
        f"- **Test Dataset:** `tests/sample_bad_data/`",
        f"- **SQLite DB:** `tests/test_clinical.db`",
        f"- **Research Question Count:** `{r_res.json()['patient_count']}` matching patients",
        f"- **Privacy Audit Status:** `{pipeline_env['summary']['deidentify']['privacy_audit']['overall_status']}`",
        "",
        "## Pipeline Bad-Input Cases (Logged to `rejected_rows` & `rejection_summary.csv`)",
        "",
        "| # | Bad Input Category | Source File | Row # | Expected Behavior | Actual Logged Reason |",
        "|---|---|---|---|---|---|",
    ]
    label_map = {
        "incompatible_or_invalid_unit": "Wrong lab unit (HbA1c 4548-4 in mg/dL)",
        "impossible_date_out_of_range": "Impossible birth date (1800-01-01)",
        "invalid_calendar_date": "Impossible calendar date (2099-13-45)",
        "orphan_patient_id": "Unknown PATIENT ID (referential integrity)",
        "duplicate_row": "Duplicate observation row",
        "missing_required_field": "Blank required medication DESCRIPTION",
    }
    for idx, (src, rnum, rsn) in enumerate(rej_rows, start=1):
        cat = next((v for k, v in label_map.items() if k in rsn), "Validation rejection")
        lines.append(f"| {idx} | {cat} | `{src}` | {rnum} | Reject & log | `{rsn}` |")

    lines.extend([
        "",
        "## FastAPI Query API Privacy Tests",
        "",
        "| Query | Expected Behavior | Actual HTTP & Response |",
        "|---|---|---|",
        f"| `GET /query/research` | Return aggregate count (>= 10) | `{r_res.status_code}` — `patient_count={r_res.json()['patient_count']}` |",
        f"| `GET /query/diagnosis?code=44054006` | Return aggregate count (>= 10) | `{r_diag.status_code}` — `patient_count={r_diag.json()['patient_count']}` |",
        f"| `GET /query/diagnosis?code=99999999` (1 patient) | Refuse (< 10 suppression) | `{r_rare_diag.status_code}` — `{r_rare_diag.json()['detail']}` |",
        f"| `GET /query/lab?code=4548-4&op=gt&value=14.0&units=%` (1 patient) | Refuse (< 10 suppression) | `{r_rare_lab.status_code}` — `{r_rare_lab.json()['detail']}` |",
        "",
    ])
    TEST_OUT_DIR.mkdir(parents=True, exist_ok=True)
    SUMMARY_MD_PATH.write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-v", "-s"]))
