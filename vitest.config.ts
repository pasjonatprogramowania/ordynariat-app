/**
 * Root runner Vitest 5 (T-01, T-15): jeden `npm run test` dla całego repo.
 *
 * Projekty (filtrowanie: `vitest run --project <nazwa>`):
 * - web, admin, api-client — własne pliki konfiguracyjne pakietów.
 * - shared — projekt inline (packages/shared nie ma własnego pliku
 *   konfiguracyjnego): środowisko node, BEZ setupu DOM.
 * - unit — projekt inline: testy narzędziowe repo (setup, factories);
 *   środowisko node, BEZ coverage (include obejmuje tylko `tests/**`).
 *
 * Składnia `test.projects` zweryfikowana w node_modules/vitest 5.0.5:
 * wpisy to ścieżki katalogów z plikiem vitest.config.ts albo obiekty
 * z pełną konfiguracją inline (`{ root, test: { name, ... } }`).
 * Progi coverage jako globy (`thresholds: { '<glob>': {...} }`) — Vitest 5
 * traktuje klucze spoza lines/functions/statements/branches/global
 * jako wzorce plików (BaseCoverageProvider.resolveThresholds).
 */
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    testTimeout: 10000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      reportsDirectory: 'coverage',
      include: [
        'apps/web/src/**/*.{ts,vue}',
        'apps/admin/src/**/*.{ts,vue}',
        'packages/shared/src/**/*.ts',
        'packages/api-client/src/**/*.ts',
      ],
      exclude: ['**/*.test.*', '**/*.spec.*', '**/__tests__/**', '**/__mocks__/**', '**/node_modules/**'],
      // Próg T-15 dotyczy wyłącznie packages/shared (ADR-0006 pkt 6).
      // Web/admin/api-client: sam raport, bez progów.
      thresholds: {
        'packages/shared/src/**': {
          lines: 70,
          functions: 70,
          statements: 70,
          branches: 60,
        },
      },
    },
    projects: [
      './apps/web',
      './apps/admin',
      './packages/api-client',
      './packages/ui',
      // Projekt shared BEZ własnego root: wzorce coverage.include w root
      // są dopasowywane względem katalogu projektu, więc osobny root
      // (./packages/shared) wykluczałby pliki shared z raportu.
      {
        test: {
          name: 'shared',
          environment: 'node',
          include: ['packages/shared/src/**/*.spec.ts', 'packages/shared/src/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: [
            'tests/setup/__tests__/**/*.spec.ts',
            'tests/unit/**/*.spec.ts',
            'tests/factories/__tests__/**/*.spec.ts',
            // Test bramki pokrycia też działa w node i nie tyka sieci.
            'scripts/__tests__/**/*.spec.ts',
          ],
          exclude: ['**/legacy/**', '**/node_modules/**'],
        },
      },
    ],
  },
})
