/**
 * Testy handlerów service workera (E5, C-03) - czyste funkcje bez Workboxa.
 * Import `sw.ts` w Vitest nie rejestruje tras (gard na `self.registration`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  handleNotificationClick,
  handlePush,
  NAVIGATION_DENYLIST,
  type NotificationClickEventLike,
  type PushEventLike,
} from '../sw'

const showNotification = vi.fn(async (_title: string, _options?: NotificationOptions) => undefined)
const openWindow = vi.fn(async (_url: string) => null)

const installScope = () => {
  ;(globalThis as unknown as Record<string, unknown>).self = {
    registration: { showNotification },
    clients: { openWindow },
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
})
