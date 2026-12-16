"""
sponsor_etl_cron.py — Standalone UK Gov Sponsor Register ETL (direct Postgres)
===============================================================================
Replaces the retired sponsor_etl.py FastAPI router which staged data in SQLite
and served it to Node.js over HTTP.

This script runs as a standalone cron job and writes directly to the PostgreSQL
`sponsor_canonical` table — the same table that Node.js reads and writes.

Architecture
------------
  1. Discover the CSV URL via find_csv_url.py (Scrapling-based scraper).
  2. Stream-download and cp1252-decode the CSV on the fly (no full-file buffer).
  3. Resolve the CSV columns (both register layouts) and generate fingerprints
     with a port of server/utils/sponsorListFetcher.ts generateFingerprint():
     "<name>|<city>|<route>", each normalised.  The key must match the
     TypeScript job exactly; see tests/fixtures/sponsor-fingerprints.json.
  4. Upsert each row into sponsor_canonical:
       - New fingerprint → INSERT with status='NEWLY_GRANTED', first_seen=today
       - Existing fingerprint → UPDATE last_seen=today, current_name, town_city,
         type_rating, route; reset consecutive_misses to 0.
  5. After processing all CSV rows, mark sponsors not seen today as missed
     (increment consecutive_misses). Sponsors reaching GRACE_PERIOD_THRESHOLD
     consecutive misses transition to status='REMOVED_REVOKED'.

Usage
-----
  python backend/sponsor_etl_cron.py

  Or via system cron (example — daily at 02:00 UTC):
    0 2 * * * /usr/bin/python3 /app/backend/sponsor_etl_cron.py >> /var/log/sponsor_etl.log 2>&1

Environment variables
---------------------
  DATABASE_URL   — PostgreSQL connection string (required)
                   e.g. postgresql://user:pass@host:5432/dbname
                   Neon: use the non-pooled URL for long-running scripts.

Dependencies
------------
  psycopg2-binary>=2.9   (add to requirements.txt / pyproject.toml)
  requests>=2.33.0       (already in requirements.txt)
  find_csv_url           (backend/find_csv_url.py — Scrapling-based URL discovery)

Notes
-----
  • This script is idempotent — safe to run multiple times on the same day.
  • The Node.js sponsorMonitorJob.ts remains the authoritative production ETL;
    this script is provided for Python-native deployment environments.
  • consecutive_misses logic mirrors sponsorStateMachine.ts (server/utils/).
    For status transitions (notifications, digest) use the Node.js job.
"""

import csv
import io
import os
import re
import sys
from datetime import date, datetime, timezone
from typing import Optional

import requests

try:
    import psycopg2
    import psycopg2.extras
except ImportError:
    sys.exit(
        "psycopg2-binary is required. Install with: pip install psycopg2-binary"
    )

try:
    from find_csv_url import get_csv_url
except ImportError:
    sys.exit(
        "find_csv_url module not found. Ensure backend/find_csv_url.py is present "
        "and Scrapling is installed."
    )


# ── Constants ──────────────────────────────────────────────────────────────────

GOV_UK_USER_AGENT = (
    "Mozilla/5.0 (compatible; CheckByAI-SponsorBot/1.0; +https://checkbyai.net)"
)
BATCH_SIZE = 500        # rows per INSERT batch
# Sponsors missing from the register for this many consecutive runs transition
# to REMOVED_REVOKED.  The TypeScript state machine (server/utils/sponsorStateMachine.ts)
# moves a sponsor to GRACE_PERIOD on the first miss and removes it on the second,
# so this must stay at 2.  backend/test_sponsor_etl_cron.py guards the value.
GRACE_PERIOD_THRESHOLD = 2

# Status given to a sponsor seen for the first time.  The TypeScript job inserts
# NEWLY_GRANTED and promotes it to ACTIVE on the next run (Phase F); this script
# does the same so both writers produce identical statuses.
NEW_SPONSOR_STATUS = "NEWLY_GRANTED"

# Safety checks run BEFORE any sponsor is marked missed.  The register has ~140k
# rows; a truncated download or a layout change would otherwise push every sponsor
# toward REMOVED_REVOKED (the 2026-05-20 incident).  Mirrors
# MIN_TRUSTWORTHY_FINGERPRINT_SET and SCHEMA_CHANGE_REJECTION_THRESHOLD in the
# TypeScript job.
MIN_TRUSTWORTHY_ROWS = 50_000
SCHEMA_CHANGE_REJECTION_THRESHOLD = 0.2


