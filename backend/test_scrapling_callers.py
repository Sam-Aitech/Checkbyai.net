#!/usr/bin/env python3
"""
Behaviour tests for the Scrapling callers, using the real Fetcher and parser
against a local HTTP server, so a Scrapling upgrade that changes either shows up.
"""

import asyncio
import json
import subprocess
import sys
from pathlib import Path

import pytest
from scrapling.fetchers import Fetcher

import job_scraper
from test_scrapling_integration import CSV_URL, GOV_UK_LIKE_PAGE, serve_html

BACKEND = Path(__file__).resolve().parent

INDEED_PAGE = b"""<!doctype html><html><body>
<div class="job_seen_beacon">
  <h2 class="jobTitle"><span title="Warehouse Operative">Warehouse Operative</span></h2>
  <span>Acme Ltd</span>
  <div data-testid="text-location">Bristol</div>
  <a data-jk="abc" href="/viewjob?jk=abc">view</a>
</div></body></html>"""

CVLIBRARY_PAGE = b"""<!doctype html><html><body>
<div class="job-item">
  <h2><a href="/job/42">Care Assistant</a></h2>
  <span class="location">York</span>
</div></body></html>"""


def _fetcher_pointed_at(base: str):
    """The real Fetcher, with only the hard-coded job board host swapped out."""

    class LocalFetcher(Fetcher):
        @classmethod
        def get(cls, url, **kwargs):
            return Fetcher.get(base + "/", **kwargs)

    return LocalFetcher


@pytest.mark.parametrize(
    "scraper, page, expected",
    [
        (
            job_scraper.scrape_indeed,
            INDEED_PAGE,
            ("Warehouse Operative", "Bristol", "https://www.indeed.co.uk/viewjob?jk=abc"),
        ),
        (
            job_scraper.scrape_cvlibrary,
            CVLIBRARY_PAGE,
            ("Care Assistant", "York", "https://www.cv-library.co.uk/job/42"),
        ),
    ],
    ids=["indeed", "cvlibrary"],
)
def test_job_board_parses_a_page_fetched_over_http(monkeypatch, scraper, page, expected):
    with serve_html(page) as base:
        monkeypatch.setattr(job_scraper, "Fetcher", _fetcher_pointed_at(base))
        jobs = asyncio.run(scraper("Acme Ltd", "United Kingdom", "fp"))

    assert [(j.title, j.location, j.source_url) for j in jobs] == [expected]


def test_csv_finder_subprocess_prints_the_json_node_reads():
    """server/utils/sponsorListFetcher.ts runs the script and parses stdout."""
    with serve_html(GOV_UK_LIKE_PAGE) as base:
        code = (
            "import find_csv_url as f; "
            f"f.GOV_UK_PAGE = {base + '/'!r}; "
            "f.find_csv_url()"
        )
        done = subprocess.run(
            [sys.executable, "-c", code],
            cwd=BACKEND, capture_output=True, text=True, timeout=60, check=True,
        )

    assert json.loads(done.stdout.strip()) == {"url": CSV_URL}
