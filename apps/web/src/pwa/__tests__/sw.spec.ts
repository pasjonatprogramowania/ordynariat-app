/**
 * Testy handlerów service workera (E5, C-03) - czyste funkcje bez Workboxa.
 * Import `sw.ts` w Vitest nie rejestruje tras (gard na `self.registration`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encryptMessage, generateRoomKey } from '@ordynariat/shared'
import {
  handleNotificationClick,
  handlePush,
  NAVIGATION_DENYLIST,
  type NotificationClickEventLike,
  type PushEventLike,
} from '../sw'

const showNotification = vi.fn(async (_title: string, _options?: NotificationOptions) => undefined)
const openWindow = vi.fn(async (_url: string) => null)
const matchAll = vi.fn(
  async (_options?: unknown) => [] as Array<{ url: string; focus: () => Promise<unknown> }>,
)

const installScope = () => {
  ;(globalThis as unknown as Record<string, unknown>).self = {
    registration: { showNotification },
    clients: { openWindow, matchAll },
  }
}

const pushEvent = (text: () => string): PushEventLike => {
  const waited: Array<Promise<unknown>> = []
  return {
    data: { text },
    waitUntil: (promise: Promise<unknown>) => {
      waited.push(promise)
    },
  }
}

const denied = (path: string): boolean => NAVIGATION_DENYLIST.some((pattern) => pattern.test(path))

describe('sw', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    installScope()
  })

  it('SPA fallback nie przejmuje API, panelu admina ani PDF-ów', () => {
    expect(denied('/api/collections/songs/records')).toBe(true)
    expect(denied('/admin/')).toBe(true)
    expect(denied('/admin/pielgrzymki')).toBe(true)
    expect(denied('/documents/NASZA_SLUZBA_12_2025.pdf')).toBe(true)
    expect(denied('/spiewnik/barka')).toBe(false)
  })

  it('poprawny JSON pokazuje powiadomienie z tytułem, treścią i adresem', async () => {
    const event = pushEvent(() =>
      JSON.stringify({ title: 'Msza', body: 'Godzina 7:00', url: '/plan/e1', tag: 'plan-p1' }),
    )

    await handlePush(event)

    expect(showNotification).toHaveBeenCalledTimes(1)
    expect(showNotification).toHaveBeenCalledWith('Msza', {
      body: 'Godzina 7:00',
      tag: 'plan-p1',
      data: { url: '/plan/e1' },
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
    })
  })

  it('NEGATYWNY: uszkodzony ładunek daje powiadomienie zapasowe i nie rzuca', async () => {
    const event = pushEvent(() => 'nie-json')

    await expect(handlePush(event)).resolves.toBeUndefined()

    expect(showNotification).toHaveBeenCalledTimes(1)
    expect(showNotification).toHaveBeenCalledWith('Zmiana planu', {
      body: 'Plan pielgrzymki uległ zmianie.',
      tag: 'plan',
      data: { url: '/plan' },
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
    })
  })

  it('NEGATYWNY: brak danych też daje powiadomienie zapasowe', async () => {
    const waited: Array<Promise<unknown>> = []
    const event: PushEventLike = {
      data: null,
      waitUntil: (promise: Promise<unknown>) => {
        waited.push(promise)
      },
    }

    await expect(handlePush(event)).resolves.toBeUndefined()

    expect(showNotification).toHaveBeenCalledWith('Zmiana planu', expect.anything())
  })

  it('kliknięcie otwiera adres z powiadomienia i zamyka je', async () => {
    const close = vi.fn()
    const waited: Array<Promise<unknown>> = []
    const event: NotificationClickEventLike = {
      notification: { close, data: { url: '/plan/e9' } },
      waitUntil: (promise: Promise<unknown>) => {
        waited.push(promise)
      },
    }

    await handleNotificationClick(event)

    expect(close).toHaveBeenCalledTimes(1)
    expect(openWindow).toHaveBeenCalledTimes(1)
    expect(openWindow).toHaveBeenCalledWith('/plan/e9')
  })

  it('kliknięcie bez adresu otwiera plan', async () => {
    const event: NotificationClickEventLike = {
      notification: { close: vi.fn(), data: null },
      waitUntil: () => undefined,
    }

    await handleNotificationClick(event)

    expect(openWindow).toHaveBeenCalledWith('/plan')
  })

  it('kliknięcie skupia istniejące okno zamiast otwierać nowe', async () => {
    const focus = vi.fn(async () => undefined)
    matchAll.mockResolvedValueOnce([{ url: 'https://app.example.org/plan/e9', focus }])
    const event: NotificationClickEventLike = {
      notification: { close: vi.fn(), data: { url: '/plan/e9' } },
      waitUntil: () => undefined,
    }

    await handleNotificationClick(event)

    expect(focus).toHaveBeenCalledTimes(1)
    expect(openWindow).not.toHaveBeenCalled()
  })

  describe('wzmianka z zaszyfrowanym podglądem (ADR-0063 pkt 4)', () => {
    const ctx = { room: 'r1', version: 2, author: 'u-autor' }
    const payloadWith = async (key: CryptoKey, text: string) => {
      const enc = await encryptMessage(key, text, ctx)
      return JSON.stringify({
        title: 'Wzmianka: Pielgrzymka',
        body: 'Nowa wzmianka w Pielgrzymka',
        url: '/chat/r1',
        tag: 'chat-r1',
        e2ee: { user: 'u-ja', room: 'r1', version: 2, author: 'u-autor', ...enc },
      })
    }

    it('odszyfrowuje podgląd kluczem z urządzenia i skraca go do 80 znaków', async () => {
      const key = await generateRoomKey()
      const text = `@wszyscy zbiórka przy bramie ${'x'.repeat(100)}`
      const getRoomKey = vi.fn(async () => key)
      const json = await payloadWith(key, text)
      await handlePush(
        pushEvent(() => json),
        { getRoomKey },
      )
      expect(getRoomKey).toHaveBeenCalledWith('u-ja', 'r1', 2)
      const [title, opts] = showNotification.mock.calls[0]!
      expect(title).toBe('Wzmianka: Pielgrzymka')
      expect(opts?.body).toBe(text.slice(0, 79) + '…')
    })

    it('NEGATYWNY: brak klucza lub zły szyfrogram daje tekst ogólny, bez wyjątku', async () => {
      const key = await generateRoomKey()
      const json = await payloadWith(key, 'tajne')
      await handlePush(
        pushEvent(() => json),
        { getRoomKey: async () => null },
      )
      expect(showNotification.mock.calls[0]![1]?.body).toBe('Nowa wzmianka w Pielgrzymka')
      vi.clearAllMocks()
      const other = await generateRoomKey()
      await handlePush(
        pushEvent(() => json),
        { getRoomKey: async () => other },
      )
      expect(showNotification.mock.calls[0]![1]?.body).toBe('Nowa wzmianka w Pielgrzymka')
    })
  })
})
