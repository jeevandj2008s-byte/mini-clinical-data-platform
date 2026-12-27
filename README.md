# Mini Clinical Data Platform

A reusable, privacy-preserving Python clinical data pipeline and FastAPI query service that ingests raw patient CSVs into a normalized, de-identified SQLite database and answers aggregate epidemiological queries without exposing patient-level records.

## Setup (Under 5 Minutes)

```bash
pip install -r requirements.txt
```

> **Note:** Raw datasets (`*.csv`, `coherent-clinical-data-csv/`) and generated SQLite databases (`*.db`) are excluded from the repository via `.gitignore`.

## Quick Start

### 1. Run the End-to-End Pipeline
Pass any directory containing `patients.csv`, `conditions.csv`, `medications.csv`, and `observations.csv`:

```bash
python run_pipeline.py --data-dir <path>
```

Optional flags:
- `--db-path clinical.db` (default: `clinical.db`)
- `--out-dir output` (default: `output`)
- `--shift-dates` (enables deterministic per-patient date shifting)

This runs Ingestion (`src/ingest.py`) → Normalization (`src/normalize.py`) → De-identification & Privacy Audit (`src/deidentify.py`) → Target Research Query (`src/query_research.py`), generating:
- `output/normalization_report.json` — exact row counts affected by each rule
- `output/rejection_summary.csv` — scrubbed log of every rejected/deduplicated row
- `output/research_result.json` — cohort funnel and matching patient count

### 2. Start the Aggregate-Only Query API
```bash
uvicorn src.api:app --reload
```

### 3. Run the Automated Bad-Input & Privacy Test Suite
```bash
python -m pytest tests/test_bad_inputs.py -v
```

## Example API Queries & Privacy Behavior

- **Research question count:** `GET http://127.0.0.1:8000/query/research` → `200 OK` with `patient_count` (`66` on the reference dataset)
- **Count by diagnosis (SNOMED or description):** `GET http://127.0.0.1:8000/query/diagnosis?code=44054006` → `200 OK` (`patient_count: 382`)
- **Count by lab threshold (LOINC + operator + value):** `GET http://127.0.0.1:8000/query/lab?code=4548-4&op=gt&value=5.7&units=%25` → `200 OK` (`patient_count: 1400`)
- **Count by generic drug name:** `GET http://127.0.0.1:8000/query/drug?generic_name=metformin` → `200 OK` (`patient_count: 215`)
- **Small-cell privacy suppression (`count < 10`):** `GET http://127.0.0.1:8000/query/diagnosis?code=60951000119105` → **`403 Forbidden`** (`"Privacy suppression: result count is below the minimum threshold of 10 patients."`)

## Known Limitations & Scope Exclusions

- **Known limitations:** Unit conversion uses an explicit verified mapping (`g/dL` → `g/L`, `[iU]/L` → `U/L`, `mL/min` → `mL/min/{1.73_m2}`) rather than full UCUM algebra, and minimum-count suppression (`< 10`) without differential privacy noise does not by itself prevent multi-query differencing attacks (see [REPORT.md](REPORT.md)).
- **Excluded from scope:** A frontend web UI, production authentication/rate-limiting middleware, and automated query-budget accounting were intentionally excluded to keep the platform lightweight, CLI/API-first, and easy to audit.