# ── Fingerprint helpers (port of server/utils/sponsorListFetcher.ts) ──────────
#
# The fingerprint is the key both writers upsert sponsor_canonical on, so these
# functions MUST return exactly what generateFingerprint() returns in
# sponsorListFetcher.ts. tests/fixtures/sponsor-fingerprints.json holds cases
# generated from the TypeScript implementation; it is asserted on both sides
# (tests/unit/sponsorFingerprintParity.test.ts and test_sponsor_etl_cron.py).
# A different algorithm here would insert a duplicate row for every sponsor and
# push every real row toward GRACE_PERIOD / REMOVED_REVOKED.

# JavaScript's `\s` and String.prototype.trim() whitespace set.
_JS_WHITESPACE = (
    " \t\n\v\f\r\u00a0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff"
    + "".join(chr(c) for c in range(0x2000, 0x200B))
)
_WS_CLASS = re.escape(_JS_WHITESPACE)
_PUNCTUATION = re.compile(rf"[^A-Za-z0-9_{_WS_CLASS}]")
_WHITESPACE_RUN = re.compile(rf"[{_WS_CLASS}]+")
_COMPANY_SUFFIXES = re.compile(
    r"\b(?:ltd|limited|plc|llp|llc|inc|incorporated|uk|co|company|corp|corporation|group|holdings)\b",
    re.ASCII,
)


def js_trim(value: str) -> str:
    """str.strip() with JavaScript's whitespace set (Python's differs slightly)."""
    return value.strip(_JS_WHITESPACE)


def normalize_name(name: str) -> str:
    """Port of normalizeName(): lower, drop punctuation and company-suffix words, collapse spaces."""
    s = js_trim(name.lower())
    s = _PUNCTUATION.sub("", s)
    s = _COMPANY_SUFFIXES.sub("", s)
    s = _WHITESPACE_RUN.sub(" ", s)
    return js_trim(s)


def generate_fingerprint(name: str, city: str, route: str) -> str:
    """Port of generateFingerprint(): "<name>|<city>|<route>", each normalised."""
    return f"{normalize_name(name)}|{normalize_name(city or '')}|{js_trim((route or '').lower())}"


# ── CSV column resolution (port of server/utils/sponsorCsvColumns.ts) ─────────
#
# The register has shipped two layouts:
#   legacy:  Organisation Name, Town/City, County, Type & Rating, Route
#   current: Sponsor Licence Number, Organisation Name, TierRating,
#            Migrant Classification, Sponsor Status
# Reading only the legacy headers would give every row an empty route under the
# current layout, and therefore a fingerprint that matches nothing in the table.
# Keys keep the TypeScript names so the shared fixture compares directly.

def resolve_sponsor_csv_columns(header: list[str]) -> dict[str, int]:
    h = [c.strip().lower() for c in header]

    def find(*predicates) -> int:
        for predicate in predicates:
            for i, c in enumerate(h):
                if predicate(c):
                    return i
        return -1

    return {
        "nameIdx": find(lambda c: "organisation" in c and "name" in c),
        "townIdx": find(lambda c: "town" in c or "city" in c),
        "countyIdx": find(lambda c: "county" in c),
        "typeIdx": find(
            lambda c: "type" in c and "rating" in c,
            lambda c: "tier" in c and "rating" in c,
        ),
        "routeIdx": find(
            lambda c: "route" in c,
            lambda c: "classification" in c,
        ),
        "statusIdx": find(lambda c: "status" in c),
        "licenceTypeIdx": find(lambda c: "licence" in c and "type" in c),
        "ratingIdx": find(lambda c: "rating" in c and "type" not in c and "tier" not in c),
        "lastUpdatedIdx": find(lambda c: "last" in c and "updated" in c),
        "licenceNumberIdx": find(lambda c: "licence" in c and "number" in c),
    }


# Row limits from server/utils/sponsorRowSchema.ts. The TypeScript job drops rows
# that break them, so this script must too or it would create rows the other
# writer never has.
MAX_ORGANISATION_NAME_LENGTH = 255
MAX_LOCATION_LENGTH = 128
MAX_TYPE_RATING_LENGTH = 128
MAX_ROUTE_LENGTH = 160


