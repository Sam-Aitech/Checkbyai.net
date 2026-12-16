"""Unit tests for .github/scripts/codeql_summary.py (weekly CodeQL run summary)."""

import importlib.util
import json
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / ".github" / "scripts" / "codeql_summary.py"


def load():
    spec = importlib.util.spec_from_file_location("codeql_summary", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sarif(results, rules=None):
    return {
        "runs": [
            {
                "tool": {"driver": {"rules": rules or []}},
                "results": results,
            }
        ]
    }


def result(rule_id, level="warning", uri="server/a.ts", line=10, text="msg", rule_index=None):
    item = {
        "ruleId": rule_id,
        "level": level,
        "message": {"text": text},
        "locations": [
            {"physicalLocation": {"artifactLocation": {"uri": uri}, "region": {"startLine": line}}}
        ],
    }
    if rule_index is not None:
        item["ruleIndex"] = rule_index
    return item


def write(tmp_path, name, doc):
    path = tmp_path / name
    path.write_text(json.dumps(doc), encoding="utf-8")
    return path


def test_no_findings_reports_zero(tmp_path):
    mod = load()
    write(tmp_path, "javascript.sarif", sarif([]))
    out = mod.render(tmp_path, "javascript-typescript")
    assert "## CodeQL: javascript-typescript" in out
    assert "0 findings" in out


def test_missing_directory_is_reported_not_raised(tmp_path):
    mod = load()
    out = mod.render(tmp_path / "does-not-exist", "python")
    assert "No SARIF" in out


def test_counts_by_severity_and_top_rules(tmp_path):
    mod = load()
    rules = [
        {"id": "js/sql-injection", "properties": {"security-severity": "8.8"}},
        {"id": "js/unused-local", "properties": {}},
    ]
    results = [
        result("js/sql-injection", rule_index=0, uri="server/x.ts", line=5),
        result("js/sql-injection", rule_index=0, uri="server/y.ts", line=9),
        result("js/unused-local", level="note", rule_index=1),
    ]
    write(tmp_path, "a.sarif", sarif(results, rules))
    out = mod.render(tmp_path, "javascript-typescript")
    assert "3 findings" in out
    assert "high" in out.lower()
    assert "`js/sql-injection`" in out
    # most frequent rule is listed before the rarer one
    assert out.index("js/sql-injection") < out.index("js/unused-local")
    assert "server/x.ts:5" in out


def test_severity_bands_from_security_severity():
    mod = load()
    assert mod.severity({"security-severity": "9.5"}, "error") == "critical"
    assert mod.severity({"security-severity": "7.0"}, "error") == "high"
    assert mod.severity({"security-severity": "5.0"}, "warning") == "medium"
    assert mod.severity({"security-severity": "2.0"}, "note") == "low"
    assert mod.severity({}, "error") == "high"
    assert mod.severity({}, "warning") == "medium"
    assert mod.severity({}, "note") == "low"


def test_location_list_is_capped(tmp_path):
    mod = load()
    results = [result("r/x", uri=f"f{i}.ts", line=i + 1) for i in range(60)]
    write(tmp_path, "a.sarif", sarif(results))
    out = mod.render(tmp_path, "python")
    assert "60 findings" in out
    assert out.count("f0.ts:1") == 1
    assert "f59.ts:60" not in out
    assert "more not shown" in out


def test_markdown_special_characters_are_escaped(tmp_path):
    mod = load()
    results = [result("r/x", text="a | b\n<script>", uri="a|b.ts")]
    write(tmp_path, "a.sarif", sarif(results))
    out = mod.render(tmp_path, "python")
    assert "<script>" not in out
    assert "a|b.ts" not in out


def test_malformed_sarif_does_not_crash(tmp_path):
    mod = load()
    (tmp_path / "bad.sarif").write_text("{not json", encoding="utf-8")
    out = mod.render(tmp_path, "python")
    assert "Could not parse" in out


def run_cli(*args):
    import subprocess
    import sys

    return subprocess.run(
        [sys.executable, "-I", str(SCRIPT), *args], capture_output=True, text=True, check=False
    )


def test_cli_prints_markdown_and_exits_zero_with_findings(tmp_path):
    write(tmp_path, "a.sarif", sarif([result("r/x")]))
    proc = run_cli(str(tmp_path), "python")
    assert proc.returncode == 0
    assert "1 finding" in proc.stdout
    assert proc.stderr == ""


def test_cli_exits_zero_when_output_directory_is_missing(tmp_path):
    proc = run_cli(str(tmp_path / "nope"), "actions")
    assert proc.returncode == 0
    assert "No SARIF" in proc.stdout


def test_cli_usage_error_exits_two():
    assert run_cli().returncode == 2


ACCEPTED = [{"rule": "js/clear-text-cookie", "path": "server/auth.ts", "reason": "secure in production"}]


def test_accepted_finding_is_not_counted_as_new(tmp_path):
    mod = load()
    write(tmp_path, "a.sarif", sarif([result("js/clear-text-cookie", uri="server/auth.ts", line=57)]))
    out = mod.render(tmp_path, "javascript-typescript", accepted=ACCEPTED)
    assert "0 findings" in out
    assert "1 accepted" in out
    assert "secure in production" in out


def test_accepted_matches_rule_and_path_not_line(tmp_path):
    mod = load()
    write(tmp_path, "a.sarif", sarif([result("js/clear-text-cookie", uri="server/auth.ts", line=999)]))
    out = mod.render(tmp_path, "javascript-typescript", accepted=ACCEPTED)
    assert "0 findings" in out


def test_same_rule_in_another_file_is_still_new(tmp_path):
    mod = load()
    write(tmp_path, "a.sarif", sarif([result("js/clear-text-cookie", uri="server/other.ts")]))
    out = mod.render(tmp_path, "javascript-typescript", accepted=ACCEPTED)
    assert "1 finding" in out
    assert "accepted" not in out
    assert "server/other.ts" in out


def test_same_file_with_another_rule_is_still_new(tmp_path):
    mod = load()
    write(tmp_path, "a.sarif", sarif([result("js/sql-injection", uri="server/auth.ts")]))
    out = mod.render(tmp_path, "javascript-typescript", accepted=ACCEPTED)
    assert "1 finding" in out


def test_accepted_file_in_repo_is_well_formed():
    mod = load()
    entries = mod.load_accepted()
    assert entries, "expected the known false positives to be recorded"
    for entry in entries:
        assert entry["rule"], f"missing rule in {entry}"
        assert entry["path"], f"missing path in {entry}"
        assert entry["reason"], f"missing reason in {entry}"
