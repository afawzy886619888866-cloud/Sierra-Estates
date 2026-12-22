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

**The merge-ref rule applies to the workflow file too, not only to the scripts it
runs.** A `pull_request` event runs the workflow *from the merge ref*, so a fix
to `.github/workflows/` merged into `main` does not reach a pull request that
already exists: the old workflow file keeps running until that ref is rebuilt.
That is what happened three times on 2026-12-21 - the dependency lane, the
base-branch guard, and the guard reading a frozen `base.sha` all landed on main
and all kept failing on the pull requests they were meant to fix, until an empty
commit refreshed the ref.

So when a change to CI is merged and an existing pull request still shows the old
behaviour, read the run's log for the workflow's own step names before assuming
the change did not work: if the step names are the old ones, the run is the old
workflow. Refresh the ref with an empty commit on the branch, then re-read.
