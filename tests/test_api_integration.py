"""Phase 9: Full FastAPI integration tests for dashboard, reports, CSV upload, privacy, and rate limiting."""

from __future__ import annotations

import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from run_pipeline import run_pipeline
from src.api import create_app

ROOT = Path(__file__).resolve().parent.parent
BAD_DATA_DIR = ROOT / "tests" / "sample_bad_data"


@pytest.fixture()
def api_client(tmp_path: Path):
    db_path = tmp_path / "integration.db"
    out_dir = tmp_path / "outputs"
    run_pipeline(
        data_dir=str(BAD_DATA_DIR),
        db_path=str(db_path),
        out_dir=str(out_dir),
    )
    app = create_app(db_path=str(db_path), out_dir=str(out_dir), rate_limit_per_min=500)
    return TestClient(app), db_path, out_dir


def test_system_status_and_dashboard_endpoints(api_client):
    client, _, _ = api_client

    r_sys = client.get("/api/system/status")
    assert r_sys.status_code == 200
    assert r_sys.json()["status"] == "ok"
    assert r_sys.json()["clean_tables_ready"] is True
    assert r_sys.json()["total_patients"] == 18

    r_sum = client.get("/api/dashboard/summary")
    assert r_sum.status_code == 200
    summary = r_sum.json()
    assert summary["total_patients"] == 18
    # In the 18-patient synthetic cohort, steps differ by <10 (14 vs 12), so differencing protection suppresses final_count
    assert summary["research"]["final_suppressed"] is True
    assert summary["research"]["final_count"] is None
    assert summary["normalization"]["total_rows_affected"] > 0
    assert summary["rejections"]["total_rows_rejected"] == 7

    r_dist = client.get("/api/dashboard/distribution")
    assert r_dist.status_code == 200
    dist = r_dist.json()
    # Ensure rare condition (count=1) is NOT returned in distribution
    assert all(d["patient_count"] >= 10 for d in dist["diagnoses"])
    assert all(d["code"] != "99999999" for d in dist["diagnoses"])
    assert all(d["patient_count"] >= 10 for d in dist["drugs"])


def test_report_endpoints_and_query_validation(api_client):
    client, _, _ = api_client

    r_norm = client.get("/report/normalization")
    assert r_norm.status_code == 200
    assert len(r_norm.json()["rules"]) == 5

    r_rej = client.get("/report/rejections")
    assert r_rej.status_code == 200
    assert r_rej.json()["total_rows_rejected"] == 7
    # Never expose raw rows
    assert "raw_row_json" not in r_rej.text

    r_res = client.get("/report/research")
    assert r_res.status_code == 200
    assert r_res.json()["final_suppressed"] is True
    assert r_res.json()["final_count"] is None

    # Diagnosis text search via `code` parameter
    r_diag_text = client.get("/query/diagnosis", params={"code": "Diabetes"})
    assert r_diag_text.status_code == 200
    assert r_diag_text.json()["patient_count"] == 14

    # Invalid lab unit for 4548-4 -> 400
    r_bad_unit = client.get(
        "/query/lab",
        params={"code": "4548-4", "op": "gt", "value": 5.7, "units": "mg/dL"},
    )
    assert r_bad_unit.status_code == 400


def test_csv_upload_validation_and_pipeline_execution(tmp_path: Path):
    db_path = tmp_path / "upload_test.db"
    out_dir = tmp_path / "upload_out"
    app = create_app(db_path=str(db_path), out_dir=str(out_dir), rate_limit_per_min=500)
    client = TestClient(app)

    # 1. Reject unsupported filename / path traversal attempt
    r_evil = client.post(
        "/api/import/upload",
        files=[("files", ("../evil.csv", b"a,b\n1,2\n", "text/csv"))],
    )
    assert r_evil.status_code == 400

    # 2. Reject empty CSV
    r_empty = client.post(
        "/api/import/upload",
        files=[("files", ("patients.csv", b"", "text/csv"))],
    )
    assert r_empty.status_code == 400

    # 3. Reject missing columns
    r_bad_hdr = client.post(
        "/api/import/upload",
        files=[("files", ("patients.csv", b"WRONG_COL\n123\n", "text/csv"))],
    )
    assert r_bad_hdr.status_code == 400

    # 4. Reject incomplete batch (< 4 files)
    p_bytes = (BAD_DATA_DIR / "patients.csv").read_bytes()
    r_partial = client.post(
        "/api/import/upload",
        files=[("files", ("patients.csv", p_bytes, "text/csv"))],
    )
    assert r_partial.status_code == 400

    # 5. Upload all 4 synthetic CSVs and verify pipeline job completes cleanly
    files_payload = [
        ("files", (name, (BAD_DATA_DIR / name).read_bytes(), "text/csv"))
        for name in ("patients.csv", "conditions.csv", "medications.csv", "observations.csv")
    ]
    r_up = client.post("/api/import/upload", files=files_payload)
    assert r_up.status_code == 200
    job_id = r_up.json()["job_id"]

    # Poll until completed (TestClient runs BackgroundTasks synchronously, so usually instant)
    status_data = None
    for _ in range(20):
        r_st = client.get(f"/api/import/status/{job_id}")
        assert r_st.status_code == 200
        status_data = r_st.json()
        if status_data["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)

    assert status_data is not None
    assert status_data["status"] == "completed"

    r_rep = client.get(f"/api/import/report/{job_id}")
    assert r_rep.status_code == 200
    rep = r_rep.json()
    assert rep["privacy_audit_status"] == "PASS"
    assert rep["research_count"] == 12
    assert rep["rejections"]["total_rows_rejected"] == 7


def test_rate_limiter_enforces_429(tmp_path: Path):
    db_path = tmp_path / "rl.db"
    out_dir = tmp_path / "rl_out"
    run_pipeline(data_dir=str(BAD_DATA_DIR), db_path=str(db_path), out_dir=str(out_dir))

    app = create_app(db_path=str(db_path), out_dir=str(out_dir), rate_limit_per_min=3)
    client = TestClient(app)

    assert client.get("/query/research").status_code == 200
    assert client.get("/query/research").status_code == 200
    assert client.get("/query/research").status_code == 200
    r_limited = client.get("/query/research")
    assert r_limited.status_code == 429
