import { fileURLToPath, URL } from 'node:url'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { quasar, transformAssetUrls } from '@quasar/vite-plugin'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { manifestOptions } from './src/pwa/manifest'

// Windows: binarka esbuild nie może pisać plików tymczasowych pod %TEMP%
// (polityka systemu, "Access is denied" przy transformacie quasar.client.js).
// Przekierowanie na katalog lokalny - ustawione, zanim wystartuje esbuild.
if (process.platform === 'win32') {
  const local = join(fileURLToPath(new URL('.', import.meta.url)), '.vite-tmp')
  try {
    mkdirSync(local, { recursive: true })
    process.env.TMP = local
    process.env.TEMP = local
  } catch {
    // awaryjnie: podkatalog systemowego temp
    const fb = mkdtempSync(join(tmpdir(), 'ordynariat-'))
    process.env.TMP = fb
    process.env.TEMP = fb
  }
}

export default defineConfig({
  base: '/',
  plugins: [
    vue({ template: { transformAssetUrls } }),
    // Jedno miejsce zmiany wyglądu: zmienne SASS Quasara (ADR-0015).
    // Ścieżka MUSI być absolutna - inaczej sass nie znajdzie pliku (import
    // jest dopisywany na górze quasar/src/css/index.sass).
    quasar({ sassVariables: fileURLToPath(new URL('./src/quasar-variables.sass', import.meta.url)) }),
    VitePWA({
      registerType: 'prompt',
      includeAssets: [
        'icons/icon-96.png',
        'icons/icon-180.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png',
        'fonts/*.woff2',
      ],
      manifest: manifestOptions,
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
        // Dane osobowe nigdy nie trafiają do cache (ADR-0005 § 2).
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              /\/api\/collections\/(users|participants|consents|access_logs)\//.test(url.pathname),
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkFirst',
            options: {
              networkTimeoutSeconds: 3,
              cacheName: 'ordynariat-api',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 },
            },
          },
          {
            urlPattern: ({ request }) => request.destination === 'font',
            handler: 'CacheFirst',
            options: { cacheName: 'ordynariat-fonts' },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    // Manifest Rollup -> scripts/check-bundle-size.mjs i testy chunków (P-08/P-09).
    manifest: true,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        // Stabilne grupy (P-09): zmiana kodu aplikacji nie unieważnia cache
        // vendorów, a mapa i śpiewnik ładują się tylko z własnych tras.
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (/[\\/]zod[\\/]/.test(id)) return 'vendor-zod'
          if (/[\\/](vue|vue-router|pinia|vue-i18n|@intlify)[\\/]/.test(id)) return 'vendor-vue'
          if (id.includes('leaflet')) return 'vendor-leaflet'
          if (id.includes('svguitar')) return 'vendor-svguitar'
        },
      },
    },
  },
})
