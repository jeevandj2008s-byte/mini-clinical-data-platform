# Mini Clinical Data Platform — Design & Engineering Report

## 1. System Design & Architecture
A reusable, CLI-first Python 3 pipeline backed by SQLite and an aggregate-only FastAPI service (`python run_pipeline.py --data-dir <path>`):
- **Ingestion (`src/ingest.py`):** Streams `patients.csv` (3,539 rows), `conditions.csv` (35,874), `medications.csv` (371,210), and `observations.csv` (1,480,409) in 25,000-row chunks into SQLite staging tables (`stg_*`). Malformed rows or missing structural fields are logged to `rejected_rows` and exported to `output/rejection_summary.csv` (never silently dropped).
- **Normalization (`src/normalize.py`):** Processes staging tables in 25,000-row chunks with 16-byte `blake2b` deduplication digests into `norm_*` tables and writes exact counts to `output/normalization_report.json`.
- **De-identification (`src/deidentify.py`):** Replaces identifiers with deterministic HMAC-SHA256 pseudonyms (`PAT_...`, `ENC_...`, `PAY_...`) in `clean_*` tables, strips direct PII, scrubs `rejected_rows`, drops `stg_*`/`norm_*`, and runs a 5-point privacy audit (`PASS`).
- **Research Query & API (`src/query_research.py`, `src/api.py`):** Reads `clean_*` tables only. Answers the target cohort query (**66** matching patients out of 382 T2D, 215 on metformin, 215 aged ≥ 18) and serves aggregate counts via FastAPI.

## 2. Normalization Rules & Exact Affected Row Counts
Verified from `output/normalization_report.json` on the full dataset (`1,479,120` clean observations; `1,289` total rejected rows):

| Rule | Clinical Cleaning Logic | Exact Rows Affected |
|---|---|---:|
| **1. Date Standardization** | Convert all dates/timestamps to `YYYY-MM-DD` (preserving calendar dates); reject invalid/impossible dates | **1,851,619** (`1,851,619` reformatted, `0` rejected) |
| **2. Generic Drug Names** | Normalize medication descriptions to lowercase generic names (all metformin variants → `metformin`) | **371,210** |
| **3. Single Unit Per Lab Test** | Enforce one canonical unit per LOINC code (`4548-4` HbA1c → `%`, `g/dL` → `g/L` × 10, `[iU]/L` → `U/L`); reject invalid units/values | **14,680** (`14,680` standardized, `0` rejected) |
| **4. Duplicates & Blank Fields** | Deduplicate repeated rows and reject records missing required non-blank keys/dates/values | **1,289** (`1,289` duplicates removed, `0` blank rejected) |
| **5. Referential Integrity** | Verify every `PATIENT` in conditions, medications, and observations exists in `patients.csv` `Id` | **0** (`0` orphan rows) |

## 3. Privacy Controls, Limits & Scope Exclusions
- **Zero-PII Enforcement:** Direct identifiers (`SSN`, `DRIVERS`, `PASSPORT`, names, addresses, `ZIP`, `LAT`, `LON`, `BIRTHPLACE`) are stripped from `clean_patients`; `src/api.py` never returns row-level data or pseudonyms and refuses any query returning `< 10` patients with **HTTP 403**.
- **Scope Exclusions:** Excluded Docker/microservice orchestration, production multi-tenant RBAC, and default date shifting (`--shift-dates` remains an optional CLI flag) to prioritize single-node SQLite correctness and zero-PII guarantees. Static unit conversion covers verified dataset units rather than full UCUM algebra.
- **Multi-Query Re-identification Defense:** A `< 10` threshold on single queries does not block **differencing attacks**, where an attacker runs two overlapping queries (e.g., `Diabetes` = 382 vs. `Diabetes` excluding one rare trait = 381, or sliding `HbA1c > 5.70` vs. `> 5.71`) to isolate one person by subtraction. To prevent this in production: (1) add calibrated differential-privacy noise (Laplace/Gaussian) with a per-user privacy budget ($\varepsilon$) so differences of `1` cannot be recovered; (2) restrict continuous lab/age parameters to coarse clinical buckets (e.g., `5.7%`, `6.5%`, `7.0%`); and (3) audit/rate-limit query sequences per caller, blocking queries with high cohort overlap against prior queries.

## 4. AI Engineering Log
- **What AI Was Used For:** Profiling the ~1.89M-row CSV dataset for unit/duplicate anomalies, structuring the modular `src/` pipeline (`ingest.py`, `normalize.py`, `deidentify.py`, `query_research.py`, `api.py`), integrating the Next.js dashboard (`frontend/`), and generating the automated test suites (`tests/test_bad_inputs.py`, `tests/test_api_integration.py`).
- **What AI Got Wrong:** Initially created duplicate prototype files outside `src/` (`pipeline/`, root `api.py`/`query_research.py`), missed scrubbing raw UUIDs from `rejected_rows` / `rejection_summary.csv` until Step 3 audit checks flagged them, initially validated numeric values only during unit conversion instead of all `TYPE='numeric'` rows, and hit PowerShell quote-escaping and parent-`.git` repository errors.
- **What Was Changed or Rejected:** Rejected heavier monorepo/Docker setups in favor of Python + SQLite + FastAPI, deleted all superseded prototype files, added 25k-row chunking with `blake2b` deduplication, enforced full `rejected_rows` PII scrubbing plus a 5-point automated privacy audit, and verified all backend and frontend tests pass.

## 5. Optional Bonus: Custom Feature (Interactive Clinical Dashboard)
- **What It Does:** Provides a clean, web-based interface ([https://verdant-clinical-app.embarko.app/](https://verdant-clinical-app.embarko.app/)) built in Next.js (`frontend/`) on top of our aggregate-only Query API so researchers can view de-identified cohort metrics, normalization rules, and rejection totals, and interactively test diagnosis, lab, and drug queries without using the CLI.
- **Where the Idea Came From:** Designed to make aggregate cohort exploration, pairwise funnel differencing protection, and `< 10` HTTP `403` privacy-refusal behavior immediately intuitive for non-technical clinical researchers and demo reviewers, while keeping individual patient records completely hidden.
