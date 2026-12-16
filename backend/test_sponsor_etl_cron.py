#!/usr/bin/env python3
"""
Contract tests pinning backend/sponsor_etl_cron.py to the TypeScript sponsor
state machine (server/utils/sponsorStateMachine.ts).

Both writers update sponsor_canonical.status, so they must agree:

  * a sponsor seen for the first time is NEWLY_GRANTED (promoted to ACTIVE on
    the next run), not ACTIVE;
  * a sponsor is removed on its SECOND consecutive miss (GRACE_PERIOD on the
    first);
  * a REMOVED_REVOKED sponsor that reappears becomes NEWLY_GRANTED again and a
    GRACE_PERIOD sponsor that reappears becomes ACTIVE.

These tests only inspect constants and SQL text, so they need no database.
"""

import pytest

try:
    import sponsor_etl_cron as etl
except (ImportError, SystemExit) as exc:  # psycopg2 / scrapling not installed
    pytest.skip(f"sponsor_etl_cron dependencies unavailable: {exc}", allow_module_level=True)


def test_removal_threshold_matches_typescript_second_miss():
    assert etl.GRACE_PERIOD_THRESHOLD == 2


def test_new_sponsors_start_as_newly_granted():
    assert etl.NEW_SPONSOR_STATUS == "NEWLY_GRANTED"


def test_upsert_status_transitions_match_typescript():
    sql = etl._UPSERT_SQL
    assert "WHEN sponsor_canonical.status = 'REMOVED_REVOKED' THEN 'NEWLY_GRANTED'" in sql
    assert "WHEN sponsor_canonical.status = 'GRACE_PERIOD'    THEN 'ACTIVE'" in sql


def test_reactivation_resets_grant_date_and_clears_removal_timestamp():
    sql = etl._UPSERT_SQL
    assert "granted_at" in sql and "removed_at" in sql
    assert "THEN NULL" in sql


def test_first_miss_is_grace_period_and_threshold_miss_is_removal():
    sql = etl._MARK_MISSED_SQL
    assert "consecutive_misses + 1 >= %(threshold)s THEN 'REMOVED_REVOKED'" in sql
    assert "ELSE 'GRACE_PERIOD'" in sql
    assert "removed_at" in sql, "removal must stamp removed_at like the TypeScript job"


def test_already_removed_sponsors_are_never_touched_by_the_miss_pass():
    assert "status NOT IN ('REMOVED_REVOKED')" in etl._MARK_MISSED_SQL


def test_newly_granted_sponsors_are_promoted_the_next_day():
    sql = etl._PROMOTE_NEWLY_GRANTED_SQL
    assert "SET status = 'ACTIVE'" in sql
    assert "status = 'NEWLY_GRANTED'" in sql
    assert "granted_at < %(today)s" in sql

# ── Fingerprint / column parity with the TypeScript implementation ────────────

import json
from pathlib import Path

_FIXTURE = json.loads(
    (Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "sponsor-fingerprints.json")
    .read_text(encoding="utf-8")
)


@pytest.mark.parametrize("case", _FIXTURE["fingerprints"], ids=lambda c: c["description"])
def test_fingerprint_matches_typescript(case):
    got = etl.generate_fingerprint(case["name"], case["city"], case["route"])
    assert got == case["fingerprint"]


@pytest.mark.parametrize("case", _FIXTURE["columns"], ids=lambda c: " | ".join(c["header"]))
def test_column_resolution_matches_typescript(case):
    assert etl.resolve_sponsor_csv_columns(case["header"]) == case["expected"]


def test_fingerprint_is_not_the_old_name_only_hash():
    # The original script keyed rows on sha256(name)[:16]; none of the production
    # rows use that key, so it must never come back.
    fp = etl.generate_fingerprint("Google LLC", "London", "Skilled Worker")
    assert "|" in fp and len(fp) != 16


# ── Row validation mirrors sponsorRowSchema.ts ────────────────────────────────

LEGACY = ["Organisation Name", "Town/City", "County", "Type & Rating", "Route"]
CURRENT = ["Sponsor Licence Number", "Organisation Name", "TierRating", "Migrant Classification", "Sponsor Status"]


