/**
 * Leniwe powiadomienia Quasara (issue #168).
 *
 * Plugin Notify ciągnie QBtn/QIcon i inne komponenty UI, których nie potrzebuje
 * pierwszy render. Instalujemy go dopiero przy pierwszym powiadomieniu.
 */
import type { App } from 'vue'
import { Notify, type QNotifyCreateOptions } from 'quasar'
import { getNotifyApp } from './notifyRegistry'

interface QuasarInstallable {
  install(options: { $q: unknown; parentApp: App }): void
}

const isQuasarInstallable = (value: unknown): value is QuasarInstallable =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'install') === 'function'

let installed = false

const ensureInstalled = (): boolean => {
  if (installed) return true
  const app = getNotifyApp()
  if (!app || !isQuasarInstallable(Notify)) return false
  Notify.install({ $q: app.config.globalProperties.$q, parentApp: app })
  installed = true
  return true
}

/** Pokazuje powiadomienie; pierwsze wywołanie instaluje plugin. */
export const notify = (options: QNotifyCreateOptions | string): void => {
  if (ensureInstalled()) Notify.create(options)
}
