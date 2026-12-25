'use strict';
const { randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const { createReadStream, statSync } = require('node:fs');
const { networkInterfaces } = require('node:os');
const { join } = require('node:path');
const { WebSocket, WebSocketServer } = require('ws');

const tokenPattern = /^[A-Za-z0-9_-]{32}$/;
const token = () => randomBytes(24).toString('base64url');
const clock = () => Date.now();
const virtualAdapterPattern = /vethernet|wsl|hyper-v|docker|virtualbox|vmware|loopback|tailscale|zerotier|hamachi|vpn/i;

function parseControl(value) {
  if (!value || typeof value !== 'object') return;
  const unit = (field, low) => typeof field === 'number' && Number.isFinite(field) && field >= low && field <= 1;
  if (value.type !== 'input' || !Number.isSafeInteger(value.sequence) || value.sequence < 0 ||
      !Number.isSafeInteger(value.timestamp) || value.timestamp < 0 || typeof value.pause !== 'boolean' ||
      !unit(value.steering, -1) || !unit(value.throttle, 0) || !unit(value.brake, 0) ||
      (value.camera !== undefined && typeof value.camera !== 'boolean') ||
      (value.handbrake !== undefined && typeof value.handbrake !== 'boolean')) return;
  const { steering, throttle, brake, sequence, timestamp, pause } = value;
  return {
    type: 'input', steering, throttle, brake, sequence, timestamp, pause,
    ...(value.camera === true ? { camera: true } : {}),
    ...(value.handbrake === true ? { handbrake: true } : {}),
  };
}

function localLanAddresses() {
  const candidates = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.internal || entry.family !== 'IPv4') continue;
      if (entry.address.startsWith('169.254.')) continue;
      const privateNet = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address);
      const priority = (virtualAdapterPattern.test(name) ? 0 : 10) + (privateNet ? 5 : 0) + (/wi-?fi|wlan|ethernet/i.test(name) ? 3 : 0);
      candidates.push({ address: entry.address, priority });
    }
  }
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates.map(item => item.address);
}

