import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

/** Alias `@` jak w tsconfig i vite.config - testy importują `@/...`. */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
