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
node --test scraper/__tests__/station.test.cjs scraper/__tests__/run.test.cjs
```

Nothing here creates an AWS resource or spends money. The local layer (the owner's
PC) is not part of this directory and is not touched by it.
