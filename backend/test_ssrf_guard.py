#!/usr/bin/env python3
"""
Unit tests for ssrf_guard.is_public_http_url.

/api/scrape-jobs accepts a caller-supplied `website_url` and the company
scraper fetches it from inside the deployment network, so the URL must be
http(s) and resolve only to publicly routable addresses (no loopback, RFC1918,
link-local/cloud-metadata, CGNAT, unspecified or IPv4-mapped-private targets).
"""

import socket

import pytest

from ssrf_guard import is_public_http_url

PUBLIC_IP = "93.184.216.34"


def _resolves_to(monkeypatch, *addresses: str):
    def fake_getaddrinfo(host, port, *args, **kwargs):
        return [
            (
                socket.AF_INET6 if ":" in addr else socket.AF_INET,
                socket.SOCK_STREAM,
                6,
                "",
                (addr, 0),
            )
            for addr in addresses
        ]

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/",
        "http://127.0.0.1:5000/admin",
        "http://localhost/",
        "http://10.0.0.5/",
        "http://172.16.0.1/",
        "http://192.168.1.1/",
        "http://169.254.169.254/latest/meta-data/",
        "http://100.64.0.1/",
        "http://100.127.255.254/",  # top of the CGNAT range 100.64.0.0/10
        "http://0.0.0.0/",
        "http://[::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://[fe80::1]/",
        "http://[fd00::1]/",
        "http://user@127.0.0.1/",
    ],
)
def test_blocks_private_and_internal_targets(url):
    assert is_public_http_url(url) is False


@pytest.mark.parametrize(
    "url",
    [
        "ftp://example.com/",
        "file:///etc/passwd",
        "gopher://example.com/",
        "javascript:alert(1)",
        "http:///no-host",
        "not a url",
        "",
    ],
)
def test_blocks_non_http_or_malformed_urls(url):
    assert is_public_http_url(url) is False


@pytest.mark.parametrize("url", [f"http://{PUBLIC_IP}/", f"https://{PUBLIC_IP}:8443/jobs"])
def test_allows_public_ip_literals(url):
    assert is_public_http_url(url) is True


@pytest.mark.parametrize(
    "url",
    [
        "http://100.63.255.255/",  # just below CGNAT 100.64.0.0/10
        "http://100.128.0.1/",  # just above CGNAT 100.64.0.0/10
    ],
)
def test_allows_public_addresses_adjacent_to_cgnat_range(url):
    assert is_public_http_url(url) is True


def test_allows_hostname_resolving_to_public_address(monkeypatch):
    _resolves_to(monkeypatch, PUBLIC_IP)

    assert is_public_http_url("https://careers.example.com/") is True


def test_blocks_hostname_resolving_to_private_address(monkeypatch):
    _resolves_to(monkeypatch, "10.1.2.3")

    assert is_public_http_url("https://internal.example.com/") is False


def test_blocks_hostname_with_any_private_address(monkeypatch):
    # A multi-record answer is only as safe as its least-safe address.
    _resolves_to(monkeypatch, PUBLIC_IP, "127.0.0.1")

    assert is_public_http_url("https://mixed.example.com/") is False


def test_blocks_when_resolution_fails(monkeypatch):
    def boom(*args, **kwargs):
        raise socket.gaierror("no such host")

    monkeypatch.setattr(socket, "getaddrinfo", boom)

    assert is_public_http_url("https://nope.invalid/") is False
