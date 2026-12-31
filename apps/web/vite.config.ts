import { fileURLToPath, URL } from 'node:url'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { quasar, transformAssetUrls } from '@quasar/vite-plugin'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import vueDevTools from 'vite-plugin-vue-devtools'
import { cspPlugin } from '../../scripts/csp.mjs'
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

/**
 * Ostrzeżenie build-time: konta demo nie mogą trafić na produkcję.
 * `VITE_DEMO_ACCOUNTS=true` w buildzie produkcyjnym wypisuje głośny alert.
 */
const demoAccountsGuard = (): Plugin => ({
  name: 'ordynariat-demo-accounts-guard',
  apply: 'build',
  configResolved(config) {
    const env = loadEnv(config.mode, config.envDir, '')
    const demoEnabled = (env.VITE_DEMO_ACCOUNTS ?? '').trim().toLowerCase() === 'true'
    const production =
      config.mode === 'production' || (env.VITE_APP_ENV ?? '').trim().toLowerCase() === 'production'
    if (!demoEnabled || !production) return
    config.logger.warn(
      [
        '',
        '==============================================================',
        '!!! KONTA DEMO SĄ WŁĄCZONE W BUILDZIE PRODUKCYJNYM',
        '!!! (VITE_DEMO_ACCOUNTS=true).',
        '!!! Usuń konta demo przed wdrożeniem: VITE_DEMO_ACCOUNTS,',
        '!!! apps/web/.env.development.local oraz apps/api/hooks/demoLogin.pb.js.',
        '==============================================================',
        '',
      ].join('\n'),
    )
  },
})

export default defineConfig({
  base: '/',
  devtools: { apply: 'serve' },
  // CJS zaleznosc Vue DevTools musi przejsc przez pre-bundling (ADR-0020).
  optimizeDeps: {
    include: ['safe-stable-stringify'],
  },
  worker: {
    format: 'es',
  },
  plugins: [
    cspPlugin(),
    demoAccountsGuard(),
    vue({ template: { transformAssetUrls } }),
    // Jedno miejsce zmiany wyglądu: zmienne SASS Quasara (ADR-0015).
    // Ścieżka MUSI być absolutna - inaczej sass nie znajdzie pliku (import
    // jest dopisywany na górze quasar/src/css/index.sass).
    quasar({ sassVariables: fileURLToPath(new URL('./src/quasar-variables.sass', import.meta.url)) }),
    vueDevTools(),
    VitePWA({
      // Nowy SW instaluje się automatycznie (`autoUpdate`, ADR-0021); rejestracją
      // zajmuje się `src/pwa/registerServiceWorker.ts`.
      registerType: 'autoUpdate',
      // Własne źródło SW (ADR-0012 § 8): strategie cache i handlery push
      // są w `src/pwa/sw.ts`, Workbox nie generuje ich z konfiguracji.
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      filename: 'sw.ts',
      injectRegister: false,
      includeAssets: [
        'icons/icon-96.png',
        'icons/icon-180.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png',
        'icons/badge-96.png',
        'fonts/*.woff2',
      ],
      manifest: manifestOptions,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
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
    // Safari 15: bez tego blok `static {}` w bibliotece odrzuca cały plik (ADR-0165).
    target: ['es2022', 'safari15'],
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
          if (/[\\/](vue|vue-router|pinia|vue-i18n|@intlify|quasar)[\\/]/.test(id)) return 'vendor-vue'
          if (id.includes('leaflet')) return 'vendor-leaflet'
          if (id.includes('svguitar')) return 'vendor-svguitar'
        },
      },
    },
  },
})
