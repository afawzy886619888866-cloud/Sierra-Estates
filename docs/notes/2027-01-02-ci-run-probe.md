# An open pull request whose head started no CI (2027-01-02)

**What happened.** A push to an open pull request, `fix/properties-card-listed-date`, created no workflow run at all. Four minutes after the push the head `0daa4da3` carried exactly one check: the Supabase Preview app's skipped one. Nothing said a run was missing. Every gate that decides a merge reads "no failing check" as "fine", so a head nobody tested looks like a head that passed. The lane had to close and reopen the pull request at 10:59:14Z before CI ran, and the eight workflows appeared eight seconds later, all attached to the same head.

**What the evidence shows.** From the Actions API for that branch, no run exists between the push at 10:55:03Z and the reopen:

```
10:41:58  eight workflows  head 80b81d57
10:55:03  push             head 0daa4da3   <- nothing created
10:59:22  eight workflows  head 0daa4da3   <- after close/reopen at 10:59:14
```

**What reproduced, and what did not.** A normal push to an open pull request starts its workflows within about six seconds, so the trigger is not generally broken. A push that leaves the pull request *conflicting* reproduced the exact fingerprint: head `a0c9af27` carried one skipped Supabase Preview check and no run. But the follow-up that resolves the conflict with a merge commit, which is what the real case was, started its workflows normally in the probe. So the merge-ref state is implicated and the mechanism is not proved. What is certain is the outcome, that a head can sit with no CI and nothing says so.

**What now catches it.** `.github/workflows/pr-run-guard.yml` sweeps every open pull request every 20 minutes and publishes a check run named "Head has a workflow run" on each head: green when a workflow run exists for it, red when it does not, with a grace window so a fresh push is not reported as broken. `.github/scripts/pr-run-guard.cjs` holds the decision and its tests are in `scripts/__tests__/pr-run-guard.test.mjs`.

**How it was proved red.** Against the head that really did start nothing:

```
$ node .github/scripts/pr-run-guard.cjs --dry-run --sha a0c9af27… --grace-minutes 0
commit a0c9af2 NO RUN — no workflow run exists for this head and it is 4 min old
exit=1
```

and green across every open pull request on the same run:

```
$ node .github/scripts/pr-run-guard.cjs --dry-run
#2027 a0f4cd0 ok …  (7 checked)
Every open pull request's head has a workflow run (7 checked).
exit=0
```
