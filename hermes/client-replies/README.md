# Hermes client replies — Sierra Estates

This feature makes Hermes the reasoning agent for inbound WhatsApp client replies. Sierra's server remains responsible for line selection, outbound safety gates, logging and delivery.

## Architecture

```
Client WhatsApp message
  → existing Sierra webhook
  → opt-out / owner-negotiation / viewing handlers keep priority
  → durable hermes_client_reply_queue
  → Hermes on the owner's PC claims one job over the dedicated MCP endpoint
  → Hermes drafts from supplied conversation context + verified inventory
  → Sierra validates claimed unit IDs and numeric grounding
  → Sierra sends through the exact original WhatsApp sender/session
  → conversation history + activity journal + queue status are updated
```

Dedicated MCP endpoint:

```
https://sierra-estates.net/api/hermes/client-replies/mcp
```

This endpoint is separate from the broad `/api/mcp` gateway. Its token can call only `hermes_client_reply_claim` and `hermes_client_reply_complete`.

## Production settings

The feature is inert unless the Worker has the following settings:

| Variable | Purpose |
|---|---|
| `HERMES_CLIENT_REPLIES_TOKEN` | Long random bearer secret; same value on Worker and Hermes PC |
| `HERMES_CLIENT_REPLIES_MODE` | `off`, `shadow`, or `live`; default `off` |
| `HERMES_CLIENT_REPLIES_LIVE_APPROVED` | Must equal `1`, in addition to `MODE=live`, before Hermes intercepts inbound messages |
| `HERMES_CLIENT_REPLIES_ALLOWED_SESSIONS` | Comma-separated OpenWA session IDs allowed to enter this workflow; required for `WHATSAPP_PROVIDER=openwa` |
| `HERMES_CLIENT_REPLIES_ALLOWED_NUMBERS` | Comma-separated business WhatsApp sender numbers (digits with country code) allowed for Twilio; required when `WHATSAPP_PROVIDER` is not `openwa` (Twilio inbound sender) |

Never put the token in this repository, source control, a WhatsApp message or a prompt. Store it as a Worker secret and in the active Hermes home/profile's `.env`.

Apply both migration copies through the repository's normal migration process before using the feature:

- `supabase/migrations/20261224_134_hermes_client_reply_queue.sql`
- `apps/sierra-estates-realty/supabase/migrations/20261224_134_hermes_client_reply_queue.sql`

The route is fail-closed if the token is missing or the DB migration/RPC is unavailable. It also refuses to queue any inbound line unless that exact OpenWA session ID or Twilio business sender number appears in the corresponding allowlist. An empty allowlist leaves the existing reply workflow in control.

## Install on Windows

The installer now resolves the Hermes home in this order: explicit `-HermesHome`, existing `HERMES_HOME`, then the native Windows default `%LOCALAPPDATA%\\hermes`. It does not assume the POSIX-style `$HOME\\.hermes` location.

Run from the repository root:

```powershell
.\\hermes\\client-replies\\install.ps1
```

To target a different drive, pass the intended data directory explicitly:

```powershell
.\\hermes\\client-replies\\install.ps1 -HermesHome 'D:\\Sierra-Hermes'
```

The script installs the skill, asks for the bearer token without echoing it, writes it to that Hermes home's `.env`, and adds the narrowly scoped MCP entry to `config.yaml`. It does not start another gateway or create a cron job.

Then test the connection:

```powershell
hermes mcp test sierra-estates-client-replies
```

The MCP configuration allowlists only the two client-reply tools and disables resources/prompts. In an already-open Hermes session, reload MCP with `/reload mcp` if needed.

Before creating the scheduled worker, run `hermes tools`, select the `cron` platform, and enable the dedicated `sierra_estates_client_replies` MCP server for cron runs. A skill attaches instructions; it does not by itself grant a fresh cron session access to MCP tools. Do not enable the broad Sierra MCP server or payment/write tools for this job.

## Start the worker

Only after database migration, token setup, shadow review and live approval:

```powershell
hermes cron create "every 1m" "Process at most one Sierra Estates inbound client reply using the sierra-estates-client-replies skill. If no job is available, return [SILENT]. Never use any other WhatsApp sender or messaging tool." --skill sierra-estates-client-replies --name "Sierra Estates client replies" --deliver local
```

Cron sessions are fresh, so the skill is attached explicitly. The worker processes one inbound message per run. The one-minute schedule is a poll: each fresh Hermes run claims at most one queued inbound message; empty polls return `[SILENT]` but still incur a short agent run. The client-facing message is sent by Sierra's server through the original business WhatsApp line; Hermes's own paired WhatsApp account is not used to message customers.

## Shadow rollout

1. Apply the database migration.
2. Set the Worker token and run the installer on the Hermes PC.
3. Set `HERMES_CLIENT_REPLIES_MODE=shadow`; leave live approval off.
4. Verify queue rows are recorded while the existing reply flow remains unchanged.
5. Review real shadow outcomes and confirm opt-outs, owner negotiations and viewing flows are still handled by their existing routes.
6. Only after a human-reviewed canary set `HERMES_CLIENT_REPLIES_MODE=live` and `HERMES_CLIENT_REPLIES_LIVE_APPROVED=1`.

In shadow mode, the existing Hormuz/conversation route continues to answer. In live mode, the webhook returns after queueing, preventing a second bot from answering the same inbound turn.

## Delivery safeguards

- Provider message IDs deduplicate webhook retries.
- Claims use a database lease and per-job claim token.
- The server limits Hermes to the inventory rows approved for that message, then rechecks them immediately before sending.
- Numeric values and unit-code citations are independently checked by the server.
- Outbound opt-out checks fail closed.
- OpenWA sends are pinned to the inbound session. Twilio sends are pinned to the original Twilio business sender.
- Simulated sends are not accepted as success.
- Once a job transitions to `sending`, ambiguous delivery is marked failed and never automatically retried.
- Conversation-level handoffs receive only a fixed server-authored holding reply, then are recorded in the activity journal and queue status `needs_human`. Technical failures and stop/opt-out outcomes are marked for a person without sending.

## Existing proactive follow-up

Scheduled outreach remains separate and approval-based:

- `../client-followup/README.md`
- `../client-followup/AGENT.md`

Do not mix proactive follow-up with inbound conversational replies.
