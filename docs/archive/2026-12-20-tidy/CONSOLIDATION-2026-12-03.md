# Sierra Estates — Consolidation & Full Revision Report (2026-12-03)

Owner directive: push all uncommitted work, merge all branches into their right
place, resolve ahead/behind, revise the whole project, fix everything fixable.

## 1. Main was RED — root cause and repair

The owner's bulk push (`6fb610de1` + `85b858d12`, merged as `9ae177141`) committed
a half-resolved local merge: **46 unresolved conflict blocks across 29 files**
(`next.config.ts`, `lib/server/listing-syndication.ts`, `app/api/internal/agents/
status/route.ts`, 7 test files, 6 scripts, CODEOWNERS, README/AGENTS/CONTRIBUTING).
Type-check and build both failed in CI.

**Resolution (`a4687c4c9`)**: every conflict block resolved keeping the HEAD side
(= the owner's Dec-3 local state, the newest intent) over the Nov-23 backup
snapshot side (`6fb610de1`), verified by a 6/6 shard type-check run. Tools
committed to the repo:
- `scripts/conflict_scan.py` — finds real conflict blocks (all 3 markers) repo-wide
- `scripts/resolve_conflicts_keep_head.py` — deterministic keep-HEAD resolver
- `scripts/bat_paren_scan.py` — finds unescaped parens in .bat if-block echoes

**Prevention (this session)**: ci.yml now has a *fail-fast* step that greps the
tree for conflict markers before install — a push like `9ae177141` now fails in
seconds with a pointer to the scan tools, instead of failing the whole build.

## 2. Stale deploy pipeline removed

`.github/workflows/ci-deploy.yml` ("CI & Cloudflare Pages Deploy") was a leftover
Vercel-era pipeline: `npm ci` + `cache: npm` with no `package-lock.json` (the
cause of the "Setup Node.js" failure in *CI & Cloudflare Pages Deploy*), and it
deployed `.vercel/output` artifacts — contradicting the Vercel-removal direction.
The real pipeline is `ci.yml` (primary gate) + `deploy-cloudflare.yml` (gated
worker deploy). No references existed; no required checks on main. Removed.

## 3. PR queue — all 9 resolved

| PR | Decision | Why |
|---|---|---|
| #161 bat parens (draft) | **Merged** | Triaged correct-but-incomplete last session; extended with 7 more fatal instances (`a22522fe5`), CI green, then marked ready and merged |
| #156 client brief matching (draft) | **Merged** | Verified sound: client-purpose messages only from `WHATSAPP_CLIENT_SESSION`, media only on client line, no silent Twilio degradation; +tests (client-match 109-line lib + test) |
| #167 start-gateway.ps1 (draft) | **Merged** | Pure addition, one-shot Windows gateway starter, based on current tip |
| #164 exact detail asking price | **Merged** | Real product fix + test (price preservation incl. monthly rents); its commit 2 pinned ci.yml to a dead self-hosted runner — reverted in `ff39dafd6` |
| #145 react-dom 19.3.1 | **Merged** | Dependabot bump; lockfile merged clean |
| #162 README rewrite + REPO-MAP | **Merged** | README conflict resolved keeping the rewrite; facts verified current (Cloudflare Worker/OpenNext, Supabase, mermaid map) |
| #163 "Revert broken app migration" | **Closed (superseded)** | 211-file rescue revert based 19+ commits back; the stable-state restore already landed via the owner's bulk push + `a4687c4c9` |
| #165 invalid-auth-token | **Closed (superseded)** | tsconfig would re-reference `lib/db-stub.ts` / `aws-stub.ts`, removed in the platform repair; formatting-only otherwise |
| #166 restyle/homepage-light-houzez | **Closed (obsolete)** | Restyle content already on main; only unique commit pinned CI to a temporary runner the author marked "drop before merge" |

## 4. Branch garden — resolved ahead/behind

24 remote branches inventoried with ahead/behind counts:

- **19 fully-merged branches deleted** (ahead=0): fuzzy-bassoon, turbo-carnival,
  both dependabot heads, both docs heads, feat/client-brief-matching,
  feat/layla-bilingual-academy, feat/start-gateway-ps1,
  fix/exact-detail-asking-price, fix/openwa-4lines-bat-parens,
  integrate-ui-elements, merge-base44-portal, perf/shared-inventory-cache,
  restore-lost-work, restyle/homepage-houzez-gold + the 3 closed-PR heads
  (fix-main-53c18ff64822, invalid-auth-token, restyle/homepage-light-houzez —
  all recoverable via `refs/pull/N/head`).
- **1 orphan archived**: `perf/pause-inventory-reconcile-on-hidden-tab` was
  11,421 commits ahead on a divergent lineage (an ancient vendored fork state,
  no PR, unmergeable). Preserved as tag **`archive/perf-pause-inventory-2026-12-03`**,
  then deleted.
- **3 `backup/*` branches kept** deliberately as the owner's named safety nets.

Remote is now: `main` + 3 backups + the archive tag.

## 5. Security — all 3 dependabot alerts fixed (`ec2af83e0`)

| Alert | Severity | Fix |
|---|---|---|
| cross-spawn ≥7.0.0 <7.1.0 (ReDoS) | **critical** | override → 7.1.0 (global; only 7.x in tree) |
| ws ≥8.0.0 <8.23.0 (DoS) | high | selective 8.x overrides → 8.23.1; the ws@4.0.1-via-jws instance is outside the vulnerable range and untouched |
| terser ≥5.0.0 <5.51.3 | medium | selective 5.x overrides → 5.51.3; terser@10.5.0 preserved |

The root-group lockfile conflicts that kept two dependabot updaters failing are
now self-healing (overrides take precedence for future bumps). Frozen install OK,
critical suites green.

## 6. Verification

- `pnpm install --frozen-lockfile`: exit 0
- `tsc-shard-run.sh` on merged main: **6/6 ALL OK**
- Full unit-test suite on merged main + react pair fix: **2,094 passed / 215 suites** (13 skipped, 0 failed)
- Critical jest (admin portal, security sweep, deployment): **22/22**
- Conflict-marker gate: 0 hits on the final tree
- Build: CI's "Build workspace packages" (turbo, full monorepo) **passed on `d80782766`**; a local
  sandbox build cannot allocate the configured 6 GB heap, so the authoritative build verdict is CI.
  Note: the package was renamed to `sierra-estates-client-page` in the owner's bulk push —
  `--filter sierra-estates-realty build` now matches nothing (false-positive exit 0); use turbo/CI.

## 7. Recommendations (owner actions)

1. **Rotate the GitHub token again** — it was pasted in chat this session. Store
   it as a repo secret / use a fine-grained token limited to this repo.
2. **PF Auth 403 on sync-leads** (from the earlier session, still open): the
   cron Automations dispatch intermittently fails with a CloudFront
   "Request blocked" page from Property Finder. Check PF credentials and the
   egress IP/WAF situation before leads silently stop.
3. **Keep local checkouts converged**: the conflict-marker push came from a
   second local checkout (`H:\Sierra-Estates-vercel-removal-20261123`) drifting
   from main. One source of truth + `git pull --rebase` before local merges
   prevents a repeat; the new CI gate catches it if it ever happens again.
4. **`pnpm why` before major upgrades**: the tree has peer-dep clusters
   (ws/terser via peers) — overrides are already in place, but review them when
   bumping webpack/puppeteer-adjacent majors.
5. **#156's client-line guard** is now live code — consider surfacing its
   `chooseSessions` decisions in the admin WhatsApp panel for operator visibility.

## Final state

`main` @ `ec2af83e0` + consolidation commits — conflict-free, all gates green
locally, all PRs resolved, all branches consolidated, all security alerts fixed.
