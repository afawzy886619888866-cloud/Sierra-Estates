"""Daily client matching — the Phase-3 review loop (engines/clients side).

Unconfirmed note 2026-12-04 (recorded here as his instruction; on 2026-12-22 he was asked for the message behind it and there is none - so this is not his decision): every day, for every registered client
request still in status New/Contacted:

  1. Build a natural-language requirement query from the request fields
     (Arabic/English mixed — ``intent_parser`` handles both).
  2. Search via ``engines.inventory_rag.retrieval.query_api.search`` — the
     SAME migration-061 hybrid RPC the admin «Ask Inventory AI» bar uses,
     with the 3-tier memory exclusions (rejected units are NEVER re-served).
  3. Drop matches the client already saw or saved (``client_interactions``)
     and (client_key, listing_id) pairs queued in the last 7 days
     (``client_matches`` idempotency — the TS cron uses the same window).
  4. ``--apply``: insert ``client_matches`` rows (``verify_status='pending'``
     by default — the TS ``/api/cron/client-matches`` dispatches owner
     verification pings through the WhatsApp queue on its next pass) and
     record ``shown`` interactions (channel='matching') so no unit is ever
     re-queued for the same client.
  5. Emit a shortlist report (JSON) for the daily review.

Doctrine: DRY RUN BY DEFAULT — reads only; every write needs ``--apply``
(SupabaseRest with ``allow_service_writes=True``, service key in server envs
only). The Python engine never sends WhatsApp messages itself: owner pings
stay on the single TS send path (rate-limited drain, operating window).

CLI::

    python -m engines.clients.daily_matching [--apply] [--per-request 5]
        [--limit-requests 50] [--out PATH]

Exit codes: 0 ok · 2 nothing to do (no requests / no new matches) · 1 error.
"""
from __future__ import annotations

import argparse
import json
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

from engines.common.config import ENGINE_STATE_DIR, get_settings
from engines.common.logging_utils import get_logger
from engines.common.supabase_rest import SupabaseRest
from engines.inventory_rag.memory.user_memory import ClientMemory

logger = get_logger("clients.daily_matching")

DEFAULT_OUT = ENGINE_STATE_DIR / "daily-matching-report.json"
REQUEUE_WINDOW_DAYS = 7
DEFAULT_REQUEST_BATCH = 50
DEFAULT_MATCHES_PER_REQUEST = 5

_DEAL_AR = {"Sale": "للبيع", "Primary": "للبيع", "Rent": "للإيجار", "Advisory": ""}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def build_requirement_query(request: Dict[str, Any]) -> str:
    """Request row → a natural-language query the intent parser understands.

    Mixed Arabic/English is fine (the gazetteer + parser handle both); §21:
    fields the client did not state are simply omitted, never invented.
    """
    parts: List[str] = []
    property_type = str(request.get("property_type") or "").strip()
    if property_type:
        parts.append(property_type)
    deal = _DEAL_AR.get(str(request.get("transaction_type") or ""), "")
    if deal:
        parts.append(deal)
    zone = str(request.get("compound_zone") or "").strip()
    if zone:
        parts.append(f"في {zone}")
    bedrooms = request.get("bedrooms")
    if isinstance(bedrooms, (int, float)) and bedrooms > 0:
        parts.append(f"{int(bedrooms)} غرف نوم")
    area = request.get("area_sqm")
    if isinstance(area, (int, float)) and area > 0:
        parts.append(f"{int(area)} متر")
    budget = request.get("budget_egp")
    if isinstance(budget, (int, float)) and budget > 0:
        parts.append(f"ميزانية {budget:,.0f}")
    if not parts:
        return "وحدة متاحة"  # fully-open query — the RPC applies only hard gates
    return " ".join(parts)


def fetch_active_requests(
    supabase: SupabaseRest, limit: int = DEFAULT_REQUEST_BATCH
) -> List[Dict[str, Any]]:
    """Active client requests (status New/Contacted), newest first."""
    return supabase.select(
        "client_requests",
        columns=(
            "id,request_code,client_name,phone_normalized,transaction_type,"
            "property_type,compound_zone,budget_egp,area_sqm,bedrooms,status"
        ),
        params={
            "status": "in.(New,Contacted)",
            "order": "created_at.desc",
            "limit": str(max(1, int(limit))),
        },
    )


