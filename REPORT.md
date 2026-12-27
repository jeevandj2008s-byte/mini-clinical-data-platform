# Design Report — Mini Clinical Data Platform

## 1. System Design, Known Limits & Scope Exclusions
The platform is a modular, CLI-first Python 3 pipeline backed by SQLite and exposed via a privacy-preserving FastAPI service:

1. **Ingestion (`src/ingest.py`):** Streams `patients.csv` (3,539 rows), `conditions.csv` (35,874), `medications.csv` (371,210), and `observations.csv` (1,480,409) in 25,000-row chunks into SQLite staging tables (`stg_*`), logging malformed or incomplete rows to `rejected_rows` and `output/rejection_summary.csv`.
2. **Normalization (`src/normalize.py`):** Applies 5 cleaning rules into `norm_*` tables using chunked reads and 16-byte `blake2b` deduplication digests, writing exact affected counts to `output/normalization_report.json`.
3. **De-identification (`src/deidentify.py`):** Replaces `Id`/`PATIENT`, `ENCOUNTER`, and `PAYER` with deterministic HMAC-SHA256 pseudonyms (`PAT_...`, `ENC_...`, `PAY_...`) in `clean_*` tables, strips all direct PII columns (`SSN`, `DRIVERS`, `PASSPORT`, names, addresses, `ZIP`, `LAT`, `LON`, `BIRTHPLACE`), scrubs raw UUIDs/PII from `rejected_rows`, drops `stg_*`/`norm_*`, and runs an automated 5-point privacy audit (`PASS`). Supports optional `--shift-dates` deterministic per-patient date shifting.
4. **Target Research Query & Aggregate API (`src/query_research.py`, `src/api.py`):** Reads `clean_*` tables only. On the reference dataset, **66 patients** had Type 2 Diabetes (`44054006`), were aged ≥ 18 at first `metformin` start (`215` of `382` T2D patients), and had ≥ 1 HbA1c (`4548-4`, `%`) > `5.7` on a strictly later calendar day. `src/api.py` enforces `< 10` patient count suppression (`HTTP 403`).

**Known Limits & What Was Left Out (and Why):**
- **Frontend UI:** Excluded per CLI/API-first priority so core data integrity and privacy controls could be thoroughly verified first.
- **Static Unit Conversions:** Only verified dataset unit pairs (`g/dL` → `g/L`, `[iU]/L` → `U/L`, `mL/min` → `mL/min/{1.73_m2}`) are converted; arbitrary UCUM algebra is omitted to prevent silent clinical unit errors.
- **Exact-Row Deduplication:** Deduplicates identical normalized records rather than fuzzy clinical near-duplicates across separate encounters.
- **Production Auth / Rate Limiting:** Omitted for local evaluation simplicity (see Section 3 for production multi-query protections).

## 2. Normalization Rules & Exact Affected Row Counts
Verified against `output/normalization_report.json` on the full dataset (`norm_patients`: 3,539; `norm_conditions`: 35,874; `norm_medications`: 371,210; `norm_observations`: 1,479,120; `total_rejected_rows`: 1,289):

| Rule | Description | Exact Rows Affected |
|---|---|---:|
| **Rule 1 — Single Date Format** | Standardize all dates/timestamps to `YYYY-MM-DD` (preserving calendar dates); reject invalid/impossible dates | **1,851,619** (`1,851,619` reformatted, `0` rejected) |
| **Rule 2 — Generic Drug Names** | Standardize medication descriptions to generic names (e.g., metformin variants → `metformin`) | **371,210** |
| **Rule 3 — Single Unit Per Lab** | Standardize to one unit per LOINC test (`4548-4` HbA1c → `%`); reject incompatible/non-numeric units or values | **14,680** (`14,680` standardized, `0` rejected) |
| **Rule 4 — Duplicates & Blanks** | Remove duplicate rows and reject rows missing required non-blank fields | **1,289** (`1,289` duplicates removed, `0` blank rejected) |
| **Rule 5 — Referential Integrity** | Reject orphan condition/medication/observation rows missing a valid patient `Id` | **0** |

## 3. Preventing Multi-Query Re-identification (Differencing Attacks)
Enforcing a single-query minimum count (`>= 10`) blocks direct small-cell disclosure, but an adversary can still combine overlapping queries to isolate an individual (**differencing attack**)—for example, querying `"Diabetes"` (`382`) and `"Diabetes without attribute X"` (`381`), or sliding numeric thresholds (`HbA1c > 5.70` vs `HbA1c > 5.71`), to deduce a single patient's value by subtraction. To prevent multi-query re-identification in production:
1. **Differential Privacy Noise:** Inject calibrated Laplace/Gaussian noise into aggregate counts and track a per-analyst privacy budget ($\varepsilon$) so subtracting overlapping queries cannot reveal exact `1`-patient differences.
2. **Coarsened Query Parameters:** Restrict lab cutoffs and age filters to fixed clinical buckets (e.g., `5.7%`, `6.5%`, `7.0%`; 5- or 10-year age bands) rather than arbitrary decimal thresholds.
3. **Query Auditing & Rate Limiting:** Log query history per caller, block rapid sequential range-probing, and suppress queries whose cohort overlap with recent queries falls below a safe threshold.

## 4. AI Engineering Log
- **What AI was used for:** Profiling the 4 raw CSVs (~1.89M rows) for unit/duplicate quirks, building the chunked ETL modules (`src/ingest.py`, `src/normalize.py`, `src/deidentify.py`), implementing the research query and FastAPI endpoints (`src/query_research.py`, `src/api.py`, `run_pipeline.py`), and creating the synthetic bad-input test suite (`tests/test_bad_inputs.py`).
- **What AI got wrong during the build:**
  - Initially created an unrequested prototype layout (`pipeline/` and root `api.py`/`query_research.py`) before aligning with the step-by-step `src/` architecture.
  - Initially left raw UUIDs inside `rejected_rows` / `rejection_summary.csv` until the Step 3 privacy audit explicitly flagged output-file leakage.
  - Initially checked numeric float parsing only during unit conversion in `normalize.py` instead of all `TYPE='numeric'` observations, and hit PowerShell quote-escaping errors on inline SQL checks.
  - Initially ran `git status` against a stray parent-directory repository rather than initializing a repo inside the project directory.
- **What we changed or rejected:** Refactored cleanly into `src/`, deleted all superseded prototype files (`pipeline/`, `outputs/`, root `api.py`/`query_research.py`), added low-memory `blake2b` deduplication, scrubbed all raw IDs from `rejected_rows` and `rejection_summary.csv`, added `--shift-dates` parity verification, initialized a clean local `.git`, and verified all bad-input/privacy tests pass.
