"""
stable-sheet-supabase-sync.py
───────────────────────────────────────────────────────────────────────────────
Stable, zero-403 Sheet <-> Supabase <-> Map Inventory sync for Sierra Estates.

What it does:
  1. Reads `Master_Inventory` (A:Y) and `Available_Units` (A:U) via authenticated
     `gsheets` CLI (no Apps Script 403 or missing Service Account JSON).
  2. Backfills Photo URLs from `Available_Units` into `Master_Inventory` if missing.
  3. Upserts new units from `Master_Inventory` into Supabase `public.listings`
     (keyed by `dupe_check_hash = sha256('sierra-units|' + Unit_Code)`).
     - Unverified rows land as `publish_status = 'REVIEW_REQUIRED'`.
     - Verified `Available_Units` rows with valid compound + real price (>0, not stub)
       are promoted to `publish_status = 'PUBLISHABLE'`, `status = 'active'` so
       they appear on the Client Map & Inventory (`/api/inventory`).
  4. Saves telemetry to `workflows/.state/stable-sheet-supabase-sync.json`.
"""
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone


def resolve_gsheets_exe():
<<<<<<< Updated upstream
    candidates = [
        os.environ.get("GSHEETS_EXE"),
        r"C:\Users\Sierr\.gemini\antigravity\plugin_bin\gsheets\gsheets.exe",
        *sorted(glob.glob(r"C:\Users\Sierr\.gemini\antigravity\plugin_data\gsheets\bin\gsheets-*.exe"), reverse=True),
        shutil.which("gsheets"),
    ]
    for path in candidates:
        if path and os.path.exists(path):
            return path
    raise FileNotFoundError("Could not locate gsheets CLI executable")


GSHEETS_EXE = resolve_gsheets_exe()
SPREADSHEET_ID = "1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY"
=======
    exe = shutil.which("gsheets.exe")
    if exe and os.path.isfile(exe):
        return exe
    home = os.path.expanduser("~")
    plugin_bin = os.path.join(home, ".gemini", "antigravity", "plugin_bin", "gsheets", "gsheets.exe")
    if os.path.isfile(plugin_bin):
        return plugin_bin
    legacy_bins = sorted(
        glob.glob(os.path.join(home, ".gemini", "antigravity", "plugin_data", "gsheets", "bin", "gsheets-*.exe")),
        key=os.path.getmtime,
        reverse=True,
    )
    if legacy_bins:
        return legacy_bins[0]
    return shutil.which("gsheets") or "gsheets"


GSHEETS_EXE = resolve_gsheets_exe()
SPREADSHEET_ID = "1g9GIcCM0slC5QplgzatZRxU46O_N4CR2jgDp9DeMYZk"
>>>>>>> Stashed changes
ENV_PATH = r"H:\Sierra Estates\workflows\.env"
STATE_OUT = r"H:\Sierra Estates\workflows\.state\stable-sheet-supabase-sync.json"
BATCH_TMP = r"C:\Users\Sierr\.gemini\antigravity\scratch\tmp_sync_batch.json"

STUB_PRICES = {999, 5000000}
# Keep in step with workflows/lib/price-sanity.js and 20261218_071_publish_price_sanity_gate.sql.
MAX_PRICE_PER_SQM_EGP = 500_000


def evaluate_price_sanity(price, area_sqm, currency):
    """Return (gated: bool, price_per_sqm: int | None, reason: str)."""
    cur = (currency or "").strip().upper()
    if price <= 0 or area_sqm <= 0 or cur != "EGP":
        return False, None, ""
    ppm = price / area_sqm
    if ppm > MAX_PRICE_PER_SQM_EGP:
        return (
            True,
            round(ppm),
            f"price-sanity gate: {price:,.0f} EGP for {area_sqm} sqm = {ppm:,.0f} EGP/sqm "
            f"(above {MAX_PRICE_PER_SQM_EGP:,.0f} EGP/sqm ceiling)",
        )
    return False, round(ppm), ""


def load_env(path):
    env = {}
    if not os.path.exists(path):
        return env
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def run_gs(*args):
    res = subprocess.run([GSHEETS_EXE] + list(args), capture_output=True, text=True, encoding="utf-8", errors="replace")
    return res.returncode, res.stdout, res.stderr


def read_sheet(rng):
    rc, out, err = run_gs("readonly", "read", SPREADSHEET_ID, rng, "--json")
    if rc != 0 or "[" not in out:
        raise RuntimeError(f"Failed reading {rng}: {err[:200]} {out[:200]}")
    return json.loads(out[out.find("["):out.rfind("]") + 1])


