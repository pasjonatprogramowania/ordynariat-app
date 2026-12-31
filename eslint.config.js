import js from '@eslint/js'
import { builtinRules } from 'eslint/use-at-your-own-risk'
import vue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'
import prettier from 'eslint-config-prettier'
import globals from 'globals'

/** Reguła zgłaszająca węzły pasujące do selektora, także w `<template>` plików .vue. */
const forbidSyntax = (selector, message) => ({
  meta: { type: 'problem', schema: [], messages: { repair: message } },
  create(context) {
    const visitor = { [selector]: (node) => context.report({ node, messageId: 'repair' }) }
    const { defineTemplateBodyVisitor } = context.sourceCode.parserServices
    return defineTemplateBodyVisitor ? defineTemplateBodyVisitor(visitor, visitor) : visitor
  },
})

const TIMER_NAME = '/^set(Timeout|Interval)$/'
const TIMER_CALL = `:matches(CallExpression[callee.name=${TIMER_NAME}], CallExpression[callee.object.name=/^(window|globalThis|self)$/][callee.property.name=${TIMER_NAME}])`
const maxLines = builtinRules.get('max-lines')

/**
 * Reguły z instrukcją naprawy w komunikacie. Osobne nazwy (a nie wspólne
 * `no-restricted-syntax`), bo eslint-suppressions.json liczy zaległości na regułę:
 * przy wspólnej nazwie usunięte `as` robiłoby miejsce na nowy porzucony timer.
 */
