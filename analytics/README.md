# FastAPI analytics

This bounded service computes deterministic, non-clinical operational aggregates from caller-supplied synthetic data: provider utilization, wait times, lab turnaround, and population summaries. It does not own patient data and must not be used to produce diagnoses or treatment recommendations.

Run locally with `python -m uvicorn app.main:app --app-dir analytics --reload --port 8000`. Interactive OpenAPI docs are available at `/docs`. Run `python -m pytest analytics/tests` and `ruff check analytics`.

Request samples and exact schemas are published in the generated `/openapi.json`; invalid, oversized, or inconsistent input is rejected with a validation response.

Run `python analytics/benchmark.py` from the repository root for a reproducible 10,000-record correctness/performance sample. The benchmark reports the measured duration on the local machine and makes no fixed latency claim.
