"""Hunter CLI orchestrator — ``python -m engines.hunter.run``.

Pipeline: adapters → BrokerFilter (stage 1 rules+history, stage 2 classifier)
→ classification summary + dedup-ready listings JSON → report file.

Doctrine (Unconfirmed note 2026-12-04 (recorded here as his instruction; on 2026-12-22 he was asked for the message behind it and there is none - so this is not his decision)):

  * DEFAULT IS DRY RUN — no writes anywhere. Network fetching happens ONLY
    with ``--live``; without it adapters run on local fixtures under
    ``engines/tests/fixtures/`` when present, else print what they WOULD do
    and exit 0.
  * ``--apply`` is the only mode that writes (SupabaseRest constructed with
    ``allow_service_writes=True`` — service key exists only in server envs),
    pushing non-duplicate OWNER listings through ``upsert_listing``.
  * Circuit breaker + quiet hours are honored and the decision is printed:
    an open breaker downgrades live fetches to fixtures; quiet hours defer
    live fetches (scheduler sleep) because the directive is "no traffic at
    all" between 02:00–07:00 Cairo.
  * ``--apply`` runs also write an ``automation_runs`` heartbeat
    (job='hunter', PII-safe counts) so the admin command center's Owner
    Hunter status panel (/api/admin/hunter-status) shows engine runs next
    to cron runs. Dry-run reports stay local by design.

Exit codes: 0 ok · 2 nothing found / not configured · 1 error.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from engines.common.config import ENGINE_STATE_DIR, Settings, get_settings
from engines.common.fingerprint import fingerprint, owner_fingerprint
from engines.common.logging_utils import get_logger, mask_phone_in_text
from engines.common.models import PropertyListing
from engines.hunter.core.broker_filter import (
    BrokerFilter,
    InMemoryBrokerHistory,
    SupabaseBrokerHistory,
)
from engines.hunter.core.stealth_browser import CircuitBreaker, PacingScheduler

logger = get_logger("hunter.run")

ALL_SOURCES = ("dubizzle", "bayut", "aqarmap", "facebook", "whatsapp")
DEFAULT_OUT = ENGINE_STATE_DIR / "hunt-report.json"


# ── adapter registry ──────────────────────────────────────────────────────
def build_adapter(source_id: str, *, live: bool, settings: Settings):
    """Instantiate an adapter by source id (live flag passed through)."""
    if source_id == "dubizzle":
        from engines.hunter.adapters.dubizzle import DubizzleAdapter

        return DubizzleAdapter(live=live)
    if source_id == "bayut":
        from engines.hunter.adapters.bayut import BayutAdapter

        return BayutAdapter(live=live)
    if source_id == "aqarmap":
        from engines.hunter.adapters.aqarmap import AqarmapAdapter

        return AqarmapAdapter(live=live)
    if source_id == "facebook":
        from engines.hunter.adapters.facebook_groups import FacebookAdapter

        return FacebookAdapter(config=settings.hunter, live=live)
    raise ValueError(f"unknown source: {source_id}")


# ── classification ──────────────────────────────────────────────────────
def classify_listings(
    listings: List[PropertyListing], broker_filter: BrokerFilter
) -> List[Dict[str, Any]]:
    """Run every listing through the two-stage filter, tag source_type and
    return the dedup-ready report entries (fingerprints included)."""
    entries: List[Dict[str, Any]] = []
    for listing in listings:
        sender = listing.owner_name or str(listing.raw.get("author") or "")
        verdict = broker_filter.evaluate(
            listing.searchable_text() or listing.title, sender, listing.phone_normalized
        )
        if verdict.is_owner:
            listing.source_type = "owner"
        elif verdict.stage == "rules":
            listing.source_type = "broker"
        else:
            listing.source_type = "unknown"
        listing.owner_confidence = float(verdict.owner_confidence)

        bedrooms = listing.bedrooms or 0
        fp = fingerprint(
            listing.compound or "",
            listing.unit_type or "",
            listing.deal_type or "sale",
            bedrooms,
            listing.area_sqm or 0.0,
            listing.price_egp or 0.0,
        )
        ofp = owner_fingerprint(
            listing.compound or "",
            listing.unit_type or "",
            listing.area_sqm or 0.0,
            listing.price_egp or 0.0,
            listing.phone_normalized or "",
        )
        entries.append(
            {
                # Log-safe projection (phones masked) + fingerprints so the
                # pipeline can dedup without re-parsing the raw payloads.
                **listing.redacted(),
                "listing_url": listing.listing_url,
                "fingerprint": fp,
                "owner_fingerprint": ofp,
                "classification": {
                    "stage": verdict.stage,
                    "classifier": verdict.classifier,
                    "owner_confidence": verdict.owner_confidence,
                    "is_owner": verdict.is_owner,
                    "reasons": verdict.reasons,
                },
            }
        )
    return entries


# ── apply (opt-in writes) ──────────────────────────────────────────────
def apply_rows(listings: List[PropertyListing], supabase: Any) -> Dict[str, Any]:
    """Push non-duplicate OWNER listings to ``listings`` via upsert_listing.

    In-batch dedup on the layer-2 fingerprint (the DB unique index
    ``uq_listings_dupe_check_hash`` is the final guard via upsert
    on_conflict). Listings without a compound are skipped — ``compound`` is
    NOT NULL and the no-fabrication doctrine forbids inventing one.
    """
    created: List[Dict[str, str]] = []
    skipped: List[Dict[str, str]] = []
    errors: List[Dict[str, str]] = []
    seen_hashes: set = set()
    for listing in listings:
        if listing.source_type != "owner":
            continue
        if not listing.compound:
            skipped.append({"unit_code": listing.unit_code, "reason": "no compound (NOT NULL)"})
            continue
        fp = fingerprint(
            listing.compound,
            listing.unit_type or "",
            listing.deal_type or "sale",
            listing.bedrooms or 0,
            listing.area_sqm or 0.0,
            listing.price_egp or 0.0,
        )
        if fp in seen_hashes:
            skipped.append({"unit_code": listing.unit_code, "reason": "duplicate in batch"})
            continue
        seen_hashes.add(fp)
        row: Dict[str, Any] = {
            "dupe_check_hash": fp,
            "title": (listing.title or "")[:280],
            "compound": listing.compound,
            "property_type": listing.unit_type or None,
            "deal_type": listing.deal_type if listing.deal_type in ("sale", "rent", "resale", "primary") else "sale",
            "price": listing.price_egp or 0,
            "bedrooms": listing.bedrooms or 0,
            "bathrooms": listing.bathrooms or 0,
            "area_sqm": listing.area_sqm or 0,
            "finishing_type": listing.finishing or None,
            "status": "pending",  # moderation gate — hunter finds, staff verifies
            "owner_type": "Owner",
            "owner_phone": listing.phone_normalized or None,
            "owner_name": listing.owner_name or None,
            "source_channel": "direct",
            "sync_source": f"owner-hunter-{listing.source}",
            "photos": listing.photos[:12],
            "img": listing.photos[0] if listing.photos else None,
            "raw_data": {
                "listing_url": listing.listing_url,
                "external_id": listing.external_id,
                "floor": listing.floor,
                "payment_terms": listing.payment_terms,
                "owner_confidence": listing.owner_confidence,
            },
        }
        try:
            supabase.upsert_listing(row, on_conflict="dupe_check_hash")
            created.append({"unit_code": listing.unit_code, "fingerprint": fp})
        except Exception as exc:  # noqa: BLE001 — collect, never abort batch
            errors.append({"unit_code": listing.unit_code, "error": str(exc)[:300]})
    return {"created": created, "skipped": skipped, "errors": errors}


# ── automation_runs heartbeat (apply runs only) ────────────────────────
def write_run_heartbeat(
    supabase: Any,
    report: Dict[str, Any],
    *,
    started_at: str,
    live: bool,
) -> bool:
    """Record this run in the ``automation_runs`` ledger (job='hunter').

    PII-safe by construction: the summary carries counts only. Best-effort —
    a heartbeat failure never fails the hunt (returns False).
    """
    apply_report = report.get("apply")
    apply_errors = []
    if isinstance(apply_report, dict):
        apply_errors = list(apply_report.get("errors") or [])
    try:
        supabase.insert_automation_run(
            {
                "job": "hunter",
                "trigger_source": "engine-cli",
                "status": "failed" if apply_errors else "success",
                "started_at": started_at,
                "finished_at": datetime.now(timezone.utc).isoformat(),
                "summary": {
                    **dict(report.get("summary") or {}),
                    "mode": report.get("mode"),
                    "live": live,
                },
                "error": "; ".join(str(e.get("error") or "") for e in apply_errors[:3]) or None,
            }
        )
        return True
    except Exception as exc:  # noqa: BLE001 — heartbeat is best-effort
        print(f"[hunter] automation_runs heartbeat skipped: {exc}")
        return False


# ── main hunt ──────────────────────────────────────────────────────────
def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        prog="engines.hunter.run",
        description="Sierra Estates owner-direct hunter (dry-run by default)",
    )
    parser.add_argument(
        "--sources",
        default="dubizzle,bayut,aqarmap,facebook,whatsapp",
        help=f"comma-separated subset of {','.join(ALL_SOURCES)}",
    )
    parser.add_argument("--max-items", type=int, default=None, help="cap listings per run")
    parser.add_argument("--live", action="store_true", help="allow network fetches (default: fixtures)")
    parser.add_argument("--apply", action="store_true", help="push owner listings to Supabase (server envs only)")
    parser.add_argument("--out", default="", help="report path (default engines/hunter/state/hunt-report.json)")
    parser.add_argument("--wa-dir", default="", help="WhatsApp exports dir override")
    parser.add_argument("--wa-inventory", default="", help="inventory JSON for the owners-dm report matching")
    args = parser.parse_args(argv)

    started_at = datetime.now(timezone.utc).isoformat()
    settings = get_settings()
    sources = [s.strip() for s in args.sources.split(",") if s.strip()]
    unknown = [s for s in sources if s not in ALL_SOURCES]
    if unknown:
        print(f"[hunter] unknown sources: {', '.join(unknown)} (valid: {', '.join(ALL_SOURCES)})", file=sys.stderr)
        return 1
    out_path = Path(args.out) if args.out else DEFAULT_OUT

    # ── pacing / breaker decisions (printed, per spec) ──────────────────
    scheduler = PacingScheduler(config=settings.hunter)
    breaker = CircuitBreaker(config=settings.hunter)
    breaker_open = breaker.is_open()
    quiet = scheduler.is_quiet_hour()
    print(
        f"[hunter] circuit breaker: {'OPEN until ' + str(breaker.snapshot()['open_until']) if breaker_open else 'closed'}"
        f" · quiet hours: {'ACTIVE — live traffic deferred' if quiet else 'off'}"
    )
    live = bool(args.live) and not breaker_open and not quiet
    if args.live and breaker_open:
        print("[hunter] breaker OPEN — downgrading this run to fixtures/dry mode")
    elif args.live and quiet:
        # Honor the quiet-hours doctrine: NO traffic at all (02:00–07:00
        # Cairo). A CLI run defers instead of sleeping for hours; the
        # daemon-style loop uses PacingScheduler.sleep_until_action_allowed().
        print(
            "[hunter] quiet hours ACTIVE — live fetching deferred; "
            "rerun after the quiet window or use the scheduler loop"
        )

    # ── broker filter (history provider best-effort) ────────────────────
    history = InMemoryBrokerHistory()
    supabase: Optional[Any] = None
    if settings.supabase_url:
        try:
            from engines.common.supabase_rest import SupabaseRest

            supabase = SupabaseRest(
                settings, allow_service_writes=bool(args.apply)
            )
            history = SupabaseBrokerHistory(supabase)
        except Exception as exc:  # noqa: BLE001 — offline runs skip history
            print(f"[hunter] history provider offline ({exc}) — rule gate runs keyword-only")
            supabase = None
    broker_filter = BrokerFilter(
        settings, history=history, use_llm=settings.classifier.provider != "heuristic"
    )

    all_listings: List[PropertyListing] = []
    adapter_notes: List[str] = []
    per_source: Dict[str, int] = {}
    fixtures_used = False

    # ── portal / facebook adapters ────────────────────────────────────
    for source in sources:
        if source == "whatsapp":
            continue  # handled below (person-level, not listing cards)
        try:
            adapter = build_adapter(source, live=live, settings=settings)
        except Exception as exc:  # noqa: BLE001
            adapter_notes.append(f"{source}: adapter unavailable — {exc}")
            continue
        try:
            listings = adapter.run(max_items=args.max_items)
        except Exception as exc:  # noqa: BLE001 — one source failing ≠ run failing
            adapter_notes.append(f"{source}: run failed — {exc}")
            continue
        per_source[source] = len(listings)
        all_listings.extend(listings)
        adapter_notes.extend(f"{source}: {note}" for note in adapter.notes)
        fixtures_used = fixtures_used or bool(getattr(adapter, "used_fixtures", False))

    # ── whatsapp (exports primary; per-candidate classification) ────────
    whatsapp_report: Optional[Dict[str, Any]] = None
    wa_candidates_classified = 0
    if "whatsapp" in sources:
        from engines.hunter.adapters.whatsapp_dm_owners import (
            build_report as wa_build_report,
            scan_dir,
        )

        wa_dir = args.wa_dir or settings.hunter.whatsapp_exports_dir
        outcome = scan_dir(wa_dir, settings.hunter.whatsapp_since, settings.hunter.whatsapp_until)
        inventory: List[Dict[str, Any]] = []
        if args.wa_inventory:
            try:
                inventory = json.loads(Path(args.wa_inventory).read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                adapter_notes.append(f"whatsapp: inventory unreadable — {exc}")
        whatsapp_report = wa_build_report(outcome, inventory)
        per_source["whatsapp"] = len(outcome.candidates)
        # Classify each DM candidate's latest evidence with the SAME filter.
        for candidate in outcome.candidates:
            verdict = broker_filter.evaluate(
                candidate.message_text, candidate.name, candidate.phone_normalized
            )
            evidence = dict(candidate.evidence or {})
            evidence["classification"] = {
                "stage": verdict.stage,
                "owner_confidence": verdict.owner_confidence,
                "is_owner": verdict.is_owner,
            }
            candidate.evidence = evidence
            if verdict.is_owner:
                wa_candidates_classified += 1

    entries = classify_listings(all_listings, broker_filter)
    owners = [e for e in entries if e["classification"]["is_owner"]]
    brokers = [e for e in entries if e["source_type"] == "broker"]
    below = [e for e in entries if e["source_type"] == "unknown"]

    nothing_found = not all_listings and not (whatsapp_report and whatsapp_report["ownersTargeted"])
    # Offline dry-run with NO fixtures anywhere → informational plan print.
    plan_only = nothing_found and not args.live and not fixtures_used
    if plan_only:
        print("[hunter] no local fixtures found — printing the LIVE plan (no fetches made):")
        for source in sources:
            if source == "whatsapp":
                print(f"[hunter] whatsapp: would scan exports dir '{args.wa_dir or settings.hunter.whatsapp_exports_dir}' "
                      f"({settings.hunter.whatsapp_since} → {settings.hunter.whatsapp_until})")
                continue
            try:
                adapter = build_adapter(source, live=False, settings=settings)
                print(f"[hunter] {adapter.would_do_description()}")
            except Exception:  # noqa: BLE001
                pass
        for note in adapter_notes:
            print(f"[hunter] note: {mask_phone_in_text(note)}")

    report: Dict[str, Any] = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "mode": "apply" if args.apply else "dry-run",
        "live": live,
        "sources": sources,
        "circuit_breaker": breaker.snapshot(),
        "quiet_hour": quiet,
        "summary": {
            "candidates": len(entries),
            "owners": len(owners),
            "brokers_rejected": len(brokers),
            "below_confidence": len(below),
            "whatsapp_owner_candidates": wa_candidates_classified,
            "per_source": per_source,
        },
        "listings": entries,
        "notes": [mask_phone_in_text(n) for n in adapter_notes],
    }
    if whatsapp_report is not None:
        report["whatsapp"] = whatsapp_report

    # ── apply (opt-in) ────────────────────────────────────────────────
    if args.apply:
        if supabase is None:
            print(
                "[hunter] --apply requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (server env)",
                file=sys.stderr,
            )
            report["apply"] = {"error": "supabase not configured"}
        else:
            report["apply"] = apply_rows(all_listings, supabase)

    try:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(
            json.dumps(report, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )
    except OSError as exc:
        print(f"[hunter] cannot write report: {exc}", file=sys.stderr)
        return 1

    # ── automation_runs heartbeat (apply runs only; PII-safe) ──────────
    if args.apply and supabase is not None:
        write_run_heartbeat(supabase, report, started_at=started_at, live=live)

    # ── summary (PII-safe) ────────────────────────────────────────────
    print("═" * 60)
    print(f"[hunter] mode={'APPLY' if args.apply else 'DRY-RUN'} live={live} sources={','.join(sources)}")
    print(
        f"[hunter] candidates={len(entries)} owners={len(owners)} "
        f"brokers_rejected={len(brokers)} below_confidence={len(below)}"
    )
    if whatsapp_report:
        print(
            f"[hunter] whatsapp: chats={whatsapp_report['chatsScanned']} "
            f"groups_skipped={whatsapp_report['groupsSkipped']} "
            f"owners_targeted={whatsapp_report['ownersTargeted']}"
        )
    print(f"[hunter] report: {out_path}")
    print("═" * 60)

    apply_report = report.get("apply")
    if args.apply and isinstance(apply_report, dict) and (
        apply_report.get("errors") or apply_report.get("error")
    ):
        return 1  # writes attempted but failed / not configured under --apply
    if plan_only:
        return 0  # informational offline plan print (spec: "print what they WOULD do and exit 0")
    return 2 if nothing_found else 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
