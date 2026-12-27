"""Step 1: Chunked CSV ingestion into SQLite with structural validation & rejection logging.

Usage:
    python src/ingest.py --data-dir <path> [--db-path clinical.db] [--out-dir output]
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sqlite3
import time
from typing import Dict, List, Tuple

EXPECTED_FILES: Dict[str, List[str]] = {
    "patients.csv": [
        "Id", "BIRTHDATE", "DEATHDATE", "SSN", "DRIVERS", "PASSPORT",
        "PREFIX", "FIRST", "LAST", "SUFFIX", "MAIDEN", "MARITAL", "RACE",
        "ETHNICITY", "GENDER", "BIRTHPLACE", "ADDRESS", "CITY", "STATE",
        "COUNTY", "ZIP", "LAT", "LON", "HEALTHCARE_EXPENSES", "HEALTHCARE_COVERAGE",
    ],
    "conditions.csv": [
        "START", "STOP", "PATIENT", "ENCOUNTER", "CODE", "DESCRIPTION",
    ],
    "medications.csv": [
        "START", "STOP", "PATIENT", "PAYER", "ENCOUNTER", "CODE",
        "DESCRIPTION", "BASE_COST", "PAYER_COVERAGE", "DISPENSES",
        "TOTALCOST", "REASONCODE", "REASONDESCRIPTION",
    ],
    "observations.csv": [
        "DATE", "PATIENT", "ENCOUNTER", "CODE", "DESCRIPTION",
        "VALUE", "UNITS", "TYPE",
    ],
}

REQUIRED_STRUCTURAL_FIELDS: Dict[str, List[str]] = {
    "patients.csv": ["Id", "BIRTHDATE"],
    "conditions.csv": ["START", "PATIENT", "CODE", "DESCRIPTION"],
    "medications.csv": ["START", "PATIENT", "CODE", "DESCRIPTION"],
    "observations.csv": ["DATE", "PATIENT", "CODE", "VALUE"],
}

STAGING_TABLES: Dict[str, str] = {
    "patients.csv": "stg_patients",
    "conditions.csv": "stg_conditions",
    "medications.csv": "stg_medications",
    "observations.csv": "stg_observations",
}

CHUNK_SIZE = 25_000


def init_rejected_rows_table(conn: sqlite3.Connection) -> None:
    """Create (or reset) the rejected_rows table with the required schema."""
    conn.execute("DROP TABLE IF EXISTS rejected_rows")
    conn.execute(
        """
        CREATE TABLE rejected_rows (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_file TEXT NOT NULL,
            row_number INTEGER NOT NULL,
            raw_row_json TEXT NOT NULL,
            rejection_reason TEXT NOT NULL
        )
        """
    )


def log_rejections(
    conn: sqlite3.Connection,
    rows: List[Tuple[str, int, str, str]],
) -> None:
    """Batch-insert rejected rows into rejected_rows."""
    if not rows:
        return
    conn.executemany(
        """
        INSERT INTO rejected_rows (source_file, row_number, raw_row_json, rejection_reason)
        VALUES (?, ?, ?, ?)
        """,
        rows,
    )


def export_rejection_summary_csv(conn: sqlite3.Connection, csv_path: str) -> int:
    """Export rejected_rows to output/rejection_summary.csv."""
    os.makedirs(os.path.dirname(csv_path), exist_ok=True)
    count = 0
    with open(csv_path, "w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh)
        writer.writerow(["source_file", "row_number", "raw_row_json", "rejection_reason"])
        cursor = conn.execute(
            "SELECT source_file, row_number, raw_row_json, rejection_reason "
            "FROM rejected_rows ORDER BY id"
        )
        while True:
            batch = cursor.fetchmany(CHUNK_SIZE)
            if not batch:
                break
            writer.writerows(batch)
            count += len(batch)
    return count


def ingest_all(
    data_dir: str,
    db_path: str = "clinical.db",
    out_dir: str = "output",
    chunk_size: int = CHUNK_SIZE,
) -> Dict[str, object]:
    """Stream all 4 clinical CSV files into SQLite staging tables in chunks."""
    if not os.path.isdir(data_dir):
        raise FileNotFoundError(f"Input data directory not found: {data_dir}")

    if os.path.dirname(db_path):
        os.makedirs(os.path.dirname(db_path), exist_ok=True)
    os.makedirs(out_dir, exist_ok=True)

    conn = sqlite3.connect(db_path)
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")

    loaded_counts: Dict[str, int] = {}
    rejected_counts: Dict[str, int] = {}

    try:
        init_rejected_rows_table(conn)

        for filename, expected_cols in EXPECTED_FILES.items():
            filepath = os.path.join(data_dir, filename)
            if not os.path.isfile(filepath):
                raise FileNotFoundError(f"Required CSV file missing: {filepath}")

            table = STAGING_TABLES[filename]
            conn.execute(f"DROP TABLE IF EXISTS {table}")
            col_defs = ", ".join(f'"{c}" TEXT' for c in expected_cols)
            conn.execute(
                f"CREATE TABLE {table} (_row_number INTEGER NOT NULL, {col_defs})"
            )

            col_list = ", ".join(["_row_number"] + [f'"{c}"' for c in expected_cols])
            placeholders = ", ".join(["?"] * (len(expected_cols) + 1))
            insert_sql = f"INSERT INTO {table} ({col_list}) VALUES ({placeholders})"

            loaded = 0
            rejected = 0
            chunk: List[Tuple] = []
            rej_chunk: List[Tuple[str, int, str, str]] = []
            req_fields = REQUIRED_STRUCTURAL_FIELDS[filename]

            with open(filepath, "r", encoding="utf-8", errors="replace", newline="") as fh:
                reader = csv.reader(fh)
                try:
                    header = next(reader)
                except StopIteration:
                    raise ValueError(f"CSV file is empty: {filepath}")

                header_clean = [h.strip() for h in header]
                missing_header_cols = [c for c in expected_cols if c not in header_clean]
                if missing_header_cols:
                    raise ValueError(
                        f"{filename} missing expected columns: {missing_header_cols}"
                    )

                expected_len = len(header_clean)
                col_indices = [header_clean.index(c) for c in expected_cols]
                req_positions = [expected_cols.index(req) for req in req_fields]

                for row_num, raw_row in enumerate(reader, start=1):
                    # Check 1: Empty line
                    if not raw_row:
                        rejected += 1
                        rej_chunk.append(
                            (
                                filename,
                                row_num,
                                json.dumps(raw_row, ensure_ascii=False),
                                "empty_csv_row",
                            )
                        )
                        continue

                    # Check 2: Malformed column count
                    if len(raw_row) != expected_len:
                        rejected += 1
                        rej_chunk.append(
                            (
                                filename,
                                row_num,
                                json.dumps(raw_row, ensure_ascii=False),
                                f"malformed_column_count: expected {expected_len}, got {len(raw_row)}",
                            )
                        )
                        continue

                    extracted = tuple(raw_row[i].strip() for i in col_indices)

                    # Check 3: Missing required structural fields
                    missing_req = [
                        expected_cols[pos]
                        for pos in req_positions
                        if not extracted[pos]
                    ]
                    if missing_req:
                        rejected += 1
                        row_dict = dict(zip(expected_cols, extracted))
                        rej_chunk.append(
                            (
                                filename,
                                row_num,
                                json.dumps(row_dict, ensure_ascii=False),
                                f"missing_required_field: {', '.join(missing_req)}",
                            )
                        )
                        continue

                    chunk.append((row_num, *extracted))
                    loaded += 1

                    if len(chunk) >= chunk_size:
                        conn.executemany(insert_sql, chunk)
                        chunk.clear()
                    if len(rej_chunk) >= chunk_size:
                        log_rejections(conn, rej_chunk)
                        rej_chunk.clear()

            if chunk:
                conn.executemany(insert_sql, chunk)
            if rej_chunk:
                log_rejections(conn, rej_chunk)

            loaded_counts[table] = loaded
            rejected_counts[filename] = rejected

        conn.commit()

        summary_csv_path = os.path.join(out_dir, "rejection_summary.csv")
        exported_rej_rows = export_rejection_summary_csv(conn, summary_csv_path)

        return {
            "db_path": db_path,
            "loaded_per_table": loaded_counts,
            "rejected_per_file": rejected_counts,
            "rejection_summary_csv": summary_csv_path,
            "total_rejected_rows": exported_rej_rows,
        }
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Step 1: Ingest raw clinical CSV files into SQLite staging tables."
    )
    parser.add_argument(
        "--data-dir",
        required=True,
        help="Path to directory containing patients.csv, conditions.csv, medications.csv, observations.csv.",
    )
    parser.add_argument(
        "--db-path",
        default="clinical.db",
        help="Path to output SQLite database (default: clinical.db).",
    )
    parser.add_argument(
        "--out-dir",
        default="output",
        help="Directory to write rejection_summary.csv (default: output).",
    )
    parser.add_argument(
        "--chunk-size",
        type=int,
        default=CHUNK_SIZE,
        help=f"Batch insert chunk size (default: {CHUNK_SIZE}).",
    )
    args = parser.parse_args()

    t0 = time.perf_counter()
    res = ingest_all(
        data_dir=args.data_dir,
        db_path=args.db_path,
        out_dir=args.out_dir,
        chunk_size=args.chunk_size,
    )
    elapsed = round(time.perf_counter() - t0, 2)

    print(f"Ingestion complete in {elapsed}s -> SQLite DB: {res['db_path']}")
    print("Total rows loaded per table:")
    for table, cnt in res["loaded_per_table"].items():
        print(f"  {table}: {cnt}")
    print("Total rows rejected per file:")
    for fname, cnt in res["rejected_per_file"].items():
        print(f"  {fname}: {cnt}")
    print(f"Rejection summary CSV exported to: {res['rejection_summary_csv']} ({res['total_rejected_rows']} rows)")


if __name__ == "__main__":
    main()
