import { defineConfig } from 'vite';

// Dev only: the game server (`pnpm server`) listens on 8787. rewriteWsOrigin makes the browser's /ws origin look same-origin,
// so the dev server needs no ALLOWED_ORIGINS.
export default defineConfig({
  server: {
    proxy: {
      '/v1': 'http://localhost:8787',
      '/ws': { target: 'ws://localhost:8787', ws: true, changeOrigin: true, rewriteWsOrigin: true },
    },
  },
});
