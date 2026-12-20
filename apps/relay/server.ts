import { randomBytes } from 'node:crypto';
import { createServer as http, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as https } from 'node:https';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isIP } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { parseControl, tokenPattern } from '../../packages/protocol.ts';

delete process.env.SMARTSPECTRA_API_KEY;
delete process.env.GEMINI_API_KEY;
const host = process.env.RELAY_HOST || '127.0.0.1';
const port = Number(process.env.RELAY_PORT || 4319);
const tls = process.env.RELAY_TLS_CERT && process.env.RELAY_TLS_KEY
  ? { cert: readFileSync(process.env.RELAY_TLS_CERT), key: readFileSync(process.env.RELAY_TLS_KEY) }
  : undefined;
const publicUrl = new URL(process.env.RELAY_PUBLIC_URL || `${tls ? 'https' : 'http'}://127.0.0.1:${port}`);
const loopback = ['localhost', '127.0.0.1', '[::1]'];
const trustLocalProxy=process.env.RELAY_TRUST_LOCAL_PROXY==='1';
if ((publicUrl.protocol !== 'https:' && !(publicUrl.protocol === 'http:' && loopback.includes(publicUrl.hostname))) ||
    publicUrl.username || publicUrl.password || publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash) {
  throw new Error('RELAY_PUBLIC_URL must be a bare HTTPS origin or a local loopback HTTP origin.');
}
if (!tls && !loopback.includes(host)) throw new Error('Public listener requires TLS. A TLS proxy can forward to loopback.');
if(trustLocalProxy&&(!loopback.includes(host)||publicUrl.protocol!=='https:'))
  throw Error('The trusted proxy requires a loopback listener and a public HTTPS origin.');
const privateDesktopPort = Number(process.env.RELAY_DESKTOP_LOOPBACK_PORT || 0);
if (privateDesktopPort && (!tls || !Number.isSafeInteger(privateDesktopPort) || privateDesktopPort < 1024 ||
    privateDesktopPort > 65535 || privateDesktopPort === port)) throw new Error('Desktop loopback requires a separate port and a TLS relay.');
const desktopOrigins = new Set(['http://127.0.0.1:4318']);
if (process.env.RELAY_ALLOWED_DESKTOP_ORIGIN) desktopOrigins.add(new URL(process.env.RELAY_ALLOWED_DESKTOP_ORIGIN).origin);
const controllerOrigin = publicUrl.origin;
const webGame=process.env.RELAY_SERVE_GAME==='1';
if(webGame)desktopOrigins.add(controllerOrigin);
const dist = new URL('../../dist/', import.meta.url);
const token = () => randomBytes(24).toString('base64url');
const clock = () => Date.now();

type Room = {
  hostSecret: string;
  pairSecret: string;
  pairExpiry: number;
  reconnectSecret?: string;
  expiry: number;
  hostDeadline: number;
  desktop?: WebSocket;
  controller?: WebSocket;
  probe?: { sequence:number; sentAt:number };
};
const rooms = new Map<string, Room>();
const rates = new Map<string, { until: number; count: number }>();
const sockets = new WebSocketServer({ noServer: true, maxPayload: 480, perMessageDeflate: false });
let draining=false;

function allow(key: string, limit: number, interval: number) {
  const now = clock();
  const bucket = rates.get(key);
  if (bucket && bucket.until > now) return ++bucket.count <= limit;
  if (rates.size >= 12000) return false;
  rates.set(key, { count: 1, until: now + interval });
  return true;
}
function clientAddress(req:IncomingMessage){
  const peer=req.socket.remoteAddress;
  const forwarded=req.headers['x-vyro-client-ip'];
  if(trustLocalProxy&&(peer==='127.0.0.1'||peer==='::1')&&typeof forwarded==='string'&&isIP(forwarded))return forwarded;
  return peer;
}
function send(socket: WebSocket | undefined, data: object) {
  if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 8192) socket.send(JSON.stringify(data));
}
function closeRoom(id: string, room: Room) {
  rooms.delete(id);
  room.desktop?.close(4004, 'Session ended');
  room.controller?.close(4004, 'Session ended');
}
function file(path: string, res: ServerResponse) {
  const mapped = path === '/' ? webGame?'/index.html':'/controller.html' : path;
  const common=/^\/(?:controller\.html|icon-(?:64|180|256)\.png|assets\/[\w.-]+\.(?:js|css))$/;
  const game=/^\/(?:index\.html|immersion\/[\w-]+\.(?:jpg|hdr|glb))$/;
  if (!common.test(mapped)&&!(webGame&&game.test(mapped))) return false;
  const location = fileURLToPath(new URL(mapped.slice(1), dist));
  const stats = statSync(location, { throwIfNoEntry: false });
  if (!stats?.isFile()) return false;
  const mime = mapped.endsWith('.js') ? 'text/javascript' : mapped.endsWith('.css') ? 'text/css' :
    mapped.endsWith('.png') ? 'image/png' : mapped.endsWith('.jpg')?'image/jpeg':
    mapped.endsWith('.hdr')?'application/octet-stream':mapped.endsWith('.glb')?'model/gltf-binary':'text/html';
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stats.size });
  createReadStream(location).on('error', () => res.destroy()).pipe(res);
  return true;
}
function request(req: IncomingMessage, res: ServerResponse, desktopOnly = false) {
  const path = req.url?.split('?')[0] ?? '';
  const gameDocument=webGame&&!desktopOnly&&(path==='/'||path==='/index.html');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if(req.method==='GET'&&path==='/healthz')return void res.writeHead(draining?503:204).end();
  if(draining)return void res.writeHead(503).end();
  res.setHeader('Permissions-Policy', gameDocument?'camera=(self), microphone=(), accelerometer=(), gyroscope=()':
    'camera=(), microphone=(), accelerometer=(self), gyroscope=(self)');
  const cameraResources=gameDocument?"worker-src 'self'; media-src 'self' blob:; ":'';
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self'; ${cameraResources}style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${controllerOrigin.replace(/^http/, 'ws')}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
  if (path === '/session' && req.method === 'POST') {
    const origin = req.headers.origin;
    if (!origin || !desktopOrigins.has(origin) || (privateDesktopPort && !desktopOnly)) return void res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    if (!allow(`create:${clientAddress(req)}`, 25, 60000) || rooms.size >= 500) return void res.writeHead(429).end();
    const id = token();
    const room = { hostSecret: token(), pairSecret: token(), pairExpiry: clock() + 180000,
      expiry: clock() + 7200000, hostDeadline: clock() + 20000 };
    rooms.set(id, room);
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id, hostSecret: room.hostSecret, pairSecret: room.pairSecret, expires: room.pairExpiry }));
    return;
  }
  if (!desktopOnly && req.method === 'GET' && file(path, res)) return;
  res.writeHead(404).end();
}

