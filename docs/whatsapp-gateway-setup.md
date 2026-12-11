# WhatsApp gateway — the two commands that bring the lines back

The gateway is `apps/agents/whatsapp-multi-session/worker.js` on port 2785. The
controller page is `http://localhost:2785/`, the broker map station is
`http://localhost:2785/map`.

## What was actually wrong

All four lines failed with the same message:

```
@open-wa/wa-automate load failure: Cannot find module 'effect'
```

`effect` is a declared dependency of `@open-wa/hyperemitter@5.15.1`, which
`@open-wa/wa-automate@5.15.1` requires. The committed `package-lock.json` in
that folder already contains `node_modules/effect -> 4.1.5`, so the lockfile is
correct and the **installed `node_modules` tree is not** — it is missing a
dependency the lock says it should have. Nothing to do with Chrome, profiles or
the staggered launch: the engine never gets that far, so every line falls into
ERROR before a browser is ever started.

That is also why the page said "Starting browser engine...": the controller
rendered that text for every status that was not READY or QR, including ERROR.
Both are fixed now — the card shows the real message plus one plain sentence.

## Run these, in order

**1. Clean install in the gateway folder**

```bat
cd /d "H:\Sierra Estates\apps\agents\whatsapp-multi-session"
npm ci
```

`npm ci` (not `npm install`) deletes `node_modules` and installs exactly what
the committed lockfile says. That is what puts `effect@4.1.5` back.

Success looks like: `added N packages` and no `ERESOLVE` error.

**2. Prove the missing module is gone**

```bat
npm ls effect
```

Success looks like: `effect@4.1.5` in the tree with no `UNMET DEPENDENCY`.

**3. Prove the engine loads**

```bat
cd /d "H:\Sierra Estates"
node scripts/local/wa-doctor.mjs
```

Success looks like section 2b reading
`OK    @open-wa/wa-automate loaded without error`.

**4. Start the gateway**

```bat
cd /d "H:\Sierra Estates\apps\agents\whatsapp-multi-session"
npm start
```

Leave that window open. It listens on 2785.

**5. Read the line state**

```bat
curl -s http://127.0.0.1:2785/api/sessions
```

Success looks like four lines with `"status":"scan_qr"` and `"hasQr":true`, and
no `"error"` field. If a line still shows an `error`, the card on the page and
this output now both show the real message.

**6. Pair each line**

Open `http://localhost:2785/` and scan the QR on each card with that SIM's
phone (WhatsApp → Linked devices → Link a device). The card turns READY and the
counter starts at 0 sent.

## If it still fails

`node scripts/local/wa-doctor.mjs` prints, in order: node version, whether the
engine is installed and which version, whether the engine loads, every Chrome
path that exists, stale profile locks, and the per-line error from the running
gateway, then a numbered verdict. Paste that output.

## Notes on the version

`@open-wa/wa-automate` is now pinned to exactly `5.15.1` instead of `^5.15.1`.
The 5.x line is two months old and shipped nine days ago; a caret let a minor
release change the API under a working install. The worker code is written for
5.x: `onMessage`, `sendText`, `getAllGroups`, `checkNumberStatus` and
`onStateChanged` all exist in `@open-wa/core@5.15.1`, and the QR arrives through
the CLI output sink the code installs. Two v4-only options the code used to pass
(`qrCallback`, `statusFind`) do not exist in 5.15.1 and were being dropped
silently; they have been removed so the file no longer implies they do something.
