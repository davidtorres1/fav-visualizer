import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const API_ORIGIN = process.env.API_ORIGIN ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // The browser sees one origin, like in production: no CORS, and the session cookie just works.
    proxy: {
      '/v1': { target: API_ORIGIN, ws: true },
      '/healthz': { target: API_ORIGIN },
    },
  },
});
