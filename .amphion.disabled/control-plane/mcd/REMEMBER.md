# REMEMBER

REMEMBER stores a compact operational checkpoint. It does not start, complete, or authorize an MCD phase.

1. Read `.amphion/config.json` and resolve board context through `GET /api/find`.
2. Capture only verified, useful context with an explicit memory key and source.
3. Write through `POST /api/memory/events`; use an allowed `sourceType`, an appropriate bucket, and a TTL for temporary handoffs.
4. Verify with `GET /api/memory/query?q={memoryKey-prefix}`. The API uses `q`, not `key`.
5. Do not store credentials, secrets, or unnecessary personal data.
6. Report whether the API accepted the memory event. Do not claim success on an API error.
