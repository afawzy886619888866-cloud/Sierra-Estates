"""Gemini query-side embedder — mirrors gemini-embeddings.ts doctrine.

ONE query-side embedder for the whole repo: model ``gemini-embedding-001``
with ``outputDimensionality`` 768, so query vectors live in the same space as
the stored ``listings.embedding_768`` vectors written by
``scripts/generate-supabase-embeddings.ts`` (the indexed-side twin).

§21 honesty: without a key (or on call failure) there is NO fallback vector —
``embed()`` returns ``None`` and callers take the FTS-only branch of the
``match_properties_hybrid`` RPC. A zero vector would silently match nothing
and fabricate retrieval quality.

REST only (no SDK): POST
``https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent?key=…``
with body ``{"content": {"parts": [{"text": …}]}, "outputDimensionality": 768}``;
the vector is ``embeddings.values``.

Billing guard: embeddings are cached to
``engines/hunter/state/embed_cache.json`` keyed by ``sha1(text)`` (loaded
lazily, saved after a run, capped at 5000 entries, oldest dropped first).
"""
from __future__ import annotations

import hashlib
import json
from collections import OrderedDict
from pathlib import Path
from typing import Optional

import requests

from engines.common.config import ENGINE_STATE_DIR

GEMINI_EMBEDDING_MODEL = "gemini-embedding-001"
GEMINI_EMBEDDING_DIMENSIONS = 768

_API_URL = (
    "https://generativelanguage.googleapis.com/v1beta/models/"
    f"{GEMINI_EMBEDDING_MODEL}:embedContent"
)
_DEFAULT_CACHE_PATH = ENGINE_STATE_DIR / "embed_cache.json"
_CACHE_CAP = 5000


class Embedder:
    """requests-only Gemini embedContent client with a sha1-keyed cache."""

    def __init__(
        self,
        api_key: str = "",
        *,
        cache_path: Optional[Path] = None,
        timeout: float = 15.0,
    ) -> None:
        from engines.common.config import get_settings

        self._key = api_key or get_settings().gemini_api_key
        self._timeout = timeout
        self.cache_path = Path(cache_path) if cache_path else _DEFAULT_CACHE_PATH
        self._cache: OrderedDict = OrderedDict()
        self._cache_loaded = False
        self._dirty = False

    # ── configuration ────────────────────────────────────────────────────
    def is_configured(self) -> bool:
        """True when a Gemini API key is present (presence only — never log it)."""
        return bool(self._key)

    # ── cache ────────────────────────────────────────────────────────────
    @staticmethod
    def _cache_key(text: str) -> str:
        return hashlib.sha1(text.encode("utf-8")).hexdigest()

    def _load_cache(self) -> None:
        if self._cache_loaded:
            return
        self._cache_loaded = True
        try:
            if self.cache_path.is_file():
                data = json.loads(self.cache_path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    # keep insertion order of the stored JSON
                    for key, value in data.items():
                        if isinstance(value, list):
                            self._cache[key] = value
        except (OSError, ValueError):
            self._cache = OrderedDict()  # corrupt cache → start fresh

    def save_cache(self) -> Optional[Path]:
        """Persist the cache (called once after a run). Never raises."""
        try:
            self.cache_path.parent.mkdir(parents=True, exist_ok=True)
            payload = self._cache
            while len(payload) > _CACHE_CAP:
                payload.popitem(last=False)  # drop the oldest entry
            self.cache_path.write_text(
                json.dumps(payload, ensure_ascii=False), encoding="utf-8"
            )
            self._dirty = False
            return self.cache_path
        except OSError:
            return None

    # ── embedding ────────────────────────────────────────────────────────
    def embed(self, text: str) -> Optional[list]:
        """Embed ``text`` into 768 dims; ``None`` on missing key or failure.

        §21: NO fake/zero vectors — ``None`` tells the caller to use the
        FTS-only branch of the RPC honestly.
        """
        payload_text = (text or "").strip()
        if not payload_text:
            return None
        if not self._key:
            return None

        key = self._cache_key(payload_text)
        self._load_cache()
        cached = self._cache.get(key)
        if cached is not None:
            self._cache.move_to_end(key)
            return list(cached)

        try:
            resp = requests.post(
                _API_URL,
                params={"key": self._key},
                json={
                    "content": {"parts": [{"text": payload_text}]},
                    "outputDimensionality": GEMINI_EMBEDDING_DIMENSIONS,
                },
                timeout=self._timeout,
            )
        except requests.RequestException:
            return None
        if resp.status_code != 200:
            return None
        try:
            values = (resp.json() or {}).get("embedding", {}).get("values")
        except ValueError:
            return None
        if not isinstance(values, list) or len(values) != GEMINI_EMBEDDING_DIMENSIONS:
            return None
        vector = [float(v) for v in values]
        self._cache[key] = vector
        self._dirty = True
        if len(self._cache) > _CACHE_CAP:
            self._cache.popitem(last=False)
        return vector
