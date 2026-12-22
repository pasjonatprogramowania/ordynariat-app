import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import pl from '@/locales/pl.json'
import OfflineQueueBanner from '../OfflineQueueBanner.vue'

const sessionState = reactive({ isAuthenticated: false })

vi.mock('@/stores/session', () => ({ useSessionStore: () => sessionState }))

const queueState = reactive({
  entries: [] as { id: string; state: string; kind?: string; lastError?: string | null }[],
  storage: 'indexeddb' as string,
})

const discardMock = vi.hoisted(() => vi.fn())

vi.mock('@/app/queue', () => ({
  isSessionReady: () => true,
  writeQueue: {
    list: () => Promise.resolve(queueState.entries),
    subscribe: () => () => undefined,
    storageKind: () => queueState.storage,
    resetBackoff: () => Promise.resolve(),
    flush: () => Promise.resolve(),
    retry: () => Promise.resolve(),
    discard: discardMock,
  },
}))

const groupState = reactive({ disabled: [] as string[] })
vi.mock('@/stores/groupFeatures', () => ({ useGroupFeaturesStore: () => groupState }))

vi.mock('@/app/networkEvents', () => ({ subscribeNetworkStatus: () => () => undefined }))

vi.mock('@ordynariat/api-client', () => ({ isCacheStorageFailed: () => false }))

const pushMock = vi.fn()

vi.mock('vue-router', () => ({ useRouter: () => ({ push: pushMock }) }))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const mountBanner = () =>
  mount(OfflineQueueBanner, {
    attachTo: document.body,
    global: { plugins: [Quasar, i18n] },
  })

beforeEach(() => {
  sessionState.isAuthenticated = false
  queueState.entries = [
    { id: 'a', kind: 'chat.message.send', state: 'queued' },
    { id: 'b', kind: 'chat.message.send', state: 'queued' },
  ]
  queueState.storage = 'indexeddb'
  groupState.disabled = []
  discardMock.mockReset()
  discardMock.mockImplementation(async (id: string) => {
    queueState.entries = queueState.entries.filter((entry) => entry.id !== id)
  })
  pushMock.mockClear()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('OfflineQueueBanner — gość', () => {
  it('mówi jednym zdaniem o zalogowaniu i pokazuje przycisk logowania', async () => {
    sessionState.isAuthenticated = false
    mountBanner()
    await flushPromises()

    const banner = document.body.querySelector('[data-testid="offline-queue-banner"]')
    expect(banner).not.toBeNull()
    const text = banner?.textContent ?? ''
    // Jedno zdanie: komunikat o zalogowaniu, bez dwukropka z licznikiem jako osobne zdanie.
    expect(text).toContain('Zaloguj się, aby wysłać oczekujące zapisy')
    expect(text.match(/\./g)?.length ?? 0).toBeLessThanOrEqual(1)
    expect(document.body.querySelector('[data-testid="offline-queue-login"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="offline-queue-send"]')).toBeNull()
  })

  it('zalogowany widzi licznik i przycisk wysyłki, bez komunikatu o logowaniu', async () => {
    sessionState.isAuthenticated = true
    mountBanner()
    await flushPromises()

    const text = document.body.querySelector('[data-testid="offline-queue-banner"]')?.textContent ?? ''
    expect(text).toContain('Zapisów czeka na wysłanie')
    expect(text).not.toContain('Zaloguj się, aby wysłać')
    expect(document.body.querySelector('[data-testid="offline-queue-send"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="offline-queue-login"]')).toBeNull()
  })

  it('bez oczekujących wpisów nie pokazuje bannera kolejki', async () => {
    queueState.entries = []
    mountBanner()
    await flushPromises()

    expect(document.body.querySelector('[data-testid="offline-queue-banner"]')).toBeNull()
  })

  it('wyłączenie czatu nie usuwa niewysłanych wpisów czatu z kolejki (ADR-0117)', async () => {
    queueState.entries = [
      { id: 'chat-1', kind: 'chat.message.send', state: 'queued' },
      { id: 'reg-1', kind: 'registration.submit', state: 'queued' },
    ]
    mountBanner()
    await flushPromises()

    groupState.disabled = ['chat']
    await flushPromises()

    expect(discardMock).not.toHaveBeenCalled()
    expect(queueState.entries.map((entry) => entry.id)).toEqual(['chat-1', 'reg-1'])
    expect(document.body.querySelector('[data-testid="offline-queue-chat-disabled"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="offline-queue-banner"]')).not.toBeNull()
  })

  it('usuwa tylko wpisy odrzucone przez serwer z powodem wyłączonego czatu - z jednym spokojnym komunikatem', async () => {
    queueState.entries = [
      {
        id: 'chat-2',
        kind: 'chat.message.send',
        state: 'failed',
        lastError: 'Czat jest wyłączony w tej pielgrzymce.',
      },
      {
        id: 'chat-3',
        kind: 'chat.poll.vote',
        state: 'failed',
        lastError: 'Ta funkcja jest wyłączona dla Twojej grupy.',
      },
    ]
    mountBanner()
    await flushPromises()

    expect(discardMock).toHaveBeenCalledWith('chat-2')
    expect(discardMock).toHaveBeenCalledWith('chat-3')
    expect(queueState.entries).toEqual([])
    expect(document.body.querySelector('[data-testid="offline-queue-chat-disabled"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="offline-queue-failed"]')).toBeNull()
  })

  it('wpis nieudany z innego powodu zostaje czerwonym błędem wysyłki', async () => {
    queueState.entries = [
      {
        id: 'chat-4',
        kind: 'chat.message.send',
        state: 'failed',
        lastError: 'Brak uprawnień do tej operacji.',
      },
    ]
    mountBanner()
    await flushPromises()

    expect(discardMock).not.toHaveBeenCalled()
    const alert = document.body.querySelector('[data-testid="offline-queue-failed"]')
    expect(alert).not.toBeNull()
    expect(alert?.textContent).toContain('Brak uprawnień do tej operacji.')
    expect(document.body.querySelector('[data-testid="offline-queue-chat-disabled"]')).toBeNull()
  })

  it('gość z samym registration.submit widzi przycisk wysyłki i może opróżnić kolejkę', async () => {
    sessionState.isAuthenticated = false
    queueState.entries = [
      { id: 'reg-1', state: 'queued', kind: 'registration.submit' } as {
        id: string
        state: string
        kind?: string
      },
    ]
    mountBanner()
    await flushPromises()

    expect(document.body.querySelector('[data-testid="offline-queue-send"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="offline-queue-login"]')).toBeNull()
  })
})
