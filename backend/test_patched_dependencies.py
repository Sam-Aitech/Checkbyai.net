"""Pins the Python fixes for the orjson and Soup Sieve Dependabot alerts.

The lock assertions read uv.lock; the import assertions check what is installed.
"""

import tomllib
from importlib.metadata import version
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _read_toml(name: str) -> dict:
    return tomllib.loads((ROOT / name).read_text(encoding="utf-8"))


def _locked(package: str) -> list[str]:
    return [p["version"] for p in _read_toml("uv.lock")["package"] if p["name"] == package]


def _release(v: str) -> tuple[int, ...]:
    return tuple(int(part) for part in v.split("."))


def test_orjson_is_no_longer_locked():
    assert _locked("orjson") == []


def test_scrapling_is_locked_and_installed_at_0_5_4_or_later():
    assert [v for v in _locked("scrapling") if _release(v) < (0, 5, 4)] == []
    assert _release(version("scrapling")) >= (0, 5, 4)


def test_soupsieve_is_locked_and_installed_at_4_or_later():
    assert [v for v in _locked("soupsieve") if _release(v) < (4,)] == []
    assert _release(version("soupsieve")) >= (4,)


def test_declared_floors_keep_the_fixes():
    project = _read_toml("pyproject.toml")
    requirements = (ROOT / "backend" / "requirements.txt").read_text(encoding="utf-8")

    assert "scrapling[fetchers]>=0.5.4" in project["project"]["dependencies"]
    assert project["project"]["requires-python"] == ">=3.11.5"
    assert "soupsieve>=4.0.0" in project["tool"]["uv"]["override-dependencies"]
    assert "scrapling[fetchers]>=0.5.4" in requirements
    assert "soupsieve>=4.0.0" in requirements
