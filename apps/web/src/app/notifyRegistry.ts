/** Referencja do aplikacji Vue dla leniwego pluginu Notify (issue #168). */
import type { App } from 'vue'

let quasarApp: App | null = null

export const setNotifyApp = (app: App): void => {
  quasarApp = app
}

export const getNotifyApp = (): App | null => quasarApp
