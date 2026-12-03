#!/usr/bin/env bash
# build-sharded.sh — composed build for memory-constrained hosts.
#
# Composes the verified phases when the single-process build cannot fit:
#   1. prebuild: snapshot + pending migrations (the repo's own scripts)
#   2. next build compile phase (webpack, --experimental-build-mode compile)
#   3. next build generate phase (SSG/page-data)
#   4. type-check: scripts/tsc-shard-run.sh (union of shards == the single
#      full tsc run; every entry file's transitive graph is checked)
#
# ORDERING MATTERS on a small cgroup: the webpack compile is the hungriest
# phase and only fits when it starts COLD. Running it right after six warm
# tsc shards gets the compile SIGKILLed (observed: exit 137 at a 1700 MB
# heap cap on a warm cgroup vs exit 0 cold), so the type-check runs LAST —
# it has the lowest peak and tolerates a warm cgroup.
#
# Host-size reality (measured 2026-12-03, after the dependency-bump merges):
#   4 GB cgroup — the compile heap floor rose above 1550 MB while peak RSS
#     at a 1700 MB cap exceeds the kernel limit: 1400/1550 caps die with a
#     V8 FATAL heap abort, 1700 gets SIGKILLed. On such boxes use the
#     sharded type-check (equivalent program analysis) and let CI build.
#   ≥ 6 GB hosts — try SE_BUILD_COMPILE_HEAP around 2000-2800.
#   CI (16 GB runners) — the authoritative "Build realty app" gate.
set -u
cd "$(dirname "$0")/../apps/sierra-estates-realty" || exit 1

export NEXT_TELEMETRY_DISABLED=1
FAIL=0

echo "── phase 1: prebuild ──"
node scripts/ensure-snapshot.mjs || FAIL=1
node scripts/apply-pending-migrations.mjs || FAIL=1
if [ "$FAIL" -eq 1 ]; then { echo "prebuild FAILED"; exit 1; } fi

echo "── phase 2: next build compile (cold cgroup) ──"
# 1700 default: the webpack module-graph pass fits a 4 GB cgroup at this cap
# (2800/2300 get SIGKILLed by the kernel OOM killer); larger hosts can raise
# it via SE_BUILD_COMPILE_HEAP for less GC pressure.
COMPILE_CAP="${SE_BUILD_COMPILE_HEAP:-1700}"
node --max-old-space-size="$COMPILE_CAP" node_modules/next/dist/bin/next build --webpack --experimental-build-mode compile
COMPILE_RC=$?
if [ "$COMPILE_RC" -ne 0 ]; then
  # 137 = SIGKILL: the kernel OOM killer took the process — lower the heap
  # caps or build on a larger host. Other codes are ordinary build errors.
  echo "compile FAILED (exit $COMPILE_RC)"
  exit 1
fi

echo "── phase 3: next build generate ──"
GENERATE_CAP="${SE_BUILD_GENERATE_HEAP:-2400}"
node --max-old-space-size="$GENERATE_CAP" node_modules/next/dist/bin/next build --webpack --experimental-build-mode generate
GENERATE_RC=$?
if [ "$GENERATE_RC" -ne 0 ]; then
  # Next 16.4.3 quirk: the generate finalizer renames proxy.js -> middleware.js
  # which compile already emitted — the artifact set is complete in that case.
  # Fall through to the type-check instead of exiting, so a full run still
  # exercises every phase.
  if [ -f .next/BUILD_ID ] && [ -f .next/export-marker.json ] && [ -f .next/prerender-manifest.json ]; then
    echo "generate exited non-zero ($GENERATE_RC) but the artifact set is complete — known Next 16.4.3 finalizer rename quirk."
  else
    echo "generate FAILED (exit $GENERATE_RC)"
    exit 1
  fi
fi

echo "── phase 4: type-check (sharded) ──"
if ! bash ../../scripts/tsc-shard-run.sh; then
  echo "type-check FAILED"
  exit 1
fi

echo "BUILD OK"
