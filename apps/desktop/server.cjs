'use strict';
const { createServer } = require('node:http');
const { join } = require('node:path');
const { createReadStream, statSync } = require('node:fs');

const desktopUrl = 'http://127.0.0.1:4318/';
const dist = join(__dirname, '../..', 'dist');

function serveDesktop(relay, options={}) {
  const origin = new URL(relay);
  const websocket = origin.origin.replace(/^http/, 'ws');
  const capture = options.capture ? new URL(options.capture).origin : '';
  const controller = options.controller ? new URL(options.controller).origin : origin.origin;
  const server = createServer((request, response) => {
    const host = new URL(desktopUrl).host;
    if (request.method !== 'GET' || request.headers.host !== host) return void response.writeHead(404).end();
    const path = request.url === '/' ? '/index.html' : request.url;
    if(path==='/vyro-config.json'){
      response.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      return void response.end(JSON.stringify({relay:origin.origin,controller,capture}));
    }
    if (!/^\/(?:index\.html|icon-(?:64|180|256)\.png|assets\/[\w.-]+\.(?:js|css)|immersion\/[\w-]+\.(?:jpg|hdr|glb))$/.test(path)) {
      return void response.writeHead(404).end();
    }
    const pathOnDisk = join(dist, path.slice(1));
    const stats = statSync(pathOnDisk, { throwIfNoEntry: false });
    if (!stats?.isFile()) return void response.writeHead(404).end();
    const mime = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' :
      path.endsWith('.png') ? 'image/png' : path.endsWith('.jpg')?'image/jpeg':
      path.endsWith('.hdr')?'application/octet-stream':path.endsWith('.glb')?'model/gltf-binary':'text/html';
    response.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': stats.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(self), microphone=(), accelerometer=(), gyroscope=()',
      'Content-Security-Policy': `default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' ${origin.origin} ${websocket} ${capture} ${capture.replace(/^http/,'ws')}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    });
    createReadStream(pathOnDisk).on('error', () => response.destroy()).pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(4318, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { serveDesktop, desktopUrl };