def parse_sponsor_row(row: list[str], idx: dict[str, int]) -> Optional[dict]:
    """Returns the cleaned row, or None when sponsorRowSchema.ts would reject it."""

    def cell(key: str) -> str:
        i = idx[key]
        return js_trim(row[i]) if 0 <= i < len(row) else ""

    name = cell("nameIdx")
    type_rating = cell("typeIdx")
    town_city = cell("townIdx")
    county = cell("countyIdx")
    route = cell("routeIdx")
    if not name or len(name) > MAX_ORGANISATION_NAME_LENGTH:
        return None
    if not type_rating or len(type_rating) > MAX_TYPE_RATING_LENGTH:
        return None
    if len(town_city) > MAX_LOCATION_LENGTH or len(county) > MAX_LOCATION_LENGTH:
        return None
    if len(route) > MAX_ROUTE_LENGTH:
        return None
    return {
        "company_name": name,
        "town_city": town_city,
        "type_rating": type_rating,
        "route": route,
    }


# ── CSV streaming ─────────────────────────────────────────────────────────────

def stream_csv_rows(csv_url: str, stats: dict):
    """
    Yields a dict for each valid row in the Gov.uk sponsor register CSV.
    Streams + decodes cp1252 on the fly — no full-file buffer.

    `stats` is updated in place with "total" (data rows seen) and "rejected"
    (rows dropped by parse_sponsor_row), so the caller can detect a layout change.
    """
    resp = requests.get(
        csv_url,
        stream=True,
        timeout=120,
        headers={"User-Agent": GOV_UK_USER_AGENT},
    )
    resp.raise_for_status()

    resp.raw.decode_content = True
    text_stream = io.TextIOWrapper(
        io.BufferedReader(resp.raw),
        encoding="cp1252",
        errors="replace",
        newline="",
    )

    reader = csv.reader(text_stream)
    header = next(reader, None)
    if header is None:
        raise RuntimeError("CSV appears to be empty (no header row).")

    # Strip cp1252-decoded UTF-8 BOM artefact from first header column.
    header = list(header)
    if header[0].startswith("\xef\xbb\xbf") or header[0].startswith("ï»¿"):
        header[0] = header[0][3:]

    idx = resolve_sponsor_csv_columns(header)
    if idx["nameIdx"] == -1:
        raise RuntimeError(
            f'Could not find an "Organisation Name" column. Found columns: {", ".join(header)}'
        )

    for raw in reader:
        if not raw:
            continue
        stats["total"] += 1
        parsed = parse_sponsor_row(raw, idx)
        if parsed is None:
            stats["rejected"] += 1
            continue
        yield parsed

# ── Postgres upsert ───────────────────────────────────────────────────────────

_UPSERT_SQL = """
INSERT INTO sponsor_canonical
    (fingerprint, current_name, town_city, type_rating, route,
     status, first_seen, last_seen, granted_at, consecutive_misses)
VALUES %s
ON CONFLICT (fingerprint) DO UPDATE SET
    current_name        = EXCLUDED.current_name,
    town_city           = EXCLUDED.town_city,
    type_rating         = EXCLUDED.type_rating,
    route               = EXCLUDED.route,
    last_seen           = EXCLUDED.last_seen,
    consecutive_misses  = 0,
    status              = CASE
        WHEN sponsor_canonical.status = 'REMOVED_REVOKED' THEN 'NEWLY_GRANTED'
        WHEN sponsor_canonical.status = 'GRACE_PERIOD'    THEN 'ACTIVE'
        ELSE sponsor_canonical.status
    END,
    granted_at          = CASE
        WHEN sponsor_canonical.status = 'REMOVED_REVOKED' THEN EXCLUDED.granted_at
        ELSE sponsor_canonical.granted_at
    END,
    removed_at          = CASE
        WHEN sponsor_canonical.status = 'REMOVED_REVOKED' THEN NULL
        ELSE sponsor_canonical.removed_at
    END
"""

_MARK_MISSED_SQL = """
UPDATE sponsor_canonical
SET
    consecutive_misses = consecutive_misses + 1,
    status = CASE
        WHEN consecutive_misses + 1 >= %(threshold)s THEN 'REMOVED_REVOKED'
        ELSE 'GRACE_PERIOD'
    END,
    removed_at = CASE
        WHEN consecutive_misses + 1 >= %(threshold)s THEN now()
        ELSE removed_at
    END
WHERE last_seen < %(today)s
  AND status NOT IN ('REMOVED_REVOKED')
"""

