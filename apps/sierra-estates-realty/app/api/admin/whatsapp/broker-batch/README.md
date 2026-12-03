# broker-batch

Sends a different approved message per recipient through `direct-send` (same auth, opt-out gate, typing simulation, line rotation, activity log).
Dry run by default. Real send needs `confirm: "SEND_APPROVED_BROKER_MESSAGES"`. Max 3 items per call.
UI: /admin/whatsapp/broker-batch (upload the Broker_Messages_Final CSV, tick approval, press Send).
Requires the OpenWA gateway running and lines paired (see docs/WHATSAPP_GATEWAY_4LINE_SETUP.md).