def parse_price(raw):
    s = str(raw or "").strip()
    if not s or any(w in s.lower() for w in ["ask", "poa", "call", "negotiable"]):
        return 0, None
    m_mil = re.search(r"(\d+(?:\.\d+)?)\s*m\b", s.lower())
    if m_mil:
        val = int(float(m_mil.group(1)) * 1_000_000)
        return (0, None) if (val in STUB_PRICES or val > 1_000_000_000) else (val, "EGP")
    m_num = re.search(r"\d[\d,]*", s)
    if not m_num:
        return 0, None
    val = int(m_num.group(0).replace(",", ""))
    if val in STUB_PRICES or val <= 0 or val > 1_000_000_000:
        return 0, None
    curr = "USD" if "$" in s or "usd" in s.lower() else "EGP"
    return val, curr


def parse_int(raw, max_val=50000):
    m = re.search(r"\d+", str(raw or ""))
    if not m:
        return 0
    v = int(m.group(0))
    return v if v <= max_val else 0


def parse_deal_type(raw):
    s = str(raw or "").lower()
    if any(k in s for k in ["rent", "ايجار", "إيجار"]):
        return "rent"
    return "sale"


def parse_status(avail_raw):
    s = str(avail_raw or "").lower()
    if "sold" in s or "مباع" in s:
        return "sold"
    if "not available" in s or "off" in s or "rented" in s:
        return "off-market"
    return "active"