def queued_pairs(supabase: SupabaseRest, days: int = REQUEUE_WINDOW_DAYS) -> Set[Tuple[str, str]]:
    """(client_key, listing_id) pairs already queued inside the window."""
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    rows = supabase.select(
        "client_matches",
        columns="client_key,listing_id",
        params={"created_at": f"gte.{cutoff}", "limit": "2000"},
    )
    return {
        (str(r.get("client_key")), str(r.get("listing_id")))
        for r in rows
        if r.get("client_key") and r.get("listing_id")
    }


def seen_unit_ids(supabase: SupabaseRest, client_key: str) -> Set[str]:
    """Persistent shown/saved listing ids for a client (rejected units are
    already excluded inside ``search()`` via the 3-tier memory)."""
    rows = supabase.select(
        "client_interactions",
        columns="listing_id,action",
        params={
            "client_key": f"eq.{client_key}",
            "action": "in.(shown,saved)",
            "limit": "1000",
        },
    )
    return {str(r["listing_id"]) for r in rows if r.get("listing_id")}


def _fill_in_tier_order(matches: List[Dict[str, Any]], quota: int) -> List[Dict[str, Any]]:
    """Sourcing-tier cascade fill (Unconfirmed note 2026-12-11 (recorded here as his instruction; on 2026-12-22 he was asked for the message behind it and there is none - so this is not his decision)).

    The hybrid RPC already orders strictly by tier (migration 063), so the
    incoming list is tier-ascending; this helper only enforces the per-request
    quota while guaranteeing the tier order is never violated — take tier 1
    (owner-workflow units) first, top up with tier 2 (newest Property Finder
    ads), finish with tier 3 (brokers, already capped at 50 by the RPC).
    Rows without a tier keep their incoming position.
    """
    ordered: List[Dict[str, Any]] = []
    for tier in (1, 2, 3):
        ordered.extend(m for m in matches if m.get("source_tier") == tier)
    untyped = [m for m in matches if m.get("source_tier") not in (1, 2, 3)]
    ordered.extend(untyped)
    return ordered[:quota]


