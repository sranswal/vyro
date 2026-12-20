FROM caddy:2.10-alpine AS proxy

FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && node -e "require('@smartspectra/node-sdk')"

# Copy the bytes into a fresh executable so Render does not inherit file capabilities.
COPY --from=proxy /usr/bin/caddy /tmp/caddy-source
RUN cat /tmp/caddy-source > /usr/bin/caddy \
    && chmod 0755 /usr/bin/caddy \
    && rm /tmp/caddy-source
COPY apps/sensing/server.mjs apps/sensing/worker.cjs apps/sensing/
COPY apps/desktop/sensing-adapter.cjs apps/desktop/sensing-adapter.cjs
COPY packages/protocol.ts packages/protocol.ts
COPY deploy/render-sensing/Caddyfile deploy/render-sensing/run.sh ./
ENV PORT=10000 VYRO_SENSING_PORT=4328 XDG_CACHE_HOME=/tmp/vyro-sdk-cache
USER node
CMD ["bash", "/app/run.sh"]
