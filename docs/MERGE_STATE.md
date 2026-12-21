# Reading a pull request's merge state

Written 2026-12-21, after the same mistake cost two wrong calls in one day.

**The per-PR field is the merge state. The list field is not.**

`gh pr view <n> --json mergeable,mergeStateStatus` returns the authoritative
pair for that pull request:

- `mergeable`: `MERGEABLE`, `CONFLICTING` or `UNKNOWN`.
- `mergeStateStatus`: `CLEAN`, `DIRTY`, `BLOCKED`, `UNSTABLE`, `BEHIND`,
  `HAS_HOOKS` or `UNKNOWN`.

`gh pr list --json mergeStateStatus` returned `UNKNOWN` for **every** open pull
request on 2026-12-21, including ones that were `MERGEABLE` and merged minutes
later. It is a list-view field that is often not computed; reading it as "not
mergeable" produces false alarms, and reading it as "fine" hides a conflict.

Two consequences worth keeping:

1. A decision to merge or to close is taken from `gh pr view`, never from a
   list, a note, or a summary. The same rule applies to a remembered merge
   state: PR #429, #337, #427 and a nav clearance were all recorded as unmerged
   or broken on 2026-12-21 and all were false on the ground.
2. `UNKNOWN` is not a state, it is "not computed yet". Re-read once; if it is
   still `UNKNOWN`, read `mergeable` alone and say which field answered.

**A second thing learned the same day:** a pull request's CI runs the workflow
and scripts from its merge ref, which is pinned when the ref is computed. A rule
merged into `main` today does not apply to a pull request whose merge ref was
computed yesterday, and an empty commit on the branch is what refreshes it. That
is a workaround; the guard itself now runs the base branch's copy of the rule
(`.github/workflows/lane-guard.yml`), so the rule cannot be stale and a pull
request cannot run its own version of the check it is subject to.
