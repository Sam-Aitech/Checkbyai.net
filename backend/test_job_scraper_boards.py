#!/usr/bin/env python3
"""
Unit tests for the job-board scrapers in job_scraper.py.

The fetchers are replaced with fakes that return *real* Scrapling Selector
objects, so the parsing behaviour under test is Scrapling's own:

  * Scrapling's StealthyFetcher exposes the classmethod `fetch(url, **kw)`,
    not `get`, and its timeout is in milliseconds. LinkedIn and Google used
    `StealthyFetcher().get(timeout=20)`, which raised AttributeError and was
    swallowed, so both boards silently returned nothing.
  * `Selector.text` is the root element's own text (empty for a normal HTML
    document). Indeed's company check used `page.text`, so every card was
    discarded.

test_real_stealthy_fetcher_api_matches_fakes pins the fakes to the real API.
"""

import asyncio
import inspect

from scrapling.parser import Selector

import job_scraper

LINKEDIN_HTML = """<!doctype html><html><body>
<ul>
  <li class="base-card">
    <a class="base-card__full-link" href="https://uk.linkedin.com/jobs/view/1"></a>
    <h3 class="base-search-card__title">Support Engineer</h3>
    <span class="job-search-card__location">London</span>
  </li>
</ul>
</body></html>"""

GOOGLE_HTML = """<!doctype html><html><head>
<script type="application/ld+json">
{"@type": "JobPosting", "title": "Data Analyst",
 "jobLocation": {"address": {"addressLocality": "Leeds"}},
 "url": "https://acme.example/jobs/2"}
</script>
</head><body><p>Results</p></body></html>"""

INDEED_HTML = """<!doctype html><html><body>
<div class="job_seen_beacon">
  <h2 class="jobTitle"><span title="Warehouse Operative">Warehouse Operative</span></h2>
  <span data-testid="company-name">Acme Ltd</span>
  <div data-testid="text-location">Bristol</div>
  <a data-jk="abc" href="/viewjob?jk=abc"></a>
</div>
</body></html>"""


def fake_stealthy_fetcher(html: str):
    """Mirrors the real API: only a classmethod `fetch(url, **kwargs)`.
    Calls are recorded on `.calls`."""

    class FakeStealthyFetcher:
        calls: list = []

        @classmethod
        def fetch(cls, url, **kwargs):
            cls.calls.append({"url": url, **kwargs})
            return Selector(html)

    return FakeStealthyFetcher


def fake_fetcher(html: str):
    """`get` as a classmethod serves both `Fetcher.get` and `Fetcher().get`."""

    class FakeFetcher:
        @classmethod
        def get(cls, url, **kwargs):
            return Selector(html)

    return FakeFetcher


def test_real_stealthy_fetcher_api_matches_fakes():
    from scrapling.fetchers import StealthyFetcher

    assert isinstance(inspect.getattr_static(StealthyFetcher, "fetch"), classmethod)
    assert not hasattr(StealthyFetcher, "get")


def test_linkedin_returns_cards_via_stealthy_fetch(monkeypatch):
    fake = fake_stealthy_fetcher(LINKEDIN_HTML)
    monkeypatch.setattr(job_scraper, "StealthyFetcher", fake)

    jobs = asyncio.run(job_scraper.scrape_linkedin("Acme Ltd", "United Kingdom", "fp"))

    assert [(j.title, j.location) for j in jobs] == [("Support Engineer", "London")]


def test_linkedin_timeout_is_in_milliseconds(monkeypatch):
    fake = fake_stealthy_fetcher(LINKEDIN_HTML)
    monkeypatch.setattr(job_scraper, "StealthyFetcher", fake)

    asyncio.run(job_scraper.scrape_linkedin("Acme Ltd", "United Kingdom", "fp"))

    assert fake.calls
    assert fake.calls[0]["timeout"] >= 1000


def test_google_returns_json_ld_jobs_via_stealthy_fetch(monkeypatch):
    fake = fake_stealthy_fetcher(GOOGLE_HTML)
    monkeypatch.setattr(job_scraper, "StealthyFetcher", fake)

    jobs = asyncio.run(job_scraper.scrape_google_jobs("Acme Ltd", "United Kingdom", "fp"))

    assert [(j.title, j.location) for j in jobs] == [("Data Analyst", "Leeds")]
    assert fake.calls[0]["timeout"] >= 1000


def test_indeed_keeps_cards_when_company_appears_in_body(monkeypatch):
    monkeypatch.setattr(job_scraper, "Fetcher", fake_fetcher(INDEED_HTML))

    jobs = asyncio.run(job_scraper.scrape_indeed("Acme Ltd", "United Kingdom", "fp"))

    assert [(j.title, j.location) for j in jobs] == [("Warehouse Operative", "Bristol")]


def test_indeed_drops_cards_when_company_is_absent(monkeypatch):
    other = INDEED_HTML.replace("Acme Ltd", "Globex Corp")
    monkeypatch.setattr(job_scraper, "Fetcher", fake_fetcher(other))

    jobs = asyncio.run(job_scraper.scrape_indeed("Acme Ltd", "United Kingdom", "fp"))

    assert jobs == []
