import js from '@eslint/js'
import vue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'
import prettier from 'eslint-config-prettier'
import globals from 'globals'

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/dist-mobile/**',
      '**/node_modules/**',
      '**/pb_data/**',
      // Artefakty builda Rust/Tauri (generowane przez cargo).
      '**/src-tauri/target/**',
      // Cordova: www i platformy są generowane przez build/CLI (ADR-0032).
      'src-cordova/www/**',
      'src-cordova/platforms/**',
      'src-cordova/plugins/**',
      '**/coverage/**',
      'legacy/**',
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
    // ESLint 10 dodał te reguły do zestawu domyślnego (#787). Bieżący zestaw zostaje, żeby
    // podniesienie wersji nie wymagało 120 zmian w działającym kodzie.
    rules: {
      'no-useless-assignment': 'off',
      'preserve-caught-error': 'off',
    },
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
