import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

const API_HOST = process.env.AGES_API_HOST || '127.0.0.1';
const API_PORT = process.env.AGES_API_PORT || '4320';
const API_TARGET = ['http', '://', API_HOST, ':', API_PORT].join('');

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    dedupe: [
      'react',
      'react-dom',
      'gsap',
      'rxjs',
      '@univerjs/core',
      '@univerjs/design',
      '@univerjs/docs',
      '@univerjs/docs-ui',
      '@univerjs/engine-formula',
      '@univerjs/engine-render',
      '@univerjs/network',
      '@univerjs/presets',
      '@univerjs/rpc',
      '@univerjs/sheets',
      '@univerjs/sheets-formula',
      '@univerjs/sheets-formula-ui',
      '@univerjs/sheets-numfmt',
      '@univerjs/sheets-numfmt-ui',
      '@univerjs/sheets-ui',
      '@univerjs/themes',
      '@univerjs/ui',
    ],
  },
  server: {
    host: '127.0.0.1',
    port: 5178,
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        overlay: resolve(__dirname, 'overlay.html'),
        notch: resolve(__dirname, 'notch.html'),
        cursorHud: resolve(__dirname, 'cursor-hud.html'),
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/@univerjs/preset-sheets')) return 'univer-sheets';
          if (id.includes('node_modules/@univerjs/preset-docs')) return 'univer-docs';
          if (id.includes('node_modules/@univerjs/')) return 'univer-core';
          if (id.includes('node_modules/three/')) return 'vendor-three';
          if (id.includes('node_modules/gsap/')) return 'vendor-gsap';
          return undefined;
        },
      },
    },
  },
});
