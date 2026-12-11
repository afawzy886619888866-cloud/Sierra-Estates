"""Sub-second hybrid-RAG query API (budget < 800 ms end-to-end, RagConfig).

``search()`` flow — one round-trip to the migration-061 RPC:

  1. ``parse_query`` (Arabic/English/Franco → structured filters)
  2. ``Embedder.embed`` (gemini-embedding-001, 768 dims) — ``None`` when the
     key is missing or the call fails (§21: NO fake vectors), in which case
     the RPC's FTS-only branch runs.
  3. excluded ids from the 3-tier memory (session shown + persistent
     rejected for ``client_key``) — rejected units are NEVER re-served.
  4. ``SupabaseRest.rpc('match_properties_hybrid', …)`` with
     ``{p_query_text, p_query_embedding, p_filters, p_excluded_ids, p_limit}``.
  5. latency measured with ``time.perf_counter`` around the whole call.

Photos ride the row's ``photos`` array (TEXT[]) with ``img`` as fallback —
Airtable mirror photo links travel the same ``photos`` array, so client UIs
have ONE place to look regardless of where a unit's photos were captured.

CLI::

    python -m engines.inventory_rag.retrieval.query_api "شقة 150م تجمع للبيع" \
        [--limit 20] [--client-key X] [--json] [--show-phones]

Phones are masked in the printed output unless ``--show-phones``. Exit code
2 when Supabase is unconfigured or the RPC is not deployed (friendly hint:
apply migration 20261204_061 first).
"""
from __future__ import annotations

import json
import sys
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from engines.common.config import get_settings
from engines.common.logging_utils import get_logger, mask_phone_in_text
from engines.common.supabase_rest import SupabaseError, SupabaseRest
from engines.inventory_rag.memory.user_memory import ClientMemory, SessionMemory
from engines.inventory_rag.retrieval.embedder import Embedder
from engines.inventory_rag.retrieval.intent_parser import ParsedQuery, parse_query, to_filters_json

logger = get_logger("inventory_rag.query")

RPC_NAME = "match_properties_hybrid"
_MIGRATION_HINT = (
    f"'{RPC_NAME}' RPC is not deployed on this Supabase project — "
    "apply migration 20261204_061 first (supabase migration chain), then retry."
)


class QueryApiError(RuntimeError):
    """Raised when the query API cannot answer honestly (never fabricates)."""


@dataclass
class SearchResponse:
    """One hybrid-RAG answer — matches, parse, timing and mode."""

    matches: List[Dict[str, Any]] = field(default_factory=list)
    parsed: Optional[ParsedQuery] = None
    latency_ms: float = 0.0
    mode: str = "fts-only"  # 'hybrid' | 'fts-only'
    embedded: bool = False
    excluded_ids: List[str] = field(default_factory=list)

    def to_dict(self, *, mask_phones: bool = True) -> Dict[str, Any]:
        def _clean(row: Dict[str, Any]) -> Dict[str, Any]:
            row = dict(row)
            if mask_phones:
                for key in ("owner_phone", "broker_phone"):
                    if row.get(key):
                        row[key] = mask_phone_in_text(str(row[key]))
            return row

        return {
            "matches": [_clean(m) for m in self.matches],
            "parsed": self.parsed.to_dict() if self.parsed else None,
            "latency_ms": round(self.latency_ms, 1),
            "mode": self.mode,
            "embedded": self.embedded,
            "excluded_ids": list(self.excluded_ids),
        }


# Module-level tier-1 memory so consecutive search() calls in one process
# (API server / CLI batch) share the "already shown" state.
_session_memory = SessionMemory()


def get_session_memory() -> SessionMemory:
    """The process-wide session memory (tier 1)."""
    return _session_memory


