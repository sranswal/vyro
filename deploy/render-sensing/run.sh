#!/usr/bin/env bash
set -eu

node --input-type=module <<'EOF'
const { VYRO_WEB_ORIGIN, VYRO_SENSING_INVITE, VYRO_SENSING_PUBLIC, SMARTSPECTRA_API_KEY } = process.env;
let url;
try { url = new URL(VYRO_WEB_ORIGIN); } catch { /* Report a generic configuration error below. */ }
if (!url || url.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    (VYRO_SENSING_PUBLIC!=='1'&&!/^[A-Za-z0-9_-]{32,96}$/.test(VYRO_SENSING_INVITE ?? '')) || !SMARTSPECTRA_API_KEY?.trim()) {
  console.error('Configure the public HTTPS game origin, the SmartSpectra key, and either public admission or a private invite.');
  process.exit(1);
}
EOF

node apps/sensing/server.mjs &
sensing_pid=$!
caddy run --config /app/Caddyfile --adapter caddyfile &
proxy_pid=$!

cleanup() {
  kill "$sensing_pid" "$proxy_pid" 2>/dev/null || true
  wait "$sensing_pid" "$proxy_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 0' TERM INT
wait -n "$sensing_pid" "$proxy_pid"
