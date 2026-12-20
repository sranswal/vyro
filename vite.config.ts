import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const publicCapture=process.env.VYRO_PUBLIC_CAPTURE_MODE==='public';
const publicRelay=process.env.VYRO_PUBLIC_RELAY_URL;
const relayUrl=publicRelay?new URL(publicRelay):undefined;
const captureUrl=process.env.VYRO_PUBLIC_CAPTURE_URL?new URL(process.env.VYRO_PUBLIC_CAPTURE_URL):undefined;
if(relayUrl&&(relayUrl.protocol!=='https:'||relayUrl.pathname!=='/'||relayUrl.search||relayUrl.hash||
    relayUrl.username||relayUrl.password)){
  throw Error('VYRO_PUBLIC_RELAY_URL must be a bare HTTPS origin.');
}
if(captureUrl&&(captureUrl.protocol!=='https:'||captureUrl.pathname!=='/'||captureUrl.search||captureUrl.hash||
    captureUrl.username||captureUrl.password||!relayUrl||relayUrl.origin===captureUrl.origin)){
  throw Error('VYRO_PUBLIC_CAPTURE_URL needs a separate bare HTTPS origin and a configured relay.');
}

export default defineConfig({
  root: 'apps/web',
  base: './',
  plugins: relayUrl?[{
    name:'vyro-public-relay-config',
    generateBundle(){
      const origin=relayUrl.origin;
      this.emitFile({type:'asset',fileName:'vyro-config.json',source:JSON.stringify({relay:origin,controller:origin,capture:captureUrl?.origin,captureMode:publicCapture?'public':undefined})});
    },
  }]:[],
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    target: ['chrome110', 'safari16'],
    rollupOptions: {
      input: {
        desktop: resolve('apps/web/index.html'),
        controller: resolve('apps/web/controller.html'),
      },
    },
  },
});
