import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Cache trzyma dane w localStorage - potrzebujemy środowiska przeglądarkowego.
    environment: 'happy-dom',
  },
})
