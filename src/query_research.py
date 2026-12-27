"""Step 4a: Target epidemiological research question engine (reads clean_* tables only).

Usage:
    python src/query_research.py [--db-path clinical.db] [--out-dir output]
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sqlite3
import sys
from pathlib import Path
from typing import Dict

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def _age_at_date(birthdate_str: str, event_date_str: str) -> int:
    """Compute exact completed calendar years between BIRTHDATE and event_date."""
    b = dt.date.fromisoformat(birthdate_str)
    e = dt.date.fromisoformat(event_date_str)
    return (e.year - b.year) - ((e.month, e.day) < (b.month, b.day))


def compute_research_question(conn: sqlite3.Connection) -> Dict[str, object]:
    """Answer:
    'How many patients aged 18 or over when they started metformin,
     with type 2 diabetes, had at least one HbA1c above 5.7%
     after their first metformin date?'
    Reads ONLY from clean_patients, clean_conditions, clean_medications, clean_observations.
    """
    # 1. Type 2 diabetes: SNOMED 44054006 / description 'Diabetes' on any date
    t2d_patients = {
        row[0]
        for row in conn.execute(
            """
            SELECT DISTINCT "PATIENT"
            FROM clean_conditions
            WHERE "CODE" = '44054006' OR LOWER("DESCRIPTION") = 'diabetes'
            """
        )
    }

    # 2. Earliest metformin START date per T2D patient
    first_metformin: Dict[str, str] = {}
    for patient_id, min_start in conn.execute(
        """
        SELECT "PATIENT", MIN("START")
        FROM clean_medications
        WHERE LOWER("GENERIC_NAME") = 'metformin'
        GROUP BY "PATIENT"
        """
    ):
        if patient_id in t2d_patients:
            first_metformin[patient_id] = min_start

    # 3. Age >= 18 at first metformin START date
    birthdates: Dict[str, str] = dict(
        conn.execute('SELECT "Id", "BIRTHDATE" FROM clean_patients').fetchall()
    )

    eligible_adults: Dict[str, str] = {}
    for pid, m_start in first_metformin.items():
        bdate = birthdates.get(pid)
        if bdate and _age_at_date(bdate, m_start) >= 18:
            eligible_adults[pid] = m_start

    # 4. At least one HbA1c (LOINC 4548-4, '%') > 5.7 on a strictly later calendar day
    matched_patients = set()
    for pid, obs_date, val_str in conn.execute(
        """
        SELECT "PATIENT", "DATE", "VALUE"
        FROM clean_observations
        WHERE "CODE" = '4548-4' AND "UNITS" = '%'
        """
    ):
        m_start = eligible_adults.get(pid)
        if not m_start or obs_date <= m_start:
            continue
        try:
            if float(val_str) > 5.7:
                matched_patients.add(pid)
        except ValueError:
            continue

    return {
        "question": (
            "How many patients aged 18 or over when they started metformin, "
            "with type 2 diabetes, had at least one HbA1c above 5.7% "
            "after their first metformin date?"
        ),
        "cohort_breakdown": {
            "type_2_diabetes_patients": len(t2d_patients),
            "type_2_diabetes_with_metformin": len(first_metformin),
            "aged_18_plus_at_first_metformin": len(eligible_adults),
            "hba1c_above_5_7_after_first_metformin": len(matched_patients),
        },
        "matching_patient_count": len(matched_patients),
    }


def run_research_query(
    db_path: str = "clinical.db",
    out_dir: str = "output",
) -> Dict[str, object]:
    """Run the research query against clean_* tables and save output/research_result.json."""
    if not os.path.isfile(db_path):
        raise FileNotFoundError(f"SQLite database not found: {db_path}")

    os.makedirs(out_dir, exist_ok=True)
    conn = sqlite3.connect(db_path)
    try:
        res = compute_research_question(conn)
    finally:
        conn.close()

    out_path = os.path.join(out_dir, "research_result.json")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(res, fh, indent=2)

    return res


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Step 4a: Compute target research question from de-identified clean_* tables."
    )
    parser.add_argument("--db-path", default="clinical.db", help="Path to SQLite database.")
    parser.add_argument("--out-dir", default="output", help="Directory to write research_result.json.")
    args = parser.parse_args()

    res = run_research_query(db_path=args.db_path, out_dir=args.out_dir)
    print(json.dumps(res, indent=2))
    print(f"Saved research summary to {os.path.join(args.out_dir, 'research_result.json')}")


if __name__ == "__main__":
    main()
