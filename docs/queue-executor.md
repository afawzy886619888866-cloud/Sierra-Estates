# The queue executor

**Status:** built, off. Nothing runs until the owner turns it on, and it costs
nothing to leave off.

## The problem it answers

The queue was built and seeded with 44 ready items on 2026-12-22. Twelve hours
later: 0 rows claimed, 0 attempts, 0 finished. The only thing in the repo that
could take a row and work its `next_action` was `scripts/local/agent-runner.mjs`,
the 60-second poll on the owner's Windows station — and the station is out of the
plan. So the queue was a board, not a work distributor.

The 15-minute pump deliberately does not claim: "Nothing is claimed here. A claim
belongs to a named worker that will report back; the pump inventing one would be
the same silence in a new place." That is still right. This is the named worker.

## What it does, once per fire

1. Checks its two switches and its caps (below). If anything says no, it stops
   and returns the reason — no claim, no model call.
2. Claims **one** ready row through the normal `work_queue_claim` path, with a
   15-minute lease. One row per fire is deliberate: the pump fires every 15
   minutes, so the ceiling is four items an hour however many are ready.
3. Sends the row's title, detail and next action to Cloudflare Workers AI first
   (`runWorkersAi`, the account's `AI` binding: free, keyless, not geo-blocked),
   and falls back to the free-provider catalog (`routeWithFreeQuota`) only if the
   binding answers nothing. Order matters: on 2026-12-22 both enabled providers
   failed — Gemini with "User location is not supported for the API use" (Egypt),
   Pollinations with 401 needing a key — while the binding worked. See R41.
4. Closes the row `done` with the answer as its evidence, or requeues it on a
   failure so the attempt counter and the `worker_died` stop reason keep working.
5. Writes one `agent_executions` row (`agent_name = 'queue-executor'`) with the
   provider, model, estimated tokens and latency.

## What it may and may not do

It is a writer, not an actor. It may read, reason, draft text, analyse data,
write a plan, and say what evidence proves the work was done. It may **not**
send any message or email, spend money, book anything, sign anything, change a
record in another system, or act as the owner. When a next action needs one of
those, it does the safe part (draft the words, name the recipient, prepare the
change) and says what still needs a person.

That limit is in the system prompt, not just here: a queue row that says "reply
to this email" must never be read as authority to reply.

## The switches

Two, and both must be on:

| switch | where | how it is flipped |
|---|---|---|
| `QUEUE_EXECUTOR_ENABLED` | environment; a hard off when set to `"0"`, absent means on | deploy (this deploy uses `--keep-vars`, so a var declared in `wrangler.jsonc` is NOT applied — the row is the switch that works) |
| `queue_executor_state.enabled` | one row, migration 108 | `update queue_executor_state set enabled = true, updated_by = '<who>' where id = 1;` |

The row is the kill switch: set it back to `false` and the executor stops at its
next fire with no deploy. A missing row also stops it — it fails closed.

## The caps

| cap | default | what it stops |
|---|---|---|
| `daily_item_cap` | 20 | more than 20 items worked per UTC day |
| `item_token_cap` | 800 | one pathological row draining a quota in one answer |
| `daily_token_cap` | 20000 | a loop, or a day of bad prompts |

Spend is read from `queue_executor_today`, a view over `agent_executions`, so a
process restart does not reset the counter. Token counts are estimates
(characters / 4): the free providers do not return usage, and a stated estimate
beats a precise-looking number that is invented.

## What it costs

Both providers enabled in production are free tier: `gemini-openai` (Gemini free
tier through its OpenAI-compatible endpoint) and `pollinations` (keyless). So the
money cost is **$0**; the currency it spends is free-tier requests.

Measured on a representative row, the prompt is ~270 tokens. With the default
800-token output cap, one item is at most ~1,070 tokens; a typical answer lands
nearer 500. The 44 ready items are therefore 44 model calls and roughly 22k–26k
tokens, at $0.

At the default `daily_item_cap` of 20, those 44 items take three days. If they
should be done in a day, the cap is the dial — and raising it is the owner's
call, because it is the number that decides how much free quota is spent.

## Backing off quota

The free-tier quota is shared with the research sweeps and the digests, and the
executor is the newest consumer and the least important. It does not try to read
"requests remaining" — the free providers do not publish that, so a number would
be an invention. It reads pressure instead, and stands down for that fire when:

- the provider the router would use first is cooling down after a quota answer;
- another agent recorded a quota or rate-limit failure in the last hour;
- the executor itself has failed three times in the last hour.

Standing down costs nothing: the row stays ready and the next fire tries again.

## A retry is informed, not identical

When the executor hands a row back, it writes the reason and what the attempt
produced onto the row (migration 109: `last_failure`, `last_failure_at`,
`last_output`), and refuses to requeue without a reason. The next claim gets all
three back from `work_queue_claim`, and the prompt carries them:

```
THIS ITEM HAS BEEN ATTEMPTED BEFORE AND FAILED.
WHY IT FAILED: ...
WHAT IT PRODUCED LAST TIME: ...
Do not repeat that failure. If the same wall is unavoidable from the text you have,
say so plainly in LEFT instead of trying again.
```

That is the owner's 02:02 instruction in the one place it can actually take
effect: the bot that failed is the bot that reads why.

## Turning it on

1. Set the cap you want in `queue_executor_state`.
2. Set `QUEUE_EXECUTOR_ENABLED=1` and deploy.
3. `update queue_executor_state set enabled = true where id = 1;`
4. Watch the first fire in the admin queue board: a row should move ready →
   working → finished with the answer as its evidence, and one `agent_executions`
   row should appear.

To stop it: set `enabled = false`. To stop it permanently: remove
`QUEUE_EXECUTOR_ENABLED`.

## Known gaps

- The reason travels with the row, not with the bot: a bot that never claims the
  row still learns nothing about its own past failures. That is the
  `readOwnFailures` half of `docs/per-bot-failure-feedback.md`, still separate
  work.
- The executor has no tools: it reasons over the text on the row. A next action
  that needs to read a file, a mailbox or a database needs either a tool for it
  or a person.
