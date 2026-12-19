# AWS replication runbook — the WhatsApp gateway, from a clean account

> Written 2026-12-18. Purpose: rebuild the live WhatsApp gateway on a fresh AWS
> account, exactly, without guessing and without the original machine.
>
> **Identifiers stay out of this repository.** This file describes the *shape* of
> the old deployment — region, instance class, ports, ordering — and never the
> account number, instance or volume ids, IP addresses, key pair names, network
> ids or the live hostname. Those live in the vault. Anyone rebuilding this
> should read them there, not here.
>
> The original instance is unreachable and its credentials are dead — every AWS
> call returns `InvalidClientTokenId`. Nothing below depends on reaching it.
> Everything is reconstructed from the repository, and each step names the file
> it came from, so it can be checked.

---

## 0. Read this first: there were two systems, and only one of them is live

| | Era A — the old EC2 box (dead) | Era B — the live system today |
| --- | --- | --- |
| Where | one `t3.micro` in `us-east-1`, 1 GB | Owner's Windows PC, Docker Desktop |
| Gateway | OpenWA image from `ghcr.io`, 4 lines, port 3000 | `apps/agents/whatsapp-multi-session` (open-wa 5.15.1), 8 lines, port 2785 |
| Also on it | n8n (5678), `se-workflow-runner` | `workflow-runner` (2786, host-local), `paced-outreach`, `telegram-intake` |
| Ingress | Security group open on 22 / 3000 / 5678 to `0.0.0.0/0` | `cloudflared tunnel --url …` — a **quick tunnel**, random hostname |
| Why it stopped | credentials expired 2026-10-25; and 1 GB cannot host the 8-line station (~10–12 GB) | the PC sleeps; the quick-tunnel hostname changes on every restart |

**The thing to replicate is Era B**, not Era A. Rebuilding Era A would rebuild a
system already superseded for a hard reason: 8 Chromium profiles need ~8 GB plus
headroom (`services/openwa/SECURITY_HARDENING.md` §RAM).

Sources: `infra/aws/ACTIVE_EC2.md`, `infra/aws/RETIRE-EC2-CHECKLIST.md`,
`infra/DOCKER-RUNNER-MIGRATION.md`, `infra/docker-compose.rag-station.yml`.

---

## 1. What the target box runs

One instance. One compose project. Nothing else.

```
┌──────────────────────────── EC2 instance ────────────────────────────┐
│                                                                       │
│  sierra-whatsapp-rag-station  :2785   ← 8 WhatsApp lines, QR dashboard │
│    └─ whatsapp-auth/<sessionId>/      ← session credentials (volume)   │
│                                                                       │
│  cloudflared (systemd)                ← named tunnel, outbound only    │
│    └─ <gateway-host>                  ← fixed hostname, Access-gated   │
└───────────────────────────────────────────────────────────────────────┘
                                   ▲
                                   │ HTTPS + bearer token
                    Cloudflare Worker (sierra-estates)
                    /api/cron/dispatch/whatsapp-dispatch  (hourly cron)
```

The workflow runner, n8n and the outreach cron do **not** come across: Cloudflare
now does the scheduling (`wrangler.jsonc` `triggers.crons`) and the queue lives in
Supabase (`public.whatsapp_queue`). The new box has one job: hold the lines and
send what it is told.

---

## 2. Before anything is created

- [ ] An AWS account we control (owner action: email inbox for verification, card, phone).
- [ ] Region chosen. `eu-central-1` (Frankfurt, ~60–80 ms to Egypt) or `us-east-1` (where the old box was, ~150 ms). Latency does not affect WhatsApp delivery.
- [ ] An IAM access key with EC2 + SSM permissions, delivered through the vault — never in chat, never in this repo.
- [ ] The Cloudflare account that holds `sierra-estates.net` (already ours) for the named tunnel.

---

## 3. Build, in order

### 3.1 The instance

