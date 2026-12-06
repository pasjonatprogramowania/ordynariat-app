/**
 * Jedno kopiowanie w aplikacji (ADR-0065): `copy` zapisuje do schowka i pokazuje
 * toast na górze ekranu - sukces (`successMessage` albo `common.copied`) lub błąd
 * (`common.copyFailed`, który mówi, co zrobić ręcznie). Wołający nie dodaje własnych
 * powiadomień, więc żadne miejsce nie kłamie o sukcesie ani nie milczy o błędzie.
 */
import type { QNotifyCreateOptions } from 'quasar'
import { getCurrentInstance, type App } from 'vue'
import { useI18n } from 'vue-i18n'
import { copyText } from '../utils/clipboard.js'

export interface CopyOptions {
  /** Tekst toastu po sukcesie; domyślnie `common.copied`. */
  successMessage?: string
  /** Tekst toastu po błędzie; domyślnie `common.copyFailed`. */
  failureMessage?: string
}

/**
 * `quasar` ładujemy dynamicznie, jak `notifyLater` w web (issue #168): kopiowanie
 * nie dokłada Notify do początkowego chunku. Web nie rejestruje pluginu Notify
 * globalnie, więc pierwszy toast instaluje go na bieżącej aplikacji (jak
 * `apps/web/src/app/notify.ts`); admin ma już `$q.notify` i nie instaluje ponownie.
 */
interface QuasarInstallable {
  install(options: { $q: unknown; parentApp: App }): void
}

const isQuasarInstallable = (value: unknown): value is QuasarInstallable =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'install') === 'function'

let installed = false

const notify = async (options: QNotifyCreateOptions, app: App | null): Promise<void> => {
  const { Notify } = await import('quasar')
  if (!installed && app && !app.config.globalProperties.$q?.notify && isQuasarInstallable(Notify)) {
    Notify.install({ $q: app.config.globalProperties.$q, parentApp: app })
    installed = true
  }
  Notify.create(options)
}

export const useClipboard = () => {
  const { t } = useI18n()
  // Aplikacja z kontekstu setupu: zdarzenia kliknięcia nie mają instancji Vue.
  const app = getCurrentInstance()?.appContext.app ?? null

  /** Zwraca `true`, gdy tekst trafił do schowka. */
  const copy = async (text: string, options: CopyOptions = {}): Promise<boolean> => {
    const ok = await copyText(text)
    await notify(
      {
        type: ok ? 'positive' : 'warning',
        message: ok
          ? (options.successMessage ?? t('common.copied'))
          : (options.failureMessage ?? t('common.copyFailed')),
        position: 'top',
      },
      app,
    )
    return ok
  }

  return { copy }
}