def sb_request(sb_url, sb_key, path, method="GET", body=None, extra_headers=None):
    headers = {
        "apikey": sb_key,
        "Authorization": f"Bearer {sb_key}",
        "Content-Type": "application/json",
    }
    if extra_headers:
        headers.update(extra_headers)
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(f"{sb_url}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            txt = resp.read().decode("utf-8")
            return resp.status, json.loads(txt) if txt.strip() else None
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Supabase {method} {path} HTTP {e.code}: {err_body[:300]}")


def fetch_existing_hashes(sb_url, sb_key):
    existing = {}
    offset = 0
    page = 1000
    while True:
        _, rows = sb_request(
            sb_url, sb_key,
            f"/rest/v1/listings?select=id,code,dupe_check_hash,publish_status,images&order=id.asc&limit={page}&offset={offset}"
        )
        if not rows:
            break
        for r in rows:
            if r.get("dupe_check_hash"):
                existing[r["dupe_check_hash"]] = r
            if r.get("code"):
                existing[f"code:{r['code'].strip()}"] = r
        if len(rows) < page:
            break
        offset += page
    return existing


def main():
    env = load_env(ENV_PATH)
    sb_url = (env.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
    sb_key = env.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    if not sb_url or not sb_key:
        print("ERROR: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing in workflows/.env")
        sys.exit(2)

    print("1. Reading Master_Inventory & Available_Units from Google Sheet...")
    master_raw = read_sheet("Master_Inventory!A:Y")
    avail_raw = read_sheet("Available_Units!A:U")

    avail_by_code = {}
    for r in avail_raw[1:]:
        if r and r[0].strip():
            code = r[0].strip()
            photo = r[16].strip() if len(r) > 16 else ""
            avail_by_code[code] = {
                "photo": photo,
                "row": r,
            }

    # Backfill Photo URLs into Master_Inventory if missing
    photo_updates = []
    for idx, r in enumerate(master_raw[1:], start=2):
        if not r or not r[0].strip():
            continue
        code = r[0].strip()
        cur_photo = r[16].strip() if len(r) > 16 else ""
        if code in avail_by_code and avail_by_code[code]["photo"] and not cur_photo:
            photo_updates.append((idx, avail_by_code[code]["photo"]))

    if photo_updates:
        print(f"2. Backfilling {len(photo_updates)} Photo URLs from Available_Units into Master_Inventory...")
        reqs = []
        for row_num, photo_url in photo_updates:
            reqs.append({
                "updateCells": {
                    "range": {
                        "sheetId": 1734301610,
                        "startRowIndex": row_num - 1,
                        "endRowIndex": row_num,
                        "startColumnIndex": 16,
                        "endColumnIndex": 17,
                    },
                    "rows": [{"values": [{"userEnteredValue": {"stringValue": photo_url}}]}],
                    "fields": "userEnteredValue",
                }
            })
        with open(BATCH_TMP, "w", encoding="utf-8") as f:
            json.dump({"requests": reqs}, f, ensure_ascii=False)
        rc, out, err = run_gs("mutate", "raw-batch", SPREADSHEET_ID, "-f", BATCH_TMP)
        if rc != 0:
            print(f"   Warning: photo backfill failed: {err[:200]}")
        else:
            print(f"   ✓ Backfilled {len(photo_updates)} Photo URLs in Master_Inventory.")

    print("3. Fetching existing Supabase listings...")
    existing = fetch_existing_hashes(sb_url, sb_key)
    print(f"   Supabase currently holds {sum(1 for k in existing if not k.startswith('code:'))} hashed listings.")

    to_insert = []
    promoted_ids = []
    gated_rows = []
    skipped = 0

    for r in master_raw[1:]:
        if not r or not r[0].strip():
            continue
        code = r[0].strip()
        adv = r[1].strip() if len(r) > 1 else "Broker"
        deal = parse_deal_type(r[2] if len(r) > 2 else "sale")
        compound = r[3].strip() if len(r) > 3 else ""
        price, currency = parse_price(r[4] if len(r) > 4 else "")
        area = parse_int(r[5] if len(r) > 5 else 0)
        beds = parse_int(r[6] if len(r) > 6 else 0)
        baths = parse_int(r[7] if len(r) > 7 else 0)
        finishing = r[9].strip() if len(r) > 9 else ""
        furnishing = r[10].strip() if len(r) > 10 else ""
        c_name = r[11].strip() if len(r) > 11 else ""
        phone = r[12].strip() if len(r) > 12 else ""
        avail_txt = r[14].strip() if len(r) > 14 else ""
        desc = r[15].strip() if len(r) > 15 else ""
        photo = (avail_by_code.get(code, {}).get("photo") or (r[16].strip() if len(r) > 16 else "")).strip()

        dupe_hash = hashlib.sha256(f"sierra-units|{code}".encode("utf-8")).hexdigest()
        is_verified_avail = (code in avail_by_code) and bool(compound) and price > 0
        is_gated, ppm, gate_reason = evaluate_price_sanity(price, area, currency)
        if is_verified_avail and is_gated:
            gated_rows.append({
                "code": code,
                "price": price,
                "areaSqm": area,
                "pricePerSqm": ppm,
                "reason": gate_reason,
            })

        existing_row = existing.get(dupe_hash) or existing.get(f"code:{code}")
        if existing_row:
            if is_verified_avail and not is_gated and existing_row.get("publish_status") != "PUBLISHABLE":
                promoted_ids.append((existing_row["id"], code, photo))
            else:
                skipped += 1
            continue

        title = f"{compound or 'New Cairo'} — {beds}BR {deal.title()}" if beds else f"{compound or 'New Cairo'} ({code})"
        source_channel = "whatsapp_owner" if "owner" in adv.lower() else "whatsapp_broker"
        images = [photo] if photo.startswith("http") else []

        record = {
            "code": code,
            "sbr_code": code,
            "title": title[:200],
            "compound": compound or "غير محدد",
            "location_area": compound or None,
            "deal_type": deal,
            "price": price,
            "price_currency": currency,
            "area_sqm": area,
            "bedrooms": beds,
            "bathrooms": baths,
            "finishing_type": finishing or None,
            "furnishing_status": furnishing.lower() if furnishing else None,
            "owner_name": c_name or None,
            "owner_phone": phone or None,
            "description": desc[:1000] if desc else None,
            "images": images,
            "status": parse_status(avail_txt),
            "publish_status": "PUBLISHABLE" if (is_verified_avail and not is_gated) else "REVIEW_REQUIRED",
            "sync_source": "sheets-units",
            "source_channel": source_channel,
            "dupe_check_hash": dupe_hash,
        }
        to_insert.append(record)

    inserted = 0
    chunk_size = 100
    print(f"4. Inserting {len(to_insert)} new units into Supabase (skipped {skipped} existing, {len(promoted_ids)} to promote)...")
    for i in range(0, len(to_insert), chunk_size):
        chunk = to_insert[i:i + chunk_size]
        try:
            sb_request(
                sb_url, sb_key,
                "/rest/v1/listings",
                method="POST",
                body=chunk,
                extra_headers={"Prefer": "return=minimal"},
            )
            inserted += len(chunk)
        except RuntimeError as e:
            if "409" in str(e) or "23505" in str(e):
                for item in chunk:
                    try:
                        sb_request(
                            sb_url, sb_key,
                            "/rest/v1/listings",
                            method="POST",
                            body=item,
                            extra_headers={"Prefer": "return=minimal"},
                        )
                        inserted += 1
                    except RuntimeError:
                        skipped += 1
            else:
                raise

    promoted = 0
    promotion_errors = []
    for lid, code, photo in promoted_ids:
        patch = {"publish_status": "PUBLISHABLE", "status": "active"}
        if photo.startswith("http"):
            patch["images"] = [photo]
        try:
            sb_request(sb_url, sb_key, f"/rest/v1/listings?id=eq.{lid}", method="PATCH", body=patch)
            promoted += 1
        except RuntimeError as e:
            print(f"   Warning: promotion failed for {code} ({lid}): {e}")
            promotion_errors.append({"id": lid, "code": code, "error": str(e)})

    report = {
        "at": datetime.now(timezone.utc).isoformat(),
        "masterSheetRows": len(master_raw) - 1,
        "availableSheetRows": len(avail_raw) - 1,
        "photoBackfilled": len(photo_updates),
        "insertedToSupabase": inserted,
        "promotedToMap": promoted,
        "skippedExisting": skipped,
        "gatedRows": gated_rows,
        "promotionErrors": promotion_errors,
        "ok": len(promotion_errors) == 0,
    }
    os.makedirs(os.path.dirname(STATE_OUT), exist_ok=True)
    with open(STATE_OUT, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print("\n=== Stable Sync Complete ===")
    print(json.dumps(report, indent=2))
    if promotion_errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
