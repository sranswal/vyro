#!/usr/bin/env bash
set -eu

: "${RELAY_PUBLIC_URL:?Set this to the public Render HTTPS origin}"
: "${RELAY_ALLOWED_DESKTOP_ORIGIN:?Set this to the Vercel game origin}"

node apps/relay/server.ts &
relay_pid=$!
caddy run --config /app/Caddyfile --adapter caddyfile &
proxy_pid=$!

cleanup() {
  kill "$relay_pid" "$proxy_pid" 2>/dev/null || true
  wait "$relay_pid" "$proxy_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 0' TERM INT
wait -n "$relay_pid" "$proxy_pid"
