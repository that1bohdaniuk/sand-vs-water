import { defineConfig } from 'vite';

export default defineConfig({
  // Keeps browser errors that the tests provoke on purpose out of the terminal.
  server: { forwardConsole: false },
});
