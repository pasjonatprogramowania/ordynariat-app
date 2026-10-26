import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Ten sam base co vite.config - test pilnuje, że aplikacja nie zgubi prefiksu.
  base: '/admin/',
  plugins: [vue()],
  resolve: {
    // Bez tego Vitest łapie build SSR Quasara i nie da się zamontować komponentów.
    alias: [
      { find: /^quasar$/, replacement: 'quasar/dist/quasar.client.js' },
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
    ],
  },
  test: {
    name: 'admin',
    // Komponenty Quasara renderują się w przeglądarce.
    environment: 'happy-dom',
    testTimeout: 10000,
    setupFiles: [fileURLToPath(new URL('../../tests/setup/vitest.setup.ts', import.meta.url))],
  },
})
