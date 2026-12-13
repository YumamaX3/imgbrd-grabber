# syntax=docker/dockerfile:1
# Multi-stage build: dependencies → build → minimal runtime.
# One container runs the API (serving the built SPA) plus the inline worker.

FROM node:22-bookworm-slim AS deps
WORKDIR /app
# Native addons (better-sqlite3, and sharp fallback) may compile from source
# when a prebuilt binary is unavailable; the slim image lacks the toolchain.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/domain/package.json packages/domain/
COPY packages/storage/package.json packages/storage/
COPY packages/source-compat/package.json packages/source-compat/
COPY packages/source-engine/package.json packages/source-engine/
COPY packages/search-engine/package.json packages/search-engine/
COPY packages/download-engine/package.json packages/download-engine/
COPY packages/scheduler/package.json packages/scheduler/
COPY packages/library/package.json packages/library/
COPY packages/metadata/package.json packages/metadata/
COPY packages/notifications/package.json packages/notifications/
COPY packages/filename/package.json packages/filename/
COPY packages/automation/package.json packages/automation/
COPY packages/analytics/package.json packages/analytics/
COPY packages/migration/package.json packages/migration/
COPY packages/network/package.json packages/network/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY tsconfig.base.json tsconfig.json ./
COPY packages packages
COPY apps apps
COPY database database
RUN npm run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends tini ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/api/package.json apps/api/
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/packages packages
COPY --from=build /app/database/migrations database/migrations
COPY sources/bundled sources/bundled
COPY package.json ./
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && mkdir -p /config /downloads /cache /tmp/processing && chown -R node:node /config /downloads /cache /tmp/processing /app
USER node
ENV PORT=8787 NODE_ENV=production GRABBER_DATA_DIR=/config DOWNLOADS_DIR=/downloads CACHE_DIR=/cache TMP_DIR=/tmp/processing
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--", "/entrypoint.sh"]
