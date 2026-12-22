# broker-batch

Sends a different approved message per recipient through `direct-send` (same opt-out gate, group guard, typing simulation, line rotation, activity log). Max 3 items per call.

## Browser (admin session)
/admin/whatsapp/broker-batch: upload the Broker_Messages_Final CSV, Dry run, tick approval, Send.

## Agent API (outside caller)
`POST /api/admin/whatsapp/broker-batch` with `Authorization: Bearer <WHATSAPP_AGENT_TOKEN>`.
1. Dry run: body `{ "items": [{ "phone": "+20...", "name": "...", "body": "..." }] }` (1-3 items). Nothing is sent. Response has `confirmCode` (valid 10 min, bound to the exact phones and texts).
2. Live send: same items plus `"confirmCode": "<code>"`. Works only if the server has `WHATSAPP_AGENT_SEND_ENABLED=true`. Otherwise 403 and nothing is sent.
Without the token and the flag the agent can only dry-run.

## Server env vars
Token and live-send switch are set from the admin page /admin/whatsapp/broker-batch (token stored as a hash; arming lasts 30 min). Env overrides: WHATSAPP_AGENT_TOKEN, WHATSAPP_AGENT_SEND_ENABLED=true (permanent).
