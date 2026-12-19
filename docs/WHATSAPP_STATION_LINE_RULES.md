# WhatsApp station: the 13 line-protection rules, and where each one lives

> Written 2026-12-18, from the approved design (todo `todo-01MA4KZXJ1ATCNHEZP54VVBGNP`).
>
> Every rule below is either **code** (it runs and can be tested), **env** (a
> setting that has to stay in step), or **human** (nothing can enforce it; it is a
> habit the operator has to keep). The distinction is the point: a rule that is
> only written down is not a rule the station follows on its own.
>
> Code lives in `infra/aws/whatsapp-station/scraper/lib/line-guard.cjs`. Nothing
> here talks to WhatsApp or AWS; it reads a manifest and answers yes or no, so
> the same answer holds before pairing and after a restart.

---

## The honest part first

Running a WhatsApp station this way is against WhatsApp's own terms. They
prohibit automated and bulk messaging and non-personal use, and the numbers are
in the owner's name. That is not a footnote to this plan, it is its main risk:

- **any line can be restricted or banned at any time**, including one that
  follows every rule below;
- these rules lower the probability. They do not remove it;
- a banned number is a real loss: the number, the groups it was in, and the
  reputation of everything it carried.

The guaranteed path is the official Cloud API, which the design also named, with
the limits it recorded: 250 conversations a day for a new portfolio, then 2,000,
10,000, 100,000, then no cap, after business verification. Those figures come
from the design document and must be re-checked against Meta's current rate card
before anything is committed to them. It is the path to take when volume matters
more than the per-conversation price; it is not a fallback for a banned line.

---

## The 13 rules

| # | Rule | Enforced where | What breaks without it |
| --- | --- | --- | --- |
| 1 | **One line, one place.** A number is paired in exactly one host. Moving a line is a logout, then a re-pair. | **code**: `checkOwnership()` refuses a phone claimed twice; `lines.json` is the single record; runbook §6 runs it before pairing | messages arrive twice or not at all, and a session gets corrupted mid-pair |
| 2 | **Daily cap: 40 per line for two weeks, then 80, 120, 150.** Never above 150. | **code**: `dailyCap(day)`; **env**: `MAX_DAILY_MESSAGES_PER_LINE` must match it | a fresh line sending a backlog is the classic first-day ban |
| 3 | **Send only 12:00-20:00 Cairo.** | **code**: `withinSendWindow()` | sends at 3am read as a machine, and nobody answers anyway |
| 4 | **3-5 seconds between messages, and the text varies.** | **code** for the gap: `jitterMs()`; **human** for the text | identical bursts are the clearest automation signal there is |
| 5 | **A reader line never sends.** Reading and sending are separate lines. | **code**: `canSend()` refuses a reader; the scraper container has no WhatsApp credentials at all (asserted by a test) | one ban takes both jobs down at once |
| 6 | **A new line gets a real phone and 7-10 days of normal use** before any outreach: calls, chats, joining a group. | **human**: nothing in software can do this | a number with no history that starts messaging is the easiest ban |
| 7 | **At most 3 group joins per line per day.** | **human** | join-spikes are a separate detection signal from sends |
| 8 | **No links in a first message to a stranger; no identical image to everyone.** | **human** | link-and-blast is the pattern that gets reported |
| 9 | **Only message numbers that came to us or are in owner groups.** No bought lists. | **human** | a purchased list is the fastest route to a block wave |
| 10 | **Stop a line on its first failure signal** (blocks, failed sends, "under review") and rest it 7 days. | **human**: the runbook's §9 is the procedure | pushing through a warning is what turns a warning into a ban |
| 11 | **Two bans in one week stops everything**, outreach included, until the owner decides. | **human** | continuing after the second is how the whole station goes |
| 12 | **A distinct profile per line**: different name, photo and tone, no pattern across lines. | **human** | identical profiles across numbers link them |
| 13 | **Keep two lines that never do outreach** as reserve and receiving. | **code** for the "never sends" part (`role: "reader"`); **human** for keeping them out of rotation | with every line in outreach, one ban costs the whole station its receiving ability |

---

## The code, concretely

```bash
cd /opt/sierra-estates/infra/aws/whatsapp-station

# before pairing anything
node scraper/line-guard.cjs ownership          # one number, one place

# what today should allow
node scraper/line-guard.cjs cap --day 9        # {"day":9,"cap":40}
node scraper/line-guard.cjs window             # exit 0 inside 12:00-20:00 Cairo
node scraper/line-guard.cjs jitter             # {"waitMs":3120}

# may this line send right now?
node scraper/line-guard.cjs check --line line-1 --day 9 --sent 12
```

`ownership` exits non-zero and names the conflict. `window` exits non-zero
outside the send window. Both are safe to run at any time: neither sends
anything or changes anything.

### `lines.json`

Copied from `lines.example.json`, never committed (phone numbers are private):

```json
{
  "hosts": { "aws": "t3.micro", "pc": "owner PC", "center": "office mini PC" },
  "lines": [
    { "id": "line-1", "phone": "+2010…", "host": "aws", "role": "reader", "canSend": false },
    { "id": "line-2", "phone": "+2010…", "host": "pc", "role": "sender", "canSend": true }
  ]
}
```

It is checked for: a phone claimed by two lines, a line with no host, a host that
is not declared, a reader with send permission, an unknown role. It also warns
when more than one sender line sits on the AWS host, because that instance holds
one.

---

## The ramp, week by week

| Days | Cap per line | What else |
| --- | --- | --- |
| 1-14 | 40 | warm-up done first (rule 6), groups joined slowly |
| 15-28 | 80 | first review of block and failure rates |
| 29-42 | 120 | second review |
| 43+ | 150 | ceiling. Never above it. |

`node scraper/line-guard.cjs cap --day N` prints the number for a given day.
`MAX_DAILY_MESSAGES_PER_LINE` in `.env` is the gateway's own backstop and must be
raised with the ramp, then `docker compose up -d gateway`.

---

## What the code cannot do

It cannot see a block, a report, or an account under review. It cannot know that
a line has been used normally for a week, or that a list was bought, or that two
lines share a profile photo. Rules 6-13 are the operator's, and the station's
logs only tell the operator what happened, not what it meant.

That is why §9 of the runbook exists: the difference between a logout and a ban
is a human judgement, and the cost of getting it wrong is a number.
