'use strict';
const { app, BrowserWindow, clipboard, dialog, ipcMain, session, utilityProcess } = require('electron');
const { appendFileSync, mkdirSync, statSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { loadEnvFile } = require('node:process');
const { serveDesktop, desktopUrl } = require('./server.cjs');
const { startEmbeddedRelay } = require('./relay.cjs');

let logFile;
function logCamera(message) {
  try {
    if (!logFile) {
      const dir = app.getPath('userData');
      mkdirSync(dir, { recursive: true });
      logFile = join(dir, 'vyro-camera.log');
      const stats = statSync(logFile, { throwIfNoEntry: false });
      if (!stats || stats.size > 262144) writeFileSync(logFile, '');
    }
    appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
  } catch { /* Logging is best-effort. */ }
}

if (!app.isPackaged) {
  try { loadEnvFile(join(app.getAppPath(), '.env')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const envPublicRelay = process.env.RELAY_PUBLIC_URL;
const privatePort = Number(process.env.RELAY_DESKTOP_LOOPBACK_PORT || 0);
let controller = envPublicRelay || 'http://127.0.0.1:4319';
let relay = privatePort ? `http://127.0.0.1:${privatePort}` : controller;
let window;
let server;
let embeddedRelay;
let worker;
let stopping;
let quitting = false;
let cameraPermissionAllowed = false;

async function hasLiveRelay(origin) {
  try {
    const response = await fetch(`${origin}/healthz`, { signal: AbortSignal.timeout(450) });
    return response.status === 204;
  } catch {
    return false;
  }
}

function stopCapture() {
  if (stopping) return stopping;
  if (!worker) return Promise.resolve();
  const instance = worker;
  stopping = new Promise(resolve => {
    const timeout = setTimeout(() => instance.kill(), 2500);
    instance.once('exit', () => {
      clearTimeout(timeout);
      stopping = undefined;
      resolve();
    });
    instance.postMessage({ type: 'stop' });
  });
  return stopping;
}

const trusted = event => event.sender === window?.webContents && event.senderFrame === window.webContents.mainFrame &&
  event.senderFrame?.url === desktopUrl;
const publish = data => {
  if (window && !window.isDestroyed() && window.webContents.getURL() === desktopUrl) window.webContents.send('vyro:sensing', data);
};

ipcMain.handle('vyro:config', event => trusted(event) ? { relay, controller } : undefined);
ipcMain.handle('vyro:perf', event => trusted(event) ? app.getAppMetrics().map(({type,cpu,memory,serviceName}) =>
  ({type, service:serviceName==='VYRO Camera Processing'?'camera':undefined, cpu:cpu.percentCPUUsage, workingSetKiB:memory?.workingSetSize})) : undefined);
ipcMain.handle('vyro:fullscreen', event => { if (trusted(event)) window.setFullScreen(!window.isFullScreen()); });
ipcMain.handle('vyro:quit', event => { if (trusted(event)) app.quit(); });
ipcMain.handle('vyro:copy-pairing', (event, value) => {
  if (!trusted(event) || typeof value !== 'string' || value.length > 320) return false;
  try {
    const url = new URL(value);
    if (url.origin !== new URL(controller).origin || url.pathname !== '/controller.html' || url.search ||
        !/^#id=[A-Za-z0-9_-]{32}&pair=[A-Za-z0-9_-]{32}$/.test(url.hash)) return false;
    clipboard.writeText(url.href);
    return true;
  } catch { return false; }
});
ipcMain.handle('vyro:camera-access', (event, allow) => {
  if (!trusted(event)) return false;
  cameraPermissionAllowed = allow === true;
  return cameraPermissionAllowed;
});
ipcMain.on('vyro:frame', (event, packet) => {
  if (!trusted(event) || stopping || quitting) return;
  if (!worker) {
    publish({ type: 'frame-ack' });
    return;
  }
  const bytes = packet instanceof ArrayBuffer ? new Uint8Array(packet)
    : ArrayBuffer.isView(packet) ? new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength)
    : undefined;
  if (!bytes || bytes.byteLength !== 640 * 480 * 4 + 8) {
    publish({ type: 'frame-ack' });
    return;
  }
  worker.postMessage({ type: 'frame', data: bytes });
});
ipcMain.handle('vyro:stop', event => {
  if (!trusted(event)) return undefined;
  cameraPermissionAllowed = false;
  logCamera('stop requested by renderer');
  return stopCapture();
});
ipcMain.handle('vyro:start', async (event, expressions, extended, waves) => {
  if (!trusted(event) || !process.env.SMARTSPECTRA_API_KEY?.trim()) {
    logCamera('start rejected: missing SMARTSPECTRA_API_KEY or untrusted');
    return false;
  }
  if (stopping) await stopping;
  if (quitting || !trusted(event)) return false;
  cameraPermissionAllowed = true;
  if (worker) return true;
  logCamera(`start utility worker expressions=${expressions === true} extended=${extended === true} waves=${waves !== false}`);
  const { SMARTSPECTRA_API_KEY: key, GEMINI_API_KEY, ...workerEnv } = process.env;
  const instance = utilityProcess.fork(join(__dirname, 'sensing.cjs'), [], {
    serviceName: 'VYRO Camera Processing', env: workerEnv, stdio: 'pipe',
  });
  worker = instance;
  instance.stderr?.on('data', chunk => {
    const line = chunk.toString().trim();
    if (line) logCamera(`[sdk] ${line}`);
  });
  instance.on('message', data => {
    if (worker !== instance || stopping || data.type === 'stopped') return;
    if (data.type === 'status' && data.failed) logCamera(`status failed: ${data.text}`);
    else if (data.type === 'transport') {
      logCamera(`transport frames=${data.frames} forwarded=${data.forwarded} dropped=${data.dropped} rejected=${data.rejected} meanMs=${data.meanIngestMs}`);
    }
    publish(data);
  });
  instance.once('exit', code => {
    if (worker === instance) worker = undefined;
    logCamera(`worker exit code=${code} stopping=${Boolean(stopping)}`);
    if (!stopping) publish({ type: 'status', valid: false, failed: true, text: 'Camera processing ended.' });
  });
  instance.once('spawn', () => {
    if (!stopping && worker === instance) instance.postMessage({ type: 'start', key, expressions: expressions === true, extended: extended === true, waves: waves !== false });
  });
  return true;
});

app.whenReady().then(async () => {
  if (!envPublicRelay && !privatePort && !(await hasLiveRelay(relay))) {
    embeddedRelay = await startEmbeddedRelay({
      distDir: join(app.getAppPath(), 'dist'),
      desktopOrigin: new URL(desktopUrl).origin,
    });
    relay = embeddedRelay.relay;
    controller = embeddedRelay.controller;
  }
  server = await serveDesktop(relay, { controller });
  const desktopOrigin = new URL(desktopUrl).origin;
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const allowed = wc === window?.webContents && permission === 'media' && cameraPermissionAllowed &&
      (!details?.mediaTypes || details.mediaTypes.every(type => type === 'video')) &&
      (!details?.requestingUrl || new URL(details.requestingUrl).origin === desktopOrigin);
    callback(allowed);
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
    return wc === window?.webContents && permission === 'media' && cameraPermissionAllowed &&
      requestingOrigin === desktopOrigin;
  });
  window = new BrowserWindow({
    title: 'VYRO — Beyond the Motion.',
    backgroundColor: '#101313',
    width: 1440, height: 900, minWidth: 860, minHeight: 580,
    icon: join(app.getAppPath(), 'dist', 'icon-256.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (url !== desktopUrl) event.preventDefault(); });
  window.webContents.on('will-redirect', event => event.preventDefault());
  window.webContents.on('render-process-gone', () => { void stopCapture(); });
  window.on('closed', () => { window = undefined; app.quit(); });
  await window.loadURL(desktopUrl);
}).catch(error => {
  dialog.showErrorBox('VYRO could not start', error.code === 'EADDRINUSE' ?
    'Port 4318 is already in use. Close the existing VYRO or preview window and launch again.' : 'The local desktop runtime could not start.');
  app.quit();
});

app.on('before-quit', event => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  void stopCapture().finally(() => { embeddedRelay?.close(); server?.close(); app.quit(); });
});