| Field | Value | Why |
| --- | --- | --- |
| AMI | Amazon Linux 2023 (`al2023-ami-*`, x86_64) | what Era A ran; `dnf`; the setup scripts assume it |
| Type | 1–2 lines: `t3.small` (2 GB). 8 lines: `t3.xlarge` (16 GB) | 700 MB per line + 300 MB base + 1.5 GB headroom |
| Disk | 30 GB gp3 | Docker images (~2 GB) + Chromium + `whatsapp-auth` |
| Key pair | create a new one; private key to the vault | SSH only |
| Public IPv4 | **not required** | ingress is the tunnel; no public IP saves ~$3.65/mo |
| Security group | inbound: 22 from the owner's IP only. Nothing else. | Era A exposed 3000/5678 to the world; the keys were the only gate |
| IAM instance profile | SSM core policy | shell access without opening 22 to the internet |

### 3.2 Base system

```bash
sudo dnf update -y && sudo dnf install -y docker git curl jq
sudo systemctl enable --now docker
sudo usermod -aG docker ec2-user

# Swap only when the instance has under 4 GB — Chromium peaks hard.
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Docker Compose v2 plugin (Amazon Linux 2023 does not ship it):

```bash
sudo mkdir -p /usr/local/lib/docker/cli-plugins
sudo curl -SL https://github.com/docker/compose/releases/download/v2.24.5/docker-compose-linux-x86_64 \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
```

From `infra/aws/setup-al2023-ec2.sh` (steps 1–2).

### 3.3 The code

```bash
sudo mkdir -p /opt && sudo chown ec2-user:ec2-user /opt
git clone https://github.com/afawzy886619888866-cloud/Sierra-Estates.git /opt/sierra-estates
cd /opt/sierra-estates
```

### 3.4 Secrets — names only, never values

Create `infra/.env` (the compose file reads `${…}` from it) and optionally
`infra/.secrets.env` (the compose `env_file`). Required names, from
`infra/docker-compose.rag-station.yml` and `apps/agents/whatsapp-multi-session/worker.js`:

| Name | What it is | Where it must match |
| --- | --- | --- |
| `OPENWA_ADMIN_API_KEY` | gateway admin key, `openssl rand -hex 32` | Worker `WHATSAPP_API_TOKEN` |
| `OPENWA_OPERATOR_KEY` | per-line operator key (defaults to admin) | — |
| `SUPABASE_URL` | project URL, from the vault | — |
| `SUPABASE_SERVICE_ROLE_KEY` | service role, from the vault | — |
| `OPENWA_SESSION_IDS` | `line-1,…,line-8` | must match the Worker's `OPENWA_SESSION_ID` |
| `PORT` | `2785` | `WHATSAPP_API_URL` port |
| `TZ` | `Africa/Cairo` | send-window arithmetic |
| `WA_PERSIST_SESSIONS` | leave unset (persistent by default) | — |
| `MAX_DAILY_MESSAGES_PER_LINE` | per-line cap, anti-ban | — |
| `STRICT_GATEWAY_AUTH` | leave on for a tunnel-exposed box | — |

Do **not** reuse the old keys from Era A. Generate new ones and rotate the Worker
binding to match (`WHATSAPP_API_TOKEN`).

### 3.5 Start the station

```bash
cd /opt/sierra-estates
docker compose -f infra/docker-compose.rag-station.yml up -d --build
docker compose -f infra/docker-compose.rag-station.yml logs -f whatsapp-rag-station
```

The build is `apps/agents/whatsapp-multi-session/Dockerfile` (node:22-bookworm-slim
+ Chromium + the wa-automate deps). Health: `curl localhost:2785/api/health`.

The compose file as committed runs a **quick tunnel** (`cloudflared tunnel --url
http://whatsapp-rag-station:2785`). Do not use that on the new box — step 3.7
replaces it.

### 3.6 Pair the lines, once

Sessions live in `./whatsapp-auth/<sessionId>` (`worker.js`, `AUTH_BASE_DIR`),
bind-mounted from `apps/agents/whatsapp-multi-session/whatsapp-auth`. **That
directory must be a real volume.** If it lives only inside the container, every
restart is a new pairing.

Pair through the dashboard (`/pair`, QR per line) over an SSH port-forward for the
first run, then over the tunnel afterwards. Each line is a separate WhatsApp
number; `line-1` is the sender. Sessions survive reboot and expire only if the
phone removes the linked device.

### 3.7 Ingress that does not die: a named tunnel, not a quick one

