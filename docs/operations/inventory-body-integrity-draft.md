# Draft follow-up: inventory response integrity

No production changes. No deployment approval implied.

## Evidence and unknown cause

The released v2 reader completed one integrated radar load at15,701 deduplicated units. Later loads stopped with partial results. A separate live-browser diagnostic captured two HTTP200 bodies ending mid-JSON at61,450 and35,207characters. The available body contained no1102error text. This confirms incomplete responses, not their origin. Query variation is not proof of a cold isolate.

Worker observability is enabled in wrangler.jsonc. Local `wrangler whoami` reports not authenticated, no Cloudflare credential is available locally, and the deployment token is confined to GitHub Actions secrets. Build/deploy logs identify Worker306b80bf-f2fe-40ba-a686-2c7c106da2b2 but are not request logs. No per-request CPU/exception/stream telemetry was recovered. Therefore Worker serialization/CPU termination versus edge/transport termination is UNRESOLVED. Do not call this draft a proven cure or deploy it speculatively.

## Changes

1. Radar and catalog pass their existing progressively accumulated inventory to LiveMap. The map's compound counts derive from the exact same array. Even an empty supplied array disables the old independent full traversal. Other standalone map callers retain their existing fallback.
2. Default API and shared-reader page size falls from100to50. Maximum200 remains an explicit API option; cursor binding includes size, so old100-row cursors cannot be reused at50. All per-unit fields remain unchanged. This cuts ordinary response size around half without removing content. The tradeoff is more round trips, not a magic CPU guarantee.
3. Serialize once into a string, measure final UTF-8 bytes and return X-Inventory-Body-Bytes plus an endOfPage marker. Shared reader rejects byte mismatch or missing marker, preserves partial results and offers resume exactly as before. Old producers without the header remain compatible during rollout. This is an integrity/completeness check, not cryptographic authenticity.
4. Add an explicit operator-run verification script. It records per-page status, app-byte count versus received decoded bytes, SHA256 of captured bytes, CF-Ray and envelope/end-marker validity. It stops on the first failure and never stores listing bodies or contacts in the report. Content-Length may describe compressed bytes, so it is not compared with decoded JSON.

## Verification plan

- Exact-head CI must pass before any merge. No deploy workflow changed.
- Unit tests:4,753/6,207 traversal, default50 bounds, payload size comparison, UTF-8 Arabic length, byte mismatch, missing marker, gates, partial/retry and parent-map no-refetch wiring.
- Isolated radar pixels retain partial notice and resume. This is not an integrated deployment.
- Once an integrated preview is authorized, inspect DevTools network to verify one traversal chain for parent+map, not two. Check map counts against the same progressive array. Capture English/Arabic loading, failure, resume and final state.
- On an explicitly authorized environment run:
  INVENTORY_VERIFY_ORIGIN=https://chosen-environment INVENTORY_VERIFY_RUN=first node scripts/verify-inventory-body.mjs
  Repeat with a new run label after the first completes. No ongoing polling. Do not claim a run label creates a cold isolate.
- Record every complete body's byte match and end marker. If failure recurs, correlate CF-Ray/time with Cloudflare request logs, CPU time, exceptions and client response completion. Only then choose the next repair. An unchanged header with fewer received bytes narrows the boundary to after application serialization, but does not alone prove network versus Worker stream termination.
- No owner/contact remapping, RLS/publication changes, v1 removal, precompute or data/sheet changes. No rollback without demonstrated benefit.
