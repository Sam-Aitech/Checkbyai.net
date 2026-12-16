#!/usr/bin/env python3
"""
Unit tests pinning the sidecar's Scrapling dependency.

`from scrapling import Fetcher, StealthyFetcher` (job_scraper.py) and
`from scrapling.fetchers import ...` (find_csv_url.py) need Scrapling's
`fetchers` extra (browserforge, msgspec, protego, ...). Plain `scrapling` in
pyproject.toml installs only the parser, so both imports raised ImportError,
job_scraper.py logged a misleading "scrapling not installed" and job scraping
plus Gov.uk sponsor-register URL discovery were silently disabled in every
environment built from uv.lock.
"""

import importlib
import sys


def test_scrapling_fetchers_are_importable():
    # An ImportError here (e.g. missing browserforge) fails the test as-is.
    from scrapling.fetchers import Fetcher, StealthyFetcher  # noqa: F401


def test_job_scraper_enables_scraping():
    import job_scraper

    assert job_scraper.SCRAPLING_AVAILABLE is True


def test_unavailable_warning_names_the_real_import_error(monkeypatch, capsys):
    # Force the import to fail on a fetchers-extra module, the way it failed
    # when the extra was missing, and reload job_scraper against fresh
    # scrapling modules. monkeypatch restores sys.modules afterwards.
    # Cached submodules (browserforge.headers) bypass a None parent entry,
    # so drop every cached scrapling/browserforge module first.
    for name in [
        m for m in sys.modules
        if m.split(".")[0] in ("scrapling", "browserforge")
    ]:
        monkeypatch.delitem(sys.modules, name)
    monkeypatch.setitem(sys.modules, "browserforge", None)
    monkeypatch.delitem(sys.modules, "job_scraper", raising=False)

    reloaded = importlib.import_module("job_scraper")

    assert reloaded.SCRAPLING_AVAILABLE is False
    assert "browserforge" in capsys.readouterr().out