const ordynariat = {
  rules: {
    'no-type-assertion': forbidSyntax(
      'TSAsExpression:not([typeAnnotation.typeName.name="const"]), TSTypeAssertion',
      'Rzutowanie typu ucisza kompilator zamiast usunąć przyczynę (AGENTS.md § 8.2). ' +
        'Popraw typ źródłowy (sygnatura, generyk, typ w packages/shared/src/types.ts); ' +
        '`unknown` zawęź przez typeof/in/instanceof albo strażnik `x is T`; ' +
        'dane z zewnątrz (JSON.parse, sieć, storage) sprawdź schematem zod z packages/shared. ' +
        'Dozwolone: `as const` i `satisfies`.',
    ),
    'no-discarded-timer': forbidSyntax(
      `:matches(ExpressionStatement, UnaryExpression[operator="void"], ArrowFunctionExpression) > ${TIMER_CALL}`,
      'Uchwyt timera przepada, więc nikt go nie zatrzyma po odmontowaniu widoku ani po stop(). ' +
        'Zapisz go i wyczyść tak jak reszta repo: w komponencie i composable ' +
        '`onBeforeUnmount(() => clearTimeout(timer))` (apps/web/src/views/PrayersView.vue); ' +
        'w klasie lub store `clearTimeout` w stop()/reset() (packages/api-client/src/realtime/sse.ts); ' +
        'przy czekaniu w Promise zapisz uchwyt i wyczyść go w `finally` (apps/web/src/pwa/push.ts). ' +
        'Funkcja oddająca uchwyt wywołującemu ma ciało w klamrach z `return`.',
    ),
    'no-regex-lookbehind': forbidSyntax(
      'Literal[regex.pattern=/\\(\\?<[=!]/]',
      'Safari przed iOS 16.4 nie zna `(?<=…)` ani `(?<!…)` i odrzuca cały plik, więc widok się nie otworzy. ' +
        'Złap poprzedzający znak w grupę i oddaj go przez `$1` ' +
        '(apps/web/src/utils/prayerSections.ts).',
    ),
    'max-lines': {
      ...maxLines,
      meta: {
        ...maxLines.meta,
        messages: {
          exceed:
            'Plik ma {{actual}} linii kodu, limit to {{max}}. Podziel go według odpowiedzialności: ' +
            'stan i efekty do composable useXxx.ts, fragment szablonu do komponentu potomnego, ' +
            'logikę domenową do packages/shared, zapytania do packages/api-client. ' +
            'Nie skracaj pliku usuwaniem komentarzy ani sklejaniem linii.',
        },
      },
    },
  },
}

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/pb_data/**',
      // Artefakty builda Rust/Tauri (generowane przez cargo).
      '**/src-tauri/target/**',
      '**/coverage/**',
      'docs/**',
      // Artefakty narzędzi (generowane lokalnie/CI) - nie są kodem źródłowym.
      'playwright-report/**',
      'test-results/**',
      'blob-report/**',
      '.husky/**',
      '**/.vite-tmp/**',
      // Lokalny stan testów integracyjnych (dane PocketBase, logi) - ignorowany w gicie.
      '.tmp-tests/**',
      // Lokalne worktree innych gałęzi wewnątrz repo.
      '.worktree/**',
      '.worktrees/**',
      '.claude/worktrees/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/recommended'],
  prettier,
  {
    // ESLint 10 dodał tę regułę do zestawu domyślnego (#787). Zostaje wyłączona, żeby
    // podniesienie wersji nie wymagało 120 zmian w działającym kodzie.
    rules: { 'no-useless-assignment': 'off' },
  },
  {
    // Reguły JS dla plików JS/TS - nie ruszamy parsera .vue ustawionego wyżej.
    files: ['**/*.js', '**/*.mjs', '**/*.cjs', '**/*.ts', '**/*.mts'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'no-unused-vars': 'off',
      // R-05: logowanie produkcyjne wyłącznie przez logger z redact.
      'no-console': 'error',
      'no-undef': 'off',
    },
  },
  {
    files: ['**/*.ts', '**/*.mts', '**/*.vue'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-undef': 'off',
    },
  },
  {
    files: ['**/*.vue'],
    languageOptions: {
      // Bloki `<script setup lang="ts">` parsuje parser TypeScript.
      parserOptions: { parser: tseslint.parser },
    },
    rules: {
      'vue/multi-word-component-names': 'off',
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      // R-07: jedyny dopuszczalny wyjątek to RichText.vue (inline disable).
      'vue/no-v-html': 'error',
    },
  },
  {
    // Kod produkcyjny aplikacji i pakietów. Zaległości sprzed wprowadzenia reguł są w
    // eslint-suppressions.json; nowe naruszenia blokują. Po naprawie starego naruszenia:
    // `npm run lint -- --prune-suppressions`.
    files: ['apps/{web,admin}/src/**/*.{ts,vue}', 'packages/*/src/**/*.{ts,vue}'],
    ignores: [
      '**/*.{test,spec}.ts',
      '**/__tests__/**',
      '**/__mocks__/**',
      'packages/api-client/src/testing.ts',
    ],
    plugins: { ordynariat },
    rules: {
      'ordynariat/no-type-assertion': 'error',
      'ordynariat/no-discarded-timer': 'error',
      'ordynariat/no-regex-lookbehind': 'error',
      // Bez pustych linii i komentarzy skryptu: limit ma wymuszać podział kodu, a nie kasowanie JSDoc.
      // Reguła ESLint nie zna komentarzy HTML i CSS w plikach .vue, więc te się liczą.
      'ordynariat/max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    // Logger jest jedynym dozwolonym miejscem użycia console w kodzie produkcyjnym.
    files: ['packages/shared/src/logging/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // Narzędzia CLI w repo - ich wyjściem jest konsola.
    files: [
      'scripts/**/*.mjs',
      'apps/web/scripts/**/*.mjs',
      'apps/api/seed/**/*.mjs',
      'apps/api/content/**/*.mjs',
      'apps/push-worker/**/*.mjs',
      'infra/scripts/**/*.mjs',
      'tests/**/*.mjs',
    ],
    rules: { 'no-console': 'off' },
  },
  {
    // Kod PocketBase JSVM: globalne `migrate`, klasy pól i `app` z runtime.
    files: ['apps/api/migrations/**/*.js', 'apps/api/hooks/**/*.js'],
    languageOptions: {
      globals: {
        migrate: 'readonly',
        app: 'readonly',
        $app: 'readonly',
        $os: 'readonly',
        $security: 'readonly',
        Collection: 'readonly',
        Field: 'readonly',
        TextField: 'readonly',
        NumberField: 'readonly',
        BoolField: 'readonly',
        DateField: 'readonly',
        SelectField: 'readonly',
        MultiSelectField: 'readonly',
        RelationField: 'readonly',
        JSONField: 'readonly',
        FileField: 'readonly',
        EditorField: 'readonly',
        EmailField: 'readonly',
        URLField: 'readonly',
        PasswordField: 'readonly',
        AutodateField: 'readonly',
        onRecordCreate: 'readonly',
        onRecordUpdate: 'readonly',
        onRecordDelete: 'readonly',
        onRecordAfterCreateSuccess: 'readonly',
        onRecordAfterUpdateSuccess: 'readonly',
        onRecordRequestOTPRequest: 'readonly',
        onRecordRequestPasswordReset: 'readonly',
        onRecordRequestVerification: 'readonly',
        onRecordAuthRequest: 'readonly',
        onRecordAuthWithOTPRequest: 'readonly',
        onBootstrap: 'readonly',
        onServe: 'readonly',
        cronAdd: 'readonly',
        __hooks: 'readonly',
        routerAdd: 'readonly',
        routerUse: 'readonly',
        MailerMessage: 'readonly',
        onMailerRecordOTPSend: 'readonly',
        onRecordsListRequest: 'readonly',
        onRecordViewRequest: 'readonly',
        onRecordDeleteRequest: 'readonly',
        require: 'readonly',
        module: 'writable',
        record: 'readonly',
        request: 'readonly',
      },
    },
  },
  {
    // Hooki PocketBase (JSVM/goja, nie Node): console to jedyna obserwowalność,
    // a puste catch celowo nie przerywają żądania (hook nigdy nie blokuje).
    // Zmienne catch nie są sprawdzane — reszta reguł bez zmian.
    files: ['apps/api/hooks/**/*.js'],
    rules: {
      'no-console': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
)
