#!/usr/bin/env bash
# tsc-shard-run.sh — memory-safe type-check for the whole app on 4 GB hosts.
#
# The repo's single tsc run needs ~2740 MB V8 heap, which neither fits the
# V8 abort threshold nor the kernel OOM limit on a 4 GB box (no swap). tsc
# always checks the FULL transitive module graph of every entry file, so
# splitting the entry set into shards still covers every reachable file —
# the union of the shards equals the single run.
#
# Shards:
#   api-a / api-b   app/api/** (split alphabetically, the heaviest tree)
#   pages           app pages/components (excl. app/api)
#   libs            lib/**, utils/**, hooks/**, types/**, config/**, messages/**
#   comp            components/**, client/**, mcp-servers/**
#   root            *.ts / *.mts entry files
set -u
cd "$(dirname "$0")/../apps/sierra-estates-realty" || exit 1

HEAP="${TSC_SHARD_HEAP:-2200}"
FAIL=0

run_shard() {
  local name="$1"; shift
  local files
  files="$@"
  if [ -z "$files" ]; then
    echo "[shard $name] no files — skip"
    return 0
  fi
  # Write a temporary shard tsconfig with the explicit file list.
  # Paths must be ABSOLUTE: tsc resolves "files" entries relative to the
  # config file's directory (node_modules/.tmp), so relative entries make
  # every shard fail with TS6053 "File not found".
  local cfg="node_modules/.tmp/tsconfig.shard-$name.json"
  local tsclog="node_modules/.tmp/tsc-$name.log"
  local appdir
  appdir="$(pwd)"
  mkdir -p node_modules/.tmp
  {
    echo '{'
    echo '  "extends": "../../tsconfig.json",'
    echo '  "compilerOptions": { "noEmit": true, "incremental": false },'
    echo '  "files": ['
    local first=1
    for f in $files; do
      if [ $first -eq 1 ]; then first=0; else echo ','; fi
      printf '"%s/%s"' "$appdir" "$f"
    done
    echo ''
    echo '  ]'
    echo '}'
  } > "$cfg"
  echo "[shard $name] $(echo $files | wc -w) files…"
  # Judge by tsc's EXIT CODE, not by grepping the log: a crashed tsc
  # (heap abort) prints no "error TS" lines and must count as FAILED,
  # never as a silent pass.
  if NODE_OPTIONS="--max-old-space-size=$HEAP" npx tsc -p "$cfg" > "$tsclog" 2>&1; then
    echo "[shard $name] OK"
  else
    if grep -qE "error TS" "$tsclog"; then
      grep -E "error TS" "$tsclog" | head -10
    else
      echo "[shard $name] tsc exited non-zero with no diagnostics — crash tail:"
      tail -5 "$tsclog"
    fi
    echo "[shard $name] FAILED"
    FAIL=1
  fi
  rm -f "$cfg"
}

# Enumeration mirrors the app tsconfig "exclude": __tests__ dirs and
# *.test.ts(x) / *.spec.ts(x) files are not part of the checked program.
# API routes: alphabetical halves.
API_ALL=$(find app/api -name "*.ts" ! -path "*__tests__*" ! -name "*.test.ts" ! -name "*.spec.ts" | sort)
API_N=$(echo "$API_ALL" | grep -c .)
API_A=$(echo "$API_ALL" | head -n $((API_N / 2)))
API_B=$(echo "$API_ALL" | tail -n +$((API_N / 2 + 1)))
run_shard api-a $API_A
run_shard api-b $API_B

# Pages (app minus api).
PAGES=$(find app \( -name "*.ts" -o -name "*.tsx" \) ! -path "*__tests__*" ! -name "*.test.ts" ! -name "*.test.tsx" ! -name "*.spec.ts" ! -name "*.spec.tsx" 2>/dev/null | grep -v "^app/api/" | sort)
run_shard pages $PAGES

# Lib + the rest.
LIBS=$(find lib utils hooks types config messages \( -name "*.ts" -o -name "*.tsx" \) ! -path "*__tests__*" ! -name "*.test.ts" ! -name "*.test.tsx" ! -name "*.spec.ts" ! -name "*.spec.tsx" 2>/dev/null | sort)
run_shard libs $LIBS

COMP=$(find components client mcp-servers \( -name "*.ts" -o -name "*.tsx" \) ! -path "*__tests__*" ! -name "*.test.ts" ! -name "*.test.tsx" ! -name "*.spec.ts" ! -name "*.spec.tsx" 2>/dev/null | sort)
run_shard comp $COMP

ROOT=$(ls *.ts *.mts 2>/dev/null | grep -v next-env | grep -vE "\.(test|spec)\.")
run_shard root $ROOT

if [ "$FAIL" -eq 0 ]; then
  echo "ALL SHARDS OK — type-check equivalent to the single full run"
  exit 0
else
  echo "TYPE ERRORS FOUND"
  exit 1
fi
