# What the fleet owns, and what it does not

Measured on 2026-12-24 against `agents/fleet.json` and `git ls-files` at main.
Seven agents declare `owned_paths`; this is every top-level directory in the
repository with at least one tracked file, the number of files in it, and the
agents whose `owned_paths` cover it. A path is covered when an owned path is
that directory, sits under it, or contains it.

| directory | files | covered by |
| --- | ---: | --- |
| `apps` | 1984 | admin-console, data-core, listings-growth, site-frontend, whatsapp-channel |
| `scripts` | 464 | **nobody** |
| `packages` | 358 | data-core, listings-growth, whatsapp-channel |
| `docs` | 292 | analytics |
| `supabase` | 146 | data-core |
| `workflows` | 117 | automation, listings-growth, whatsapp-channel |
| `__tests__` | 105 | **nobody** |
| `infra` | 88 | automation |
| `ops` | 79 | analytics |
| `engines` | 71 | **nobody** |
| `announcement` | 34 | listings-growth |
| `deploy` | 29 | **nobody** |
| `agents` | 18 | data-core |
| `tools` | 15 | **nobody** |
| `assets` | 14 | **nobody** |
| `evals` | 8 | **nobody** |
| `services` | 7 | **nobody** |
| `brain` | 6 | **nobody** |
| `hermes` | 6 | **nobody** |
| `lib` | 5 | **nobody** |
| `config` | 4 | **nobody** |
| `automations` | 3 | automation |
| `core` | 3 | **nobody** |
| `prompts` | 3 | **nobody** |
| `patches` | 2 | **nobody** |
| `apps-script` | 1 | **nobody** |
| `"engines` | 1 | **nobody** |
| `tests` | 1 | **nobody** |

## The three that matter

**`scripts` - 464 files, no owner.** This is the largest uncovered directory in
the repository and the one that changes most: guards, migration tooling, the
brain builders, the research sweep, the ops probes. `fleet.json`'s own rule says
"a path in `owned_paths` has exactly one agent", and by that rule most of
`scripts` has none. It is not an emergency - the files work - but there is no
agent whose job it is to notice when one of them rots.

**`__tests__` - 105 files, no owner.** The tests sit outside every owned path,
so a change that breaks a contract in `__tests__` is nobody's to fix by
assignment. In practice the CI job catches it, which is why this has not hurt
yet.

**`engines` and `deploy` - 71 and 29 files.** `engines` holds the Python
engines the Worker calls; `deploy` holds the deployment surface. Both are
touched when something goes wrong in production and neither is assigned.

## The odd one

`"engines` - one file whose name starts with a double quote. It is a stray path
created by a quoting mistake in a script at some point, it is tracked, and it
belongs to nobody. It should be looked at and removed in its own change, not
folded into this one.

## What this document does not do

It does not edit `agents/fleet.json`. Assigning a path to an agent is a registry
decision - it says who is accountable - and the registry is owned by
`data-core`. What this gives is the list to decide from, with the counts
attached, so the decision is a choice between named options rather than a
reading exercise.

If the answer is "automation owns `scripts` and `__tests__`, data-core owns
`engines`", that is a one-line change per path in `agents/fleet.json` and I will
open it as soon as someone says which agent takes which directory.
