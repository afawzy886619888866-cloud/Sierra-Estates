# syntax=docker/dockerfile:1

FROM node:24-slim AS base
WORKDIR /app

FROM base AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

# Copy manifests first so dependency installation stays cached across source edits.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmrc turbo.json ./
COPY apps/ ./apps/
COPY packages/ ./packages/
COPY lib/ ./lib/
COPY scripts/ ./scripts/
COPY patches/ ./patches/
COPY supabase/ ./supabase/
# Inventory data is runtime-managed; don't send local/PII exports in the build context.
COPY workflows/ ./workflows/
COPY agents/ ./agents/
COPY config/ ./config/
COPY brain/ ./brain/
COPY automations/ ./automations/
COPY prompts/ ./prompts/
COPY ops/ ./ops/
COPY tools/ ./tools/
COPY engines/ ./engines/
COPY services/ ./services/
COPY core/ ./core/
COPY __tests__/ ./__tests__/
COPY tests/ ./tests/
COPY assets/ ./assets/
COPY components.json tsconfig.json tsconfig.base.json eslint.config.mjs tailwind.config.ts vitest.config.mts requirements.txt BRAIN.md ./

RUN pnpm install --frozen-lockfile

ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ENV NEXT_PUBLIC_SUPABASE_URL=${NEXT_PUBLIC_SUPABASE_URL} \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=${NEXT_PUBLIC_SUPABASE_ANON_KEY} \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY} \
    NODE_ENV=production

RUN pnpm --filter sierra-estates-client-page build

FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app

# Next standalone output follows the monorepo tracing root.
COPY --from=build --chown=node:node /app/apps/sierra-estates-realty/.next/standalone/ ./
COPY --from=build --chown=node:node /app/apps/sierra-estates-realty/.next/static/ ./apps/sierra-estates-realty/.next/static/
COPY --from=build --chown=node:node /app/apps/sierra-estates-realty/public/ ./apps/sierra-estates-realty/public/

USER node
EXPOSE 3000
CMD ["node", "apps/sierra-estates-realty/server.js"]
