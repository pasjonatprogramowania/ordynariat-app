import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    // Ten sam alias, którego używa @quasar/vite-plugin w trybie deweloperskim:
    // bez niego Vitest łapie build SSR Quasara i nie da się zamontować komponentów.
    alias: [{ find: /^quasar$/, replacement: 'quasar/dist/quasar.client.js' }],
  },
  test: {
    // Komponenty Quasara renderują się w przeglądarce.
    environment: 'happy-dom',
    setupFiles: [fileURLToPath(new URL('../../tests/setup/vitest.setup.ts', import.meta.url))],
    environmentOptions: {
      happyDOM: {
        settings: {
          // DOMPurify parsuje ładunki XSS w testach; nie ładujemy iframe'ów z sieci.
          disableIframePageLoading: true,
        },
      },
    },
  },
})
