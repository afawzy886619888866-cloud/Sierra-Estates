# ═══════════════════════════════════════════════════════════════════════════
# Sierra Estates · station scraper image
# File: infra/aws/whatsapp-station/scraper/Dockerfile
# Build context is the REPO ROOT (see docker-compose.yml).
# ═══════════════════════════════════════════════════════════════════════════

FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    STATION_LIB_DIR=/app/workflows/lib \
    SCRAPER_STATE_DIR=/data

WORKDIR /app

# The repo's own credential + hash code. Copied, never reimplemented, so the
# scraper resolves the Google key exactly the way the sheets sync does.
COPY workflows/lib ./workflows/lib
COPY infra/aws/whatsapp-station/scraper ./scraper
COPY infra/aws/whatsapp-station/fixtures ./fixtures

RUN mkdir -p /data && chown -R node:node /data

USER node

CMD ["node", "scraper/tick.cjs", "--loop"]
