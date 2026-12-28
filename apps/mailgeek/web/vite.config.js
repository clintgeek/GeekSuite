import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { themePreboot } from '@geeksuite/user/vite';
import path from 'path';

// MailGeek inbox PWA (INBOX_SPEC slice 2: read-only). Built into
// ../inbox/public and served by the inbox backend.

/**
 * The PDF library (READING_SPEC R5) is a megabyte used now and then. Its
 * chunk and its worker are written under assets/pdf/, which the service worker leaves out of
 * the precache (installing the app must not download it) and caches the
 * first time a PDF is opened (the runtime rule below), so a second PDF opens
 * without the network. tools/pwa-audit.mjs reads the folder name from the
 * built worker.
 */
export const PDF_DIR = 'assets/pdf/';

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
        // The PDF library is fetched when a PDF is first opened, not installed with the app (PDF_DIR).
        globIgnores: [`**/${PDF_DIR}**`],
        navigateFallback: 'index.html',
        // /img/<token>: mail images (INBOX_SPEC §4.2), never the app shell, e.g. when opened in a tab.
        navigateFallbackDenylist: [/^\/api\//, /^\/graphql/, /^\/img\//, /\/[^/?]+\.[^/]+$/],
        runtimeCaching: [
          // Who is signed in is always asked of the network, and this rule is
          // first (DOCS/PWA_STANDARD.md §1 rule 1).
          {
            urlPattern: ({ url }) => url.pathname === '/api/me' || url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/users/me'),
            handler: 'NetworkOnly',
            options: { cacheName: 'auth-bypass' },
          },
          // Mail is never cached by the service worker: every /api call is live.
          { urlPattern: ({ url }) => url.pathname.startsWith('/api/'), handler: 'NetworkOnly', options: { cacheName: 'api-bypass' } },
          {
            // The PDF library's chunk. A hashed name never changes content, so
            // cache-first; a text/html answer is never stored as a script
            // (DOCS/PWA_STANDARD.md §1a rule 2).
            urlPattern: ({ url }) => url.pathname.startsWith('/assets/pdf/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'mailgeek-pdf',
              expiration: { maxEntries: 8, maxAgeSeconds: 60 * 24 * 60 * 60 },
              plugins: [{
                cacheWillUpdate: async ({ response }) => {
                  if (!response || response.status !== 200) return null;
                  if ((response.headers.get('content-type') || '').includes('text/html')) return null;
                  return response;
                },
              }],
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 1861,
    host: '0.0.0.0',
    proxy: { '/api': { target: 'http://localhost:1860', changeOrigin: true } },
  },
  build: {
    outDir: '../inbox/public',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        chunkFileNames: (chunk) => (chunk.name === 'pdfEngine' ? `${PDF_DIR}[name]-[hash].js` : 'assets/[name]-[hash].js'),
        // The library's worker is an asset (`?url`), not a chunk; it goes with it.
        assetFileNames: (asset) => ((asset.names || [asset.name]).some((n) => /^pdf\.worker/.test(n || '')) ? `${PDF_DIR}[name]-[hash][extname]` : 'assets/[name]-[hash][extname]'),
      },
    },
  },
  define: {
    'import.meta.env.VITE_BASEGEEK_URL': JSON.stringify('https://basegeek.clintgeek.com'),
  },
  resolve: {
    alias: { '@geeksuite/ui': path.resolve(__dirname, '../../../packages/ui/src/index.js') },
    // MANDATORY (MUI dedupe landmine): one copy of MUI, Emotion and React.
    dedupe: ['@mui/material', '@mui/icons-material', '@emotion/react', '@emotion/styled', 'react', 'react-dom'],
  },
});
