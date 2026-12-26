# WhatsApp station: the AWS layer

The cloud half of the WhatsApp station: one gateway holding the reader line and
one scraper mirroring WhatsApp units into the owner workbook. Built to install on
the free-tier `t3.micro` the moment an instance exists.

- **Runbook:** [`docs/WHATSAPP_STATION_AWS_RUNBOOK.md`](../../../docs/WHATSAPP_STATION_AWS_RUNBOOK.md)
- **Line rules and where each one is enforced:** [`docs/WHATSAPP_STATION_LINE_RULES.md`](../../../docs/WHATSAPP_STATION_LINE_RULES.md)
- **Design this implements:** the 9-page Arabic PDF of 18 Dec, todo `todo-01MA4KZXJ1ATCNHEZP54VVBGNP`

```bash
cp .env.example .env && chmod 600 .env     # fill it in on the instance only
./install.sh --check                       # verify, change nothing
./install.sh                               # build and start
node scraper/tick.cjs --explain            # what the scraper will read and write
node --test 'scraper/__tests__/*.test.cjs'
```

Nothing here creates an AWS resource or spends money. The local layer (the owner's
PC) is not part of this directory and is not touched by it.

## One station serves at a time

Two stations holding the same WhatsApp line do not fail loudly: both stay
connected and every client message goes out twice. So the cloud half and the
owner's PC are not two copies that happen to be configured alike; they are one
switch with one owner.

```bash
node scraper/station-switch.cjs status                      # who is active, who is alive
node scraper/station-switch.cjs claim --host aws --by ahmed  # take over (refused if the PC is alive)
node scraper/station-switch.cjs claim --host aws --by ahmed --assert-stopped
node scraper/station-switch.cjs release --host aws --by ahmed
```

The state is one row in Supabase (`sql/station-control.sql`), plus one heartbeat
row per host. `switch-guard` in the compose file re-reads it every 15 seconds
and stops the gateway through the Docker socket the moment this host is not the
one that may serve, or the other host's heartbeat is alive. The gateway does not
start until the guard reports healthy. A switch that cannot be read is reported
every tick and leaves the current state alone: a transient Supabase error must
not take the only working station down.

`--assert-stopped` is for the case the switch cannot see: a host that has never
run this code has no heartbeat, and silence from a host that was never
instrumented proves nothing. The assertion is written into the record with who
made it and when.
