# Mini Clinical Data Platform (Full-Stack)

A reusable, privacy-preserving clinical data pipeline (`src/`), aggregate-only FastAPI backend, and frosted-glass Next.js 15 dashboard (`frontend/`) that ingests raw patient CSVs into a normalized, de-identified SQLite database and serves aggregate epidemiological analytics without exposing patient-level records.

## Live Dashboard

- **Deployed URL:** https://verdant-clinical-app.embarko.app/
- **Overview:** Provides an interactive, aggregate-only clinical interface to explore de-identified patient counts by diagnosis (SNOMED), lab value (LOINC + threshold), and generic drug name, alongside the metformin/HbA1c epidemiological research cohort funnel. Every query enforces `< 10` patient count suppression (`HTTP 403`) with zero patient-level rows exposed.

## Setup

### 1. Backend Dependencies (Python 3)
```bash
pip install -r requirements.txt
```

### 2. Frontend Dependencies (Node.js 18+)
```bash
cd frontend
npm install
```

Create `frontend/.env.local`:
```env
CLINICAL_API_BASE_URL=http://127.0.0.1:8000
NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000
```

> **Note:** Raw datasets (`*.csv`, `coherent-clinical-data-csv/`), generated SQLite databases (`*.db`), and `.env.local` are excluded from the repository via `.gitignore`.

## Quick Start

### 1. Run the CLI Pipeline (Optional if importing via UI)
```bash
python run_pipeline.py --data-dir <path>
```

### 2. Start the FastAPI Backend (Port 8000)
```bash
uvicorn src.api:app --reload --host 127.0.0.1 --port 8000
```

### 3. Start the Next.js Clinical Dashboard (Port 3000)
```bash
cd frontend
npm run dev
```
Open **http://127.0.0.1:3000** (or `http://localhost:3000`).

## API Endpoints

- `GET /health` — Backend & database health check
- `GET /api/system/status` — Database readiness & minimum suppression threshold (`k=10`)
- `GET /query/research` — Target research cohort count (`66` on reference dataset)
- `GET /query/diagnosis?code=...&description=...` — Distinct patients by SNOMED code or description (`403` if `< 10`)
- `GET /query/lab?code=...&op=...&value=...&units=...` — Distinct patients by LOINC threshold (`403` if `< 10`, `400` on invalid unit)
- `GET /query/drug?generic_name=...` — Distinct patients by normalized generic drug (`403` if `< 10`)
- `GET /report/normalization` — Exact CSV rows affected per normalization rule
- `GET /report/rejections` — Aggregate rejection totals grouped by source file & reason
- `GET /report/research` — Cohort narrowing funnel with `k=10` & pairwise differencing suppression
- `GET /api/dashboard/summary` & `GET /api/dashboard/distribution` — Aggregate dashboard cards & top `k >= 10` distributions
- `POST /api/import/upload`, `GET /api/import/status/{job_id}`, `GET /api/import/report/{job_id}` — Validated 4-CSV upload & serialized pipeline runner

## Automated Tests

```bash
# Bad-input & privacy test suite
python -m pytest tests/test_bad_inputs.py -v

# Full backend & API integration test suite
python -m pytest tests/ -v

# Frontend privacy & suppression unit tests + production build
cd frontend
npx tsx --test lib/privacy.test.ts
npm run build
```

## Known Limitations & Scope Exclusions

- **Not production/HIPAA-certified:** Small-cell suppression (`k = 10`) alone does not prevent multi-query differencing attacks; production deployments require differential privacy noise and query-budget auditing (see [REPORT.md](REPORT.md)).
- **Scope exclusions:** Production authentication/RBAC, multi-tenant databases, and full UCUM unit algebra are excluded from this local demonstration prototype.