const server = tls ? https(tls, request) : http(request);
server.requestTimeout = 10000;
server.headersTimeout = 6000;
function upgrade(req: IncomingMessage, networkSocket: Duplex, head: Buffer, desktopOnly = false) {
  const origin = req.headers.origin;
  if (draining || !origin || (!desktopOrigins.has(origin) && origin !== controllerOrigin) ||
      req.url !== '/wire' || !allow(`upgrade:${clientAddress(req)}`, 100, 60000) || sockets.clients.size >= 1200) {
    networkSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  sockets.handleUpgrade(req, networkSocket, head, socket => {
    let room: Room | undefined;
    let id: string;
    let role: 'desktop' | 'controller';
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
      if (clock() >= resetAt) {
        messages = 0;
        resetAt = clock() + 1000;
      }
      if (binary || ++messages > 65) return socket.close(1008, 'Invalid channel traffic');
      let value;
      try { value = JSON.parse(raw.toString()); } catch { return socket.close(1008, 'Invalid message'); }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return socket.close(1008, 'Invalid message');
      if (!room) {
        const candidate = typeof value.id === 'string' && tokenPattern.test(value.id) ? rooms.get(value.id) : undefined;
        if (value.type !== 'auth' || !candidate || clock() > candidate.expiry ||
            typeof value.secret !== 'string' || !tokenPattern.test(value.secret)) return socket.close(4001, 'Pairing unavailable');
        if (value.role === 'desktop' && (!privateDesktopPort || desktopOnly) && desktopOrigins.has(origin) && value.secret === candidate.hostSecret && !candidate.desktop &&
            clock() < candidate.hostDeadline) {
          role = 'desktop';
        } else if (value.role === 'controller' && !desktopOnly && origin === controllerOrigin && !candidate.controller && candidate.desktop &&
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
        const {sequence}=value;
        if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence > 0x7fffffff)
          return socket.close(1008, 'Invalid timing probe');
        const now=clock();
        const probe=room.probe;
        if (role === 'desktop') {
          if (room.controller && (!probe || now-probe.sentAt >= 1000)) {
            room.probe={sequence,sentAt:now};
            send(room.controller,{type:'peer-probe',sequence});
          }
        } else if (probe && probe.sequence === sequence && now-probe.sentAt < 3000) {
          room.probe=undefined;
          send(room.desktop,{type:'peer-probe-reply',sequence});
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
}
server.on('upgrade',(req,socket,head)=>upgrade(req,socket,head));
let workstation:ReturnType<typeof http>|undefined;
if (privateDesktopPort) {
  workstation = http((req,res)=>request(req,res,true));
  workstation.on('upgrade',(req,socket,head)=>upgrade(req,socket,head,true));
  workstation.listen(privateDesktopPort,'127.0.0.1');
}

const cleanup = setInterval(() => {
  const now = clock();
  for (const [id, room] of rooms) if (now >= room.expiry || (!room.desktop && now >= room.hostDeadline)) closeRoom(id, room);
  for (const [key, bucket] of rates) if (now >= bucket.until) rates.delete(key);
}, 5000);
cleanup.unref();
function shutdown(){
  if(draining)return;
  draining=true;
  clearInterval(cleanup);
  for(const [id,room] of rooms)closeRoom(id,room);
  for(const socket of sockets.clients)socket.close(1001,'Relay stopping');
  server.close();
  workstation?.close();
  setTimeout(()=>{for(const socket of sockets.clients)socket.terminate();},500).unref();
}
process.once('SIGTERM',shutdown);
process.once('SIGINT',shutdown);
server.listen(port, host, () => console.log(`VYRO controller relay listening on ${host}:${port}`));
