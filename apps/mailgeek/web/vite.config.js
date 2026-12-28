import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { themePreboot } from '@geeksuite/user/vite';
import path from 'path';

// MailGeek inbox PWA (INBOX_SPEC slice 2: read-only). Built into
// ../inbox/public and served by the inbox backend.
export default defineConfig({
  plugins: [
    react(),
    // First paint in the suite theme (the geek_theme cookie), not the OS one.
    themePreboot(),
    VitePWA({
      injectRegister: false,
      registerType: 'autoUpdate',
      manifest: false,
      workbox: {
        cleanupOutdatedCaches: true,
        // New-mail notifications (INBOX_SPEC §4.4): public/push-sw.js.
        importScripts: ['push-sw.js'],
        clientsClaim: true,
        skipWaiting: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // The PDF library is fetched when a PDF is first opened (READING_SPEC R5), not installed with the app.
        globIgnores: ['**/pdfEngine-*.js'],
        navigateFallback: 'index.html',
        // /img/<token>: mail images (INBOX_SPEC §4.2), never the app shell, e.g. when opened in a tab.
        navigateFallbackDenylist: [/^\/api\//, /^\/img\//, /\/[^/?]+\.[^/]+$/],
        runtimeCaching: [
          // Mail is never cached by the service worker: every /api call is live.
          { urlPattern: ({ url }) => url.pathname.startsWith('/api/'), handler: 'NetworkOnly', options: { cacheName: 'api-bypass' } },
        ],
      },
    }),
  ],
  server: {
    port: 1861,
    host: '0.0.0.0',
    proxy: { '/api': { target: 'http://localhost:1860', changeOrigin: true } },
  },
  build: { outDir: '../inbox/public', emptyOutDir: true, sourcemap: false },
  define: {
    'import.meta.env.VITE_BASEGEEK_URL': JSON.stringify('https://basegeek.clintgeek.com'),
  },
  resolve: {
    alias: { '@geeksuite/ui': path.resolve(__dirname, '../../../packages/ui/src/index.js') },
    // MANDATORY (MUI dedupe landmine): one copy of MUI, Emotion and React.
    dedupe: ['@mui/material', '@mui/icons-material', '@emotion/react', '@emotion/styled', 'react', 'react-dom'],
  },
});
