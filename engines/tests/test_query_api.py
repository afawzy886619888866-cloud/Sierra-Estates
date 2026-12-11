"""Offline tests for the hybrid-RAG query API (fake Supabase, no network)."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from engines.common.supabase_rest import SupabaseError  # noqa: E402
from engines.inventory_rag.retrieval.intent_parser import parse_query, to_filters_json  # noqa: E402
from engines.inventory_rag.retrieval.query_api import (  # noqa: E402
    QueryApiError,
    search,
)
from engines.inventory_rag.memory.user_memory import SessionMemory  # noqa: E402


class FakeSupabase:
    """Duck-typed SupabaseRest: captures the RPC payload, serves reads."""

    def __init__(self, rows=None, rejected_rows=None, rpc_error=None):
        self.rpc_payloads = []
        self._rows = rows or []
        self._rejected = rejected_rows or []
        self._rpc_error = rpc_error

    def rpc(self, fn, payload, **kwargs):
        self.rpc_payloads.append((fn, payload))
        if self._rpc_error is not None:
            raise self._rpc_error
        return list(self._rows)

    def select(self, table, columns="*", params=None):
        params = params or {}
        if table == "client_interactions":
            if params.get("action") == "eq.rejected":
                return list(self._rejected)
            return list(self._rejected)  # stats path — rejected-only fine here
        return []


class UnconfiguredEmbedder:
    """§21: no key → embed() returns None → FTS-only branch."""

    def is_configured(self) -> bool:
        return False

    def embed(self, text):
        return None


class FakeHybridEmbedder:
    def is_configured(self) -> bool:
        return True

    def embed(self, text):
        return [0.01] * 768


_ROWS = [
    {
        "id": "row-1",
        "ref_id": "SE-1",
        "title": "شقة ميفيدا 150م",
        "compound": "Mivida",
        "property_type": "apartment",
        "deal_type": "sale",
        "price": 8_000_000,
        "price_currency": "EGP",
        "bedrooms": 3,
        "area_sqm": 150,
        "rank": 0.92,
        "photos": ["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"],
        "owner_phone": "+201001234567",
        "img": None,
    },
    {
        "id": "row-2",
        "ref_id": "SE-2",
        "title": "شقة التجمع",
        "compound": "التجمع الخامس",
        "photos": [],
        "img": "https://cdn.example/only-img.jpg",
        "owner_phone": "+201098765432",
    },
]


def test_fts_only_mode_when_embedder_unconfigured():
    fake = FakeSupabase(rows=_ROWS)
    response = search(
        "شقة 150م تجمع للبيع",
        supabase=fake,
        embedder=UnconfiguredEmbedder(),
    )
    assert response.mode == "fts-only"
    assert response.embedded is False
    fn, payload = fake.rpc_payloads[0]
    assert fn == "match_properties_hybrid"
    assert payload["p_query_embedding"] is None  # §21: NO fake vector
    assert payload["p_query_text"] == "شقة 150م تجمع للبيع"
    assert payload["p_limit"] > 0


def test_hybrid_mode_with_embedding():
    fake = FakeSupabase(rows=_ROWS)
    response = search(
        "شقة ميفيدا",
        supabase=fake,
        embedder=FakeHybridEmbedder(),
    )
    assert response.mode == "hybrid"
    assert response.embedded is True
    _, payload = fake.rpc_payloads[0]
    assert payload["p_query_embedding"] == [0.01] * 768


def test_filters_json_matches_parser():
    fake = FakeSupabase(rows=_ROWS)
    query = "شقة 150م في ميفيدا للبيع ميزانية 3 مليون"
    search(query, supabase=fake, embedder=UnconfiguredEmbedder())
    _, payload = fake.rpc_payloads[0]
    assert payload["p_filters"] == to_filters_json(parse_query(query))


def test_latency_measured():
    fake = FakeSupabase(rows=_ROWS)
    response = search("شقة", supabase=fake, embedder=UnconfiguredEmbedder())
    assert isinstance(response.latency_ms, float)
    assert response.latency_ms >= 0.0


def test_photos_surfaced_from_photos_and_img():
    fake = FakeSupabase(rows=_ROWS)
    response = search("شقة", supabase=fake, embedder=UnconfiguredEmbedder())
    by_id = {m["id"]: m for m in response.matches}
    assert by_id["row-1"]["photos"] == [
        "https://cdn.example/a.jpg",
        "https://cdn.example/b.jpg",
    ]
    # img fallback when the photos array is empty
    assert by_id["row-2"]["photos"] == ["https://cdn.example/only-img.jpg"]


def test_excluded_ids_merged_from_memory():
    session = SessionMemory()
    session.record_shown("client-x", "shown-1")
    session.record_rejected("client-x", "rejected-session")
    fake = FakeSupabase(
        rows=_ROWS,
        rejected_rows=[{"listing_id": "rejected-persistent", "action": "rejected"}],
    )
    search(
        "شقة",
        client_key="client-x",
        supabase=fake,
        embedder=UnconfiguredEmbedder(),
        session_memory=session,
    )
    _, payload = fake.rpc_payloads[0]
    assert set(payload["p_excluded_ids"]) == {
        "shown-1",
        "rejected-session",
        "rejected-persistent",
    }


def test_second_search_excludes_what_was_shown():
    fake = FakeSupabase(rows=_ROWS)
    search("شقة", client_key="c1", supabase=fake, embedder=UnconfiguredEmbedder())
    fake2 = FakeSupabase(rows=_ROWS)
    search("شقة", client_key="c1", supabase=fake2, embedder=UnconfiguredEmbedder())
    _, payload = fake2.rpc_payloads[0]
    assert set(payload["p_excluded_ids"]) >= {"row-1", "row-2"}


def test_limit_passed_through():
    fake = FakeSupabase(rows=_ROWS)
    search("شقة", limit=5, supabase=fake, embedder=UnconfiguredEmbedder())
    _, payload = fake.rpc_payloads[0]
    assert payload["p_limit"] == 5


def test_missing_rpc_error_mentions_migration_061():
    error = SupabaseError(
        'Supabase POST rpc/match_properties_hybrid -> HTTP 404: '
        '{"message":"function public.match_properties_hybrid(...) does not exist"}',
        status=404,
    )
    fake = FakeSupabase(rpc_error=error)
    with pytest.raises(QueryApiError) as excinfo:
        search("شقة", supabase=fake, embedder=UnconfiguredEmbedder())
    assert "061" in str(excinfo.value)
    assert "match_properties_hybrid" in str(excinfo.value)


def test_response_masks_phones_by_default():
    fake = FakeSupabase(rows=_ROWS)
    response = search("شقة", supabase=fake, embedder=UnconfiguredEmbedder())
    data = response.to_dict(mask_phones=True)
    joined = str(data["matches"])
    assert "+201001234567" not in joined
    assert "+201098765432" not in joined
    # unmasked view keeps the real phones
    clear = response.to_dict(mask_phones=False)
    assert "+201001234567" in str(clear["matches"])
