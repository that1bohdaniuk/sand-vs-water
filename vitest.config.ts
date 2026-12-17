import { defineConfig } from 'vitest/config';

// Pure TypeScript logic, run in Node. GPU tests are Playwright's (tests/gpu).
export default defineConfig({
  test: { include: ['tests/unit/**/*.test.ts'] },
});
