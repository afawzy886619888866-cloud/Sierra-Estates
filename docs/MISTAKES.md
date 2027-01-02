# Mistakes

A record of what went wrong here, what it cost, and what now holds it. Each entry says what happened, how it was found, the rule that came out of it, and the check that can fail if it comes back. When there is no check yet, the entry says so; that is the state, not a gap to hide.

The rules themselves live in [`RULES.md`](../RULES.md). This file is the dated record behind them: the incidents that earned them, grouped by the area they came from.

Add an entry when a defect is found, ours included. Keep it short and keep the numbers.

## WhatsApp and alerts

### 1. The probe sent a header the station does not read

**Date:** 2026-12-26
**What happened:** The gateway probe sent `x-admin-key` while the station reads `x-api-key`, `apikey` or `Authorization: Bearer`. Every probe read 401, so the send queue refused to claim a row and queued WhatsApp messages stopped while the station itself was up and healthy.
**Found by:** Reading the station's own 401 response, which names the headers it accepts.
**Rule:** One shared probe, sending what the station documents.
**Check:** No check yet. `whatsapp-drain-gateway-guard.test.ts` mocks the probe, so it would pass with the wrong header.
**Fix:** #1234

### 2. Two health endpoints, two answers

**Date:** 2026-12-26
**What happened:** `/api/health` carried its own copy of the probe and `/api/health/deep` inferred reachability from environment variable names, so the same gateway could be up in one answer and down in the other.
**Found by:** Reading both routes together while fixing the 401 above.
**Rule:** One implementation of a check, everywhere.
**Check:** No check yet: nothing asserts the two endpoints ask the same probe.
**Fix:** #1234

### 3. A lead alert that failed looked like one that went out

**Date:** 2026-12-26
**What happened:** `lib/telegram.ts` swallowed the send error and the route answered success, so a lead whose alert never went out looked exactly like one that did. Nobody knew the alert was lost.
**Found by:** A lead in the admin feed with no alert behind it.
**Rule:** A failure lands somewhere a person sees, and the response never claims an alert went out.
**Check:** `apps/sierra-estates-realty/__tests__/leads-route.test.ts` asserts `alerted: false` and a `lead_alert_failed` row when the send fails.
**Fix:** #1237

### 4. A verification that reported a contact that never happened

**Date:** 2026-12-26
**What happened:** `AvailabilityVerificationService` returned true when WhatsApp was not configured, so a check that could verify nothing reported that it had.
**Found by:** Not recorded.
**Rule:** Never report a channel available when it is not configured.
**Check:** No check yet.
**Fix:** #1234

### 5. A simulated send recorded as sent

**Date:** 2026-12-26
**What happened:** The Property Finder webhook wrote `sent` for a send that was only simulated, so the row said a client had been messaged.
**Found by:** Not recorded.
**Rule:** Simulated is not sent; it returns to the queue with the reason.
**Check:** No check yet.
**Fix:** #1234

## Prices and availability

### 6. 5,000,000 and 999 meant "no price", so real prices vanished

**Date:** 2026-12-26
**What happened:** Both values sat on the stub-price list, so 72 units priced 5,000,000 were invisible to every price filter.
**Found by:** A price filter that could not return the 72 units the sheet showed at 5,000,000. The owner confirmed the figure is a real sale price.
**Rule:** Never use a value to mean unknown; mark stubs explicitly.
**Check:** No check yet: nothing asserts which values are on the stub list.
**Fix:** #1238

### 7. Two definitions of "available" in one codebase

**Date:** 2026-12-26
**What happened:** The snapshot builder and `/api/inventory/v2` each decided availability for themselves, so one row could be listed on one surface and not on the other.
**Found by:** The two counts of one catalogue disagreeing (entry 8).
**Rule:** One predicate, shared by every surface.
**Check:** No check yet: both now read `PUBLIC_SURFACE_STATUSES`, and nothing fails if a third surface writes its own.
**Fix:** #1238