def run_daily_matching(
    supabase: Optional[SupabaseRest] = None,
    *,
    apply: bool = False,
    per_request: int = DEFAULT_MATCHES_PER_REQUEST,
    request_batch: int = DEFAULT_REQUEST_BATCH,
    search_fn: Optional[Callable[..., Any]] = None,
    client_memory: Optional[ClientMemory] = None,
    out_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """One daily matching pass. Returns the report dict (never raises on
    per-request failures — they are collected in ``failures``)."""
    settings = get_settings()
    if supabase is None:
        supabase = SupabaseRest(settings, allow_service_writes=apply)
    if search_fn is None:
        from engines.inventory_rag.retrieval.query_api import search as _search

        search_fn = _search
    if client_memory is None:
        client_memory = ClientMemory(supabase)

    report: Dict[str, Any] = {
        "generated_at": _now_iso(),
        "mode": "apply" if apply else "dry-run",
        "requests": 0,
        "requests_with_new_matches": 0,
        "queued": 0,
        "skipped": {"already_queued": 0, "already_seen": 0, "no_phone_key": 0},
        "planned_matches": [],
        "failures": [],
    }

    try:
        requests = fetch_active_requests(supabase, limit=request_batch)
    except Exception as exc:  # noqa: BLE001 — surfaced in the report
        report["failures"].append(f"client_requests read failed: {exc}")
        requests = []
    report["requests"] = len(requests)
    if not requests:
        return _finish(report, out_path)

    try:
        already_queued = queued_pairs(supabase)
    except Exception:  # noqa: BLE001 — idempotency set is best-effort
        already_queued = set()

    for request in requests:
        client_key = str(request.get("phone_normalized") or request.get("id") or "").strip()
        if not client_key:
            report["skipped"]["no_phone_key"] += 1
            continue
        try:
            query_text = build_requirement_query(request)
            # Sourcing-tier cascade (Unconfirmed note 2026-12-11 (recorded here as his instruction; on 2026-12-22 he was asked for the message behind it and there is none - so this is not his decision)): search wider
            # than the per-request quota so all three tiers are visible to the
            # fill, then take units strictly in tier order — tier 1 (owner-
            # workflow / direct-owner units) first, tier 2 (newest Property
            # Finder ads) second, tier 3 (brokers) last, capped by the RPC's
            # tier3_cap (default 50).
            response = search_fn(
                query_text,
                client_key=client_key,
                limit=per_request * 3,
                supabase=supabase,
            )
            matches = list(getattr(response, "matches", []) or [])
            matches = _fill_in_tier_order(matches, per_request)
            seen = seen_unit_ids(supabase, client_key)
            queued_for_request = 0
            for match in matches:
                listing_id = str(match.get("id") or "").strip()
                if not listing_id:
                    continue
                if listing_id in seen:
                    report["skipped"]["already_seen"] += 1
                    continue
                if (client_key, listing_id) in already_queued:
                    report["skipped"]["already_queued"] += 1
                    continue
                tier = match.get("source_tier")
                tier_label = (
                    "owner-workflow unit"
                    if tier == 1
                    else "newest Property Finder ad"
                    if tier == 2
                    else "broker unit"
                    if tier == 3
                    else "inventory unit"
                )
                row = {
                    "id": str(uuid.uuid4()),
                    "request_key": request.get("request_code") or request.get("id"),
                    "client_key": client_key,
                    "listing_id": listing_id,
                    "score": round(float(match.get("rank") or 0.0), 4),
                    "reason": f"{tier_label} — hybrid RAG match (engines/clients.daily_matching)",
                    "status": "queued",
                    "verify_status": "pending",
                    "created_at": _now_iso(),
                }
                report["planned_matches"].append(
                    {**row, "compound": match.get("compound"), "code": match.get("code") or match.get("unit_code")}
                )
                already_queued.add((client_key, listing_id))
                queued_for_request += 1
                if apply:
                    supabase.insert_client_match(row)
                    client_memory.record(client_key, listing_id, "shown", channel="matching")
            report["queued"] += queued_for_request
            if queued_for_request:
                report["requests_with_new_matches"] += 1
        except Exception as exc:  # noqa: BLE001 — one request failing ≠ run failing
            key = request.get("request_code") or request.get("id") or "?"
            report["failures"].append(f"{key}: {exc}")

    report["interactions"] = {
        "written": len(client_memory.written),
        "queued_in_memory": len(client_memory.queued),
    }
    return _finish(report, out_path)


def _finish(report: Dict[str, Any], out_path: Optional[Path]) -> Dict[str, Any]:
    if out_path is not None:
        try:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(
                json.dumps(report, ensure_ascii=False, indent=2, default=str),
                encoding="utf-8",
            )
            report["report_path"] = str(out_path)
        except OSError as exc:
            report["failures"].append(f"cannot write report: {exc}")
    return report


# ── CLI ─────────────────────────────────────────────────────────────────
def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = argparse.ArgumentParser(
        prog="engines.clients.daily_matching",
        description="Daily client→inventory matching (dry-run by default)",
    )
    parser.add_argument("--apply", action="store_true", help="write client_matches + shown interactions (server envs only)")
    parser.add_argument("--per-request", type=int, default=DEFAULT_MATCHES_PER_REQUEST)
    parser.add_argument("--limit-requests", type=int, default=DEFAULT_REQUEST_BATCH)
    parser.add_argument("--out", default="", help="report path (default engines/hunter/state/daily-matching-report.json)")
    args = parser.parse_args(argv)
    out_path = Path(args.out) if args.out else DEFAULT_OUT

    report = run_daily_matching(
        apply=bool(args.apply),
        per_request=args.per_request,
        request_batch=args.limit_requests,
        out_path=out_path,
    )

    print("═" * 60)
    print(f"[daily-matching] mode={report['mode'].upper()} requests={report['requests']} "
          f"queued={report['queued']} skipped={report['skipped']}")
    if report.get("failures"):
        for failure in report["failures"][:5]:
            print(f"[daily-matching] failure: {failure}")
    print(f"[daily-matching] report: {report.get('report_path', out_path)}")
    print("═" * 60)

    if report["failures"] and not report["requests"]:
        return 1  # could not even read the requests
    if not report["requests"] or report["queued"] == 0:
        return 2  # nothing to do
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
