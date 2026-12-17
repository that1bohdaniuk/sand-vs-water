import { defineConfig } from '@playwright/test';

// Tests run in the Google Chrome installed on this machine, so they use the real GPU.
// Their own port, so they never attach to some other dev server by accident.
export default defineConfig({
  testDir: 'tests/gpu',
  use: {
    baseURL: 'http://localhost:5199',
    channel: 'chrome',
    launchOptions: { args: ['--enable-unsafe-webgpu'] },
  },
  webServer: {
    command: 'npm run dev -- --port 5199 --strictPort',
    url: 'http://localhost:5199',
    reuseExistingServer: false,
  },
});