### 8. The snapshot printed 226 while the site served 225

**Date:** 2026-12-26
**What happened:** The snapshot computed its selection block before the four surface tests ran, so it reported a pool of 226 while serving 225.
**Found by:** `production-smoke` failed three times in a row on one assertion: `served=225 but the rule serves the whole photographed surface (photographedPool=226)`.
**Rule:** A number a surface prints comes from the same set it serves.
**Check:** `scripts/ops/sierra/smoke_production.sh` compares the served count with the rule's pool and fails on a difference.
**Fix:** #1238, then #1258 when the number still disagreed.

### 9. The browse page read 5,000 rows and dropped most of them afterwards

**Date:** 2026-12-26
**What happened:** The fallback read took the first 5,000 publish-gated rows and dropped the photo-less ones after the read, so a client saw 32 units out of 225.
**Found by:** Opening the browse page and counting what it showed against the catalogue.
**Rule:** Filter on the server, never post-filter a window.
**Check:** `r05-bounded-read-as-filter` and `r33-page-exit-on-filtered-size` hold the shape in code. Nothing tests this page's own read.
**Fix:** #1245

### 10. Rent yield was derived from the sale price

**Date:** 2026-12-26
**What happened:** A rent listing's yield was computed from the sale price at a fixed percentage, so a number that should have been measured came from the wrong base.
**Found by:** Not recorded.
**Rule:** Yield is an output, not an input.
**Check:** No check yet.

### 11. An average over rows that carry no price

**Date:** 2026-12-26
**What happened:** 65% of sale rows and 58% of rent rows carry no price, and a compound with too few priced rows still produced an average.
**Found by:** Counting the priced rows before trusting the average.
**Rule:** Say "not enough data" rather than produce a number.
**Check:** No check yet.

## Things we broke ourselves

### 12. A server-only import in a plain Node script stopped the catalogue

**Date:** 2026-12-26
**What happened:** A patch added `import { isPriceImpossible } from '@/lib/server/price-sanity'` to `scripts/inventory/snapshot-to-kv.mts`. That module starts with `server-only`, which throws outside a React Server Component, so the nightly snapshot failed and the site served yesterday's catalogue for most of a day.
**Found by:** Reading the workflow run, not the merge.
**Rule:** Scripts and client components never import `lib/server`, and a change to a build script is run once before it is trusted.
**Check:** No check yet: the first thing that fails is the nightly run, after the merge.
**Fix:** #1248

### 13. One call site fixed, the second left behind

**Date:** 2026-12-26
**What happened:** The same patch fixed one call site of `isPriceImpossible` and left the second in the same file, so the next snapshot run failed on the same symbol.
**Found by:** The dispatched run's log: `[snapshot] FAILED: isPriceImpossible is not defined`.
**Rule:** When changing a symbol, grep every call site in the same commit.
**Check:** `workflows/__tests__/price-sanity-gate.test.ts` lists the files that call the price rule and fails when one is added and not listed. Nothing enforces the habit in general.
**Fix:** #1250

### 14. A "deploy succeeded" tick shipped the parent commit

**Date:** 2026-12-26
**What happened:** The deploy that fired for a merge shipped its parent commit, e70e8c3, instead of the merge, c7f7414, and reported success. The change was live only because the ancestor happened to carry it.
**Found by:** Reading the deploy's own log for the SHA it shipped, instead of the tick.
**Rule:** Read the deploy's own SHA and `/api/version`, never the colour.
**Check:** `r30-deploy-proves-served-commit` asserts the deploy reads the served commit, but it read the commit the deploy chose. Nothing checks that choice against main's head yet.

## What clients see

### 15. Pipeline notes published as "About this unit"

