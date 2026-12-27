"""Step 4b: Privacy-preserving, aggregate-only FastAPI Query API (reads clean_* tables only).

Run:
    uvicorn src.api:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

import os
import sqlite3
import sys
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Query

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.query_research import compute_research_question

MIN_COUNT_THRESHOLD = 10

_LAB_OPS = {
    "gt": ">",
    "gte": ">=",
    "lt": "<",
    "lte": "<=",
    "eq": "=",
}


def _suppress_if_small(count: int) -> int:
    """Suppress any aggregate count below MIN_COUNT_THRESHOLD (< 10)."""
    if count < MIN_COUNT_THRESHOLD:
        raise HTTPException(
            status_code=403,
            detail=(
                f"Privacy suppression: result count is below the minimum "
                f"threshold of {MIN_COUNT_THRESHOLD} patients."
            ),
        )
    return count


def create_app(db_path: Optional[str] = None) -> FastAPI:
    """Create the FastAPI application bound to the de-identified SQLite database."""
    resolved_db = db_path or os.environ.get("CLINICAL_DB_PATH", "clinical.db")

    app = FastAPI(
        title="Mini Clinical Data Platform — Aggregate Query API",
        description=(
            "Privacy-preserving, aggregate-only epidemiological query API reading from "
            "de-identified clean_* tables. Counts < 10 are suppressed (HTTP 403)."
        ),
        version="1.0.0",
    )

    def get_conn() -> sqlite3.Connection:
        if not os.path.isfile(resolved_db):
            raise HTTPException(status_code=503, detail="Clinical database not initialized.")
        return sqlite3.connect(resolved_db)

    @app.get("/health")
    def health() -> dict:
        conn = get_conn()
        try:
            total = conn.execute("SELECT COUNT(*) FROM clean_patients").fetchone()[0]
            return {
                "status": "ok",
                "min_count_threshold": MIN_COUNT_THRESHOLD,
                "total_patients": _suppress_if_small(total),
            }
        finally:
            conn.close()

    @app.get("/query/research")
    def query_research() -> dict:
        conn = get_conn()
        try:
            res = compute_research_question(conn)
            count = _suppress_if_small(int(res["matching_patient_count"]))
            breakdown = {
                k: _suppress_if_small(int(v))
                for k, v in res["cohort_breakdown"].items()
            }
            return {
                "question": res["question"],
                "cohort_breakdown": breakdown,
                "patient_count": count,
            }
        finally:
            conn.close()

    @app.get("/query/diagnosis")
    def query_diagnosis(
        code: Optional[str] = Query(None, description="SNOMED diagnosis code (e.g. 44054006)"),
        description: Optional[str] = Query(None, description="Case-insensitive diagnosis description substring"),
    ) -> dict:
        if not code and not description:
            raise HTTPException(
                status_code=400,
                detail="Provide at least one filter: 'code' or 'description'.",
            )

        clauses = []
        params = []
        if code:
            clauses.append('"CODE" = ?')
            params.append(code.strip())
        if description:
            clauses.append('LOWER("DESCRIPTION") LIKE ?')
            params.append(f"%{description.strip().lower()}%")

        sql = f'SELECT COUNT(DISTINCT "PATIENT") FROM clean_conditions WHERE {" AND ".join(clauses)}'
        conn = get_conn()
        try:
            count = conn.execute(sql, params).fetchone()[0]
            return {
                "query_type": "diagnosis",
                "filters": {"code": code, "description": description},
                "patient_count": _suppress_if_small(count),
            }
        finally:
            conn.close()

    @app.get("/query/lab")
    def query_lab(
        code: str = Query(..., description="LOINC code (e.g. 4548-4)"),
        op: Literal["gt", "gte", "lt", "lte", "eq"] = Query("gt", description="Comparison operator"),
        value: float = Query(..., description="Numeric threshold"),
        units: Optional[str] = Query(None, description="Optional unit filter (e.g. %)"),
    ) -> dict:
        sql_op = _LAB_OPS[op]
        clauses = ['"CODE" = ?', '"TYPE" = \'numeric\'', f'CAST("VALUE" AS REAL) {sql_op} ?']
        params: list = [code.strip(), value]
        if units is not None:
            clauses.append('"UNITS" = ?')
            params.append(units.strip())

        sql = f'SELECT COUNT(DISTINCT "PATIENT") FROM clean_observations WHERE {" AND ".join(clauses)}'
        conn = get_conn()
        try:
            count = conn.execute(sql, params).fetchone()[0]
            return {
                "query_type": "lab",
                "filters": {"code": code, "op": op, "value": value, "units": units},
                "patient_count": _suppress_if_small(count),
            }
        finally:
            conn.close()

    @app.get("/query/drug")
    def query_drug(
        generic_name: str = Query(..., description="Normalized generic drug name (e.g. metformin)"),
    ) -> dict:
        sql = 'SELECT COUNT(DISTINCT "PATIENT") FROM clean_medications WHERE LOWER("GENERIC_NAME") = ?'
        conn = get_conn()
        try:
            count = conn.execute(sql, (generic_name.strip().lower(),)).fetchone()[0]
            return {
                "query_type": "drug",
                "filters": {"generic_name": generic_name.strip().lower()},
                "patient_count": _suppress_if_small(count),
            }
        finally:
            conn.close()

    return app


app = create_app()
