import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  timeout: 60000,
  fullyParallel: false,
  workers: 1,
  use: {
    channel: process.env.VYRO_BROWSER_CHANNEL || 'chromium',
    launchOptions: { args: ['--enable-unsafe-swiftshader','--use-fake-device-for-media-stream'] },
    viewport: { width: 1240, height: 780 },
  },
  webServer: process.env.VYRO_E2E_EXTERNAL_SERVERS === '1' ? undefined : [
    { command: 'node scripts/preview.mjs', port: 4318, reuseExistingServer: false, env:{VYRO_CAPTURE_URL:'http://127.0.0.1:4328'} },
    { command: 'node apps/relay/server.ts', port: 4319, reuseExistingServer: false },
  ],
});
