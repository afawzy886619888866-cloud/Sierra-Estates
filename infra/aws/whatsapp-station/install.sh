#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
# Sierra Estates · WhatsApp station (AWS layer) installer
# File: infra/aws/whatsapp-station/install.sh
#
#   ./install.sh --check    verify everything, change nothing (safe anywhere)
#   ./install.sh            create dirs, build, start
#
#  This script makes no AWS call, creates no cloud resource and spends nothing.
#  It starts containers on the machine it is run on, and nothing else.
# ═══════════════════════════════════════════════════════════════════════════
set -euo pipefail
cd "$(dirname "$0")"

MODE="${1:---apply}"
fail=0
note() { printf '  %s\n' "$*"; }
bad()  { printf '  FAIL  %s\n' "$*"; fail=$((fail + 1)); }
ok()   { printf '  ok    %s\n' "$*"; }

echo "== 1. host =="
if command -v docker >/dev/null 2>&1; then ok "docker $(docker --version 2>/dev/null | sed 's/docker version //;s/,.*//')"; else bad "docker is not installed"; fi
if docker compose version >/dev/null 2>&1; then ok "compose $(docker compose version --short 2>/dev/null)"; else bad "docker compose v2 is not installed"; fi
if [ -r /proc/meminfo ]; then
  mem_mb=$(( $(awk '/MemTotal/{print $2}' /proc/meminfo) / 1024 ))
  swap_mb=$(( $(awk '/SwapTotal/{print $2}' /proc/meminfo) / 1024 ))
  note "RAM ${mem_mb} MB, swap ${swap_mb} MB"
  if [ "$mem_mb" -lt 4000 ] && [ "$swap_mb" -lt 1024 ]; then
    bad "under 4 GB RAM and under 1 GB swap: create swap before starting (runbook §3)"
  fi
fi

echo "== 2. configuration =="
if [ ! -f .env ]; then
  bad ".env is missing: cp .env.example .env and fill it in (chmod 600 .env)"
else
  ok ".env present"
  chmod 600 .env 2>/dev/null || true
  missing_names=""
  while IFS= read -r name; do
    grep -q "^${name}=" .env || missing_names="${missing_names} ${name}"
  done < <(grep -oE '^[A-Z0-9_]+=' .env.example | tr -d '=')
  if [ -n "$missing_names" ]; then bad "names absent from .env:${missing_names}"; else ok "every name in .env.example is present in .env"; fi

  for required in SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY OPENWA_ADMIN_API_KEY OPENWA_SESSION_IDS GOOGLE_SHEET_ID; do
    value="$(grep -E "^${required}=" .env | head -1 | cut -d= -f2- || true)"
    if [ -z "${value}" ]; then bad "${required} is empty"; else ok "${required} set"; fi
  done

  if grep -qE '^GOOGLE_SERVICE_ACCOUNT_JSON=.+' .env && grep -qE '^GOOGLE_SERVICE_ACCOUNT_KEY=.+' .env; then
    note "both Google credential names are set; the JSON form wins. Clear one."
  fi
  if grep -qE '^SHEET_PROMOTE_MODE=auto' .env; then
    note "SHEET_PROMOTE_MODE=auto: passing units will be appended to the master tab"
  fi
fi

echo "== 3. compose file =="
if docker compose config -q >/dev/null 2>&1; then ok "docker-compose.yml parses"; else bad "docker-compose.yml does not parse: run 'docker compose config'"; fi

echo "== 4. line ownership =="
if [ -f lines.json ]; then
  if node scraper/line-guard.cjs ownership --host "${STATION_HOST:-aws}" >/tmp/ownership.json 2>&1; then
    ok "lines.json: one number, one place for this host"
  else
    bad "lines.json fails the ownership check: $(cat /tmp/ownership.json)"
  fi
else
  note "lines.json not present yet: copy lines.example.json when you know which line goes where"
fi

echo "== 5. station switch =="
# One station serves at a time. This is a read: --check changes nothing here.
STATION_HOST="${STATION_HOST:-aws}"
# The guard container reads this file through its ./data/switch volume, so a
# host-side claim and the container see the same record when Supabase is not
# available.
export STATION_CONTROL_FILE="${STATION_CONTROL_FILE:-$PWD/data/switch/station-control.json}"
mkdir -p "$(dirname "$STATION_CONTROL_FILE")"
if node scraper/station-switch.cjs guard --host "$STATION_HOST" >/tmp/switch.json 2>&1; then
  ok "this host may serve: $(cat /tmp/switch.json)"
else
  bad "this host may not serve yet: $(cat /tmp/switch.json)"
  note "claim it once the other host is stopped:"
  note "  node scraper/station-switch.cjs claim --host ${STATION_HOST} --by <your name>"
  note "  node scraper/station-switch.cjs claim --host ${STATION_HOST} --by <your name> --assert-stopped"
  note "  (the second form records that you turned the other station off yourself)"
fi

echo
if [ "$fail" -gt 0 ]; then
  echo "$fail check(s) failed. Nothing was started."
  exit 1
fi
echo "All checks passed."

if [ "$MODE" = "--check" ]; then
  echo "Check-only run: nothing was created or started."
  exit 0
fi

echo "== 6. start =="
mkdir -p data/whatsapp-auth data/scraper data/switch
docker compose build
docker compose up -d
echo
docker compose ps
echo
echo "Next:"
echo "  1. docker compose logs -f gateway    # pair the line: QR / pairing code"
echo "  2. node scraper/tick.cjs --explain    # confirms the sheet target and the source query"
echo "  3. docker compose logs -f scraper     # a tick every SCRAPER_INTERVAL_SECONDS"
