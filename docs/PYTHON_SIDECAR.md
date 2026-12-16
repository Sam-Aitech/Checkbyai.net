# Python Sidecar (`backend/`)

FastAPI service backing Companies House enrichment, job scraping, and the
metadata-comparison fallbacks. Node treats it as optional: without
`PYTHON_BACKEND_URL`, Node falls back to Cheerio scraping and skips
enrichment.

**Audience:** Engineering / Ops
**Last updated:** 2026-09-26

## Quick reference

```sh
uv sync                              # install deps (uv.lock is truth)
uv run --with pytest pytest          # sidecar tests (from repo root)
uv run python run_backend.py         # dev server on :8000 (reload=True)
cd backend && uv run uvicorn main:app --port 8000   # production-style
uv run python backend/benchmark_verifier.py         # engine benchmark
```

- Python version is pinned by `.python-version` (3.11 — matches CI and
  deploy workflows; scipy has no 3.14 wheels).
- Tests live in `backend/test_*.py`, configured via
  `[tool.pytest.ini_options]` in `pyproject.toml` (`pythonpath = ["backend"]`
  so flat imports resolve).
- CI: the final steps of the `verify` job in `.github/workflows/ci.yml` (run on every PR).

## Endpoints Node actually calls

| Endpoint | Called by (Node) | Purpose |
|----------|------------------|---------|
| `GET /health` | `server/index.ts` startup probe, `sponsorMonitorDiagnostics.ts` | liveness |
| `GET /api/health` | `enrichmentWorker.ts` | liveness (alias) |
| `POST /api/v1/enrich/companies-house` | `companyEnricher` | CH company enrichment |
| `POST /api/scrape-jobs` | `jobScraper` | job listing scrape |

**Not** a sidecar endpoint: client `POST /api/verify` is served by Node
(`server/routes/verification.ts`). Same-origin only; the sidecar's
`/api/verify` exists for direct/internal use.

## Verification engine contract (hard constraint)

Commit `3f35d77` deliberately stripped proprietary logic:

- `backend/cos_verifier.py`, `backend/ai_engine.py` are **typed stubs**
  raising `NotImplementedError`. Do not restore the originals.
- Shipped logic = in-repo metadata comparison in `backend/main.py`:
  `extract_pdf_metadata()` (`pypdf` BSD-3-Clause, opens from in-memory bytes — never
  from a file path, see WinError 32 note in code) +
  `compare_with_trusted()` (hash match → score thresholds
  `>=0.8 Genuine / >=0.5 Edited / else Fake`).
- Sidecar authentication: set `PYTHON_SIDECAR_SECRET` in both Node and Python
  environments. All non-health endpoints require `X-Internal-Secret` (or
  `Authorization: Bearer <secret>`); production boots fail closed (`503`) if
  `PYTHON_SIDECAR_SECRET` is unset. Bind loopback (`127.0.0.1`) by default.
- `backend/test_cos_verifier.py` enforces the stub contract (legacy
  methods must stay removed); `backend/test_integration.py` covers
  health aliases, genuine/edited/fake paths, upload→verify roundtrip,
  and 422 on unreadable PDFs.

## Dependencies

- `pyproject.toml` [project].dependencies is the import graph truth;
  `backend/requirements.txt` mirrors it for humans (keep in sync).
- Rule: a dependency with **no importer** under `backend/` gets removed
  (sklearn, onnxruntime, numpy, duckdb, protobuf, camoufox were removed
  2026-09-26). Direct pins kept for transitive reasons: `lxml`
  (GHSA fix), `curl-cffi` (scrapling transport).
- Scrapling must be declared as `scrapling[fetchers]`: plain `scrapling`
  installs only the parser, so `Fetcher`/`StealthyFetcher` imports in
  `job_scraper.py` and `find_csv_url.py` fail (missing `browserforge`) and
  both features silently disable. Guarded by `backend/test_scrapling_*.py`.
  `StealthyFetcher` additionally needs a browser; plain `Fetcher` does not.
- Browsers are tied to the locked Python `playwright` version, so after any
  `uv sync` that changes it, reinstall them with the sidecar's Python before
  restarting: `.venv/bin/playwright install chromium firefox`. Chromium
  serves Scrapling's `StealthyFetcher` (job scraper, Gov.uk CSV discovery);
  Firefox serves Crawl4AI's `_stealth_fetch` in `enrichment_router.py`
  (licence history, Companies House fallback). A stale browser revision
  makes those paths fail at launch, not at install.
- `/api/scrape-jobs` takes a caller-supplied `website_url`. `ssrf_guard.is_public_http_url`
  rejects non-http(s) URLs and any host that resolves to a non-public address
  (loopback, RFC1918, link-local/metadata, CGNAT), and the fetch uses
  `follow_redirects="safe"`. Residual: DNS rebinding between the check and
  the fetch; the sidecar should also stay unreachable from the public internet.
- Scrapling browser-fetcher `timeout` values are milliseconds (default
  30,000); `Fetcher.get` timeouts are seconds.
- After any dep change: `uv lock`. Root `pyproject.toml`
  `[tool.uv.sources]` carries exactly one redirect (`huggingface-hub` → CPU
  index on Linux); the ~1100-entry Replit dump of unrelated packages was
  pruned 2026-09-26 with a byte-identical `uv.lock` (re-lock to verify
  after any edit).

## File-handling notes

- Uploads go to `os.getenv("TEMP_DIR") or tempfile.gettempdir()` and are
  deleted in `finally` — never assume `/tmp` exists (Windows).
- Unreadable/corrupt PDFs must return **422**, not 500; uploads >10MB return **413**. Tests assert this.
- Always parse PDFs from in-memory bytes (`io.BytesIO(data)`) after reading disk bytes so no OS file handle can leak when parsing fails.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Node diagnostics `checkPythonBackend` red | sidecar not running / wrong `PYTHON_BACKEND_URL` | `uv run python run_backend.py`; probe `/health` manually |
| `ModuleNotFoundError: cos_verifier` | launched as `backend.main` package | use `run_backend.py` (sets `app_dir="backend"`) or run from `backend/` |
| `scipy` build failure on sync | Python 3.14 interpreter | use `.python-version` (3.11): `uv sync --python 3.11` |
| WinError 32 on verify | file handle held during `os.remove` | open PDFs from memory (see above) |
