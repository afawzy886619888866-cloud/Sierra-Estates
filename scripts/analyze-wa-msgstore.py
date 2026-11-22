#!/usr/bin/env python3
"""
Analyze decrypted WhatsApp Android SQLite databases (msgstore.db) to:
  1. Match all inbound owner replies after outreach timestamps in owner-outreach-ledger.jsonl
     and classify availability statuses in Arabic/English.
  2. Extract candidate property listing messages (direct-owner & group) with sender phone,
     chat/group context, and timestamp into phone-extracted-units.jsonl.

Usage:
  python scripts/analyze-wa-msgstore.py
  python scripts/analyze-wa-msgstore.py --db path/to/w4b/msgstore.db path/to/wa/msgstore.db
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DEFAULT_STATE_DIR = Path(r"H:\Sierra Estates\workflows\.state")
DEFAULT_LEDGER = DEFAULT_STATE_DIR / "owner-outreach-ledger.jsonl"
DEFAULT_BACKUPS_DIR = DEFAULT_STATE_DIR / "phone-backups"

ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")

RE_PHONE_CANDIDATE = re.compile(r"(?:\+?2?0|0)?1[0125]\d{8}")

AVAIL_RULES: list[tuple[str, re.Pattern[str]]] = [
    (
        "broker_excluded",
        re.compile(
            r"\b(broker|office|agency|commission)\b|بروكر|وسيط|مكتب\s*عقار|سمسار|عمول[ةه]|شرك[ةه]\s*تسويق",
            re.IGNORECASE,
        ),
    ),
    (
        "sold_or_unavailable",
        re.compile(
            r"\b(sold|rented|not\s+available|unavailable|closed)\b|اتبا?ع|اتاجر|اتأجر|مش\s*متاح|غير\s*متاح|خلاص\s*باع|توقف\s*البيع|لغيت|مش\s*للبيع|تم\s*(?:البيع|الايجار|التأجير|الحجز)",
            re.IGNORECASE,
        ),
    ),
    (
        "price_update",
        re.compile(
            r"السعر\s*(?:بقي|بقى|وصل|جديد|اتغير|زاد)|تعديل\s*السعر|مطلوب\s*\d+|سعر\s*جديد|\bnew\s*price\b",
            re.IGNORECASE,
        ),
    ),
    (
        "available",
        re.compile(
            r"\b(available|yes|still\s*available)\b|متاح[ةه]?|موجود[ةه]?|لسه\s*موجود|اه\s*متاح|أيوه|ايوه|تمام\s*متاح|للبيع\s*لسه|جاهز\s*للمعاين",
            re.IGNORECASE,
        ),
    ),
    (
        "follow_up",
        re.compile(
            r"كلمني|اتصل|بكره|بعدين|واتس|تفاصيل|\bcall\s+me\b|\blater\b|\bdetails\b",
            re.IGNORECASE,
        ),
    ),
]

LISTING_SIGNAL_RE = re.compile(
    r"(?:للبيع|للايجار|للإيجار|شقة|شقه|فيلا|فيلات|دوبلكس|بنتهاوس|توين|تاون|تجاري|اداري|عيادة|أرض|متر|م²|مليون|جنيه|أوفر|اوفر|مقدم|تقسيط|"
    r"\b(?:for\s+sale|for\s+rent|apartment|villa|duplex|penthouse|townhouse|twin\s*house|sqm|m2|egp|million|mivida|madinaty|hyde\s*park|palm\s*hills|mountain\s*view)\b)",
    re.IGNORECASE,
)


def normalize_egypt_phone(raw: str | None) -> str | None:
    if not raw:
        return None
    s = raw.translate(ARABIC_DIGITS)
    digits = re.sub(r"\D", "", s)
    if digits.startswith("0020"):
        digits = digits[2:]
    if digits.startswith("01") and len(digits) == 11:
        digits = "20" + digits[1:]
    elif digits.startswith("1") and len(digits) == 10 and digits[1] in "0125":
        digits = "20" + digits
    if digits.startswith("201") and len(digits) == 12 and digits[3] in "0125":
        return digits
    return None


def jid_to_phone(jid: str | None) -> str | None:
    if not jid:
        return None
    local = jid.split("@")[0].split(":")[0]
    return normalize_egypt_phone(local)


def parse_iso_ms(ts_str: str | None) -> int:
    if not ts_str:
        return 0
    try:
        dt = datetime.fromisoformat(ts_str.replace("Z", "+00:00"))
        return int(dt.timestamp() * 1000)
    except Exception:
        return 0


def ms_to_iso(ms: int | float | None) -> str | None:
    if not ms:
        return None
    val = float(ms)
    # WhatsApp timestamps are in ms (> 1e12) or seconds
    if val < 1e11:
        val *= 1000.0
    return datetime.fromtimestamp(val / 1000.0, tz=timezone.utc).isoformat()


def classify_reply(text: str) -> str:
    for label, pattern in AVAIL_RULES:
        if pattern.search(text):
            return label
    return "replied_other"


def load_outreach_ledger(ledger_path: Path) -> dict[str, list[dict[str, Any]]]:
    by_phone: dict[str, list[dict[str, Any]]] = {}
    if not ledger_path.exists():
        return by_phone
    with ledger_path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue
            phone = normalize_egypt_phone(rec.get("phone"))
            if not phone:
                continue
            by_phone.setdefault(phone, []).append(
                {
                    "phone": phone,
                    "code": rec.get("code"),
                    "at": rec.get("at"),
                    "at_ms": parse_iso_ms(rec.get("at")),
                    "recorded_avail": rec.get("avail"),
                    "session": rec.get("session"),
                }
            )
    return by_phone


def get_table_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    cur = conn.execute(f"PRAGMA table_info({table})")
    return {row[1] for row in cur.fetchall()}


def table_exists(conn: sqlite3.Connection, table: str) -> bool:
    cur = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=? LIMIT 1", (table,)
    )
    return cur.fetchone() is not None


def build_lid_to_pn_map(conn: sqlite3.Connection) -> dict[str, str]:
    mapping: dict[str, str] = {}
    if not table_exists(conn, "jid_map") or not table_exists(conn, "jid"):
        return mapping
    cols = get_table_columns(conn, "jid_map")
    if {"lid_row_id", "jid_row_id"}.issubset(cols):
        rows = conn.execute(
            """
            SELECT l.raw_string AS lid_jid, p.raw_string AS pn_jid
            FROM jid_map jm
            JOIN jid l ON l._id = jm.lid_row_id
            JOIN jid p ON p._id = jm.jid_row_id
            """
        ).fetchall()
        for lid_jid, pn_jid in rows:
            pn = jid_to_phone(pn_jid)
            if lid_jid and pn:
                mapping[lid_jid] = pn
    return mapping


def iter_messages(db_path: Path) -> tuple[str, list[dict[str, Any]]]:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        lid_map = build_lid_to_pn_map(conn)

        if table_exists(conn, "message") and table_exists(conn, "chat") and table_exists(conn, "jid"):
            msg_cols = get_table_columns(conn, "message")
            chat_cols = get_table_columns(conn, "chat")
            subj_col = "c.subject" if "subject" in chat_cols else "NULL"
            text_col = "m.text_data" if "text_data" in msg_cols else "NULL"
            type_col = "m.message_type" if "message_type" in msg_cols else "0"
            sender_join = (
                "LEFT JOIN jid sj ON sj._id = m.sender_jid_row_id"
                if "sender_jid_row_id" in msg_cols
                else ""
            )
            sender_sel = "sj.raw_string AS sender_jid" if sender_join else "NULL AS sender_jid"
            query = f"""
                SELECT
                    m._id AS msg_id,
                    m.from_me AS from_me,
                    m.timestamp AS ts,
                    {text_col} AS text_data,
                    {type_col} AS msg_type,
                    cj.raw_string AS chat_jid,
                    {subj_col} AS chat_subject,
                    {sender_sel}
                FROM message m
                JOIN chat c ON c._id = m.chat_row_id
                JOIN jid cj ON cj._id = c.jid_row_id
                {sender_join}
                WHERE {text_col} IS NOT NULL AND length(trim({text_col})) > 0
                ORDER BY m.timestamp ASC
            """
            rows = conn.execute(query).fetchall()
            out: list[dict[str, Any]] = []
            for r in rows:
                chat_jid = r["chat_jid"] or ""
                sender_jid = r["sender_jid"] or (chat_jid if "@s.whatsapp.net" in chat_jid or "@lid" in chat_jid else "")
                is_group = chat_jid.endswith("@g.us")
                sender_phone = jid_to_phone(sender_jid) or lid_map.get(sender_jid) or jid_to_phone(chat_jid)
                if not sender_phone and not is_group:
                    sender_phone = lid_map.get(chat_jid)
                ts_ms = int(r["ts"] or 0)
                if ts_ms < 1e11:
                    ts_ms *= 1000
                out.append(
                    {
                        "source_db": db_path.parent.name,
                        "msg_id": r["msg_id"],
                        "from_me": bool(r["from_me"]),
                        "ts_ms": ts_ms,
                        "ts_iso": ms_to_iso(ts_ms),
                        "chat_jid": chat_jid,
                        "chat_name": r["chat_subject"] or chat_jid,
                        "is_group": is_group,
                        "sender_jid": sender_jid,
                        "sender_phone": sender_phone,
                        "text": r["text_data"],
                    }
                )
            return "modern_message_table", out

        if table_exists(conn, "messages"):
            msg_cols = get_table_columns(conn, "messages")
            text_col = "data" if "data" in msg_cols else ("text_data" if "text_data" in msg_cols else None)
            if not text_col:
                return "legacy_unsupported", []
            rows = conn.execute(
                f"""
                SELECT _id, key_from_me, timestamp, key_remote_jid, remote_resource, {text_col} AS text_data
                FROM messages
                WHERE {text_col} IS NOT NULL AND length(trim({text_col})) > 0
                ORDER BY timestamp ASC
                """
            ).fetchall()
            out = []
            for r in rows:
                chat_jid = r["key_remote_jid"] or ""
                sender_jid = r["remote_resource"] or chat_jid
                is_group = chat_jid.endswith("@g.us")
                ts_ms = int(r["timestamp"] or 0)
                if ts_ms < 1e11:
                    ts_ms *= 1000
                out.append(
                    {
                        "source_db": db_path.parent.name,
                        "msg_id": r["_id"],
                        "from_me": bool(r["key_from_me"]),
                        "ts_ms": ts_ms,
                        "ts_iso": ms_to_iso(ts_ms),
                        "chat_jid": chat_jid,
                        "chat_name": chat_jid,
                        "is_group": is_group,
                        "sender_jid": sender_jid,
                        "sender_phone": jid_to_phone(sender_jid),
                        "text": r["text_data"],
                    }
                )
            return "legacy_messages_table", out

        return "unknown_schema", []
    finally:
        conn.close()


def discover_dbs(explicit: list[str] | None, backups_dir: Path) -> list[Path]:
    if explicit:
        return [Path(p) for p in explicit if Path(p).is_file()]
    found: list[Path] = []
    if backups_dir.exists():
        for p in sorted(backups_dir.rglob("*.db")):
            if "crypt" not in p.name.lower():
                found.append(p)
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description="Analyze decrypted WhatsApp msgstore.db backups.")
    parser.add_argument("--db", nargs="*", help="Explicit path(s) to decrypted msgstore.db SQLite file(s)")
    parser.add_argument("--ledger", default=str(DEFAULT_LEDGER), help="Path to owner-outreach-ledger.jsonl")
    parser.add_argument("--out-dir", default=str(DEFAULT_STATE_DIR), help="Directory to write analysis outputs")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    dbs = discover_dbs(args.db, DEFAULT_BACKUPS_DIR)
    if not dbs:
        print(f"No decrypted .db files found under {DEFAULT_BACKUPS_DIR}. Run pull-and-decrypt-phone-wa.ps1 with keys first.")
        return 0

    ledger = load_outreach_ledger(Path(args.ledger))
    print(f"Loaded {len(ledger)} unique contacted owner phones from {args.ledger}")

    inbound_by_phone: dict[str, list[dict[str, Any]]] = {}
    extracted_units: list[dict[str, Any]] = []
    seen_unit_keys: set[tuple[str, int, str]] = set()
    db_stats: list[dict[str, Any]] = []

    for db_path in dbs:
        schema_kind, messages = iter_messages(db_path)
        print(f"[{db_path}] schema={schema_kind}, text_messages={len(messages)}")
        db_stats.append({"db": str(db_path), "schema": schema_kind, "text_messages": len(messages)})

        for msg in messages:
            if not msg["from_me"] and msg["sender_phone"]:
                inbound_by_phone.setdefault(msg["sender_phone"], []).append(msg)

            text = msg["text"]
            if len(text) >= 35 and LISTING_SIGNAL_RE.search(text):
                phones_in_text = [
                    p for p in (normalize_egypt_phone(m) for m in RE_PHONE_CANDIDATE.findall(text)) if p
                ]
                dedup_key = (msg["chat_jid"], msg["ts_ms"], text[:80])
                if dedup_key not in seen_unit_keys:
                    seen_unit_keys.add(dedup_key)
                    extracted_units.append(
                        {
                            "source_db": msg["source_db"],
                            "ts": msg["ts_iso"],
                            "chat_jid": msg["chat_jid"],
                            "chat_name": msg["chat_name"],
                            "is_group": msg["is_group"],
                            "from_me": msg["from_me"],
                            "sender_phone": msg["sender_phone"],
                            "phones_in_text": sorted(set(phones_in_text)),
                            "text": text,
                        }
                    )

    reply_matches: list[dict[str, Any]] = []
    status_counts: dict[str, int] = {}

    for phone, entries in ledger.items():
        # Earliest outreach timestamp for this phone
        earliest_ms = min((e["at_ms"] for e in entries if e["at_ms"]), default=0)
        latest_entry = max(entries, key=lambda e: e["at_ms"] or 0)
        msgs = [m for m in inbound_by_phone.get(phone, []) if m["ts_ms"] >= earliest_ms and not m["is_group"]]
        if not msgs:
            status_counts["no_reply_found_in_dbs"] = status_counts.get("no_reply_found_in_dbs", 0) + 1
            continue
        combined_text = "\n".join(m["text"] for m in msgs[-5:])
        classified = classify_reply(combined_text)
        status_counts[classified] = status_counts.get(classified, 0) + 1
        reply_matches.append(
            {
                "phone": phone,
                "unit_code": latest_entry.get("code"),
                "recorded_avail": latest_entry.get("recorded_avail"),
                "classified_status": classified,
                "outreach_at": latest_entry.get("at"),
                "last_reply_at": msgs[-1]["ts_iso"],
                "reply_count": len(msgs),
                "source_db": msgs[-1]["source_db"],
                "sample_replies": [m["text"][:400] for m in msgs[-3:]],
            }
        )

    summary_path = out_dir / "phone-owner-replies-summary.json"
    summary_payload = {
        "generated_at": datetime.now(tz=timezone.utc).isoformat(),
        "databases": db_stats,
        "ledger_unique_owners": len(ledger),
        "owners_with_replies": len(reply_matches),
        "status_counts": status_counts,
        "replies": reply_matches,
    }
    summary_path.write_text(json.dumps(summary_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    units_path = out_dir / "phone-extracted-units.jsonl"
    with units_path.open("w", encoding="utf-8") as uf:
        for item in extracted_units:
            uf.write(json.dumps(item, ensure_ascii=False) + "\n")

    print(f"Wrote {len(reply_matches)} owner reply records -> {summary_path}")
    print(f"Status counts: {status_counts}")
    print(f"Wrote {len(extracted_units)} candidate unit messages -> {units_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
