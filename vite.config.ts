import { defineConfig } from 'vite';

// Dev only: the game server (`pnpm server`) listens on 8787.
export default defineConfig({
  server: {
    proxy: {
      '/v1': 'http://localhost:8787',
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
});