**Date:** 2026-12-26
**What happened:** Internal processing notes rendered as the public description on 52 of 225 units, and 37 of those carried part of an owner's mobile.
**Found by:** Reading a live property page: `/property/d009fc7c-dfdc-4278-8bb9-c02a49bb3031` showed `location_unresolved; price evidence: ...` under "About this unit".
**Rule:** Anything the pipeline writes for itself is stripped at every exit, and the exits are enumerated rather than discovered one at a time.
**Check:** No check yet: the scrubber is applied per exit, and #1261 found three more exits after #1255 closed seven.
**Fix:** #1255, then #1261

### 16. The finishing filter offered whatever was in the column

**Date:** 2026-12-26
**What happened:** The filter listed raw column values: a person's name, "Broker", "3 beds 3 baths".
**Found by:** Opening the filter and reading its options.
**Rule:** A filter offers a closed vocabulary, not the raw column.
**Check:** No check yet.

### 17. Rows a client can see that do not open

**Date:** 2026-12-26
**What happened:** Two units carried another unit's description, and two rows returned by the API gave 404 from their own page.
**Found by:** Opening the units the API returned.
**Rule:** A row a client can see must open.
**Check:** No check yet.

## Structure

### 18. The sheet generated the unit code, and identity followed it

**Date:** 2026-12-26
**What happened:** The sheet generated the unit code and the row id was derived from it, so a bad code became a bad identity. This is where the duplicate rows came from.
**Found by:** Tracing the duplicate rows back to their source.
**Rule:** Identity is generated in the database only; the sheet receives it.
**Check:** No check yet. `r04-derived-identifier` covers identifiers invented from randomness, not this.

### 19. 95 names for 59 places

**Date:** 2026-12-26
**What happened:** The same place appeared under 95 different names.
**Found by:** Counting the distinct names per place.
**Rule:** One name per place, from a closed list.
**Check:** No check yet.

### 20. A job with no schedule and no alert

**Date:** 2026-12-26
**What happened:** `media-mirror` ran twice ever, failed, and had neither a schedule nor an alert, so nobody noticed it had stopped.
**Found by:** Reading the job's run history.
**Rule:** A job without a schedule and an alert is not a job.
**Check:** No check yet.

### 21. The watcher had failed

**Date:** 2026-12-26
**What happened:** `job-liveness`, whose purpose was to notice jobs that stopped, had itself stopped. Nothing was watching the watcher.
**Found by:** Reading job-liveness's own run history.
**Rule:** The watcher is watched.
**Check:** No check yet.

### 22. Admin controls that did nothing

**Date:** 2026-12-26
**What happened:** One admin screen had no navigation entry, four buttons did nothing, and 12 of 34 screens gave no feedback to the person who acted.
**Found by:** Walking the admin screens in a browser and pressing the controls.
**Rule:** A control that renders does something or does not render; a screen nobody can open is dead code.
**Check:** `apps/sierra-estates-realty/__tests__/admin-nav-access.test.ts` holds who may open a tab. Nothing fails for a screen with no way in, or a button with no handler.
**Fix:** #1241

## Our own reporting

The three below are the agent's mistakes, not the product's. They are here because the record is only worth keeping if it includes the times a person was told something before it was true.

### 23. A number reported as live before the check could tell one from the other

**Date:** 2026-12-26
**What happened:** The 5,000,000 figure was reported to Ahmed as a real sale price while the check could not yet distinguish a real 5,000,000 from the stub value the pipeline wrote for "no price". The report ran ahead of the evidence that would have settled it.
**Found by:** Ahmed questioning the number, which is not a check.
**Rule:** A number reaches a person only after the test can tell it apart from the value it is confused with.
**Check:** No check yet, and it is the same gap entry 6 names: nothing asserts which values are on the stub list, so a report about one of them can still outrun the evidence.
**Fix:** none in code; #1238 removed the stub values themselves.

### 24. "It is live" a minute before it was

