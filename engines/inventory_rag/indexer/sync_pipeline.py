"""Consolidation + sync pipeline — DRY-RUN by default, ``--apply`` to write.

Stages (each independently planned; writes only under ``--apply``):

  1. ``consolidate_sheet_tabs`` — read the working spreadsheet's scattered
     tabs through ``SheetsGateway.list_tabs()`` and classify them per the
     ``scripts/ops/sheets-consolidation-plan.mjs`` doctrine: masters keep /
     owner-status tabs merge into ``Owners Master`` / legacy inventory merges
     into ``Master_Inventory`` / unknown tabs go to ``archive-review``.
     NOTHING is ever deleted. Merges are emitted as a plan; applying them
     goes through ``append_rows``/``upsert_units`` only.
  2. ``match_upsert_owners`` — normalize owner phones
     (``normalize_egypt_phone``) and upsert into ``owners`` keyed by
     ``primary_mobile`` (POST with ``on_conflict=primary_mobile``,
     Prefer: resolution=merge-duplicates semantics) — service-enabled
     ``--apply`` runs only.
  3. ``sync_owner_units_to_airtable`` — owner listings (``owner_type='Owner'``)
     with photos → ``AirtableClient.unit_to_airtable_fields`` + upsert on
     ``Code`` (PATCH-by-filter then POST), batched with per-record error
     isolation. Dry-run prints the planned field dicts with phones masked.
  4. ``incremental_vector_index`` — re-embedding of fresh rows into
     ``embedding_768``. Two documented paths (see ``reembed_plan``):
     the operator command ``node scripts/generate-supabase-embeddings.ts
     --ids …``, and — when ``GOOGLE_GENAI_API_KEY`` is present — a direct
     ``Embedder.embed`` + SupabaseRest PATCH guarded by ``--apply``.

CLI::

    python -m engines.inventory_rag.indexer.sync_pipeline \
        --snapshot listings.json [--apply] [--tabs plan.json] \
        [--incoming harvested.json] [--out engines/hunter/state/sync-report.json]

``--snapshot`` is the KnownIndex listings snapshot (SupabaseRest.select
columns or a JSON file for offline runs). The report is ALWAYS written to
``--out`` (default ``engines/hunter/state/sync-report.json``).
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from engines.common.airtable_client import AirtableClient
from engines.common.arabic import normalize_egypt_phone
from engines.common.config import ENGINE_STATE_DIR, Settings, get_settings
from engines.common.logging_utils import get_logger, mask_phone_in_text
from engines.common.sheets_gateway import SheetsGateway
from engines.common.supabase_rest import SupabaseError, SupabaseRest
from engines.inventory_rag.indexer.dedup_guard import (
    KNOWN_INDEX_COLUMNS,
    DedupGuard,
    KnownIndex,
    build_upsert_row,
)
from engines.inventory_rag.retrieval.embedder import Embedder

logger = get_logger("inventory_rag.sync")

DEFAULT_REPORT_PATH = ENGINE_STATE_DIR / "sync-report.json"

# ── Sheets tab consolidation doctrine (ported from the .mjs planner) ────────
MASTER_TABS = (
    "Master_Inventory",
    "Owners Master",
    "Client_Requests",
    "Careers_Applicants",
    "Real_Available_Units",
)
OWNER_STATUS_TAB_RE = re.compile(
    r"^(available|negotiating|brokers?|inactive|no[_\s-]?reply|general[_\s-]?reply"
    r"|owner[_\s-]?(available|rent|resale)|ملاك)",
    re.IGNORECASE,
)
LEGACY_INVENTORY_RE = re.compile(
    r"^(units?|sheet ?1|inventory(?![-_ ]?os)|listings?|real[_\s-]?units"
    r"|master(?![_\s-]?inventory))",
    re.IGNORECASE,
)
PROTECTED_RE = re.compile(r"^(requests|applicants|careers|pipeline|logs?|audit)", re.IGNORECASE)
ARCHIVE_TARGET = "archive-review"


def classify_tab(name: str) -> Dict[str, str]:
    """Classify one tab: keep / merge→Owners Master / merge→Master_Inventory / archive."""
    n = str(name or "").strip()
    if any(m.lower() == n.lower() for m in MASTER_TABS):
        return {"action": "keep", "target": n, "note": "master layout tab"}
    if OWNER_STATUS_TAB_RE.search(n):
        return {"action": "merge", "target": "Owners Master", "note": "owner status → Status column"}
    if LEGACY_INVENTORY_RE.search(n):
        return {"action": "merge", "target": "Master_Inventory", "note": "unit rows → Unit_Code keyed rows"}
    if PROTECTED_RE.search(n):
        return {"action": "keep", "target": n, "note": "protected intake/audit tab"}
    return {"action": "archive", "target": ARCHIVE_TARGET, "note": "unrecognized — never auto-deleted"}


def consolidate_sheet_tabs(
    sheets: Optional[SheetsGateway],
    inventory_sheet_id: str = "",
    *,
    tab_names: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Plan the tab consolidation. READ-ONLY — emits a plan, writes nothing.

    ``sheets`` may be ``None`` (offline): pass ``tab_names`` explicitly, e.g.
    from ``--tabs plan.json``. Mirrors scripts/ops/sheets-consolidation-plan.mjs
    doctrine: unknown tabs are ARCHIVED for operator review, never deleted.
    """
    source = "offline (explicit tab names)"
    if tab_names is None:
        if sheets is None:
            tab_names = []
            source = "unavailable (no sheets gateway and no --tabs file)"
        else:
            tab_names = [str(t) for t in sheets.list_tabs()]
            source = "live sheets gateway (list_tabs)"
    entries = []
    for name in tab_names:
        verdict = classify_tab(name)
        entries.append(
            {
                "tab": name,
                "action": verdict["action"],
                "target": verdict["target"],
                "note": verdict["note"],
            }
        )
    summary = {
        "tabs_total": len(entries),
        "keep": sum(1 for e in entries if e["action"] == "keep"),
        "merge": sum(1 for e in entries if e["action"] == "merge"),
        "archive": sum(1 for e in entries if e["action"] == "archive"),
    }
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "mode": "READ-ONLY plan — nothing is written, renamed or deleted",
        "inventory_sheet_id": inventory_sheet_id or None,
        "tab_source": source,
        "master_layout": list(MASTER_TABS),
        "summary": summary,
        "tabs": entries,
        "apply_note": (
            "Apply only under --apply via append_rows/upsert_units; archiving "
            "means moving a tab aside for review — NEVER deletion."
        ),
    }