Era B uses `cloudflared tunnel --url`, a Quick Tunnel: a random
`*.trycloudflare.com` hostname, no access control, gone when the container
restarts. That is the whole reason the Worker has been pointed at a URL that keeps
changing.

`infra/aws/setup-cloudflare-tunnel.sh` already does this properly and is dry-run
by default:

```bash
# 1. Create the named tunnel and its DNS route (once, from anywhere with the
#    Cloudflare API token in the vault): one tunnel, one fixed hostname in the
#    sierra-estates.net zone. Record the hostname in the vault, not here.
# 2. Install it on the box as a service, token via stdin only:
CLOUDFLARE_TUNNEL_TOKEN=... /opt/sierra-estates/infra/aws/setup-cloudflare-tunnel.sh --apply --token-stdin < token.txt
```

- Outbound only. No inbound ports, no public IP, no certificate to renew.
- Fixed hostname, so `WHATSAPP_API_URL` stops changing.
- Put a Cloudflare Access policy in front of the dashboard routes; the Worker
  authenticates with the bearer token, not Access.

### 3.8 Point the Worker at it

In the Cloudflare dashboard for the `sierra-estates` Worker, set:

- `WHATSAPP_API_URL` → the fixed gateway hostname from the vault
- `WHATSAPP_API_TOKEN` → the new `OPENWA_ADMIN_API_KEY`

Then confirm from outside: the site's `/api/health` should show
`components.omnichannel.whatsapp.gateway` reachable with `lines` populated. The
hourly Cloudflare cron (`10 10-17 * * *`) then drains the queue by itself — no
GitHub workflow, no PC.

### 3.9 Prove it

One message to the owner's own number, then read the queue. Nothing else goes out
until he says so.

---

## 4. Sizing and cost (us-east-1 on-demand, checked 2026-12-18)

| Lines | Instance | vCPU / RAM | Monthly |
| --- | --- | --- | --- |
| 1 | `t3.small` | 2 / 2 GB | **$15.18** + disk ~$2.40 |
| 2 | `t3.small` (tight) or `t3.medium` | 2 / 2–4 GB | $15.18 – $30.37 |
| 3–4 | `t3.medium` | 2 / 4 GB | $30.37 |
| 8 (exact replica of Era B) | `t3.xlarge` | 4 / 16 GB | **$121.47** |

Cheaper flats, same account, same AMI work: **Lightsail $12/mo for 2 GB** (60 GB
SSD, 3 TB transfer, static IP included) or **$44/mo for 8 GB**. For a gateway that
sends a few hundred messages a day, Lightsail 2 GB is the best value.

Free tier: only accounts opened before the programme change keep the 750-hour
t3.micro allowance, and only for 12 months. New accounts get up to $200 of credits
for up to 6 months instead. Verify against the Billing console of whichever
account is used — do not assume.

---

## 5. What cannot be rebuilt from the repository

- **The WhatsApp sessions.** The `whatsapp-auth/` directories can be copied from
  the PC to the new box if still valid, but a session copied from a different IP
  may be challenged. Plan on re-pairing by QR.
- **The old keys.** `OPENWA_ADMIN_API_KEY`, the operator key and the n8n password
  were generated on the instance (`ec2-user-data.sh` step 5) and exist only in its
  `.env` and its MOTD. Regenerate.
- **n8n workflows.** `/home/node/.n8n` on the old box. Not needed on the new one:
  Cloudflare replaced the scheduler.
- **Anything unique on the old instance.** Unreachable. If it mattered, it is gone.

---

## 6. Known risks

1. **Ban risk on a fresh number + fresh IP.** A brand-new line sending a large
   backlog is the classic way to get a number restricted. Send in small batches,
   respect `MAX_DAILY_MESSAGES_PER_LINE`, and let the queue pace itself.
2. **8 Chromium on a small box.** Below 10 GB the station OOM-kills and drops
   lines. Start with one or two lines unless all eight are genuinely needed.
3. **Two gateways at once.** If the PC gateway is still running when the new one
   goes live, the same WhatsApp account is paired in two places and messages
   arrive twice or not at all. Stop the PC station before pairing the new one.
