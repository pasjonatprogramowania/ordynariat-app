import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: [
      // Ten sam alias, którego używa @quasar/vite-plugin: bez niego Vitest
      // ładuje build SSR Quasara i nie da się zamontować komponentów.
      { find: /^quasar$/, replacement: 'quasar/dist/quasar.client.js' },
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
    ],
  },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.spec.ts'],
  },
})
