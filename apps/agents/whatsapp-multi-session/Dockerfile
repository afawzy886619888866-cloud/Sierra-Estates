FROM node:22-bookworm-slim

# Install Chromium and system dependencies required for headless browser automation
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    fonts-liberation \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libc6 \
    libcairo2 \
    libcups2 \
    libdbus-1-3 \
    libexpat1 \
    libfontconfig1 \
    libgbm1 \
    libgcc1 \
    libglib2.0-0 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libpango-1.0-0 \
    libpangocairo-1.0-0 \
    libstdc++6 \
    libx11-6 \
    libx11-xcb1 \
    libxcb1 \
    libxcomposite1 \
    libxcursor1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxi6 \
    libxrandr2 \
    libxrender1 \
    libxss1 \
    libxtst6 \
    ca-certificates \
    curl \
    zstd \
    && rm -rf /var/lib/apt/lists/*

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    CHROME_PATH=/usr/bin/chromium

WORKDIR /app

# THE BUILD CONTEXT IS THE REPOSITORY ROOT (see the compose files). The gateway
# needs one file that does not live in this directory — workflows/lib/phone-utils.js,
# the single phone rule that harvester.js calls — and a build context of this
# directory cannot reach it. That is why the COPY paths below are prefixed.
COPY apps/agents/whatsapp-multi-session/package.json ./package.json
RUN npm install --no-audit --no-fund

COPY apps/agents/whatsapp-multi-session/ ./

# The one phone rule, at the path harvester.js resolves in the image
# (/app/workflows/lib/phone-utils.js). Copied, never vendored: the file in the
# repo stays the only copy, and workflows/__tests__/phone-single-rule.check.cjs
# fails if this line disappears.
COPY workflows/lib/phone-utils.js ./workflows/lib/phone-utils.js

EXPOSE 2785

CMD ["node", "worker.js"]
