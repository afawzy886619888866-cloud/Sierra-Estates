# The owner word, proved as a lock (1 January 2027)

What was broken: `.github/scripts/merge-on-green.cjs` wrote its refusal as a
**comment**. GitHub never learned a gate had refused, so `PUT /pulls/N/merge` was a
valid call by GitHub's own rules and #1921 merged 3m23s after the third refusal.

What was built, in order:

1. `owner-word-check.cjs` publishes a check run named **`Owner word required`** —
   red for a diff touching customer-facing files with no recorded decision for that
   exact commit, green otherwise. The decision record lives at
   `.github/owner-approvals/<pr>.json` on `main`, bound to the head sha, and travels
   as its own pull request.
2. **`Owner word required` is now a required status check on `main`**, alongside
   `One lane, one owner` and `Realty app + packages · Type-check + Lint + Test + Build`.
3. Proved adversarially, not with a green tick:
   - a throwaway pull request touching one customer-facing file, with the other two
     required contexts green and only this one red, was refused **by the merge
     endpoint itself**: `Required status check "Owner word required" is failing.`,
     `mergeable_state: blocked`. Nothing merged; the branch was deleted.
   - a pull request touching no customer-facing file merged normally, so the new
     requirement does not block internal work.
4. The proof exposed one way past it, and it is closed: a `pull_request` workflow
   runs the workflow file from the pull request's own merge ref, so a lane could
   edit `owner-word-check.yml` in its own branch and publish a green check of the
   same name. The workflow now runs on **`pull_request_target`**, from the base
   branch, so the file that judges a pull request cannot be edited by that pull
   request. Nothing from the head is checked out or executed.

What is still open, and it is a credential question, not a code one: the shared
token holds admin on the repository, so the same credential that merges can rewrite
the required-checks list, disable protection, or push with `enforce_admins` off. A
lock is only as good as the keyring. The change that closes it is a merge credential
that is not an admin one — and lanes with no merge right at all.
