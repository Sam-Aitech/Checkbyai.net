"""
ssrf_guard.py: refuse server-side requests to internal addresses.

The job scraper fetches a caller-supplied `website_url` from inside the
deployment network. `is_public_http_url` accepts only http(s) URLs whose host
resolves exclusively to publicly routable addresses, so loopback, RFC1918,
link-local (cloud metadata), CGNAT, unspecified and IPv4-mapped-private
targets are rejected. Redirects are handled separately by the fetcher
(`follow_redirects="safe"`).

Residual risk: the check resolves the name once and the fetcher resolves it
again, so a hostile DNS server could answer differently the second time
(DNS rebinding). Closing that needs the fetcher to connect to the vetted IP.
"""

import ipaddress
import socket
from urllib.parse import urlsplit

_ALLOWED_SCHEMES = {"http", "https"}


def _is_public_address(raw: str) -> bool:
    try:
        addr = ipaddress.ip_address(raw.split("%", 1)[0])  # strip IPv6 zone id
    except ValueError:
        return False
    mapped = getattr(addr, "ipv4_mapped", None)
    if mapped is not None:
        addr = mapped
    return addr.is_global and not addr.is_multicast


def is_public_http_url(url: str) -> bool:
    try:
        parts = urlsplit(url)
        host = parts.hostname
        parts.port  # raises ValueError on an invalid port
    except ValueError:
        return False
    if parts.scheme not in _ALLOWED_SCHEMES or not host:
        return False

    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):  # OSError covers socket.gaierror
        return False
    addresses = {info[4][0] for info in infos}
    return bool(addresses) and all(_is_public_address(a) for a in addresses)
