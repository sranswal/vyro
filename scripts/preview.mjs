import desktop from '../apps/desktop/server.cjs';
const controller = process.env.RELAY_PUBLIC_URL || 'http://127.0.0.1:4319';
const relay = process.env.RELAY_DESKTOP_LOOPBACK_PORT ? `http://127.0.0.1:${Number(process.env.RELAY_DESKTOP_LOOPBACK_PORT)}` : controller;
await desktop.serveDesktop(relay,{controller,capture:process.env.VYRO_CAPTURE_URL});
console.log('VYRO desktop browser preview at ' + desktop.desktopUrl);
