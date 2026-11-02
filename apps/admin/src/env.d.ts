/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Konta demo (demo@admin.pl, kod 12345) - tylko development. */
  readonly VITE_DEMO_ACCOUNTS?: string
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}
