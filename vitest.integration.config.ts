/**
 * Osobna konfiguracja testów integracyjnych (T-02, ADR-0006 poziom 2).
 *
 * Domyślny `npm run test` NIE wymaga Dockera ani sieci — ten plik uruchamia
 * wyłącznie testy `*.integration.spec.ts` przeciwko PocketBase w kontenerze.
 * Testy współdzielą jedną bazę, więc pliki idą sekwencyjnie (fileParallelism: false).
 */
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/integration/**/*.integration.spec.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    fileParallelism: false,
    // Tymczasowo: harness z T-02 jeszcze nie dostarczył plików
    // *.integration.spec.ts — bez tego brak plików = błąd wykonania.
    passWithNoTests: true,
  },
})
