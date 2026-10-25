/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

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