def _surface_photos(row: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize photos onto every match: photos[] array, img fallback."""
    row = dict(row)
    photos = row.get("photos") or []
    if isinstance(photos, str):  # tolerate a single-string column
        photos = [photos] if photos else []
    if not photos and row.get("img"):
        photos = [row["img"]]
    row["photos"] = list(photos)
    return row


def _rpc_missing(error: SupabaseError) -> bool:
    text = f"{error}".lower()
    if "function" in text and "does not exist" in text:
        return True
    if "pgrst202" in text:  # PostgREST "function not found" code
        return True
    if error.status == 404 and RPC_NAME.lower() in text:
        return True
    return False


def search(
    query_text: str,
    client_key: Optional[str] = None,
    limit: Optional[int] = None,
    use_memory: bool = True,
    supabase: Optional[SupabaseRest] = None,
    embedder: Optional[Embedder] = None,
    *,
    session_memory: Optional[SessionMemory] = None,
    client_memory: Optional[ClientMemory] = None,
) -> SearchResponse:
    """Run one hybrid (or FTS-only) inventory query. See module docstring."""
    settings = get_settings()
    started = time.perf_counter()

    parsed = parse_query(query_text)

    embedding: Optional[List[float]] = None
    if embedder is None:
        embedder = Embedder()
    if embedder.is_configured():
        embedding = embedder.embed(parsed.semantic_text)

    excluded: List[str] = []
    if use_memory and client_key:
        session = session_memory or _session_memory
        excluded.extend(session.excluded_ids(client_key))
        persistent = client_memory
        if persistent is None and supabase is not None:
            try:
                persistent = ClientMemory(supabase, session_memory=session)
            except Exception:  # memory must never break retrieval
                persistent = None
        if persistent is not None:
            try:
                excluded.extend(
                    pid
                    for pid in persistent.rejected_unit_ids(client_key)
                    if pid not in excluded
                )
            except Exception:
                logger.warning("client memory read failed — continuing without it")

    effective_limit = limit or settings.rag.default_limit
    effective_limit = max(1, min(int(effective_limit), settings.rag.max_limit))

    if supabase is None:
        supabase = SupabaseRest()

    payload = {
        "p_query_text": parsed.semantic_text,
        "p_query_embedding": embedding,
        "p_filters": to_filters_json(parsed),
        "p_excluded_ids": sorted(set(excluded)),
        "p_limit": effective_limit,
    }
    try:
        rows = supabase.rpc(RPC_NAME, payload)
    except SupabaseError as exc:
        if _rpc_missing(exc):
            raise QueryApiError(_MIGRATION_HINT) from exc
        raise

    rows = rows or []
    matches = [_surface_photos(row) for row in rows if isinstance(row, dict)]

    latency_ms = (time.perf_counter() - started) * 1000.0

    # Tier-1 memory: remember what this client just saw (in-process only —
    # persistent 'shown' writes are the caller's explicit, --apply-gated call).
    if client_key:
        for row in matches:
            listing_id = row.get("id")
            if listing_id:
                (session_memory or _session_memory).record_shown(client_key, listing_id)

    response = SearchResponse(
        matches=matches,
        parsed=parsed,
        latency_ms=latency_ms,
        mode="hybrid" if embedding is not None else "fts-only",
        embedded=embedding is not None,
        excluded_ids=sorted(set(excluded)),
    )
    if latency_ms > settings.rag.latency_budget_ms:
        logger.warning(
            "query latency %.0fms exceeded the %sms budget",
            latency_ms,
            settings.rag.latency_budget_ms,
        )
    return response


# ── CLI ─────────────────────────────────────────────────────────────────────
def _print_response(response: SearchResponse, *, show_phones: bool, as_json: bool) -> None:
    if as_json:
        print(json.dumps(response.to_dict(mask_phones=not show_phones), ensure_ascii=False, indent=2))
        return
    data = response.to_dict(mask_phones=not show_phones)
    parsed = data["parsed"] or {}
    print(f"mode={data['mode']} embedded={data['embedded']} "
          f"latency={data['latency_ms']}ms matches={len(data['matches'])}")
    print(f"parsed: deal={parsed.get('deal_type')} beds={parsed.get('bedrooms_min')} "
          f"area={parsed.get('area_min')}..{parsed.get('area_max')} "
          f"budget={parsed.get('budget_min')}..{parsed.get('budget_max')} "
          f"compounds={parsed.get('compounds')}")
    for i, row in enumerate(data["matches"], 1):
        title = row.get("title") or row.get("title_ar") or ""
        print(
            f"{i:2d}. [{row.get('ref_id') or row.get('id')}] {title} "
            f"· {row.get('compound')} · {row.get('property_type')} "
            f"· {row.get('bedrooms')}bd · {row.get('area_sqm')}sqm "
            f"· {row.get('price')} {row.get('price_currency') or 'EGP'} "
            f"· rank={row.get('rank')}"
        )
        if row.get("owner_phone"):
            print(f"     owner: {row['owner_phone']} ({row.get('owner_type') or 'unknown'})")
        photos = row.get("photos") or []
        if photos:
            print(f"     photos: {len(photos)} (first: {photos[0]})")


def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    query = ""
    limit: Optional[int] = None
    client_key: Optional[str] = None
    as_json = False
    show_phones = False
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == "--limit":
            i += 1
            try:
                limit = int(argv[i])
            except (ValueError, IndexError):
                print("error: --limit needs an integer", file=sys.stderr)
                return 1
        elif arg == "--client-key":
            i += 1
            client_key = argv[i] if i < len(argv) else None
        elif arg == "--json":
            as_json = True
        elif arg == "--show-phones":
            show_phones = True
        elif arg in ("-h", "--help"):
            print(__doc__)
            return 0
        elif not query:
            query = arg
        else:
            print(f"error: unexpected argument {arg!r}", file=sys.stderr)
            return 1
        i += 1

    if not query:
        print("usage: python -m engines.inventory_rag.retrieval.query_api "
              "\"<query>\" [--limit N] [--client-key X] [--json] [--show-phones]",
              file=sys.stderr)
        return 1

    embedder = Embedder()
    try:
        response = search(
            query,
            client_key=client_key,
            limit=limit,
            supabase=SupabaseRest(),
            embedder=embedder,
        )
    except (SupabaseError, QueryApiError) as exc:
        print(f"UNCONFIGURED/UNAVAILABLE: {exc}", file=sys.stderr)
        return 2
    finally:
        embedder.save_cache()

    _print_response(response, show_phones=show_phones, as_json=as_json)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
