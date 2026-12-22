import { defineConfig } from '@playwright/test';

// Tests run in the Google Chrome installed on this machine, so they use the real GPU (the
// graphics card, on a PC that also has integrated graphics).
// Their own port, so they never attach to some other dev server by accident.
export default defineConfig({
  testDir: 'tests/gpu',
  // GPU runs of a whole sandbox take a while, more so on a Mac on battery.
  timeout: 120_000,
  use: {
    baseURL: 'http://localhost:5199',
    channel: 'chrome',
    launchOptions: { args: ['--enable-unsafe-webgpu', '--force-high-performance-gpu'] },
  },
  webServer: {
    // --bypass-lock: tests run beside your own `npm run dev`.
    command: 'npm run dev -- --port 5199 --strictPort --bypass-lock',
    url: 'http://localhost:5199',
    reuseExistingServer: false,
  },
});
