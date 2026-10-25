import { defineConfig } from 'vitest/config'

// Testy skryptów dokumentacyjnych (Z-19). Uruchamiane z katalogu głównego:
// npm run test:unit
export default defineConfig({
  test: {
    include: ['tests/unit/**/*.spec.ts'],
    environment: 'node',
  },
})
