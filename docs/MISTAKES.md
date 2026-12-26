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