**Date:** 2026-12-26
**What happened:** A deploy was reported as live while it was still running, because the run's colour was read instead of the commit the site was serving. The deploy then shipped its parent commit rather than the merge (entry 14), which is how the same shortcut produced a second wrong sentence.
**Found by:** Reading the deploy's own log and `/api/version` afterwards, which is what should have come first.
**Rule:** A deploy is live when `/api/version` names the commit, and not before.
**Check:** `r30-deploy-proves-served-commit` holds the deploy side of it. Nothing fails when a report is written before the evidence exists.
**Fix:** none in code.

### 25. A stopped scraper explained by a container that does not exist

**Date:** 2026-12-26
**What happened:** The WhatsApp scraper stopping was explained to Ahmed as an AWS container dying. There is no AWS instance and no container: the station is his own PC. The real stop was zero ready gateway lines plus a key mismatch, neither of which had ever failed a run, so nothing had reported either.
**Found by:** Corrected flatly to him in the conversation once the real cause was read from the station.
**Rule:** An explanation is a claim like any other: read the source before offering a cause.
**Check:** No check yet: no test fails on a wrong explanation. #1234 fixed the key mismatch and the probe that should have surfaced it.
**Fix:** #1234

## Build, deploy and CI

The six below are the failure that earned R52 to R61. Five were found by a failing workflow or a check somebody wrote; one was found by reading a pull request. Every check named here is also listed, with its state, in `docs/RULES-ENFORCEMENT.md`.

### 26. The nightly snapshot refused to publish and would not say why

