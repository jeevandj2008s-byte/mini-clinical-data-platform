"""Master reusable pipeline runner: Ingestion -> Normalization -> Privacy -> Research Question.

Usage:
    python run_pipeline.py --data-dir <path> [--db-path clinical.db] [--out-dir output] [--shift-dates]
"""

from __future__ import annotations

import argparse
import os
import time
from typing import Dict

from src.deidentify import deidentify_all
from src.ingest import ingest_all
from src.normalize import normalize_all
from src.query_research import run_research_query


def run_pipeline(
    data_dir: str,
    db_path: str = "clinical.db",
    out_dir: str = "output",
    salt: str | None = None,
    shift_dates: bool = False,
) -> Dict[str, object]:
    """Execute Steps 1-4 end-to-end with zero hardcoded paths or IDs."""
    t0 = time.perf_counter()
    resolved_salt = salt or os.environ.get("CLINICAL_DEID_SALT", "clinical-platform-deid-salt-v1")

    print(f"[1/4] Ingesting CSVs from: {data_dir}")
    ingest_res = ingest_all(data_dir=data_dir, db_path=db_path, out_dir=out_dir)
    print(f"      Loaded: {ingest_res['loaded_per_table']}")
    print(f"      Rejected: {ingest_res['rejected_per_file']}")

    print("[2/4] Normalizing data & updating rejection summary...")
    norm_res = normalize_all(db_path=db_path, out_dir=out_dir)
    for rname, rdata in norm_res["rules"].items():
        print(f"      {rname}: {rdata['total_rows_affected']} rows affected")

    print(f"[3/4] De-identifying into clean_* tables (shift_dates={shift_dates})...")
    deid_res = deidentify_all(
        db_path=db_path,
        out_dir=out_dir,
        salt=resolved_salt,
        shift_dates=shift_dates,
    )
    print(f"      Privacy audit: {deid_res['privacy_audit']['overall_status']}")
    if deid_res["privacy_audit"]["overall_status"] != "PASS":
        raise RuntimeError("Privacy audit failed!")

    print("[4/4] Computing target research question from clean_* tables...")
    research_res = run_research_query(db_path=db_path, out_dir=out_dir)
    print(f"      Cohort breakdown: {research_res['cohort_breakdown']}")
    print(f"      Matching patient count: {research_res['matching_patient_count']}")

    elapsed = round(time.perf_counter() - t0, 2)
    print(f"Pipeline finished in {elapsed}s -> DB: '{db_path}', Outputs: '{out_dir}/'")

    return {
        "ingest": ingest_res,
        "normalize": norm_res,
        "deidentify": deid_res,
        "research": research_res,
        "elapsed_seconds": elapsed,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run the Mini Clinical Data Platform pipeline (Steps 1-4)."
    )
    parser.add_argument(
        "--data-dir",
        required=True,
        help="Path to folder containing patients.csv, conditions.csv, medications.csv, observations.csv.",
    )
    parser.add_argument("--db-path", default="clinical.db", help="Output SQLite database path.")
    parser.add_argument("--out-dir", default="output", help="Output directory for reports.")
    parser.add_argument(
        "--shift-dates",
        action="store_true",
        help="Enable deterministic per-patient date shifting.",
    )
    args = parser.parse_args()

    run_pipeline(
        data_dir=args.data_dir,
        db_path=args.db_path,
        out_dir=args.out_dir,
        shift_dates=args.shift_dates,
    )


if __name__ == "__main__":
    main()
