"""HTTP client with retries, exponential back-off and on-disk response cache."""
from __future__ import annotations

import hashlib
import json
import logging
import time
from pathlib import Path

import httpx

from ..config import cache_dir

log = logging.getLogger(__name__)

USER_AGENT = "TurkiyeSeismicAtlas/0.1 (scientific visualisation; +https://github.com/muhtalipdede/deprem)"


class FetchError(RuntimeError):
    pass


class CachedClient:
    def __init__(self, retries: int = 5, backoff: float = 1.5, timeout: float = 90.0,
                 cache: Path | None = None, cache_ttl_s: float | None = None):
        self.retries = retries
        self.backoff = backoff
        self.cache = (cache or cache_dir() / "http")
        self.cache.mkdir(parents=True, exist_ok=True)
        self.cache_ttl_s = cache_ttl_s
        self.client = httpx.Client(timeout=timeout, headers={"User-Agent": USER_AGENT}, follow_redirects=True)

    def _key(self, method: str, url: str, params, body) -> Path:
        raw = json.dumps([method, url, params, body], sort_keys=True, default=str)
        return self.cache / (hashlib.sha256(raw.encode()).hexdigest()[:32] + ".bin")

    def request(self, method: str, url: str, *, params: dict | None = None, json_body=None,
                use_cache: bool = True, ok_status: tuple[int, ...] = (200,)) -> tuple[int, bytes]:
        path = self._key(method, url, params, json_body)
        if use_cache and path.exists():
            if self.cache_ttl_s is None or time.time() - path.stat().st_mtime < self.cache_ttl_s:
                blob = path.read_bytes()
                return int(blob[:3]), blob[3:]
        last_exc: Exception | None = None
        for attempt in range(self.retries):
            try:
                r = self.client.request(method, url, params=params, json=json_body)
                if r.status_code in ok_status:
                    if use_cache:
                        path.write_bytes(str(r.status_code).encode() + r.content)
                    return r.status_code, r.content
                if r.status_code in (429, 500, 502, 503, 504):
                    raise FetchError(f"HTTP {r.status_code} from {url}")
                raise FetchError(f"HTTP {r.status_code} from {url}: {r.text[:200]}")
            except (httpx.HTTPError, FetchError) as exc:  # noqa: PERF203
                last_exc = exc
                retryable = not (isinstance(exc, FetchError) and "HTTP 4" in str(exc) and "429" not in str(exc))
                if not retryable or attempt == self.retries - 1:
                    break
                wait = self.backoff ** attempt
                log.warning("fetch failed (%s); retry %d in %.1fs", exc, attempt + 1, wait)
                time.sleep(wait)
        raise FetchError(str(last_exc))

    def get(self, url: str, params: dict | None = None, **kw) -> tuple[int, bytes]:
        return self.request("GET", url, params=params, **kw)