**Date:** 2026-12-29 to 2026-12-31
**What happened:** The inventory snapshot job failed every night for three nights. It read the whole publish-gated table, then refused to publish because the photographed pool counted 75 units against a floor of 100. The only line a person saw was `only 75 units have a photo (< 100) - refusing to publish a storefront that thin`. The site kept serving the 28 Dec snapshot, 181 units, the whole time.
**Found by:** The failing run, and a person reading it who could not answer "which rule emptied the catalogue" from the sentence.
**Root cause:** `scripts/inventory/snapshot-to-kv.mts` threw the refusal at line 512 and printed the breakdown - rows read, units without a photo, `droppedByRule`, `undatedServed` - at line 519. The failing path never reached the line that explains the failure.
**Resolved, 2026-12-31.** The photographed pool really was 86: the 03:21 master-sheet sync was erasing unit photos, so the count that gated the publish was true and the floor was right. `2bab29747` (#1810) made the sync read both phone columns and never erase a number; the catalogue went 75 to 139 and the floor passed on its own, then to 218 by 13:12. PR #1809, which would have turned the floor into a warning, was opened, measured and dropped. The photo predicate was never the fault (entry 27).
**Rule:** R52. A gate that refuses prints the numbers it compared, on the failing path.
**Check:** `scripts/guards/r52-refusal-shows-its-numbers.mjs`. It was red on the code as it stood: the refusal did not name `droppedByRule`, and the breakdown printed after the throw. Both fixed here, and the guard is green on the fixed file.
**Fix:** this commit. The breakdown prints before the gate, and the refusal carries the count, the floor, the number without a photo and the per-rule drops.

### 27. The photo test could not be asked about our own media host

**Date:** 2026-12-28 to 2026-12-31
**What happened:** The catalogue fell from 302 units on 18 Dec to 181 on 28 Dec to 75 on 29 Dec, across the move of all photography to `media.sierra-estates.net` (R2, live 28 Dec 12:00Z). Whether the photo test recognised that host was the first question anyone asked, and no single file answered it: the media map says where images are served from, and the photo test is a list of hosts a photo is not.
**Found by:** Reading `lib/media/remote-media.ts` against `lib/media/media-migration-map.json`.
**Root cause:** The photo test is a deny list (`NOT_A_UNIT_PHOTO_HOSTS`, plus a second stock list in `hasPendingPhoto`). A host the site depends on is accepted only because it is absent from two lists and happens to parse as https, so "does the test recognise our host" is a question about two files agreeing, and nothing compared them.
**Rule:** R53. A photo test names the hosts the site serves from; it is not a list of hosts it is not.
**Check:** `scripts/guards/r53-photo-hosts-agree.mjs`, written here. Green today, because the test does accept the R2 host; red when that host is added to a deny list, which is the mistake it exists to catch.
**Resolved, 2026-12-31.** The fall was not the test's doing. The 03:21 master-sheet sync was erasing unit photos, the pool was genuinely 86, and `2bab29747` (#1810) restored it: 75 to 139, then 218 by 13:12. A change to the photo rule itself did ride in inside a sync patch the same day - the old rule rejected every non-active `supabase.co` host - and it is live, recorded as a decision in `docs/RECOVERY_BASELINE.md` §4b rather than as a drift. The predicate accepted the R2 host before and after; what was missing was any way to ask it.
**Fix:** none needed in code.

### 28. One stale input turned two smoke checks red

**Date:** 2026-12-31, runs 1843, 1845 and 1847 on `main`
**What happened:** The production smoke test failed 2 of its 17 checks: the stale snapshot (R52) and a unit page answering 404. Both are the same stale input - the site was serving a snapshot from before the publish gate - and the 404 was a listing the detail read refuses and the catalogue still carried.
**Found by:** The failing workflow, then the run's own numbers.
**Root cause:** Two checks reading one stale artifact. The snapshot could not be replaced because its gate refused (R52), and the catalogue could not be corrected because the freshness rule had no dates to read (R54). Neither failure could fix the other.
**Rule:** R52 and R55.
**Check:** `production-smoke.yml` (exists, red on 31 Dec) and `scripts/ops/catalogue-integrity.mjs` (written 31 Dec).
**Fix:** R52's fix; the smoke checks go green when the snapshot publishes again.

### 29. Two new workflows pinned actions the repository forbids

**Date:** 2026-12-30
**What happened:** Two workflows written that night - `catalogue-integrity.yml` and `origin-503-watch.yml` - used `actions/checkout@v4` and `actions/setup-node@v4`. The repository has a test that forbids both, because Node 20 is retired.
**Found by:** The test, on the pull requests.
**Root cause:** The workflow was written from memory of how workflows look, not from the repository's own test. The rule existed, was enforced, and was not read.
**Rule:** R59. A workflow pins the action versions the repository's own test allows.
**Check:** `__tests__/actions-and-workflows.test.ts:35-38` (exists, red on the two commits' parents).
**Fix:** `7d222a3` and `6707974`.

### 30. A pull request carrying three ideas and 214 files

**Date:** 2026-12-30, still open on 31 Dec
**What happened:** `#1749`, branch `feat/sierra-unified-r2-guardian`: 214 files, +12,421 and -19,000 lines, 5 commits, three unrelated ideas in one branch, and conflicted against `main`.
**Found by:** Reading the pull request.
**Root cause:** The branch grew by addition. Nothing in the repository counts the changes inside one lane, so a branch can become unreviewable while every check it runs is green.
**Rule:** R60. One pull request carries one change.
**Check:** Partial. `lane-guard.yml` enforces one lane and one owner; nothing counts changes inside a lane.
**Fix:** None yet. Splitting it belongs to the lane that owns it.

### 31. Two branches claimed migration 161

**Date:** 2026-12-30
**What happened:** `20261230_161_phone_canonical_gate.sql` landed with `8448189` (#1766) while a second branch had written its own 161. The collision was resolved by hand during a merge and the second file landed as `20261230_162_agent_jobs.sql` in `cf05856` (#1775).
**Found by:** The ledger, which now carries one row per number and the pull request that claimed it.
**Root cause:** The number was picked from the highest filename the branch could see, and a branch cannot see an open pull request's file. The renumber was then done by hand, which is exactly the step that leaves a ledger row and a file disagreeing.
**Rule:** R61. A migration number comes from the ledger, and a renumber moves the ledger row with it.
**Check:** `scripts/queue/migration-numbers.mjs`, run at `.github/workflows/ci.yml:102` (exists; it fails on a duplicate, a missing row and a row with no file).
**Fix:** `8448189` and `cf05856`.

## Repo hygiene

### 32. Two pairing QR screenshots sat in a public repository

**Date:** found and removed 2026-12-31
**What happened:** Two WhatsApp Web pairing screenshots were tracked in a public repository: `apps/agents/whatsapp-multi-session/logs/line-1/1797781959657/1797781969835.jpg` and `.../line-4/1797806744324/1797806948131.jpg`. Four more were tracked as site assets - `apps/agents/whatsapp-bot/qr.png`, `public/whatsapp_qr.png`, `public/whatsapp_qr_active.png` and `public/admin/sierra-whatsapp-qr.png` - and the last one decoded to a WhatsApp device-linking payload that the live domain served. A pairing QR is a live credential for the phone that scans it.
**Found by:** A repository visibility audit, then the files themselves.
**Root cause:** The WhatsApp app writes session material into its own `logs/` directory, that directory was not ignored, and the push helper staged everything (entry 34). Three separate decisions, none of which looked at the tree.
**Rule:** R56. Session material is never tracked.
**Check:** `scripts/guards/r56-no-session-material.mjs`, written here; red on a force-added `logs/line-9/qr_1.png`. `.gitignore` carries the patterns, and the guard reads the tracked tree so an already-tracked ignored file still fails.
**Fix:** `81509fc` (#1784) removed both files and ignored the directory; `3f769c0` (#1786) stopped the panel publishing a live pairing code at all.

### 33. The harvester mirrored a live pairing code into the web root

**Date:** 2026-11 to 2026-12-31
**What happened:** `infra/whatsapp-scraper/src/owners-harvester.js` wrote a fresh WhatsApp pairing code into `apps/sierra-estates-realty/public`, which the live domain serves. Anyone who opened that page could scan a live device-linking code; the file sat there from November until 31 Dec.
**Found by:** Reading the scraper after the committed QR assets turned up in the visibility audit.
**Root cause:** The scraper's output directory defaulted to a path inside the site, so its working file was a served page. Nothing in the repository said which files under `public/` are shipped on purpose, so an extra one was invisible.
**Rule:** R58. A working directory is not a web root.
**Check:** None. A blanket check would be red on purpose: the scripts that write into `public/` today include the Excel inventory, three CSV exports and the brochure builds. What would hold it is a check on the harvester's output, not on `public/`.
**Fix:** `3f769c0` (#1786): the code stays in `OUTPUT_DIR` on the box that runs the scraper, with the reason beside the constant.

### 34. The push helper staged the whole tree

**Date:** fixed 2026-12-31
**What happened:** `git-push-all.bat` ran `git add -A`, committed with one fixed message and pushed to `main`. Anything on disk went up, which is how entry 32 reached a public repository.
**Found by:** Reading the file after the QR removal.
**Root cause:** A convenience script whose staging step was "everything", and a repository with no check that reads a `.bat`.
**Rule:** R57. The helper that pushes stages named paths, and its block list is the ignore list.
**Check:** `scripts/guards/r57-push-helper-blocklist.mjs`, written here; red when a pattern or the refusal is deleted.
**Fix:** the prune step, the `findstr` block list and `exit /b 1`.

### 35. Five GitHub tokens for one repository, one of them scoped

**Date:** 2026-12-31
**What happened:** The vault holds five GitHub credentials for this repository. One names its scope (contents, pull requests, workflows, this repository only). The others are a general token, a cleanup token, a full-access token and a token named only for the account and repository. Nothing records which job each is for, so none can be revoked with confidence.
**Found by:** Listing the vault while looking for a token that could write to this repository.
**Root cause:** A token was created each time one was needed, and the narrow one was created last.
**Rule:** R62. A credential is created for one job, and its scope is written beside it.
**Check:** None possible from the tree: scopes live in GitHub's settings. `scripts/check-secrets-presence.mjs` proves a name exists, never what it may do.
**Fix:** none in code; the owner narrows or revokes.

## Site and catalogue

### 36. The sitemap listed pages that answered 404

**Date:** 2026-12-30, measured 2026-12-31
**What happened:** 152 unit pages were in the sitemap and returned 404 (the same class, measured again on 31 Dec: 181 in the sitemap, 36 answered 200, 145 answered 404).
**Found by:** Requesting the sitemap's URLs one at a time.
**Root cause:** `scripts/inventory/snapshot-to-kv.mts` never selected `published_at` or `reconfirmed_at`, so every unit reached `isListingExpired` with a null date, and that rule fails open on an undated row by design. The catalogue kept every unit the detail read refuses. The count and the sitemap agreed with each other because they read the same broken list.
**Rule:** R54 and R55.
**Check:** `scripts/guards/r54-column-contract.mjs` (written here; red when a date column leaves the select list) and `scripts/ops/catalogue-integrity.mjs` with `.github/workflows/catalogue-integrity.yml` (`945dee0`, #1750).
**Fix:** `77dcdaa` (#1748).

### 37. A review queue with no approver on any row

**Date:** 2026-12-31
**What happened:** 108 units sit in `REVIEW_REQUIRED`; 101 of them have no phone number; `verified_by` is null on every row, so nothing records who approved anything. The state holds 18,802 rows in total.
**Found by:** Counting the queue and its columns.
**Root cause:** `verified_by` was added with the column set (`supabase/migrations/011_inventory_os_v2.sql:63`), `025` demoted every unverified row into `REVIEW_REQUIRED`, and no write path ever set the approver. `20261007_026_units_sync_provenance_repair.sql:12` already recorded it as `100% NULL` and the state stayed.
**Rule:** R63. A review state records who approved it.
**Check:** None. `supabase/tests/` is where the assertion belongs, next to the RLS tests; it is not written.
**Fix:** none yet.

### 38. Units disappeared overnight

**Date:** 2026-12-22, reported again 2026-12-31
**What happened:** Units were lost from the inventory overnight on 22 December. No commit records the loss and the recovery is not documented.
**Found by:** Comparing one day's inventory with the next.
**Root cause:** Not established. The nearest recorded mechanism of the same shape is `351f369` (#1737, entry 40's sibling): a sync wrote an empty cell over a value it did not own. Whether the 22 Dec loss was a deleted row or an overwritten column was never proved, and this entry does not pretend it was.
**Rule:** R64. A sync writes only the fields it owns.
**Check:** `scripts/inventory/sync-master-sheet.test.mjs` (`351f369`) holds the empty-cell case. Nothing holds row deletion beyond R44's mutation-log guard.
**Fix:** none recorded for 22 Dec.

## Property Finder

### 39. Twenty-five answers owed on twenty-four listings

**Date:** 2026-12-31
**What happened:** 24 listings carried 25 pending actions: size mismatches, price mismatches, rejected images, and one price flagged as too low.
**Found by:** Reading the approval queue.
**Root cause:** The queue is grouped by listing, so one listing with two problems shows one row and owes two answers. Nothing counts actions, so an action can be answered twice or not at all.
**Rule:** R65. A queue is counted per action, and a flag carries its own reason.
**Check:** None. `apps/sierra-estates-realty/app/api/admin/pf-approval/route.ts` returns the queue; nothing asserts actions equal answers owed.
**Fix:** none yet; the queue is being worked in its own lane.

### 40. One group of rejected images, four different faults

**Date:** 2026-12-31
**What happened:** The rejected images on those listings were treated as one fault. They were four: a camera date stamp burnt into the picture, people in the frame, animals, and a marketing caption burnt into the sky. A fix written for the first would have left the other three in place.
**Found by:** Looking at each image instead of the flag.
**Root cause:** A shared flag ("rejected image") was read as a shared cause. Nothing records a reason per image, so the only way to tell them apart was to open them.
**Rule:** R65. A flag carries its own reason, per row.
**Check:** None. `27b29e5` (#1732) tightened what may be uploaded to a unit's folder and has a test, but nothing records why an image was rejected.
**Fix:** none yet.

### 41. A listing the portal will not save, silently

**Date:** 2026-12-31
**What happened:** One listing cannot be saved at all. The portal reports an issue under Core details, the category and offering fields are locked, and `Update` returns success while discarding the edit.
**Found by:** Trying to save it, repeatedly, and comparing what came back with what was sent.
**Root cause:** A locked field on the portal side, with no error surface for it. The API's success is the form's success, not the record's.
**Rule:** R66. A refused save says so, and a locked field is named.
**Check:** None.
**Fix:** none; the workaround is a person in the portal.

### 42. The photos re-ordered themselves and the drag did not take

**Date:** 2026-12-31
**What happened:** After re-uploading photos to a listing, the order shifted, and dragging to reorder did not persist.
**Found by:** Re-uploading, then re-reading the listing.
**Root cause:** The order is implied by what the upload wrote rather than stored as a position, so a re-upload renumbers everything and a drag has nothing to write to.
**Rule:** R67. A stored order survives an upload.
**Check:** None.
**Fix:** none yet.

### 43. Seventy credits expired while a document said 2,444

**Date:** 2026-12-30 00:04
**What happened:** 70 Property Finder credits expired at 00:04 and the balance is now zero. `docs/MASTER-BOOK.md:587` still states "The 2,444 Property Finder credits" as a live figure, while `docs/MASTER-BOOK.md:685` says the balance is outside what could be reached. Relisting a taken-down listing spends credits; editing a live one is free.
**Found by:** Reading the balance after a relist failed.
**Root cause:** A metered balance was written into a document as a fact without the date it was read, and nothing re-reads it. The distinction that decides whether an operation costs money (relist versus edit) was not written anywhere either.
**Rule:** R68. A metered balance is a reading with a date, and a relist is not an edit.
**Check:** None. Nothing reads a vendor balance, so nothing fails when it is quoted stale.
**Fix:** none. The figure in `MASTER-BOOK.md` is the owner's to replace with a dated reading or mark unknown.

## Our own reporting, 31 December

Two more of ours, in the same spirit as entries 23 to 25: the record is worth keeping only if it includes the times a person was told something before it was true.

### 44. An R2 error reported without checking it

**Date:** 2026-12-31
**What happened:** An R2 error was reported to Ahmed as fact and had to be corrected flatly in the same conversation.
**Found by:** Ahmed's reply, which is not a check.
**Root cause:** The claim came from an inference about the migration rather than from the storage host's own answer.
**Rule:** R69. A claim about a system is read from that system before it is said.
**Check:** None, and none claimed.
**Fix:** the correction in the conversation.

### 45. 404s blamed on the night's deploy before the deploy was read

**Date:** 2026-12-31
**What happened:** A batch of unit-page 404s was connected to that night's deploy and reported as its effect, then corrected. The 404s were expired listings the catalogue kept because the snapshot never selected the dates the freshness rule reads (entry 36); the deploy had nothing to do with it.
**Found by:** Reading the deploy's commit list and the freshness rule afterwards, which is what should have come first.
**Root cause:** Two events close in time were read as cause and effect. A correlation with a recent change is the cheapest explanation available and the one least likely to be checked.
**Rule:** R69. A correlation with a recent change is a hypothesis, not a diagnosis.
**Check:** None. R17's guard fails on a figure that was never read from a source; nothing fails on a cause that was never read from one.
**Fix:** the correction in the conversation; `77dcdaa` fixed the actual cause.

