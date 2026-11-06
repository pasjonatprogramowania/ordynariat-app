import { fileURLToPath, URL } from 'node:url'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { quasar, transformAssetUrls } from '@quasar/vite-plugin'
import vueDevTools from 'vite-plugin-vue-devtools'
import { defineConfig } from 'vite'
import { cspPlugin } from '../../scripts/csp.mjs'

// Windows: ten sam fix co w apps/web — esbuild nie może pisać tempów pod %TEMP %.
if (process.platform === 'win32') {
  const local = join(fileURLToPath(new URL('.', import.meta.url)), '.vite-tmp')
  try {
    mkdirSync(local, { recursive: true })
    process.env.TMP = local
    process.env.TEMP = local
  } catch {
    const fb = mkdtempSync(join(tmpdir(), 'ordynariat-admin-'))
    process.env.TMP = fb
    process.env.TEMP = fb
  }
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? '/admin/',
  devtools: { apply: 'serve' },
  plugins: [
    cspPlugin(),
    vue({ template: { transformAssetUrls } }),
    // Jedno miejsce zmiany wyglądu: zmienne SASS Quasara (ADR-0015).
    quasar({ sassVariables: fileURLToPath(new URL('./src/quasar-variables.sass', import.meta.url)) }),
    vueDevTools(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5174,
  },
  build: {
    rollupOptions: {
      output: {
        // Vue i Quasar w osobnym chunku: cache nie traci ich przy zmianie kodu aplikacji.
        // Forma funkcji - wspierana i przez rollup, i przez rolldown (Vite 8).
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
