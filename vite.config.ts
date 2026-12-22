import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createApi } from './backend';

const localApi: Plugin = {
  name: 'paperneuron-local-api',
  configureServer: server => { server.middlewares.use(createApi()); },
  configurePreviewServer: server => { server.middlewares.use(createApi()); },
};

export default defineConfig({
  plugins: [react(), localApi],
  server: { cors: false, warmup: { clientFiles: ['./src/Workshop.tsx', './src/MathContent.tsx'] } },
  preview: { cors: false },
  build: { assetsInlineLimit: (path) => /\.(woff2?|ttf)$/.test(path) ? false : undefined },
});
