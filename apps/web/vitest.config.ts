import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: [
      { find: '@', replacement: fromRoot('./src') },
      // W testach nie ma pluginu PWA - podmieniamy wirtualny moduł na atrapę.
      {
        find: /^virtual:pwa-register$/,
        replacement: fromRoot('./src/pwa/__mocks__/pwaRegister.ts'),
      },
      // Ten sam alias co w @ordynariat/ui: bez niego Vitest łapie build SSR Quasara.
      { find: /^quasar$/, replacement: 'quasar/dist/quasar.client.js' },
    ],
  },
  test: {
    name: 'web',
    environment: 'happy-dom',
    setupFiles: [fromRoot('../../tests/setup/vitest.setup.ts')],
  },
})
