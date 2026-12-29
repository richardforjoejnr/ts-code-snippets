import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** nginx serves /config.js in the image. This does the same for the dev server. */
const runtimeConfig: Plugin = {
  name: 'runtime-config',
  configureServer(server) {
    server.middlewares.use('/config.js', (_request, response) => {
      response.setHeader('content-type', 'application/javascript');
      response.end(`window.APP_CONFIG = ${JSON.stringify({ apiUrl: process.env.API_URL })};`);
    });
  },
};

export default defineConfig({
  plugins: [react(), runtimeConfig],
  // File events are not reliable through Docker Desktop file sharing.
  server: { watch: { usePolling: true, interval: 300 } },
});
