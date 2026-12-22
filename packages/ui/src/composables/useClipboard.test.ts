// ADR-0068: jedno kopiowanie w aplikacji - każdy wynik ma toast na górze ekranu.
import type { App } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const notify = vi.hoisted(() => ({ create: vi.fn(), install: vi.fn() }))
const vueState = vi.hoisted((): { app?: unknown } => ({}))

vi.mock('quasar', () => ({ Notify: notify }))
vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getCurrentInstance: () => (vueState.app ? { appContext: { app: vueState.app } } : null),
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => `t:${key}` }) }))
vi.mock('../utils/clipboard.js', () => ({ copyText: vi.fn() }))

import { copyText } from '../utils/clipboard.js'
import { useClipboard } from './useClipboard.js'

/** Aplikacja Vue: web nie ma jeszcze `$q.notify` (Notify leniwy), admin już ma (plugin globalny). */
const fakeApp = (hasNotify: boolean) => ({
  config: { globalProperties: { $q: hasNotify ? { notify: vi.fn() } : {} } },
})

describe('useClipboard', () => {
  beforeEach(() => {
    notify.create.mockReset()
    notify.install.mockReset()
    vueState.app = undefined
    vi.mocked(copyText).mockReset()
  })

  it('sukces: pozytywny toast na górze z podanym tekstem', async () => {
    vi.mocked(copyText).mockResolvedValue(true)
    const { copy } = useClipboard()
    await expect(copy('https://drive.google.com/x', { successMessage: 'Skopiowano link' })).resolves.toBe(
      true,
    )
    expect(copyText).toHaveBeenCalledWith('https://drive.google.com/x')
    expect(notify.create).toHaveBeenCalledWith({
      type: 'positive',
      message: 'Skopiowano link',
      position: 'top',
    })
  })

  it('sukces bez własnego tekstu: domyślny komunikat common.copied', async () => {
    vi.mocked(copyText).mockResolvedValue(true)
    await useClipboard().copy('treść')
    expect(notify.create).toHaveBeenCalledWith({
      type: 'positive',
      message: 't:common.copied',
      position: 'top',
    })
  })

  it('błąd: ostrzeżenie na górze mówi, co zrobić ręcznie, i zwraca false (bez kłamstwa o sukcesie)', async () => {
    vi.mocked(copyText).mockResolvedValue(false)
    await expect(useClipboard().copy('treść', { successMessage: 'nie powinno się pokazać' })).resolves.toBe(
      false,
    )
    expect(notify.create).toHaveBeenCalledWith({
      type: 'warning',
      message: 't:common.copyFailed',
      position: 'top',
    })
    expect(notify.create).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
  })

  it('błąd z własnym tekstem: toast używa failureMessage zamiast domyślnego', async () => {
    vi.mocked(copyText).mockResolvedValue(false)
    await useClipboard().copy('treść', { failureMessage: 'Zaznacz adres i skopiuj go ręcznie.' })
    expect(notify.create).toHaveBeenCalledWith({
      type: 'warning',
      message: 'Zaznacz adres i skopiuj go ręcznie.',
      position: 'top',
    })
  })

  it('web (Notify leniwy): instaluje plugin na aplikacji PRZED pierwszym toastem', async () => {
    const app = fakeApp(false) as unknown as App
    vueState.app = app
    vi.mocked(copyText).mockResolvedValue(true)
    await useClipboard().copy('treść', { successMessage: 'Skopiowano' })
    expect(notify.install).toHaveBeenCalledTimes(1)
    expect(notify.install).toHaveBeenCalledWith({ $q: app.config.globalProperties.$q, parentApp: app })
    expect(notify.install.mock.invocationCallOrder[0]).toBeLessThan(
      notify.create.mock.invocationCallOrder[0] ?? 0,
    )
    expect(notify.create).toHaveBeenCalledWith({ type: 'positive', message: 'Skopiowano', position: 'top' })
  })

  it('admin (Notify globalny): toast przez $q.notify aplikacji, bez Notify z dynamicznego importu', async () => {
    // Dynamiczny `import('quasar')` daje w buildzie admina inną instancję modułu niż
    // zainstalowany plugin, a `create` istnieje tylko na zainstalowanej (#663).
    const app = fakeApp(true)
    vueState.app = app as unknown as App
    vi.mocked(copyText).mockResolvedValue(true)
    await useClipboard().copy('treść')
    expect(app.config.globalProperties.$q.notify).toHaveBeenCalledWith({
      type: 'positive',
      message: 't:common.copied',
      position: 'top',
    })
    expect(notify.install).not.toHaveBeenCalled()
    expect(notify.create).not.toHaveBeenCalled()
  })

  it('brak tłumaczenia klucza: polski tekst zapasowy zamiast surowego klucza', async () => {
    vi.resetModules()
    vi.doMock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
    const fresh = await import('./useClipboard.js')
    vueState.app = null
    vi.mocked(copyText).mockResolvedValue(true)
    await fresh.useClipboard().copy('treść')
    expect(notify.create).toHaveBeenCalledWith({ type: 'positive', message: 'Skopiowano', position: 'top' })
    vi.doUnmock('vue-i18n')
  })
})
