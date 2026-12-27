# mini-clinical-data-platform
Mini Clinical Data Platform is a reusable Python, SQLite, and FastAPI pipeline that ingests, normalizes, and de-identifies synthetic patient CSVs. It logs rejected rows, replaces PII with stable pseudonyms, and serves an aggregate-only Query API that suppresses counts under 10 while answering type 2 diabetes cohort questions.
