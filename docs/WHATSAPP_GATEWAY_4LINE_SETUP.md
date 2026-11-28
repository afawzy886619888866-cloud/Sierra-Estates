# WhatsApp Gateway — 4-Line Setup (OpenWA + cloudflared tunnel)

The WhatsApp engine is an **OpenWA multi-session gateway that runs on the
owner's PC** (local worker, port 2785). The deployed admin at
sierra-estates.net/admin cannot reach `127.0.0.1`, so the WhatsApp Station
shows **Gateway Offline / 0 SIMs ready** until the PC worker is running and a
tunnel exposes it.

## One-time setup (about 10 minutes)

1. **Start the gateway on your PC**
   Double-click `start-openwa-4lines.bat` (repo root). It installs
   `@open-wa/wa-automate` on first run and starts sessions
   `line-1, line-2, line-3, line-4` on port 2785.
   If your 4th SIM sits on slot line-6, edit `OPENWA_SESSION_IDS` in the .bat
   to `line-1,line-2,line-3,line-6`.

2. **Expose it with a cloudflared tunnel**
   ```
   cloudflared tunnel --url http://127.0.0.1:2785
   ```
   Copy the `https://….trycloudflare.com` URL it prints. For a permanent URL,
   use a named tunnel instead (see `services/openwa/README.md`).

3. **Point the cloud admin at the tunnel**
   Set these env vars (Cloudflare Worker secrets / CI env), then redeploy:
   ```
   WHATSAPP_API_URL=https://….trycloudflare.com
   OPENWA_ADMIN_API_KEY=<same key the gateway was started with>
   OPENWA_SESSION_IDS=line-1,line-2,line-3,line-4
   ```

4. **Pair the 4 lines**
   Open `/admin/whatsapp` → **Pairing** tab and scan each line's QR with the
   phone that carries that SIM. `line-2` is the concierge-only line.

5. **Verify**
   The Station header should show **4-Line Gateway / ONLINE**, the SIM wall
   4 cards, and `/api/admin/whatsapp/outbox` returns
   `gateway.reachable: true`.

## Safety rails (unchanged)

- Queue caps: 100 messages/line/day, 400/day total, sending window
  09:00–22:00 Africa/Cairo (`lib/server/whatsapp-queue.ts`).
- Opt-out gate and the Cairo Plaza notice apply to every send
  (`lib/server/whatsapp-drain.ts`).
- Nothing is ever sent without owner approval — the Station composer and the
  OpenClaw terminal both enqueue through `whatsapp_queue`, never directly to
  the gateway.
