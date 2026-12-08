/**
 * Jedno kopiowanie w aplikacji (ADR-0066): `copy` zapisuje do schowka i pokazuje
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

const installedApps = new WeakSet<App>()

const notify = async (options: QNotifyCreateOptions, app: App | null): Promise<void> => {
  const { Notify } = await import('quasar')
  const $q: unknown = app?.config.globalProperties.$q
  // Sprawdzenie i oznaczenie w jednym synchronicznym kroku po `await` - dwa
  // równoległe kliknięcia nie zainstalują pluginu dwa razy.
  if (
    app &&
    $q &&
    !installedApps.has(app) &&
    typeof Reflect.get(Object($q), 'notify') !== 'function' &&
    isQuasarInstallable(Notify)
  ) {
    installedApps.add(app)
    Notify.install({ $q, parentApp: app })
  }
  Notify.create(options)
}

const FALLBACK: Record<string, string> = {
  'common.copied': 'Skopiowano',
  'common.copyFailed': 'Nie udało się skopiować. Zaznacz tekst i skopiuj go ręcznie.',
}

/** `useI18n` bywa niedostępne (komponent bez pluginu) - wtedy polski tekst zapasowy. */
const useSafeText = (): ((key: string) => string) => {
  try {
    const { t } = useI18n()
    return (key) => {
      const text = t(key)
      return text === key ? (FALLBACK[key] ?? key) : text
    }
  } catch {
    return (key) => FALLBACK[key] ?? key
  }
}

export const useClipboard = () => {
  const t = useSafeText()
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
