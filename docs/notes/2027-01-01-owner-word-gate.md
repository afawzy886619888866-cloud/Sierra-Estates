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

---

# Second factor: the attestation (1 January 2027, later the same morning)

## The hole this closes

The check reads a file on `main`. Measured: a customer-facing pull request's
`Owner word required` check went from red to green with **nothing changed but a
JSON file** — no owner, no code, no branch-protection edit. So the lock stopped the
#1921 shape (a merge where nothing told GitHub no) and did not stop a lane that
writes its own permission. That was stated as a limitation; this is the attempt to
close it rather than document it.

## The design

A record may carry an `attestation`:

```json
{
  "pr": 1932,
  "decision": "approved",
  "head_sha": "<full 40-character sha>",
  "approved_by": "…",
  "source": "…",
  "source_message_id": "msg-…",
  "attestation": {
    "alg": "ed25519",
    "key_id": "owner-2027-01",
    "payload": { "pr": 1932, "head_sha": "…", "decision": "approved",
                 "approved_by": "…", "source_message_id": "msg-…" },
    "signature": "<base64>"
  }
}
```

- The signature covers **the facts**, canonically serialised: pull request, head
  sha, decision, approver, and the id of the message in the owner's channel.
- The public half lives at `.github/owner-keys/<key_id>.pub` on `main`. CI reads it
  from the base branch and verifies with `crypto.verify` (Ed25519). Nothing else is
  needed and nothing else is given to CI.
- `source_message_id` is the second factor: a lane can copy a record's wording, but
  it cannot produce a signature over a message id it invented, and it cannot reuse
  a real signature for a different commit — the facts are inside the signature.

## Why the message is attested rather than read

The obvious design — the check reads `source_message_id` out of the observation
store and confirms the owner said it — **is not possible from CI, and should not
be**: that store holds the owner's private messages, there is no network path or
credential from GitHub Actions to it, and handing CI one would give every lane the
same read access to his inbox. The runtime that can already see the channel is the
only party that can honestly attest to a message, so the split is: **the runtime
reads the message and signs; CI verifies the signature and never sees the message.**

## What it proves, and what it does not

- **Proves:** whoever holds the private key signed *this* decision — this pull
  request, this commit, this message id. A lane cannot mint that, and cannot move a
  real one onto another commit.
- **Does not prove:** that the holder of the key is the owner. It proves the
  signature came from the one runtime trusted to speak for him. The key boundary is
  the entire security property, so the private key must not live in the repository,
  in CI secrets, or in any vault a lane can open. A key a lane can read turns this
  back into decoration.

## The switch, and its current position

`OWNER_ATTESTATION_REQUIRED=1` (or `--require-attestation`) makes an unsigned
record unusable. It is **off** in the workflow today, deliberately: no attestation
can exist until the runtime that holds the key mints one, and switching it on
first would block every customer-facing merge in the repository. Until it is on,
the honest description of the lock is unchanged — **it stops accidents, not a lane
that writes its own record.** Flip it the day the first attested record lands, not
before.

## The minting side, which is not a lane's to build

Signing needs the private key, and a lane holding it defeats the purpose. The
runtime that holds it needs one operation: read the owner's decision from his
channel, take the message id it read, and sign the facts above for a given pull
request and head sha. The helper is `signAttestation` in
`.github/scripts/owner-attestation.cjs`; it is exported for that runtime, and no
workflow calls it.

## The tests

`apps/sierra-estates-realty/__tests__/owner-attestation.test.ts` — ten cases, the
forgery ones included: facts changed after signing, a signature from another key, a
key id with no published public key, a message id that does not match what was
signed, a valid attestation reused for a different pull request, and a plain record
once attestation is required. All pass.
