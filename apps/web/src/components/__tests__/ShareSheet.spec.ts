import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QDialog, QIcon, QInput, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ShareSheet from '../ShareSheet.vue'

const notifyCreateMock = vi.hoisted(() => vi.fn())

// Toast kopiowania idzie przez `Notify.create` (useClipboard, ADR-0066).
vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: notifyCreateMock } }
})

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      common: { close: 'Zamknij' },
      share: {
        title: 'Udostępnij',
        link: 'Link',
        copy: 'Kopiuj link',
        copied: 'Skopiowano link',
        native: 'Udostępnij...',
        unavailable: 'Link działa tylko w aplikacji.',
        copyFailed: 'Nie udało się skopiować. Zaznacz link ręcznie.',
        failed: 'Nie udało się udostępnić.',
      },
    },
  },
})

const mountSheet = (url: string) =>
  mount(ShareSheet, {
    props: { modelValue: true, title: 'Barka', url },
    attachTo: document.body,
    global: {
      plugins: [Quasar, i18n],
      components: { QDialog, QCard, QInput, QBtn, QIcon, QBanner },
    },
  })

const setClipboard = (writeText: ((text: string) => Promise<void>) | undefined): void => {
  Object.defineProperty(navigator, 'clipboard', {
    value: writeText ? { writeText } : undefined,
    configurable: true,
  })
}

beforeEach(() => {
  notifyCreateMock.mockReset()
  setClipboard(undefined)
  Object.defineProperty(document, 'execCommand', { value: undefined, configurable: true })
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('ShareSheet', () => {
  it('bez publicznego linku pokazuje komunikat i nie renderuje akcji', async () => {
    mountSheet('')
    await flushPromises()

    expect(document.body.querySelector('[data-testid="share-unavailable"]')?.textContent).toContain(
      'tylko w aplikacji',
    )
    expect(document.body.querySelector('[data-testid="share-copy"]')).toBeNull()
  })

  it('skopiowanie linku potwierdza sukces', async () => {
    const writeText = vi.fn(async () => undefined)
    setClipboard(writeText)
    mountSheet('https://example.org/spiewnik/barka')
    await flushPromises()

    ;(document.body.querySelector('[data-testid="share-copy"]') as HTMLElement).click()
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('https://example.org/spiewnik/barka')
    expect(notifyCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'positive', message: 'Skopiowano link' }),
    )
  })

  it('odmowa schowka pokazuje instrukcję ręcznego skopiowania, bez fałszywego sukcesu', async () => {
    setClipboard(async () => {
      throw new Error('denied')
    })
    mountSheet('https://example.org/spiewnik/barka')
    await flushPromises()

    ;(document.body.querySelector('[data-testid="share-copy"]') as HTMLElement).click()
    await flushPromises()

    expect(notifyCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'warning', message: expect.stringContaining('ręcznie') }),
    )
    expect(notifyCreateMock).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
  })
})
