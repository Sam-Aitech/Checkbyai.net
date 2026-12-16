#!/usr/bin/env python3
"""
Integration tests for the sidecar's Scrapling-backed features.

  * POST /api/scrape-jobs through the real FastAPI app must not short-circuit
    with "scrapling library not installed".
  * find_csv_url.get_csv_url() must discover the sponsor-register CSV link
    through the real Scrapling Fetcher, served by a local HTTP server so the
    test needs no internet access.
"""

import contextlib
import os
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

# main.py resolves TEMP_DIR per request (default "/tmp" — absent on Windows).
os.environ.setdefault("TEMP_DIR", tempfile.gettempdir())

from fastapi.testclient import TestClient

import find_csv_url
import job_scraper
from main import app

CSV_URL = (
    "https://assets.publishing.service.gov.uk/media/abc123/"
    "2026-11-21_-_Worker_and_Temporary_Worker.csv"
)

GOV_UK_LIKE_PAGE = f"""<!doctype html>
<html><body>
  <a href="/guidance">Guidance</a>
  <a href="{CSV_URL}">Register of licensed sponsors: workers (CSV)</a>
</body></html>""".encode()


@contextlib.contextmanager
def serve_html(page: bytes, *, hits: list | None = None, redirect_to: str | None = None):
    """Serve `page` for every GET on a local port; yields the base URL.

    `hits` collects each requested path; `redirect_to` answers 302 instead.
    """

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if hits is not None:
                hits.append(self.path)
            if redirect_to:
                self.send_response(302)
                self.send_header("Location", redirect_to)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            self.wfile.write(page)

        def log_message(self, *args):
            # Intentionally empty: silences BaseHTTPRequestHandler's
            # per-request stderr logging so pytest output stays clean.
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def gov_uk_stub():
    with serve_html(GOV_UK_LIKE_PAGE) as base:
        yield base + "/"


def test_scrape_jobs_endpoint_does_not_report_missing_scrapling():
    client = TestClient(app)

    res = client.post(
        "/api/scrape-jobs",
        json={"company_name": "Acme Ltd", "fingerprint": "fp-1", "boards": []},
    )

    assert res.status_code == 200
    body = res.json()
    assert body["error"] is None
    assert body["boards_failed"] == []


def test_get_csv_url_discovers_link_with_real_fetcher(monkeypatch, gov_uk_stub):
    monkeypatch.setattr(find_csv_url, "GOV_UK_PAGE", gov_uk_stub)

    assert find_csv_url.get_csv_url() == CSV_URL


# ─── Company careers board, end to end ───────────────────────────────────────

CAREERS_PAGE = b"""<!doctype html>
<html><head><title>Acme</title></head><body>
  <h2>Open roles</h2>
  <h3>Support Engineer</h3>
</body></html>"""


def test_scrape_jobs_company_board_finds_titles_in_page_body(monkeypatch):
    # Job keywords and titles sit inside <body>, as on any real careers page.
    # The stub listens on loopback, which the SSRF guard (covered below and in
    # test_ssrf_guard.py) would refuse, so open the guard for this parsing test.
    monkeypatch.setattr(job_scraper, "is_public_http_url", lambda url: True)
    with serve_html(CAREERS_PAGE) as base:
        res = TestClient(app).post(
            "/api/scrape-jobs",
            json={
                "company_name": "Acme Ltd",
                "fingerprint": "fp-1",
                "boards": ["company"],
                "website_url": base,
            },
        )

    assert res.status_code == 200
    titles = [j["title"] for j in res.json()["jobs"]]
    assert "Support Engineer" in titles


# ─── Browser phase timeout (Scrapling browser timeouts are milliseconds) ────

NO_CSV_PAGE = b"<!doctype html><html><body><p>Loading...</p></body></html>"


def _fake_stealthy_fetcher(calls: list):
    from scrapling.parser import Selector

    class FakeStealthyFetcher:
        @classmethod
        def fetch(cls, url, **kwargs):
            calls.append(kwargs)
            return Selector(GOV_UK_LIKE_PAGE.decode())

    return FakeStealthyFetcher


def test_get_csv_url_browser_phase_uses_millisecond_timeout(monkeypatch):
    import scrapling.fetchers

    calls: list = []
    monkeypatch.setattr(scrapling.fetchers, "StealthyFetcher", _fake_stealthy_fetcher(calls))
    with serve_html(NO_CSV_PAGE) as base:  # Phase 1 (real Fetcher) finds no link
        monkeypatch.setattr(find_csv_url, "GOV_UK_PAGE", base + "/")
        url = find_csv_url.get_csv_url()

    assert url == CSV_URL
    assert calls
    assert calls[0]["timeout"] >= 1000


def test_find_csv_url_cli_browser_phase_uses_millisecond_timeout(monkeypatch, capsys):
    import scrapling.fetchers

    calls: list = []
    monkeypatch.setattr(scrapling.fetchers, "StealthyFetcher", _fake_stealthy_fetcher(calls))
    with serve_html(NO_CSV_PAGE) as base:
        monkeypatch.setattr(find_csv_url, "GOV_UK_PAGE", base + "/")
        find_csv_url.find_csv_url()

    assert f'"url": "{CSV_URL}"' in capsys.readouterr().out
    assert calls
    assert calls[0]["timeout"] >= 1000


# ─── SSRF: caller-supplied website_url ───────────────────────────────────────

def _scrape_company(website_url: str):
    return TestClient(app).post(
        "/api/scrape-jobs",
        json={
            "company_name": "Acme Ltd",
            "fingerprint": "fp-1",
            "boards": ["company"],
            "website_url": website_url,
        },
    )


def test_scrape_jobs_never_requests_loopback_website_url():
    hits: list = []
    with serve_html(CAREERS_PAGE, hits=hits) as base:
        res = _scrape_company(base)

    assert res.status_code == 200
    assert res.json()["jobs"] == []
    assert hits == []  # the internal service received no request at all


def test_scrape_jobs_does_not_follow_redirect_into_private_address(monkeypatch):
    # First hop passes the guard (opened here); it then redirects to an
    # internal address, which the fetcher must refuse to follow.
    monkeypatch.setattr(job_scraper, "is_public_http_url", lambda url: True)
    internal_hits: list = []
    with serve_html(CAREERS_PAGE, hits=internal_hits) as internal:
        with serve_html(b"", redirect_to=internal + "/secret") as outer:
            res = _scrape_company(outer)

    assert res.status_code == 200
    assert res.json()["jobs"] == []
    assert internal_hits == []
