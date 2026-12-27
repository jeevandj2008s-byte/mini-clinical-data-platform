# Verdant Clinical — Privacy-Preserving Clinical Data Dashboard

Complete Next.js 15 App Router frontend and proxy layer matching the frosted-glass botanical sage design system with dark/light circular reveal transitions, animated SVG charts, and strict k=10 privacy suppression rules.

## Quick Start (Standalone Mode)

Requires Node.js 18+.

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

Without any backend configured, the Next.js API routes (`/api/query/*` and `/api/report/*`) serve the built-in aggregate-only reference snapshot matching:
- Research cohort: `66`
- Diagnosis `44054006` (Type 2 Diabetes): `382`
- Drug `metformin`: `215`
- Lab `4548-4` (`gt` `5.7` `%`): `1400`
- Diagnosis `60951000119105`: HTTP `403` privacy suppression (no count, range, or bar)

## Connecting to Your Python FastAPI Backend

1. Start your FastAPI backend on port `8000`:
   ```bash
   uvicorn src.api:app --reload
   ```
2. Create `.env.local` in this folder:
   ```env
   CLINICAL_API_BASE_URL=http://127.0.0.1:8000
   ```
3. Restart `npm run dev` (or run `npm run build && npm run start`).

All Next.js routes automatically proxy read-only `GET` requests to your FastAPI service and preserve HTTP status codes (including `403` privacy suppression):
- `/api/query/research` → `/query/research`
- `/api/query/diagnosis?code=...` → `/query/diagnosis?code=...`
- `/api/query/lab?code=...&op=...&value=...&units=...` → `/query/lab?...` (encoded via `URLSearchParams`)
- `/api/query/drug?generic_name=...` → `/query/drug?generic_name=...`
- `/api/report/normalization` → `/report/normalization`
- `/api/report/rejections` → `/report/rejections`
- `/api/report/research` → `/report/research`

## Checks & Unit Tests

```bash
npx tsx --test lib/privacy.test.ts
npm run lint
npm run build
```

## Included Pages

- `/` — **Overview**: KPI tiles, rounded-track normalization rules bar chart, cohort funnel, ingestion rejections donut, privacy summary.
- `/research` — **Research**: Plain-English question, hero cohort count, stepped funnel with server-side differencing protection.
- `/explore` — **Explore**: Diagnosis, Lab, and Drug tabs, non-auto-running example chips, explicit Run button, idle/loading/success/suppressed/invalid/offline states.
- `/data-quality` — **Data quality**: Normalization rules table (labeled CSV rows, not patients) and aggregate rejection totals by file and reason.
- `/privacy` — **Privacy & limits**: De-identification steps, k=10 threshold, date shifting, known multi-query differencing limitation, and API endpoint list.