# Mirrors Phase F of the TypeScript state machine: a sponsor granted before today
# is no longer "newly" granted.
_PROMOTE_NEWLY_GRANTED_SQL = """
UPDATE sponsor_canonical
SET status = 'ACTIVE'
WHERE status = 'NEWLY_GRANTED'
  AND granted_at < %(today)s
"""


def run_etl(conn) -> dict:
    """
    Full ETL pass.  Returns a summary dict with counts.
    """
    today = date.today().isoformat()
    now_ts = datetime.now(timezone.utc)

    print(f"[SponsorETLCron] Starting ETL run for {today}")

    # ── Step 1: Discover CSV URL ──────────────────────────────────────────────
    print("[SponsorETLCron] Discovering CSV URL …")
    csv_url = get_csv_url()
    print(f"[SponsorETLCron] CSV URL: {csv_url}")

    # ── Steps 2-4: Stream CSV and upsert to Postgres ──────────────────────────
    cur = conn.cursor()
    batch: list[tuple] = []
    total_rows = 0
    upserted = 0

    stats = {"total": 0, "rejected": 0}
    for row in stream_csv_rows(csv_url, stats):
        fp = generate_fingerprint(row["company_name"], row["town_city"], row["route"])
        batch.append((
            fp,
            row["company_name"],
            row["town_city"] or None,
            row["type_rating"] or None,
            row["route"] or None,
            NEW_SPONSOR_STATUS,  # same status the TypeScript job gives new sponsors
            today,        # first_seen
            today,        # last_seen
            today,        # granted_at (best-effort: date first inserted)
            0,            # consecutive_misses
        ))
        total_rows += 1

        if len(batch) >= BATCH_SIZE:
            psycopg2.extras.execute_values(cur, _UPSERT_SQL, batch)
            upserted += len(batch)
            batch.clear()
            print(f"[SponsorETLCron]   … {total_rows} rows processed", end="\r")

    if batch:
        psycopg2.extras.execute_values(cur, _UPSERT_SQL, batch)
        upserted += len(batch)

    print(f"\n[SponsorETLCron] Upserted {upserted} rows into sponsor_canonical.")

    if total_rows == 0:
        raise RuntimeError(
            "CSV parsed but contained no valid rows "
            "(all rows had an empty Organisation Name)."
        )
    if stats["total"] and stats["rejected"] / stats["total"] > SCHEMA_CHANGE_REJECTION_THRESHOLD:
        raise RuntimeError(
            f"{stats['rejected']} of {stats['total']} CSV rows were rejected; "
            "the register layout has probably changed. Nothing was committed."
        )
    if total_rows < MIN_TRUSTWORTHY_ROWS:
        raise RuntimeError(
            f"Only {total_rows} valid rows (expected ~140,000); refusing to mark missing "
            "sponsors as removed. Nothing was committed."
        )

    # ── Step 5: Mark missing sponsors ────────────────────────────────────────
    cur.execute(
        _MARK_MISSED_SQL,
        {"threshold": GRACE_PERIOD_THRESHOLD, "today": today},
    )
    missed = cur.rowcount
    print(f"[SponsorETLCron] Marked {missed} sponsors as missed/removed.")

    cur.execute(_PROMOTE_NEWLY_GRANTED_SQL, {"today": today})
    promoted = cur.rowcount
    print(f"[SponsorETLCron] Promoted {promoted} NEWLY_GRANTED sponsors to ACTIVE.")

    conn.commit()
    cur.close()

    return {
        "date": today,
        "total_csv_rows": total_rows,
        "upserted": upserted,
        "missed_incremented": missed,
        "promoted": promoted,
    }


# ── Entry point ───────────────────────────────────────────────────────────────

def main() -> None:
    database_url: Optional[str] = os.environ.get("DATABASE_URL")
    if not database_url:
        sys.exit("[SponsorETLCron] ERROR: DATABASE_URL environment variable is not set.")

    try:
        conn = psycopg2.connect(database_url)
    except psycopg2.OperationalError as exc:
        sys.exit(f"[SponsorETLCron] ERROR: Cannot connect to Postgres: {exc}")

    try:
        summary = run_etl(conn)
        print(
            f"[SponsorETLCron] Done. "
            f"{summary['total_csv_rows']} CSV rows → "
            f"{summary['upserted']} upserted, "
            f"{summary['missed_incremented']} marked missed."
        )
    except Exception as exc:
        conn.rollback()
        print(f"[SponsorETLCron] FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
