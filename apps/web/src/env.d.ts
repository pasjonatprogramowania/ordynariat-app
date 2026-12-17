/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Klucz publiczny VAPID (E5, C-03) - brak klucza wyłącza push, nie wysypuje buildu. */
interface ImportMetaEnv {
  readonly VITE_VAPID_PUBLIC_KEY?: string
  /** Konta demo (demo@user.pl / demo@admin.pl, kod 12345) - tylko development. */
  readonly VITE_DEMO_ACCOUNTS?: string
  /**
   * Publiczny origin feedu iCal (np. `https://pielgrzymka.example.org`).
   * W APK strona działa na `http://localhost`, więc bez tej zmiennej feed
   * użyje `VITE_PB_URL`; serwerowy `localhost` nie trafi na urządzenie.
   */
  readonly VITE_PUBLIC_FEED_ORIGIN?: string
  /** Publiczny origin aplikacji (HTTPS) do linków udostępnianych i plików poza APK. */
  readonly VITE_PUBLIC_APP_URL?: string
  /**
   * Zewnętrzne lustro plików modeli, np. Cloudflare R2 z custom domain (ADR-0098).
   * Puste = dotychczasowe lustro `/models` na serwerze aplikacji (ADR-0082).
   */
  readonly VITE_MODEL_MIRROR_URL?: string
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

/**
 * Quasar nie publikuje typów dla podścieżka `icon-set/*` - deklarujemy ręcznie,
 * żeby `import iconSet from 'quasar/icon-set/mdi-v7'` był typowany.
 */
declare module 'quasar/icon-set/mdi-v7' {
  import type { QuasarIconSet } from 'quasar'
  const iconSet: QuasarIconSet
  export default iconSet
}

/** Zestaw SVG (P-08) - Quasar nie publikuje dla niego typów. */
declare module 'quasar/icon-set/svg-mdi-v7' {
  import type { QuasarIconSet } from 'quasar'
  const iconSet: QuasarIconSet
  export default iconSet
}

/** Skrypty Node używane w testach budżetów (P-08/P-10). */
declare module '*/scripts/check-bundle-size.mjs' {
  export const INITIAL_JS_LIMIT_BYTES: number
  export function computeInitialJs(distDir?: string): {
    files: Array<{ file: string; bytes: number }>
    totalBytes: number
  }
  export function computeStartJs(distDir?: string): {
    files: Array<{ file: string; bytes: number }>
    totalBytes: number
  }
}

declare module '*/tests/lighthouse/report.mjs' {
  export const LCP_REGRESSION_LIMIT: number
  export const TBT_BUDGET_MS: number
  export const BASELINE_MAX_AGE_DAYS: number
  export function isBaselineFresh(baseline: { measuredAt: string }, now?: Date): boolean
  export function metricsFromLighthouse(report: unknown): {
    lcpMs: number
    cls: number
    tbtMs: number
  }
  export function compareReports(
    current: { lcpMs: number; cls: number; tbtMs: number; startJsKb: number },
    baseline: { lcpMs: number; cls: number; tbtMs: number; startJsKb: number },
  ): {
    rows: Array<{ name: string; current: number; baseline: number; change: string }>
    lcpRegressed: boolean
  }
  export function findLatestReport(dir?: string): string | null
}
