#!/usr/bin/env python3
"""Render CodeQL SARIF results as a Markdown job summary.

Usage: codeql_summary.py <sarif-dir> <language>   (Markdown goes to stdout)

Never exits non-zero because of findings or bad input: the weekly scan is an audit,
not a gate, and a summary problem must not turn the run red.
"""

import json
import sys
from collections import Counter
from pathlib import Path

ACCEPTED_FILE = Path(__file__).with_name("codeql_accepted.json")
MAX_LOCATIONS = 20
MAX_RULES = 15
SEVERITY_ORDER = ["critical", "high", "medium", "low"]


def esc(value) -> str:
    """Make untrusted text safe for a Markdown table cell or list item."""
    text = " ".join(str(value).split())
    for char, repl in (("|", "\\|"), ("<", "&lt;"), (">", "&gt;"), ("`", "'")):
        text = text.replace(char, repl)
    return text[:200]


def severity(props: dict, level: str) -> str:
    raw = (props or {}).get("security-severity")
    try:
        score = float(raw)
    except (TypeError, ValueError):
        return {"error": "high", "warning": "medium"}.get(level, "low")
    if score >= 9.0:
        return "critical"
    if score >= 7.0:
        return "high"
    if score >= 4.0:
        return "medium"
    return "low"


def location(item: dict):
    """Return (raw path or None, display text) for a result."""
    try:
        phys = item["locations"][0]["physicalLocation"]
        uri = phys["artifactLocation"]["uri"]
        line = phys.get("region", {}).get("startLine")
        return uri, (f"{esc(uri)}:{line}" if line else esc(uri))
    except (KeyError, IndexError, TypeError):
        return None, "unknown location"


def load_accepted(path: Path = ACCEPTED_FILE) -> list:
    """Reviewed false positives and accepted risks, matched on rule plus file path."""
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [e for e in entries if isinstance(e, dict) and e.get("rule") and e.get("path")]


def collect(directory: Path):
    findings, errors = [], []
    for path in sorted(directory.rglob("*.sarif")):
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            errors.append(path.name)
            continue
        for run in doc.get("runs", []):
            rules = run.get("tool", {}).get("driver", {}).get("rules", []) or []
            for item in run.get("results", []) or []:
                index = item.get("ruleIndex")
                props = rules[index].get("properties", {}) if isinstance(index, int) and 0 <= index < len(rules) else {}
                level = item.get("level", "warning")
                raw_path, where = location(item)
                findings.append(
                    {
                        "rule": item.get("ruleId", "unknown"),
                        "severity": severity(props, level),
                        "path": raw_path,
                        "where": where,
                    }
                )
    return findings, errors


def render(directory, language: str, accepted=None) -> str:
    directory = Path(directory)
    accepted = load_accepted() if accepted is None else accepted
    reasons = {(e["rule"], e["path"]): e.get("reason", "") for e in accepted}
    lines = [f"## CodeQL: {esc(language)}", ""]
    if not directory.is_dir():
        return "\n".join(lines + ["No SARIF output was produced for this language.", ""])

    findings, errors = collect(directory)
    if errors:
        lines += [f"Could not parse: {', '.join(esc(name) for name in errors)}", ""]
    if not findings and errors:
        return "\n".join(lines)

    known = [f for f in findings if (f["rule"], f["path"]) in reasons]
    findings = [f for f in findings if (f["rule"], f["path"]) not in reasons]

    total = len(findings)
    lines += [f"**{total} finding{'s' if total != 1 else ''}**", ""]
    if known:
        lines += [f"{len(known)} accepted (reviewed false positive or accepted risk):", ""]
        for key, count in Counter((f["rule"], f["path"]) for f in known).items():
            lines.append(f"- `{esc(key[0])}` in {esc(key[1])} x{count}: {esc(reasons[key])}")
        lines.append("")
    if not total:
        return "\n".join(lines)

    by_sev = Counter(f["severity"] for f in findings)
    lines += ["| Severity | Count |", "|---|---|"]
    lines += [f"| {sev} | {by_sev[sev]} |" for sev in SEVERITY_ORDER if by_sev[sev]]

    by_rule = Counter((f["rule"], f["severity"]) for f in findings)
    lines += ["", "| Rule | Severity | Count |", "|---|---|---|"]
    for (rule, sev), count in by_rule.most_common(MAX_RULES):
        lines.append(f"| `{esc(rule)}` | {sev} | {count} |")

    ranked = sorted(findings, key=lambda f: SEVERITY_ORDER.index(f["severity"]))
    lines += ["", "Locations (most severe first):", ""]
    for f in ranked[:MAX_LOCATIONS]:
        lines.append(f"- {f['where']} ({esc(f['rule'])}, {f['severity']})")
    if total > MAX_LOCATIONS:
        lines.append(f"- ... {total - MAX_LOCATIONS} more not shown, see the SARIF artifact")
    lines.append("")
    return "\n".join(lines)


def main(argv) -> int:
    if len(argv) != 3:
        print("usage: codeql_summary.py <sarif-dir> <language>", file=sys.stderr)
        return 2
    print(render(argv[1], argv[2]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