function startEmbeddedRelay({ distDir, desktopOrigin, port = 4319 } = {}) {
  const rooms = new Map();
  const rates = new Map();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 480, perMessageDeflate: false });
  const lanAddresses = localLanAddresses();
  let actualPort = port;
  let draining = false;

  const allow = (key, limit, interval) => {
    const now = clock();
    const bucket = rates.get(key);
    if (bucket && bucket.until > now) return ++bucket.count <= limit;
    if (rates.size >= 12000) return false;
    rates.set(key, { count: 1, until: now + interval });
    return true;
  };
  const send = (socket, data) => {
    if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 8192) socket.send(JSON.stringify(data));
  };
  const closeRoom = (id, room) => {
    rooms.delete(id);
    room.desktop?.close(4004, 'Session ended');
    room.controller?.close(4004, 'Session ended');
  };
  const allowedControllerOrigin = origin => {
    if (!origin) return false;
    if (origin === `http://127.0.0.1:${actualPort}` || origin === `http://localhost:${actualPort}`) return true;
    return lanAddresses.some(address => origin === `http://${address}:${actualPort}`);
  };

  function serveControllerFile(path, res) {
    const mapped = path === '/' ? '/controller.html' : path;
    if (!/^\/(?:controller\.html|icon-(?:64|180|256)\.png|assets\/[\w.-]+\.(?:js|css))$/.test(mapped)) return false;
    const location = join(distDir, mapped.slice(1));
    const stats = statSync(location, { throwIfNoEntry: false });
    if (!stats?.isFile()) return false;
    const mime = mapped.endsWith('.js') ? 'text/javascript' : mapped.endsWith('.css') ? 'text/css' :
      mapped.endsWith('.png') ? 'image/png' : 'text/html';
    res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stats.size });
    createReadStream(location).on('error', () => res.destroy()).pipe(res);
    return true;
  }

  const server = createServer((req, res) => {
    const path = req.url?.split('?')[0] ?? '';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method === 'GET' && path === '/healthz') return void res.writeHead(draining ? 503 : 204).end();
    if (draining) return void res.writeHead(503).end();
    const hostOrigin = req.headers.host ? `http://${req.headers.host}` : '';
    const wsConnect = allowedControllerOrigin(hostOrigin) ? hostOrigin.replace(/^http/, 'ws') : '';
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), accelerometer=(self), gyroscope=(self)');
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${wsConnect}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);

    if (path === '/session' && req.method === 'POST') {
      const origin = req.headers.origin;
      if (!origin || origin !== desktopOrigin) return void res.writeHead(403).end();
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      if (!allow(`create:${req.socket.remoteAddress}`, 25, 60000) || rooms.size >= 500) return void res.writeHead(429).end();
      const id = token();
      const room = {
        hostSecret: token(), pairSecret: token(), pairExpiry: clock() + 180000,
        expiry: clock() + 7200000, hostDeadline: clock() + 20000,
      };
      rooms.set(id, room);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id, hostSecret: room.hostSecret, pairSecret: room.pairSecret, expires: room.pairExpiry }));
      return;
    }
    if (req.method === 'GET' && serveControllerFile(path, res)) return;
    res.writeHead(404).end();
  });

  server.requestTimeout = 10000;
  server.headersTimeout = 6000;

  server.on('upgrade', (req, networkSocket, head) => {
    const origin = req.headers.origin;
    const okOrigin = origin === desktopOrigin || allowedControllerOrigin(origin);
    if (draining || !okOrigin || req.url !== '/wire' || !allow(`upgrade:${req.socket.remoteAddress}`, 100, 60000) || sockets.clients.size >= 1200) {
      networkSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(req, networkSocket, head, socket => {
      let room;
      let id;
      let role;
      let alive = true;
      let lastSequence = -1;
      let lastTimestamp = -1;
      let fastest = Number.POSITIVE_INFINITY;
      let messages = 0;
      let resetAt = clock() + 1000;
      const handshake = setTimeout(() => socket.close(4001, 'Pairing required'), 3500);
      const ping = setInterval(() => {
        if (!alive) return socket.terminate();
        alive = false;
        socket.ping();
      }, 3500);
      socket.on('error', () => socket.terminate());
      socket.on('pong', () => { alive = true; });
      socket.on('close', () => {
        clearTimeout(handshake);
        clearInterval(ping);
        if (!room || room[role] !== socket || !rooms.has(id)) return;
        room[role] = undefined;
        room.probe = undefined;
        if (role === 'desktop') {
          room.hostDeadline = clock() + 20000;
          send(room.controller, { type: 'peer', connected: false });
        } else send(room.desktop, { type: 'peer', connected: false });
      });
      socket.on('message', (raw, binary) => {
        if (clock() >= resetAt) { messages = 0; resetAt = clock() + 1000; }
        if (binary || ++messages > 65) return socket.close(1008, 'Invalid channel traffic');
        let value;
        try { value = JSON.parse(raw.toString()); } catch { return socket.close(1008, 'Invalid message'); }
        if (!value || typeof value !== 'object' || Array.isArray(value)) return socket.close(1008, 'Invalid message');
        if (!room) {
          const candidate = typeof value.id === 'string' && tokenPattern.test(value.id) ? rooms.get(value.id) : undefined;
          if (value.type !== 'auth' || !candidate || clock() > candidate.expiry ||
              typeof value.secret !== 'string' || !tokenPattern.test(value.secret)) {
            return socket.close(4001, 'Pairing unavailable');
          }
          if (value.role === 'desktop' && origin === desktopOrigin && value.secret === candidate.hostSecret && !candidate.desktop &&
              clock() < candidate.hostDeadline) {
            role = 'desktop';
          } else if (value.role === 'controller' && allowedControllerOrigin(origin) && !candidate.controller && candidate.desktop &&
              ((value.secret === candidate.pairSecret && clock() < candidate.pairExpiry) || value.secret === candidate.reconnectSecret)) {
            role = 'controller';
            candidate.pairExpiry = 0;
            candidate.reconnectSecret ??= token();
          } else return socket.close(4001, 'Pairing unavailable');
          room = candidate;
          id = value.id;
          room[role] = socket;
          clearTimeout(handshake);
          const other = role === 'desktop' ? room.controller : room.desktop;
          send(socket, { type: 'ready', connected: Boolean(other), ...(role === 'controller' && { secret: room.reconnectSecret }) });
          send(other, { type: 'peer', connected: true });
          return;
        }
        if (value.type === 'ping') return send(socket, { type: 'pong' });
        if ((role === 'desktop' && value.type === 'peer-probe') ||
            (role === 'controller' && value.type === 'peer-probe-reply')) {
          const { sequence } = value;
          if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence > 0x7fffffff) {
            return socket.close(1008, 'Invalid timing probe');
          }
          const now = clock();
          const probe = room.probe;
          if (role === 'desktop') {
            if (room.controller && (!probe || now - probe.sentAt >= 1000)) {
              room.probe = { sequence, sentAt: now };
              send(room.controller, { type: 'peer-probe', sequence });
            }
          } else if (probe && probe.sequence === sequence && now - probe.sentAt < 3000) {
            room.probe = undefined;
            send(room.desktop, { type: 'peer-probe-reply', sequence });
          }
          return;
        }
        if (role === 'desktop' && value.type === 'end') return closeRoom(id, room);
        const control = role === 'controller' ? parseControl(value) : undefined;
        if (!control || control.sequence <= lastSequence || control.timestamp < lastTimestamp) {
          return socket.close(1008, 'Invalid channel input');
        }
        lastSequence = control.sequence;
        lastTimestamp = control.timestamp;
        const arrivalOffset = clock() - control.timestamp;
        fastest = Math.min(fastest, arrivalOffset);
        if (arrivalOffset - fastest > 600) return;
        send(room.desktop, control);
      });
    });
  });

  const cleanup = setInterval(() => {
    const now = clock();
    for (const [id, room] of rooms) if (now >= room.expiry || (!room.desktop && now >= room.hostDeadline)) closeRoom(id, room);
    for (const [key, bucket] of rates) if (now >= bucket.until) rates.delete(key);
  }, 5000);
  cleanup.unref();

  const listenOn = targetPort => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(targetPort, '0.0.0.0', () => {
      server.removeListener('error', reject);
      const addr = server.address();
      actualPort = typeof addr === 'object' && addr ? addr.port : targetPort;
      const primaryLan = lanAddresses[0];
      resolve({
        relay: `http://127.0.0.1:${actualPort}`,
        controller: primaryLan ? `http://${primaryLan}:${actualPort}` : `http://127.0.0.1:${actualPort}`,
        close: () => {
          if (draining) return;
          draining = true;
          clearInterval(cleanup);
          for (const [id, room] of rooms) closeRoom(id, room);
          for (const socket of sockets.clients) socket.close(1001, 'Relay stopping');
          server.close();
          setTimeout(() => { for (const socket of sockets.clients) socket.terminate(); }, 500).unref();
        },
      });
    });
  });

  return listenOn(port).catch(error => {
    if (error?.code === 'EADDRINUSE' && port !== 0) return listenOn(0);
    throw error;
  });
}

module.exports = { startEmbeddedRelay };