# ── owners upsert ───────────────────────────────────────────────────────────
def _owner_rows_from_listings(rows: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    """Extract (owner_name, primary_mobile) pairs from listing rows."""
    out: Dict[str, Dict[str, str]] = {}
    for row in rows:
        phone = normalize_egypt_phone(str(row.get("owner_phone") or ""))
        if not phone:
            continue
        name = str(row.get("owner_name") or "").strip() or f"مالك {phone}"
        existing = out.get(phone)
        if existing is None or (not existing["owner_name"].startswith("مالك ") and not name.startswith("مالك ")):
            out[phone] = {"owner_name": name, "primary_mobile": phone}
    return list(out.values())


def match_upsert_owners(
    owner_rows: List[Dict[str, Any]],
    supabase: Optional[SupabaseRest] = None,
    *,
    apply: bool = False,
) -> Dict[str, Any]:
    """Plan (and under ``--apply`` perform) the ``owners`` upsert by phone.

    Phones are normalized with ``normalize_egypt_phone``; rows upsert keyed
    on ``primary_mobile`` via the REST client's POST to ``owners`` with
    ``on_conflict=primary_mobile`` (Prefer: resolution=merge-duplicates
    semantics). Writes require the service-enabled client (``--apply``).
    """
    normalized = _owner_rows_from_listings(owner_rows)
    report: Dict[str, Any] = {
        "planned": [
            {
                "owner_name": row["owner_name"],
                "primary_mobile": row["primary_mobile"],
            }
            for row in normalized
        ],
        "skipped_unnormalizable": len(owner_rows) - len(normalized),
        "applied": 0,
        "mode": "dry-run" if not apply else "apply",
    }
    if apply and supabase is not None and normalized:
        # Audited service-write gate — same doctrine as upsert_listing.
        supabase._require_service()  # noqa: SLF001 (no public wrapper exists)
        for row in normalized:
            try:
                # Generic upsert carries Prefer: resolution=merge-duplicates
                # so on_conflict=primary_mobile merges instead of 409.
                supabase.upsert(  # noqa: SLF001
                    "owners",
                    {
                        "owner_name": row["owner_name"],
                        "primary_mobile": row["primary_mobile"],
                        "last_sync_at": datetime.now(timezone.utc).isoformat(),
                    },
                    on_conflict="primary_mobile",
                )
                report["applied"] += 1
            except SupabaseError as exc:
                logger.warning("owners upsert failed for a row: %s", exc)
        report["errors"] = len(normalized) - report["applied"]
    return report


# ── airtable mirror ─────────────────────────────────────────────────────────
def sync_owner_units_to_airtable(
    listing_rows: List[Dict[str, Any]],
    airtable: Optional[AirtableClient] = None,
    *,
    apply: bool = False,
) -> Dict[str, Any]:
    """Mirror owner units (owner_type='Owner' with photos) into Airtable.

    Batched with PER-RECORD ERROR ISOLATION — one bad record never aborts the
    batch. Dry-run plans the exact field dicts with phones masked.
    """
    eligible = [
        row
        for row in listing_rows
        if (row.get("owner_type") or "") == "Owner" and (row.get("photos") or row.get("img"))
    ]
    plan: List[Dict[str, Any]] = []
    errors: List[Dict[str, str]] = []
    synced = 0
    for row in eligible:
        photos = list(row.get("photos") or [])
        if not photos and row.get("img"):
            photos = [row["img"]]
        fields = AirtableClient.unit_to_airtable_fields(row, photos)
        masked = dict(fields)
        if masked.get("Owner_Phone"):
            masked["Owner_Phone"] = mask_phone_in_text(str(masked["Owner_Phone"]))
        code = fields.get("Code") or ""
        entry = {"code": code, "fields": masked, "action": "planned"}
        if apply and airtable is not None and code:
            try:
                outcome = airtable.upsert_unit(fields, code)
                entry["action"] = outcome.get("action", "unknown")
                synced += 1
            except Exception as exc:  # per-record isolation
                entry["action"] = "error"
                errors.append({"code": code, "error": str(exc)[:300]})
        plan.append(entry)
    if not apply:
        for entry in plan:
            preview = json.dumps(entry["fields"], ensure_ascii=False, default=str)
            print(f"[airtable dry-run] {entry['code']}: {preview}")
    return {
        "mode": "dry-run" if not apply else "apply",
        "eligible": len(eligible),
        "synced": synced,
        "errors": errors,
        "plan": plan,
    }


# ── re-embedding ────────────────────────────────────────────────────────────
def reembed_plan(listing_rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Emit the exact operator command + optional direct-embed plan.

    PATH A (operator command — always available, audited script):
      ``node scripts/generate-supabase-embeddings.ts --ids id1,id2,…``
      (the script re-embeds pending rows into ``listings.embedding_768`` with
      the same gemini-embedding-001 / 768-dim contract as this engine).

    PATH B (direct, only when GOOGLE_GENAI_API_KEY is present): the engine
    embeds each row's searchable text with ``Embedder.embed`` and PATCHes
    ``embedding_768`` through SupabaseRest — guarded by ``--apply`` (see
    ``incremental_vector_index``).
    """
    ids = [str(r.get("id")) for r in listing_rows if r.get("id")]
    command = (
        "node scripts/generate-supabase-embeddings.ts --ids " + ",".join(ids)
        if ids
        else "node scripts/generate-supabase-embeddings.ts --continuous"
    )
    settings = get_settings()
    return {
        "listing_ids": ids,
        "operator_command": command,
        "direct_embed_available": bool(settings.gemini_api_key),
        "paths": {
            "a_operator_command": (
                "Run the emitted command from the repo root (same model + "
                "dimensions as the query side: gemini-embedding-001, 768)."
            ),
            "b_direct_embed": (
                "With GOOGLE_GENAI_API_KEY set, run this pipeline with "
                "--apply to embed via engines.inventory_rag.retrieval.embedder "
                "and PATCH embedding_768 through SupabaseRest."
            ),
        },
    }


def incremental_vector_index(
    listing_rows: List[Dict[str, Any]],
    supabase: Optional[SupabaseRest] = None,
    gemini_key: str = "",
    *,
    apply: bool = False,
) -> Dict[str, Any]:
    """Plan (and under ``--apply`` perform) re-embedding into embedding_768."""
    plan = reembed_plan(listing_rows)
    plan["mode"] = "dry-run" if not apply else "apply"
    plan["embedded"] = 0
    plan["errors"] = []
    if not apply:
        return plan
    embedder = Embedder(gemini_key)
    if not embedder.is_configured() or supabase is None:
        plan["errors"].append(
            "direct embed unavailable (no GOOGLE_GENAI_API_KEY or no supabase) — use the operator command"
        )
        return plan
    supabase._require_service()  # noqa: SLF001 — audited service-write gate
    for row in listing_rows:
        listing_id = row.get("id")
        if not listing_id:
            continue
        text = " ".join(
            str(part)
            for part in (row.get("title"), row.get("compound"), row.get("property_type"), row.get("location_area"))
            if part
        )
        vector = embedder.embed(text)
        if vector is None:
            plan["errors"].append(f"embed failed for {listing_id} (no fake vector — §21)")
            continue
        try:
            supabase._request(  # noqa: SLF001 — PATCH embedding_768
                "PATCH",
                f"listings?id=eq.{listing_id}",
                use_service=True,
                json_body={"embedding_768": vector},
            )
            plan["embedded"] += 1
        except SupabaseError as exc:
            plan["errors"].append(f"patch failed for {listing_id}: {exc}")
    embedder.save_cache()
    return plan


# ── CLI ─────────────────────────────────────────────────────────────────────
def load_index_snapshot(supabase: SupabaseRest) -> List[Dict[str, Any]]:
    """Fetch the KnownIndex snapshot from live Supabase (read-only, anon).

    Column contract: ``KNOWN_INDEX_COLUMNS`` (dedup_guard) — the minimal set
    the 2-layer guard needs.
    """
    return supabase.select("listings", columns=KNOWN_INDEX_COLUMNS)


def _load_json(path: str) -> Any:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _load_snapshot_rows(path: str) -> List[Dict[str, Any]]:
    data = _load_json(path)
    if isinstance(data, dict):
        data = data.get("rows") or data.get("listings") or []
    return list(data)


def _listing_from_harvested(row: Dict[str, Any]):
    """Best-effort PropertyListing from a harvested-row dict (offline CLI)."""
    from engines.common.models import PropertyListing

    return PropertyListing(
        source=str(row.get("source") or "manual"),
        source_type=str(row.get("source_type") or "unknown"),
        external_id=row.get("external_id"),
        listing_url=row.get("listing_url"),
        title=str(row.get("title") or ""),
        description=str(row.get("description") or ""),
        compound=str(row.get("compound") or ""),
        district=str(row.get("district") or row.get("location_area") or ""),
        city=str(row.get("city") or ""),
        unit_type=str(row.get("unit_type") or row.get("property_type") or ""),
        deal_type=str(row.get("deal_type") or ""),
        area_sqm=row.get("area_sqm"),
        floor=row.get("floor"),
        finishing=str(row.get("finishing") or ""),
        bedrooms=row.get("bedrooms"),
        bathrooms=row.get("bathrooms"),
        price_egp=row.get("price_egp") or row.get("price"),
        phone_raw=str(row.get("phone_raw") or row.get("owner_phone") or ""),
        owner_name=str(row.get("owner_name") or ""),
        photos=list(row.get("photos") or []),
        raw=row.get("raw") or {},
    )


def build_report(
    snapshot_rows: List[Dict[str, Any]],
    *,
    incoming_rows: Optional[List[Dict[str, Any]]] = None,
    tabs_plan: Optional[Dict[str, Any]] = None,
    tab_names: Optional[List[str]] = None,
    settings: Optional[Settings] = None,
    apply: bool = False,
) -> Dict[str, Any]:
    """Assemble the full sync report (consolidation + dedup + owners + airtable + reembed)."""
    settings = settings or get_settings()
    index = KnownIndex(snapshot_rows)

    # 1. sheets consolidation plan (live gateway when configured, else --tabs)
    sheets = None
    try:
        sheets = SheetsGateway(settings)
    except Exception:
        sheets = None  # ConfigUnavailableError → degrade to dry-run/offline
    consolidation = (
        tabs_plan
        if tabs_plan is not None
        else consolidate_sheet_tabs(sheets, settings.inventory_sheet_id, tab_names=tab_names)
    )

    # 2. dedup plan over the incoming harvested listings
    if incoming_rows:
        listings = [_listing_from_harvested(r) for r in incoming_rows]
        guard = DedupGuard()
        dedup_result = guard.process(listings, index)
        dedup_plan = {
            "index_size": len(index),
            "created": dedup_result.created,
            "updated": dedup_result.updated,
            "duplicates": dedup_result.duplicates,
            "plans": guard.last_plans,
            "upsert_rows": [build_upsert_row(l) for l in listings]
            if apply
            else "dry-run: build_upsert_row payloads not expanded (pass --apply)",
        }
    else:
        dedup_plan = {
            "index_size": len(index),
            "note": "no incoming harvested listings (pass --incoming file.json)",
        }

    # 3. owners upsert (from the snapshot's owner phones)
    supabase = None
    try:
        supabase = SupabaseRest(settings, allow_service_writes=apply)
    except SupabaseError:
        supabase = None
    owners = match_upsert_owners(snapshot_rows, supabase, apply=apply)

    # 4. airtable mirror for owner units with photos
    airtable = None
    try:
        airtable = AirtableClient(settings)
    except Exception:
        airtable = None
    airtable_report = sync_owner_units_to_airtable(snapshot_rows, airtable, apply=apply)

    # 5. re-embedding plan (+ direct embed under --apply)
    reembed = incremental_vector_index(
        [r for r in snapshot_rows if r.get("id")],
        supabase,
        settings.gemini_api_key,
        apply=apply,
    )

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "mode": "apply" if apply else "dry-run (default — writes require --apply)",
        "snapshot_rows": len(snapshot_rows),
        "consolidation": consolidation,
        "dedup": dedup_plan,
        "owners_upsert": owners,
        "airtable": airtable_report,
        "reembed": reembed,
    }


def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    snapshot_path = ""
    tabs_path = ""
    incoming_path = ""
    out_path = str(DEFAULT_REPORT_PATH)
    apply = False
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == "--snapshot":
            i += 1
            snapshot_path = argv[i]
        elif arg == "--tabs":
            i += 1
            tabs_path = argv[i]
        elif arg == "--incoming":
            i += 1
            incoming_path = argv[i]
        elif arg == "--out":
            i += 1
            out_path = argv[i]
        elif arg == "--apply":
            apply = True
        elif arg in ("-h", "--help"):
            print(__doc__)
            return 0
        else:
            print(f"error: unknown argument {arg!r}", file=sys.stderr)
            return 1
        i += 1

    if not snapshot_path:
        print(
            "usage: python -m engines.inventory_rag.indexer.sync_pipeline "
            "--snapshot listings.json [--apply] [--tabs plan.json] "
            "[--incoming harvested.json] [--out report.json]",
            file=sys.stderr,
        )
        return 2

    try:
        snapshot_rows = _load_snapshot_rows(snapshot_path)
    except (OSError, ValueError) as exc:
        print(f"error: cannot read snapshot {snapshot_path}: {exc}", file=sys.stderr)
        return 1

    tabs_plan = None
    tab_names = None
    if tabs_path:
        try:
            tabs_data = _load_json(tabs_path)
            if isinstance(tabs_data, dict) and "tabs" in tabs_data:
                tab_names = [t.get("tab") or t.get("name") for t in tabs_data["tabs"]]
                tab_names = [t for t in tab_names if t]
            elif isinstance(tabs_data, list):
                tab_names = [str(t) for t in tabs_data]
            else:
                tabs_plan = tabs_data if isinstance(tabs_data, dict) else None
        except (OSError, ValueError) as exc:
            print(f"warning: cannot read tabs file {tabs_path}: {exc}", file=sys.stderr)

    incoming_rows = None
    if incoming_path:
        try:
            incoming_rows = _load_snapshot_rows(incoming_path)
        except (OSError, ValueError) as exc:
            print(f"error: cannot read incoming file {incoming_path}: {exc}", file=sys.stderr)
            return 1

    report = build_report(
        snapshot_rows,
        incoming_rows=incoming_rows,
        tabs_plan=tabs_plan,
        tab_names=tab_names,
        apply=apply,
    )

    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    print(f"sync-report written: {out} ({report['mode']})")
    print(
        f"  consolidation: {report['consolidation']['summary']} "
        f"| dedup index: {report['dedup'].get('index_size')} rows "
        f"| owners planned: {len(report['owners_upsert']['planned'])} "
        f"| airtable eligible: {report['airtable']['eligible']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
