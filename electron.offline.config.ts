import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  main: {
    build: { rollupOptions: { input: { index: resolve('src/main/offline-desk.ts') } } },
  },
  preload: {
    build: { rollupOptions: { input: { index: resolve('src/preload/offline-desk.ts') } } },
  },
  renderer: {
    plugins: [react(), tailwindcss()],
    envPrefix: [],
    build: {
      rollupOptions: { input: { index: resolve('src/renderer/offline-desk.html') } },
    },
  },
});
