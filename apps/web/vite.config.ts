import { fileURLToPath, URL } from 'node:url'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { quasar, transformAssetUrls } from '@quasar/vite-plugin'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import vueDevTools from 'vite-plugin-vue-devtools'

// Windows: binarka esbuild nie może pisać plików tymczasowych pod %TEMP%
// (polityka systemu, „Access is denied" przy transformacie quasar.client.js).
// Przekierowanie na katalog lokalny — ustawione, zanim wystartuje esbuild.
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
  devtools: { apply: 'serve' },
  // CJS zależność Vue DevTools musi przejść przez pre-bundling, inaczej agent
  // MCP nie rejestruje narzędzi ("does not provide an export named 'default'").
  optimizeDeps: { include: ['safe-stable-stringify'] },
  plugins: [
    vue({ template: { transformAssetUrls } }),
    // Jedno miejsce zmiany wyglądu: zmienne SASS Quasara (ADR-0015).
    // Ścieżka MUSI być absolutna - inaczej sass nie znajdzie pliku (import
    // jest dopisywany na górze quasar/src/css/index.sass).
    quasar({ sassVariables: fileURLToPath(new URL('./src/quasar-variables.sass', import.meta.url)) }),
    vueDevTools(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icons/icon-192.png', 'icons/icon-512.png'],
      manifest: {
        name: 'Cyfrowy Przewodnik Pielgrzyma',
        short_name: 'Przewodnik',
        description: 'Przewodnik pielgrzyma Ordynariatu Polowego Wojska Polskiego',
        lang: 'pl',
        theme_color: '#35444C',
        background_color: '#E6E6E6',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Dane osobowe nigdy nie trafiają do cache (ADR-0005 § 2).
        navigateFallback: '/index.html',
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/api\/collections\/(users|participants)\//.test(url.pathname),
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
    rollupOptions: {
      output: {
        // Vue i Quasar w osobnym chunku: cache service workera nie traci ich
        // przy zmianie kodu aplikacji (budżet initial JS wg ADR-0005).
        manualChunks: (id) => {
          if (/node_modules[\\/](vue|vue-router|pinia|vue-i18n|quasar)[\\/]/.test(id)) {
            return 'vendor'
          }
          return undefined
        },
      },
    },
  },
})
