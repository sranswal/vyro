'use strict';
const { app, BrowserWindow, clipboard, dialog, ipcMain, session, utilityProcess } = require('electron');
const { join } = require('node:path');
const { loadEnvFile } = require('node:process');
const { serveDesktop, desktopUrl } = require('./server.cjs');

if (!app.isPackaged) {
  try { loadEnvFile(join(app.getAppPath(), '.env')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const controller = process.env.RELAY_PUBLIC_URL || 'http://127.0.0.1:4319';
const privatePort = Number(process.env.RELAY_DESKTOP_LOOPBACK_PORT || 0);
const relay = privatePort ? `http://127.0.0.1:${privatePort}` : controller;
let window;
let server;
let worker;
let stopping;
let quitting = false;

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
ipcMain.handle('vyro:stop', event => trusted(event) ? stopCapture() : undefined);
ipcMain.handle('vyro:start', async (event, expressions, extended) => {
  if (!trusted(event) || !process.env.SMARTSPECTRA_API_KEY?.trim()) return false;
  if (stopping) await stopping;
  if (quitting || !trusted(event)) return false;
  if (worker) return true;
  const { SMARTSPECTRA_API_KEY: key, GEMINI_API_KEY, ...workerEnv } = process.env;
  const instance = utilityProcess.fork(join(__dirname, 'sensing.cjs'), [], {
    serviceName: 'VYRO Camera Processing', env: workerEnv, stdio: 'ignore',
  });
  worker = instance;
  instance.on('message', data => {
    if (worker !== instance || stopping || data.type === 'stopped') return;
    publish(data);
  });
  instance.once('exit', () => {
    if (worker === instance) worker = undefined;
    if (!stopping) publish({ type: 'status', valid: false, failed: true, text: 'Camera processing ended.' });
  });
  instance.once('spawn', () => {
    if (!stopping && worker === instance) instance.postMessage({ type: 'start', key, expressions: expressions === true, extended:extended===true });
  });
  return true;
});

app.whenReady().then(async () => {
  server = await serveDesktop(relay);
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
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
  void stopCapture().finally(() => { server?.close(); app.quit(); });
});