def test_current_layout_takes_route_from_migrant_classification():
    idx = etl.resolve_sponsor_csv_columns(CURRENT)
    row = etl.parse_sponsor_row(["123", " Acme Ltd ", "A (Premium)", "Skilled Worker", "Active"], idx)
    assert row == {
        "company_name": "Acme Ltd",
        "town_city": "",
        "type_rating": "A (Premium)",
        "route": "Skilled Worker",
    }


def test_legacy_layout_still_parses():
    idx = etl.resolve_sponsor_csv_columns(LEGACY)
    row = etl.parse_sponsor_row(["Acme Ltd", "Leeds", "West Yorkshire", "Worker (A rating)", "Skilled Worker"], idx)
    assert row["town_city"] == "Leeds" and row["route"] == "Skilled Worker"


@pytest.mark.parametrize(
    "cells",
    [
        ["", "Leeds", "", "Worker (A rating)", "Skilled Worker"],            # empty name
        ["Acme", "Leeds", "", "", "Skilled Worker"],                         # typeRating is required
        ["x" * 256, "Leeds", "", "Worker (A rating)", "Skilled Worker"],     # name too long
        ["Acme", "t" * 129, "", "Worker (A rating)", "Skilled Worker"],      # town too long
        ["Acme", "Leeds", "", "Worker (A rating)", "r" * 161],               # route too long
    ],
)
def test_rows_the_typescript_job_rejects_are_skipped(cells):
    assert etl.parse_sponsor_row(cells, etl.resolve_sponsor_csv_columns(LEGACY)) is None


def test_short_rows_do_not_crash():
    idx = etl.resolve_sponsor_csv_columns(LEGACY)
    assert etl.parse_sponsor_row(["Acme"], idx) is None  # no typeRating column present


# ── Safety checks run before anything is marked missed ────────────────────────

class _FakeCursor:
    def __init__(self):
        self.executed = []
        self.rowcount = 0

    def execute(self, sql, params=None):
        self.executed.append(sql)

    def close(self):
        pass


class _FakeConn:
    def __init__(self):
        self.cur = _FakeCursor()
        self.committed = False

    def cursor(self):
        return self.cur

    def commit(self):
        self.committed = True


def _run_with_rows(monkeypatch, rows, rejected=0):
    def fake_stream(_url, stats):
        stats["total"] = len(rows) + rejected
        stats["rejected"] = rejected
        yield from rows

    monkeypatch.setattr(etl, "get_csv_url", lambda: "http://example.invalid/register.csv")
    monkeypatch.setattr(etl, "stream_csv_rows", fake_stream)
    monkeypatch.setattr(etl.psycopg2.extras, "execute_values", lambda *a, **k: None)
    conn = _FakeConn()
    return conn, lambda: etl.run_etl(conn)


def _row(i):
    return {"company_name": f"Company {i}", "town_city": "London", "type_rating": "A", "route": "Skilled Worker"}


def test_truncated_register_is_refused_before_marking_anyone_missed(monkeypatch):
    conn, run = _run_with_rows(monkeypatch, [_row(i) for i in range(100)])
    with pytest.raises(RuntimeError, match="refusing to mark missing"):
        run()
    assert not conn.committed
    assert not any("consecutive_misses + 1" in sql for sql in conn.cur.executed)


def test_layout_change_with_mass_rejection_is_refused(monkeypatch):
    rows = [_row(i) for i in range(etl.MIN_TRUSTWORTHY_ROWS)]
    conn, run = _run_with_rows(monkeypatch, rows, rejected=len(rows))  # 50% rejected
    with pytest.raises(RuntimeError, match="rejected"):
        run()
    assert not conn.committed
    assert not any("consecutive_misses + 1" in sql for sql in conn.cur.executed)


def test_a_full_register_marks_missed_promotes_and_commits(monkeypatch):
    rows = [_row(i) for i in range(etl.MIN_TRUSTWORTHY_ROWS)]
    conn, run = _run_with_rows(monkeypatch, rows)
    summary = run()
    assert conn.committed
    assert summary["upserted"] == etl.MIN_TRUSTWORTHY_ROWS
    assert any("consecutive_misses + 1" in sql for sql in conn.cur.executed)
    assert any("SET status = 'ACTIVE'" in sql for sql in conn.cur.executed)
