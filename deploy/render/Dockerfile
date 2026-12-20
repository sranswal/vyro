FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY vite.config.ts ./
COPY scripts/icons.mjs scripts/icons.mjs
COPY assets/branding/vyro-icon.png assets/branding/vyro-icon.png
COPY apps/web apps/web
COPY packages packages
RUN npm run build

FROM caddy:2.10-alpine AS proxy

FROM node:24-bookworm-slim
WORKDIR /app
# Create a fresh executable without the upstream file capability.
COPY --from=proxy /usr/bin/caddy /tmp/caddy-source
RUN cat /tmp/caddy-source > /usr/bin/caddy \
    && chmod 0755 /usr/bin/caddy \
    && rm /tmp/caddy-source
COPY --from=build /app/node_modules/ws node_modules/ws
COPY --from=build /app/dist dist
COPY package.json ./
COPY apps/relay apps/relay
COPY packages/protocol.ts packages/protocol.ts
COPY deploy/render/Caddyfile deploy/render/run.sh ./
ENV PORT=10000 RELAY_HOST=127.0.0.1 RELAY_PORT=4319
USER node
CMD ["bash", "/app/run.sh"]
