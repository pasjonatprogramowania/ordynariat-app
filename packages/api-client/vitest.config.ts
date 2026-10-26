import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'api-client',
    // Cache trzyma dane w localStorage - potrzebujemy środowiska przeglądarkowego.
    environment: 'happy-dom',
    setupFiles: [fileURLToPath(new URL('../../tests/setup/vitest.setup.ts', import.meta.url))],
  },
})
