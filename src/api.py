"""Step 4b & Dashboard API: Privacy-preserving, aggregate-only FastAPI service.

Reads ONLY from de-identified clean_* tables and aggregate metadata tables.
Enforces k=10 small-cell suppression, explicit CORS, sliding-window rate limiting,
and serialized CSV pipeline imports.

Run:
    uvicorn src.api:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

import csv
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import uuid
from collections import defaultdict, deque
from pathlib import Path
from typing import Deque, Dict, List, Literal, Optional

from fastapi import BackgroundTasks, FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.deidentify import deidentify_all
from src.ingest import EXPECTED_FILES, ingest_all
from src.normalize import CANONICAL_UNITS, normalize_all
from src.query_research import compute_research_question, run_research_query

MIN_COUNT_THRESHOLD = 10
MAX_UPLOAD_MB = int(os.environ.get("MAX_UPLOAD_MB", "300"))
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
RATE_LIMIT_PER_MIN = int(os.environ.get("RATE_LIMIT_PER_MIN", "180"))

_LAB_OPS = {
    "gt": ">",
    "gte": ">=",
    "lt": "<",
    "lte": "<=",
    "eq": "=",
}

_OP_SYMBOLS = {
    "gt": ">",
    "gte": "≥",
    "lt": "<",
    "lte": "≤",
    "eq": "=",
}

_RULE_DISPLAY_META: Dict[str, Dict[str, str]] = {
    "rule_1_single_date_format": {
        "rule_id": "NORM-01",
        "table": "all tables",
        "rule_name": "Standardize calendar dates (YYYY-MM-DD)",
    },
    "rule_2_generic_drug_names": {
        "rule_id": "NORM-02",
        "table": "medications",
        "rule_name": "Canonicalize generic drug names",
    },
    "rule_3_single_unit_per_lab": {
        "rule_id": "NORM-03",
        "table": "observations",
        "rule_name": "Enforce single unit per LOINC test",
    },
    "rule_4_duplicates_and_blanks": {
        "rule_id": "NORM-04",
        "table": "all tables",
        "rule_name": "Deduplicate & reject blank fields",
    },
    "rule_5_referential_integrity": {
        "rule_id": "NORM-05",
        "table": "child tables",
        "rule_name": "Verify patient referential integrity",
    },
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


def _suppress_cohort_funnel(raw_steps: List[Dict[str, object]], threshold: int = MIN_COUNT_THRESHOLD) -> List[Dict[str, object]]:
    """Enforce primary k=10 suppression and iterative pairwise differencing suppression."""
    ordered = sorted(raw_steps, key=lambda s: int(s["order"]))
    state = []
    for raw in ordered:
        cnt = int(raw["patient_count"])
        if cnt < threshold:
            state.append({
                "raw": raw,
                "suppressed": True,
                "reason": "Result suppressed to protect patient privacy (fewer than 10 matching patients).",
            })
        else:
            state.append({"raw": raw, "suppressed": False, "reason": None})

    changed = True
    while changed:
        changed = False
        visible_indices = [i for i, st in enumerate(state) if not st["suppressed"]]
        for a in range(len(visible_indices)):
            for b in range(a + 1, len(visible_indices)):
                idx_a = visible_indices[a]
                idx_b = visible_indices[b]
                cnt_a = int(state[idx_a]["raw"]["patient_count"])
                cnt_b = int(state[idx_b]["raw"]["patient_count"])
                diff = abs(cnt_a - cnt_b)
                if 0 < diff < threshold:
                    target = idx_b if cnt_b <= cnt_a else idx_a
                    state[target]["suppressed"] = True
                    state[target]["reason"] = (
                        "Step hidden to prevent small-group inference via subtraction between cohort steps."
                    )
                    changed = True
                    break
            if changed:
                break

    out = []
    for st in state:
        raw = st["raw"]
        item: Dict[str, object] = {
            "id": raw["id"],
            "order": raw["order"],
            "title": raw["title"],
            "description": raw["description"],
            "patient_count": None if st["suppressed"] else raw["patient_count"],
            "suppressed": st["suppressed"],
        }
        if st["suppressed"] and st["reason"]:
            item["suppression_reason"] = st["reason"]
        out.append(item)
    return out


class _SlidingWindowLimiter:
    """Thread-safe per-client sliding-window rate limiter."""

    def __init__(self, max_per_min: int) -> None:
        self.max_per_min = max_per_min
        self._buckets: Dict[str, Deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, client_key: str) -> None:
        if self.max_per_min <= 0:
            return
        now = time.monotonic()
        cutoff = now - 60.0
        with self._lock:
            q = self._buckets[client_key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= self.max_per_min:
                raise HTTPException(
                    status_code=429,
                    detail="Rate limit exceeded. Slow down aggregate query requests.",
                )
            q.append(now)


def create_app(
    db_path: Optional[str] = None,
    out_dir: Optional[str] = None,
    rate_limit_per_min: Optional[int] = None,
) -> FastAPI:
    """Create the FastAPI application bound to the de-identified SQLite database."""
    resolved_db = db_path or os.environ.get("CLINICAL_DB_PATH", "clinical.db")
    resolved_out = out_dir or os.environ.get("CLINICAL_OUT_DIR", "output")
    limiter = _SlidingWindowLimiter(
        RATE_LIMIT_PER_MIN if rate_limit_per_min is None else rate_limit_per_min
    )

    allowed_origins_env = os.environ.get(
        "ALLOWED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000",
    )
    allowed_origins = [o.strip() for o in allowed_origins_env.split(",") if o.strip()]

    app = FastAPI(
        title="Mini Clinical Data Platform — Aggregate Query & Pipeline API",
        description=(
            "Privacy-preserving, aggregate-only epidemiological query and CSV pipeline API "
            "reading from de-identified clean_* tables. Counts < 10 are suppressed (HTTP 403)."
        ),
        version="1.1.0",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Accept"],
    )

    import_lock = threading.Lock()
    jobs: Dict[str, Dict[str, object]] = {}
    jobs_lock = threading.Lock()
    agg_cache: Dict[str, object] = {}
    agg_cache_sig: Optional[tuple] = None
    agg_cache_lock = threading.Lock()

    def _db_signature() -> Optional[tuple]:
        if not os.path.isfile(resolved_db):
            return None
        st = os.stat(resolved_db)
        return (resolved_db, st.st_mtime_ns, st.st_size)

    def _cached(key: str, builder):
        nonlocal agg_cache_sig
        sig = _db_signature()
        with agg_cache_lock:
            if sig != agg_cache_sig:
                agg_cache.clear()
                agg_cache_sig = sig
            if key in agg_cache:
                return agg_cache[key]
        val = builder()
        with agg_cache_lock:
            if _db_signature() == sig:
                agg_cache[key] = val
        return val

    def _invalidate_cache() -> None:
        nonlocal agg_cache_sig
        with agg_cache_lock:
            agg_cache.clear()
            agg_cache_sig = None

    def _ensure_read_indexes(db_file: str) -> None:
        if not os.path.isfile(db_file):
            return
        conn = sqlite3.connect(db_file)
        try:
            tables = {
                r[0]
                for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            }
            if {"clean_conditions", "clean_medications", "clean_observations"}.issubset(tables):
                conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_cond_code_pat ON clean_conditions ("CODE", "PATIENT")')
                conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_med_gname_pat ON clean_medications ("GENERIC_NAME", "PATIENT")')
                conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_obs_code_type_units_val ON clean_observations ("CODE", "TYPE", "UNITS", "PATIENT", "VALUE")')
                conn.execute('CREATE INDEX IF NOT EXISTS idx_clean_obs_type_code_desc_units_pat ON clean_observations ("TYPE", "CODE", "DESCRIPTION", "UNITS", "PATIENT")')
                conn.commit()
        finally:
            conn.close()

    _ensure_read_indexes(resolved_db)

    def _warm_cache_bg() -> None:
        if not os.path.isfile(resolved_db):
            return
        try:
            conn = get_conn()
            try:
                if _has_clean_tables(conn):
                    _cached("report_normalization", lambda: _build_normalization_payload(conn))
                    _cached("report_rejections", lambda: _build_rejection_payload(conn))
                    _cached("report_research", lambda: _build_research_funnel_payload(conn))
            finally:
                conn.close()
        except Exception:
            pass

    threading.Thread(target=_warm_cache_bg, daemon=True).start()

    def _rate_guard(request: Request) -> None:
        host = request.client.host if request.client else "unknown"
        limiter.check(host)

    def get_conn() -> sqlite3.Connection:
        if not os.path.isfile(resolved_db):
            raise HTTPException(status_code=503, detail="Clinical database is not initialized.")
        conn = sqlite3.connect(resolved_db)
        conn.execute("PRAGMA cache_size = -64000")
        conn.execute("PRAGMA temp_store = MEMORY")
        return conn

    def _has_clean_tables(conn: sqlite3.Connection) -> bool:
        tables = {
            r[0]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        return {"clean_patients", "clean_conditions", "clean_medications", "clean_observations"}.issubset(tables)

    def _build_normalization_payload(conn: sqlite3.Connection) -> dict:
        rules_list = []
        total_affected = 0

        report_json_path = os.path.join(resolved_out, "normalization_report.json")
        if os.path.isfile(report_json_path):
            with open(report_json_path, "r", encoding="utf-8") as fh:
                raw_report = json.load(fh)
            for key, details in raw_report.get("rules", {}).items():
                meta = _RULE_DISPLAY_META.get(
                    key,
                    {"rule_id": key.upper(), "table": "all tables", "rule_name": key},
                )
                affected = int(details.get("total_rows_affected", 0))
                total_affected += affected
                rules_list.append({
                    "rule_id": meta["rule_id"],
                    "table": meta["table"],
                    "rule_name": meta["rule_name"],
                    "description": details.get("description", ""),
                    "rows_affected": affected,
                    "unit": "rows",
                })
        else:
            tables = {
                r[0]
                for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            }
            if "normalization_report" in tables:
                for rname, affected, details_json in conn.execute(
                    "SELECT rule_name, affected_rows, details_json FROM normalization_report"
                ).fetchall():
                    meta = _RULE_DISPLAY_META.get(
                        rname,
                        {"rule_id": rname.upper(), "table": "all tables", "rule_name": rname},
                    )
                    details = json.loads(details_json) if details_json else {}
                    total_affected += int(affected)
                    rules_list.append({
                        "rule_id": meta["rule_id"],
                        "table": meta["table"],
                        "rule_name": meta["rule_name"],
                        "description": details.get("description", ""),
                        "rows_affected": int(affected),
                        "unit": "rows",
                    })

        return {
            "source": "live_api",
            "note": "Counts reflect normalized CSV rows affected by each rule — not distinct patient counts.",
            "total_rows_affected": total_affected,
            "rules": rules_list,
        }

    def _build_rejection_payload(conn: sqlite3.Connection) -> dict:
        tables = {
            r[0]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        if "rejected_rows" not in tables:
            return {
                "source": "live_api",
                "note": "Aggregate totals grouped by source file and validation reason only. Individual rejected rows are never exposed.",
                "total_rows_rejected": 0,
                "by_file": [],
                "by_reason": [],
            }

        by_reason_rows = conn.execute(
            """
            SELECT source_file, rejection_reason, COUNT(*)
            FROM rejected_rows
            GROUP BY source_file, rejection_reason
            ORDER BY COUNT(*) DESC
            """
        ).fetchall()
        by_file_map: Dict[str, int] = defaultdict(int)
        by_reason = []
        total = 0
        for src, reason, cnt in by_reason_rows:
            cnt_i = int(cnt)
            total += cnt_i
            by_file_map[src] += cnt_i
            by_reason.append({
                "file": src,
                "reason": reason,
                "rows_rejected": cnt_i,
            })
        by_file = [
            {"file": f, "rows_rejected": c}
            for f, c in sorted(by_file_map.items(), key=lambda x: x[1], reverse=True)
        ]
        return {
            "source": "live_api",
            "note": "Aggregate totals grouped by source file and validation reason only. Individual rejected rows are never exposed.",
            "total_rows_rejected": total,
            "by_file": by_file,
            "by_reason": by_reason,
        }

    def _build_research_funnel_payload(conn: sqlite3.Connection) -> dict:
        res = compute_research_question(conn)
        breakdown = res["cohort_breakdown"]

        total_patients = int(conn.execute("SELECT COUNT(*) FROM clean_patients").fetchone()[0])
        hba1c_recorded = int(
            conn.execute(
                'SELECT COUNT(DISTINCT "PATIENT") FROM clean_observations WHERE "CODE" = \'4548-4\''
            ).fetchone()[0]
        )
        hba1c_elevated = int(
            conn.execute(
                'SELECT COUNT(DISTINCT "PATIENT") FROM clean_observations '
                'WHERE "CODE" = \'4548-4\' AND "UNITS" = \'%\' AND "TYPE" = \'numeric\' '
                'AND CAST("VALUE" AS REAL) > 5.7'
            ).fetchone()[0]
        )

        raw_steps = [
            {
                "id": "ingested",
                "order": 1,
                "title": "De-identified patients",
                "description": "Distinct pseudonymous patients admitted into clean SQLite tables after PII removal.",
                "patient_count": total_patients,
            },
            {
                "id": "lab-recorded",
                "order": 2,
                "title": "Patients with HbA1c observation",
                "description": "Patients with at least one standardized LOINC 4548-4 observation in % units.",
                "patient_count": hba1c_recorded,
            },
            {
                "id": "hba1c-elevated",
                "order": 3,
                "title": "Elevated HbA1c (> 5.7%)",
                "description": "Patients with at least one numeric HbA1c reading strictly exceeding 5.7%.",
                "patient_count": hba1c_elevated,
            },
            {
                "id": "t2d-diagnosis",
                "order": 4,
                "title": "Type 2 Diabetes (44054006)",
                "description": "Patients matching SNOMED code 44054006 / Diabetes in clean_conditions.",
                "patient_count": int(breakdown["type_2_diabetes_patients"]),
            },
            {
                "id": "t2d-metformin-18",
                "order": 5,
                "title": "T2D + Metformin (Age >= 18)",
                "description": "Type 2 diabetes patients aged 18+ at their earliest metformin prescription.",
                "patient_count": int(breakdown["aged_18_plus_at_first_metformin"]),
            },
            {
                "id": "research-cohort",
                "order": 6,
                "title": "HbA1c > 5.7% after first Metformin",
                "description": "Final intersection with >= 1 HbA1c > 5.7% on a strictly later calendar day.",
                "patient_count": int(breakdown["hba1c_above_5_7_after_first_metformin"]),
            },
        ]
        steps = _suppress_cohort_funnel(raw_steps, MIN_COUNT_THRESHOLD)
        last = steps[-1]
        payload: Dict[str, object] = {
            "source": "live_api",
            "question": res["question"],
            "summary": (
                "Aggregate cohort funnel computed directly from de-identified SQLite tables "
                "with k=10 small-cell and pairwise differencing suppression."
            ),
            "threshold": MIN_COUNT_THRESHOLD,
            "final_count": last["patient_count"],
            "final_suppressed": last["suppressed"],
            "steps": steps,
        }
        if last["suppressed"]:
            payload["suppression_message"] = last.get(
                "suppression_reason",
                f"Privacy suppression: result count is below the minimum threshold of {MIN_COUNT_THRESHOLD} patients.",
            )
        return payload

    # ------------------------------------------------------------------
    # Health & System Status
    # ------------------------------------------------------------------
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

    @app.get("/api/system/status")
    def system_status() -> dict:
        def _build() -> dict:
            db_exists = os.path.isfile(resolved_db)
            if not db_exists:
                return {
                    "status": "uninitialized",
                    "database_connected": False,
                    "clean_tables_ready": False,
                    "min_count_threshold": MIN_COUNT_THRESHOLD,
                }
            conn = get_conn()
            try:
                ready = _has_clean_tables(conn)
                patient_count = None
                if ready:
                    cnt = int(conn.execute("SELECT COUNT(*) FROM clean_patients").fetchone()[0])
                    patient_count = cnt if cnt >= MIN_COUNT_THRESHOLD else None
                return {
                    "status": "ok" if ready else "degraded",
                    "database_connected": True,
                    "clean_tables_ready": ready,
                    "total_patients": patient_count,
                    "min_count_threshold": MIN_COUNT_THRESHOLD,
                }
            finally:
                conn.close()
        return _cached("system_status", _build)

    # ------------------------------------------------------------------
    # Existing Aggregate Query Endpoints (Preserved & Frontend-Compatible)
    # ------------------------------------------------------------------
    @app.get("/query/research")
    def query_research(request: Request) -> dict:
        _rate_guard(request)
        def _build() -> dict:
            conn = get_conn()
            try:
                return compute_research_question(conn)
            finally:
                conn.close()
        res = _cached("query_research_raw", _build)
        count = _suppress_if_small(int(res["matching_patient_count"]))
        breakdown = {
            k: _suppress_if_small(int(v))
            for k, v in res["cohort_breakdown"].items()
        }
        return {
            "query_type": "research",
            "question": res["question"],
            "label": "HbA1c > 5.7% + Type 2 Diabetes + Metformin (Age >= 18)",
            "parameters": {},
            "cohort_breakdown": breakdown,
            "patient_count": count,
        }

    @app.get("/query/diagnosis")
    def query_diagnosis(
        request: Request,
        code: Optional[str] = Query(None, description="SNOMED diagnosis code or description text"),
        description: Optional[str] = Query(None, description="Case-insensitive diagnosis description substring"),
    ) -> dict:
        _rate_guard(request)
        if not code and not description:
            raise HTTPException(
                status_code=400,
                detail="Provide at least one filter: 'code' or 'description'.",
            )

        clauses = []
        params = []
        if code and not description:
            c_clean = code.strip()
            # Support SNOMED codes as well as free-text search in the Explorer's single diagnosis field
            if c_clean.isdigit():
                clauses.append('"CODE" = ?')
                params.append(c_clean)
            else:
                clauses.append('("CODE" = ? OR LOWER("DESCRIPTION") LIKE ?)')
                params.extend([c_clean, f"%{c_clean.lower()}%"])
        else:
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
            suppressed_checked = _suppress_if_small(int(count))
            label = f"Diagnosis ({code or description})"
            return {
                "query_type": "diagnosis",
                "label": label,
                "parameters": {k: v for k, v in {"code": code, "description": description}.items() if v},
                "filters": {"code": code, "description": description},
                "patient_count": suppressed_checked,
            }
        finally:
            conn.close()

    @app.get("/query/lab")
    def query_lab(
        request: Request,
        code: str = Query(..., description="LOINC code (e.g. 4548-4)"),
        op: Literal["gt", "gte", "lt", "lte", "eq"] = Query("gt", description="Comparison operator"),
        value: float = Query(..., description="Numeric threshold"),
        units: Optional[str] = Query(None, description="Optional unit filter (e.g. %)"),
    ) -> dict:
        _rate_guard(request)
        code_clean = code.strip()
        units_clean = units.strip() if units is not None and units.strip() else None

        expected_unit = CANONICAL_UNITS.get(code_clean)
        if expected_unit and units_clean is not None and units_clean != expected_unit:
            raise HTTPException(
                status_code=400,
                detail=f'Invalid units for LOINC {code_clean}. Expected "{expected_unit}".',
            )

        sql_op = _LAB_OPS[op]
        clauses = ['"CODE" = ?', '"TYPE" = \'numeric\'', f'CAST("VALUE" AS REAL) {sql_op} ?']
        params: list = [code_clean, value]
        if units_clean is not None:
            clauses.append('"UNITS" = ?')
            params.append(units_clean)

        sql = f'SELECT COUNT(DISTINCT "PATIENT") FROM clean_observations WHERE {" AND ".join(clauses)}'
        conn = get_conn()
        try:
            count = conn.execute(sql, params).fetchone()[0]
            checked = _suppress_if_small(int(count))
            unit_suffix = f" {units_clean}" if units_clean else ""
            return {
                "query_type": "lab",
                "label": f"Lab {code_clean} {_OP_SYMBOLS[op]} {value}{unit_suffix}",
                "parameters": {"code": code_clean, "op": op, "value": value, **({"units": units_clean} if units_clean else {})},
                "filters": {"code": code_clean, "op": op, "value": value, "units": units_clean},
                "patient_count": checked,
            }
        finally:
            conn.close()

    @app.get("/query/drug")
    def query_drug(
        request: Request,
        generic_name: str = Query(..., description="Normalized generic drug name (e.g. metformin)"),
    ) -> dict:
        _rate_guard(request)
        gname = generic_name.strip().lower()
        if not gname:
            raise HTTPException(status_code=400, detail="Provide a non-empty 'generic_name'.")

        sql = 'SELECT COUNT(DISTINCT "PATIENT") FROM clean_medications WHERE "GENERIC_NAME" = ?'
        conn = get_conn()
        try:
            count = conn.execute(sql, (gname,)).fetchone()[0]
            checked = _suppress_if_small(int(count))
            return {
                "query_type": "drug",
                "label": f"Patients prescribed {gname}",
                "parameters": {"generic_name": gname},
                "filters": {"generic_name": gname},
                "patient_count": checked,
            }
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # Reporting & Dashboard Aggregate Endpoints (Cached per DB signature)
    # ------------------------------------------------------------------
    @app.get("/report/normalization")
    def report_normalization(request: Request) -> dict:
        _rate_guard(request)
        def _build() -> dict:
            conn = get_conn()
            try:
                return _build_normalization_payload(conn)
            finally:
                conn.close()
        return _cached("report_normalization", _build)

    @app.get("/report/rejections")
    def report_rejections(request: Request) -> dict:
        _rate_guard(request)
        def _build() -> dict:
            conn = get_conn()
            try:
                return _build_rejection_payload(conn)
            finally:
                conn.close()
        return _cached("report_rejections", _build)

    @app.get("/report/research")
    def report_research(request: Request) -> dict:
        _rate_guard(request)
        def _build() -> dict:
            conn = get_conn()
            try:
                return _build_research_funnel_payload(conn)
            finally:
                conn.close()
        return _cached("report_research", _build)

    @app.get("/api/dashboard/summary")
    def dashboard_summary(request: Request) -> dict:
        _rate_guard(request)
        def _build() -> dict:
            conn = get_conn()
            try:
                research = _build_research_funnel_payload(conn)
                normalization = _build_normalization_payload(conn)
                rejections = _build_rejection_payload(conn)
                total_patients = int(conn.execute("SELECT COUNT(*) FROM clean_patients").fetchone()[0])
                return {
                    "source": "live_api",
                    "total_patients": _suppress_if_small(total_patients),
                    "research": research,
                    "normalization": normalization,
                    "rejections": rejections,
                }
            finally:
                conn.close()
        return _cached("dashboard_summary", _build)

    @app.get("/api/dashboard/distribution")
    def dashboard_distribution(request: Request) -> dict:
        _rate_guard(request)
        def _build() -> dict:
            conn = get_conn()
            try:
                top_diagnoses = [
                    {"code": r[0], "description": r[1], "patient_count": int(r[2])}
                    for r in conn.execute(
                        """
                        SELECT "CODE", "DESCRIPTION", COUNT(DISTINCT "PATIENT") as cnt
                        FROM clean_conditions
                        GROUP BY "CODE", "DESCRIPTION"
                        HAVING cnt >= ?
                        ORDER BY cnt DESC
                        LIMIT 8
                        """,
                        (MIN_COUNT_THRESHOLD,),
                    ).fetchall()
                ]
                top_drugs = [
                    {"generic_name": r[0], "patient_count": int(r[1])}
                    for r in conn.execute(
                        """
                        SELECT "GENERIC_NAME", COUNT(DISTINCT "PATIENT") as cnt
                        FROM clean_medications
                        GROUP BY "GENERIC_NAME"
                        HAVING cnt >= ?
                        ORDER BY cnt DESC
                        LIMIT 8
                        """,
                        (MIN_COUNT_THRESHOLD,),
                    ).fetchall()
                ]
                top_labs = [
                    {"code": r[0], "description": r[1], "units": r[2], "patient_count": int(r[3])}
                    for r in conn.execute(
                        """
                        SELECT "CODE", "DESCRIPTION", "UNITS", COUNT(DISTINCT "PATIENT") as cnt
                        FROM clean_observations
                        WHERE "TYPE" = 'numeric' AND "UNITS" != ''
                        GROUP BY "CODE", "DESCRIPTION", "UNITS"
                        HAVING cnt >= ?
                        ORDER BY cnt DESC
                        LIMIT 8
                        """,
                        (MIN_COUNT_THRESHOLD,),
                    ).fetchall()
                ]
                return {
                    "source": "live_api",
                    "threshold": MIN_COUNT_THRESHOLD,
                    "diagnoses": top_diagnoses,
                    "drugs": top_drugs,
                    "labs": top_labs,
                }
            finally:
                conn.close()
        return _cached("dashboard_distribution", _build)

    # ------------------------------------------------------------------
    # CSV Upload & Serialized Background Pipeline Execution
    # ------------------------------------------------------------------
    def _set_job(job_id: str, **updates: object) -> None:
        with jobs_lock:
            if job_id in jobs:
                jobs[job_id].update(updates)

    def _run_import_job(job_id: str, temp_dir: str) -> None:
        try:
            with import_lock:
                _set_job(job_id, status="ingesting", progress=15, stage="Step 1/4: Ingesting CSV files into SQLite")
                ingest_res = ingest_all(data_dir=temp_dir, db_path=resolved_db, out_dir=resolved_out)

                _set_job(job_id, status="normalizing", progress=45, stage="Step 2/4: Normalizing dates, drugs, units, and integrity")
                norm_res = normalize_all(db_path=resolved_db, out_dir=resolved_out)

                _set_job(job_id, status="deidentifying", progress=75, stage="Step 3/4: De-identifying clean tables & running privacy audit")
                salt = os.environ.get("CLINICAL_DEID_SALT", "clinical-platform-deid-salt-v1")
                deid_res = deidentify_all(db_path=resolved_db, out_dir=resolved_out, salt=salt, shift_dates=False)
                if deid_res["privacy_audit"]["overall_status"] != "PASS":
                    raise RuntimeError("De-identification privacy audit failed.")

                _set_job(job_id, status="querying", progress=90, stage="Step 4/4: Computing aggregate research cohort")
                research_res = run_research_query(db_path=resolved_db, out_dir=resolved_out)
                _ensure_read_indexes(resolved_db)
                _invalidate_cache()
                threading.Thread(target=_warm_cache_bg, daemon=True).start()

                conn = sqlite3.connect(resolved_db)
                try:
                    norm_payload = _build_normalization_payload(conn)
                    rej_payload = _build_rejection_payload(conn)
                    research_payload = _build_research_funnel_payload(conn)
                finally:
                    conn.close()

                _set_job(
                    job_id,
                    status="completed",
                    progress=100,
                    stage="Pipeline complete",
                    report={
                        "job_id": job_id,
                        "status": "completed",
                        "privacy_audit_status": deid_res["privacy_audit"]["overall_status"],
                        "loaded_per_table": ingest_res["loaded_per_table"],
                        "rejected_at_ingestion": ingest_res["rejected_per_file"],
                        "normalization": norm_payload,
                        "rejections": rej_payload,
                        "research": research_payload,
                        "research_count": research_res["matching_patient_count"]
                        if int(research_res["matching_patient_count"]) >= MIN_COUNT_THRESHOLD
                        else None,
                    },
                )
        except Exception as exc:
            _set_job(
                job_id,
                status="failed",
                progress=100,
                stage="Pipeline failed",
                error=str(exc),
            )
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)

    @app.post("/api/import/upload")
    async def upload_csvs(
        request: Request,
        background_tasks: BackgroundTasks,
        files: List[UploadFile] = File(...),
    ) -> dict:
        _rate_guard(request)
        if not files:
            raise HTTPException(status_code=400, detail="No CSV files uploaded.")

        temp_dir = tempfile.mkdtemp(prefix="clinical_upload_")
        saved_files: List[str] = []
        total_bytes = 0

        try:
            for upload in files:
                raw_name = upload.filename or ""
                safe_name = os.path.basename(raw_name.replace("\\", "/"))
                if not safe_name or safe_name not in EXPECTED_FILES:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"Unsupported filename '{safe_name}'. "
                            f"Allowed files: {sorted(EXPECTED_FILES.keys())}."
                        ),
                    )
                if safe_name in saved_files:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Duplicate file '{safe_name}' in upload batch.",
                    )

                dest_path = os.path.join(temp_dir, safe_name)
                file_bytes = 0
                with open(dest_path, "wb") as out_fh:
                    while True:
                        chunk = await upload.read(1024 * 1024)
                        if not chunk:
                            break
                        file_bytes += len(chunk)
                        total_bytes += len(chunk)
                        if total_bytes > MAX_UPLOAD_BYTES:
                            raise HTTPException(
                                status_code=413,
                                detail=f"Upload exceeds maximum allowed size ({MAX_UPLOAD_MB} MB).",
                            )
                        out_fh.write(chunk)

                if file_bytes == 0:
                    raise HTTPException(status_code=400, detail=f"Uploaded file '{safe_name}' is empty.")

                # Validate CSV header columns strictly before queuing pipeline
                try:
                    with open(dest_path, "r", encoding="utf-8", errors="strict", newline="") as csv_fh:
                        header = next(csv.reader(csv_fh), None)
                except UnicodeDecodeError:
                    raise HTTPException(status_code=400, detail=f"File '{safe_name}' must be valid UTF-8 CSV.")

                if not header:
                    raise HTTPException(status_code=400, detail=f"CSV '{safe_name}' has no header row.")
                header_clean = [h.strip() for h in header]
                missing_cols = [c for c in EXPECTED_FILES[safe_name] if c not in header_clean]
                if missing_cols:
                    raise HTTPException(
                        status_code=400,
                        detail=f"CSV '{safe_name}' is missing required columns: {missing_cols}",
                    )
                saved_files.append(safe_name)

            missing_files = [f for f in EXPECTED_FILES if f not in saved_files]
            if missing_files:
                raise HTTPException(
                    status_code=400,
                    detail=f"All 4 clinical CSVs are required. Missing: {missing_files}",
                )
        except Exception:
            shutil.rmtree(temp_dir, ignore_errors=True)
            raise

        job_id = f"job_{uuid.uuid4().hex[:12]}"
        with jobs_lock:
            jobs[job_id] = {
                "job_id": job_id,
                "status": "queued",
                "progress": 5,
                "stage": "Validated upload; queued for pipeline",
                "files": sorted(saved_files),
                "error": None,
                "report": None,
            }

        background_tasks.add_task(_run_import_job, job_id, temp_dir)
        return {
            "job_id": job_id,
            "status": "queued",
            "progress": 5,
            "stage": "Validated upload; queued for pipeline",
            "files": sorted(saved_files),
        }

    @app.get("/api/import/status/{job_id}")
    def import_status(job_id: str) -> dict:
        with jobs_lock:
            job = jobs.get(job_id)
            if not job:
                raise HTTPException(status_code=404, detail="Import job not found.")
            return {
                "job_id": job["job_id"],
                "status": job["status"],
                "progress": job["progress"],
                "stage": job["stage"],
                "files": job["files"],
                "error": job["error"],
            }

    @app.get("/api/import/report/{job_id}")
    def import_report(job_id: str) -> dict:
        with jobs_lock:
            job = jobs.get(job_id)
            if not job:
                raise HTTPException(status_code=404, detail="Import job not found.")
            if job["status"] == "failed":
                raise HTTPException(status_code=500, detail=str(job["error"] or "Import failed."))
            if job["status"] != "completed" or not job["report"]:
                raise HTTPException(status_code=409, detail="Import job has not completed yet.")
            return job["report"]

    return app


app = create_app()
