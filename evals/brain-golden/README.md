# Golden eval set — the brain's decisions

56 real cases from Sierra Estates data, each with the correct answer already
worked out and a rule a human can read. Point any model at it and you get a
number in minutes instead of an opinion about a model's name.

This exists because the work split on 23 December 2026 was: **he picks the
models, this side owns the brain.** A brain you cannot measure is a preference.
A brain with a golden set is a specification.

## Run it

Any model that speaks the OpenAI chat shape:

```bash
EVAL_BASE_URL=https://api.example.com/v1 EVAL_API_KEY=sk-... EVAL_MODEL=some-model \
  node evals/brain-golden/run-eval.mjs
```

Any model that does not, through any command you can run:

```bash
node evals/brain-golden/run-eval.mjs --command 'python3 my_adapter.py' --model my-model
```

The adapter gets one JSON object on stdin —
`{"model": "...", "messages": [{"role":"system","content":"..."}, {"role":"user","content":"..."}]}`
— and prints either `{"text": "<model output>"}` or the model output itself.

Useful flags: `--stage mode` (one decision), `--ids MODE-01,DUP-09`,
`--limit 10` (a fast first look), `--out results.json`, `--quiet`.

It prints a per-case PASS/FAIL with the fields that were wrong, a score per
stage, and the fields the model gets wrong most often. Exit code 0 means every
case passed.

Nothing to install. Node 18+.

## How a model is scored

Blunt on purpose, because the stakes are blunt:

- a price is the right number or it is not; no partial credit;
- areas get half a metre of tolerance, nothing else does;
- `null` is a real answer and it is checked: a model that invents a price
  fails the case where the correct answer is "the message does not say";
- `failures` and `must_exclude` compare as sets, order does not matter;
- extra keys in the answer are ignored, so a model that also returns its
  reasoning is not punished for it.

Three cases are marked `"encodes": "intended_behavior"`. They encode the answer
the rule says is right, where the code today does something else. They are the
ones worth reading first: a model that passes them is doing something the
pipeline cannot yet do.

Run this to see which cases the repository itself reproduces:

```bash
node evals/brain-golden/verify-cases.mjs
```

It prints `agree`, `DISAGREE` and `no-rule` per case. A `DISAGREE` marked
`intended_behavior` is expected. A `DISAGREE` marked `current_behavior` means a
case or the code has drifted, and it exits non-zero.

## What is in a case

```json
{
  "id": "MODE-08",
  "stage": "mode",
  "source": { "kind": "repo_fixture", "ref": "packages/arabic-nlp/src/__tests__/price-parser.test.ts:61" },
  "input": { "raw_text": "Silversands Twinhouse Bua 307m ..." },
  "expect": { "mode": null, "price_egp": null, "area_sqm": 307, "needs_confirmation": true },
  "rule": "No price in the text at all: price is null. ...",
  "why_hard": "three areas in one line, no price",
  "encodes": "intended_behavior"
}
```

`source` is where the unit came from. `rule` is why the answer is the answer,
written so a person who is not a programmer can check it. `why_hard` says what
makes the case worth its place. Output schemas per stage are in `schemas.json`.

## Where the 56 came from

| Source | Cases | What it is |
| --- | --- | --- |
| `packages/arabic-nlp/src/__tests__/price-parser.test.ts` | 12 | Real broker messages whose stored price had to be quarantined in production. The price reader's own regression set. |
| `King Master` sheet (Drive `1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY`, 299 rows) | 17 | Live rows: their codes, prices, areas, phones and Arabic descriptions. Real defects included — a row whose description says "اتباعت" and is still on the market as a rent, a code that is a placeholder, a price written as `0 EGP`, a phone with 9 digits, three unit codes in one cell. |
| `Sierra Estates - Sunday broker list - 2026-12-22` (Drive `1c_-UkTjLb-_WQKfqd-oln11SSQnQOQagBWzQNRE0PpE`) | 8 | The broker top-50 selection with its scores: the units the matcher is asked to rank. |
| `packages/inventory-pipeline/src/__tests__/dedupe.test.ts` | 6 | The dedupe rule's own boundary cases: 206 m² duplicates 200, 207 does not; 8,400,000 does, 8,400,001 does not. |
| Repo message fixtures (`__tests__/*.test.ts`) | 11 | Arabic listing, demand and owner-reply messages the pipeline was built against, cited by file and line. |
| Human rule (`lib/server/compound-gazetteer.ts`, `lib/inventory/normalize.ts`) | 2 | Cases where the correct answer comes from a written rule rather than from current code. |

No unit in this set was invented. Every `input` is a message, a row or a
comparison that exists in the repository or in the sheet, and every `source`
says which.

## The stages

| Stage | The decision | Cases |
| --- | --- | --- |
| `intent` | Is this a listing, a client request, an availability update, or chatter — and who sent it | 4 |
| `mode` | Sale or rent, and what number is the price | 12 |
| `extract` | The unit's fields, exactly as stated and nothing more | 8 |
| `canonicalize` | Which compound is this, in one canonical name | 4 |
| `publish` | May a client see this row at all | 8 |
| `dedupe` | Are these two rows the same physical unit | 10 |
| `match` | Which unit does this client get, and when the answer is none | 4 |
| `owner_reply` | What the owner just told us, including "stop" | 6 |

## Adding a case

1. Take a real message or a real row. Do not construct one.
2. Work out the answer from the rule, not from what the code currently does.
   If the two differ, say so in `encodes`.
3. Write `rule` so that someone who cannot read code can check it.
4. Run `node evals/brain-golden/verify-cases.mjs` and make sure the case is
   `agree`, or `DISAGREE` with `encodes: intended_behavior` and a reason.

## Limits worth knowing

- 56 cases score a decision layer; they do not prove a model is safe to leave
  alone on production traffic. They are the floor, not the ceiling.
- `publish`, `match` and `owner_reply` have no single code rule to diff against,
  so their golden answers rest on the written rule plus the eight gate
  conditions in `lib/services/publish-gate.ts`. `verify-cases.mjs` says so out
  loud with `no-rule` rather than pretending to check.
- The cases assume Egyptian real-estate conventions (EGP, the 400,000 monthly
  rent ceiling, New Cairo compounds). A model tuned on another market will look
  worse here than it is, which is the point: this is this market.
