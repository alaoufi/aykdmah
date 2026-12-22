import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import lightTheme from './src/theme/themes/default';
import darkTheme from './src/theme/themes/dark';
import { themeToCssVars } from './src/theme/tokens';
import { compatibilityAssetsPlugin } from './build-tools/compatibilityAssets.mjs';
import { earlyRecoveryPlugin } from './build-tools/earlyRecovery.mjs';
import { preloadHomePlugin } from './build-tools/preloadHome.mjs';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiUrl = env.VITE_API_URL || 'http://localhost:5000';
  const themeCss = (theme) => themeToCssVars(theme).map(([name, value]) => `${name}:${value}`).join(';');

  return {
    plugins: [
      {
        name: 'ayk-theme-tokens',
        transformIndexHtml() {
          return [
            // AYK-463: the two small start-up scripts at the end of the page were fetched behind ~25
            // module files and held the start back by over a second; they are asked for first.
            { tag: 'link', attrs: { rel: 'preload', as: 'script', href: '/theme-init.js', fetchpriority: 'high' }, injectTo: 'head-prepend' },
            { tag: 'link', attrs: { rel: 'preload', as: 'script', href: '/app-recovery.js', fetchpriority: 'high' }, injectTo: 'head-prepend' },
            {
              tag: 'style', attrs: { id: 'ayk-theme-tokens' }, injectTo: 'head',
              children: `:root{${themeCss(lightTheme)};color-scheme:light}:root[data-theme="dark"]{${themeCss(darkTheme)};color-scheme:dark}`,
            },
          ];
        },
      },
      {
        // AYK-463: the app's main file goes before the home page's helper files.
        name: 'ayk-entry-first',
        apply: 'build',
        transformIndexHtml: { order: 'post', handler: html => html.replace('<script type="module" crossorigin src="/assets/index-', '<script type="module" crossorigin fetchpriority="high" src="/assets/index-') },
      },
      react(),
      earlyRecoveryPlugin(),
      // The deployed version, read by UpdateBar to offer "Update now" (AYK-053).
      {
        name: 'ayk-version-file',
        generateBundle() {
          this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: env.VITE_APP_VERSION || '', build: env.VITE_APP_BUILD || '' }) });
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['offline.js', 'theme-init.js', 'offline.html', 'favicon.ico', 'icons/favicon-16.png', 'icons/favicon-32.png', 'icons/apple-touch-icon.png', 'brand/aykdmh-logo-128.webp', 'brand/aykdmh-logo-256.webp'],
        // AYK-316: the large store icons (650 KB) are for installing, not for the pages; they are no
        // longer downloaded into the saved copy on first open.
        includeManifestIcons: false,
        // Replace the old SW immediately + claim open tabs so a stale
        // index.html doesn't keep pointing at chunks that no longer
        // exist after a redeploy ("Failed to fetch dynamically imported
        // module …").
        manifest: {
          name: 'أي خدمة',
          short_name: 'أي خدمة',
          description: 'منصة خدمات محلية — خدمة أسرع، حياة أسهل',
          theme_color: '#0B2D56',
          background_color: '#FAF7F2',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          // AYK-578 (the owner: «عدد التنزيلات في قوقل بلاي ضعيف جدا … اجعله يحسب التنزيلات»): on Android, Chrome offers
          // the Google Play app instead of installing the site as a web app, so the install counts in the store.
          related_applications: [{ platform: 'play', url: 'https://play.google.com/store/apps/details?id=sa.aykdmh.app', id: 'sa.aykdmh.app' }],
          prefer_related_applications: true,
          lang: 'ar',
          dir: 'rtl',
          icons: [
            // The owner's app logo (AYK-072): plain, and a "maskable" one on white for Android's round icons.
            { src: '/icons/app-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icons/app-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/icons/app-icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
            { src: '/icons/app-icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          // AYK-279: a new release saves ~5.7 MB on every phone before it can switch; on a weak
          // connection one failed file meant it never switched. Maps, calls and the nine other
          // languages are fetched only when used (and kept then, below), so the saved copy is small.
          globIgnores: ['version.json', 'install/refresh.html', 'refresh-site.js',
            '**/maplibre-gl-*', '**/livekit-client*', '**/leaflet-maplibre-gl-*',
            '**/{am,bn,fil,hi,id,ml,ne,tr,ur}-*.js', 'guide/signup/**',
            // AYK-316: on a weak connection the first open was slow while the worker downloaded 3.2 MB.
            // The admin pages, the map library and English are fetched when used and kept then.
            '**/Admin*', '**/leaflet-vendor-*', '**/en-*.js',
            // AYK-567: the PDF export of the admin dashboard (about 227 KB gzipped) was saved on every phone.
            '**/jspdf*', '**/html2canvas*', '**/index.es-*', '**/purify*'],
          // Incoming-call notifications (AYK-008).
          importScripts: ['push-sw.js'],
          // The main bundle passed the 2 MiB default; it must stay in the offline cache.
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api/, /^\/install/, /^\/uploads/, /^\/dl\//],
          runtimeCaching: [
            // API responses contain account, chat and request data; always use
            // the network and never retain them across logout or account changes.
            { urlPattern: ({ url }) => /^\/(?:api|uploads|install)(?:\/|$)/.test(url.pathname), handler: 'NetworkOnly' },
            {
              // Files left out of the saved copy: names change with every release, so a kept one
              // is never stale (AYK-279).
              urlPattern: ({ url }) => url.origin === self.location.origin && /^\/assets\/.+\.(?:js|mjs|css)$/.test(url.pathname),
              handler: 'CacheFirst',
              options: { cacheName: 'assets-on-demand', expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30 } },
            },
            {
              // Same-origin only: the worker's fetch obeys the page CSP connect-src, so routing
              // cross-origin images (map tiles, previews) through it made them fail to load.
              urlPattern: ({ request, url }) => request.destination === 'image' && url.origin === self.location.origin,
              handler: 'CacheFirst',
              options: {
                cacheName: 'public-images-v2',
                expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 * 7 },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts',
                expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
              },
            },
          ],
        },
      }),
      compatibilityAssetsPlugin(),
      preloadHomePlugin(),
    ],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: apiUrl, changeOrigin: true },
        '/uploads': { target: apiUrl, changeOrigin: true },
        '/install': { target: apiUrl, changeOrigin: true },
        '/socket.io': { target: apiUrl, ws: true, changeOrigin: true },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'react-router-dom'],
            'leaflet-vendor': ['leaflet', 'react-leaflet'],
            'socket-vendor': ['socket.io-client'],
          },
        },
      },
    },
  };
});
