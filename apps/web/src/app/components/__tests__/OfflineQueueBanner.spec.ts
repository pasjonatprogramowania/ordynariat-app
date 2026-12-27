import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import pl from '@/locales/pl.json'
import OfflineQueueBanner from '../OfflineQueueBanner.vue'

const sessionState = reactive({ isAuthenticated: false, userId: null as string | null })

vi.mock('@/stores/session', () => ({ useSessionStore: () => sessionState }))

const queueState = reactive({
  entries: [] as { id: string; state: string; kind?: string; ownerId?: string; lastError?: string | null }[],
  storage: 'indexeddb' as string,
  broken: false,
})

const changed = vi.hoisted(() => ({ notify: () => undefined as void }))
const setQueue = async (entries: typeof queueState.entries): Promise<void> => {
  queueState.entries = entries
  changed.notify()
  await flushPromises()
}

const discardMock = vi.hoisted(() => vi.fn())
const flushMock = vi.hoisted(() => vi.fn())

const login = (userId: string): void => {
  sessionState.isAuthenticated = true
  sessionState.userId = userId
}

const textOf = (testId: string): string =>
  document.body.querySelector(`[data-testid="${testId}"]`)?.textContent ?? ''

vi.mock('@/app/queue', () => ({
  isSessionReady: () => true,
  writeQueue: {
    list: () =>
      queueState.broken ? Promise.reject(new Error('Baza zamknięta')) : Promise.resolve(queueState.entries),
    subscribe: (listener: () => void) => {
      changed.notify = listener
      return () => undefined
    },
    storageKind: () => queueState.storage,
    resetBackoff: () => Promise.resolve(),
    flush: flushMock,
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

const mountBanner = (props: { floating?: boolean } = {}) =>
  mount(OfflineQueueBanner, {
    props,
    attachTo: document.body,
    global: { plugins: [Quasar, i18n] },
  })

beforeEach(() => {
  sessionState.isAuthenticated = false
  sessionState.userId = null
  flushMock.mockReset()
  flushMock.mockResolvedValue(undefined)
  queueState.entries = [
    { id: 'a', kind: 'chat.message.send', state: 'queued', ownerId: 'u-a' },
    { id: 'b', kind: 'chat.message.send', state: 'queued', ownerId: 'u-a' },
  ]
  queueState.storage = 'indexeddb'
  queueState.broken = false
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
    login('u-a')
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
    login('u-a')
    queueState.entries = [
      {
        id: 'chat-2',
        ownerId: 'u-a',
        kind: 'chat.message.send',
        state: 'failed',
        lastError: 'Czat jest wyłączony w tej pielgrzymce.',
      },
      {
        id: 'chat-3',
        ownerId: 'u-a',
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
    login('u-a')
    queueState.entries = [
      {
        id: 'chat-4',
        ownerId: 'u-a',
        kind: 'chat.message.send',
        state: 'failed',
        lastError: 'Brak uprawnień do tej operacji.',
      },
    ]
    mountBanner()
    await flushPromises()

    expect(discardMock).not.toHaveBeenCalled()
    // Odrzucony wpis nie „czeka na wysłanie": „Wyślij teraz" by go nie ruszyło (#763).
    expect(document.body.querySelector('[data-testid="offline-queue-banner"]')).toBeNull()
    const alert = document.body.querySelector('[data-testid="offline-queue-failed"]')
    expect(alert).not.toBeNull()
    expect(alert?.textContent).toContain('Brak uprawnień do tej operacji.')
    expect(document.body.querySelector('[data-testid="offline-queue-chat-disabled"]')).toBeNull()
  })

  it('gość z samym registration.submit widzi przycisk wysyłki i może opróżnić kolejkę', async () => {
    sessionState.isAuthenticated = false
    queueState.entries = [{ id: 'reg-1', state: 'queued', kind: 'registration.submit', ownerId: 'anon' }]
    mountBanner()
    await flushPromises()

    expect(document.body.querySelector('[data-testid="offline-queue-send"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="offline-queue-login"]')).toBeNull()
  })
})

describe('OfflineQueueBanner — zmiana konta na tym samym telefonie (#768)', () => {
  it('pokazuje i wysyła tylko wpisy zalogowanej osoby', async () => {
    login('u-b')
    queueState.entries = [
      { id: 'a', kind: 'chat.message.send', state: 'queued', ownerId: 'u-a' },
      { id: 'b', kind: 'chat.message.send', state: 'queued', ownerId: 'u-b' },
      {
        id: 'c',
        kind: 'chat.message.send',
        state: 'failed',
        ownerId: 'u-a',
        lastError: 'Błąd poprzedniej osoby',
      },
    ]
    mountBanner()
    await flushPromises()

    expect(textOf('offline-queue-banner')).toContain('Zapisów czeka na wysłanie: 1')
    expect(document.body.querySelector('[data-testid="offline-queue-failed"]')).toBeNull()

    document.body.querySelector<HTMLElement>('[data-testid="offline-queue-send"]')?.click()
    await flushPromises()
    // Jeden przebieg: drugi skasowałby automatyczne ponowienie po błędzie sieci.
    expect(flushMock).toHaveBeenCalledTimes(1)
  })

  it('zapis na pielgrzymkę sprzed logowania widzi i wysyła zalogowana osoba', async () => {
    login('u-b')
    queueState.entries = [{ id: 'reg-1', kind: 'registration.submit', state: 'queued', ownerId: 'anon' }]
    mountBanner()
    await flushPromises()
    expect(textOf('offline-queue-banner')).toContain('Zapisów czeka na wysłanie: 1')
  })

  it('po przelogowaniu od razu pokazuje wpisy nowej osoby', async () => {
    login('u-b')
    mountBanner()
    await flushPromises()
    expect(document.body.querySelector('[data-testid="offline-queue-banner"]')).toBeNull()

    login('u-a')
    await flushPromises()
    expect(textOf('offline-queue-banner')).toContain('Zapisów czeka na wysłanie: 2')
  })

  it('nieudany odczyt zostawia ostatnią liczbę, ale nie pokazuje jej następnej osobie', async () => {
    login('u-a')
    mountBanner()
    await flushPromises()

    queueState.broken = true
    changed.notify()
    await flushPromises()
    expect(textOf('offline-queue-banner')).toContain('Zapisów czeka na wysłanie: 2')

    login('u-b')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="offline-queue-banner"]')).toBeNull()
  })

  it('gość nie widzi treści błędów cudzych wpisów i nie może ich odrzucić', async () => {
    queueState.entries = [
      {
        id: 'c',
        kind: 'chat.message.send',
        state: 'failed',
        ownerId: 'u-a',
        lastError: 'Błąd poprzedniej osoby',
      },
    ]
    mountBanner()
    await flushPromises()
    expect(textOf('offline-queue-banner')).toContain('Zaloguj się')
    expect(document.body.querySelector('[data-testid="offline-queue-failed"]')).toBeNull()
  })

  it('gość nie usuwa wpisów konta odrzuconych z powodu wyłączonego czatu', async () => {
    queueState.entries = [
      {
        id: 'c',
        kind: 'chat.message.send',
        state: 'failed',
        ownerId: 'u-a',
        lastError: 'Czat jest wyłączony w tej pielgrzymce.',
      },
    ]
    mountBanner()
    await flushPromises()
    expect(discardMock).not.toHaveBeenCalled()

    // Właściciel po zalogowaniu widzi spokojny komunikat, a następna osoba już nie.
    login('u-a')
    await flushPromises()
    expect(discardMock).toHaveBeenCalledWith('c')
    expect(document.body.querySelector('[data-testid="offline-queue-chat-disabled"]')).not.toBeNull()
    login('u-b')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="offline-queue-chat-disabled"]')).toBeNull()
  })

  it('wpis czatu bez znanego konta nie wychodzi z konta zalogowanej osoby', async () => {
    login('u-b')
    queueState.entries = [{ id: 'x', kind: 'chat.message.send', state: 'queued', ownerId: 'anon' }]
    mountBanner()
    await flushPromises()
    expect(document.body.querySelector('[data-testid="offline-queue-banner"]')).toBeNull()
  })

  describe('panel nad czatem (#763)', () => {
    const shown = (id: string): boolean => !!document.body.querySelector(`[data-testid="${id}"]`)
    const close = async (id: string): Promise<void> => {
      document.body
        .querySelector<HTMLElement>(`[data-testid="${id}"] [data-testid="offline-queue-close"]`)
        ?.click()
      await flushPromises()
    }
    const failedEntry = (id: string) => ({
      id,
      ownerId: 'u-a',
      kind: 'chat.message.send',
      state: 'failed',
      lastError: 'Odmowa',
    })

    it('zamyka się przyciskiem, a wpisy zostają w kolejce', async () => {
      login('u-a')
      const wrapper = mountBanner({ floating: true })
      await flushPromises()
      await close('offline-queue-banner')
      expect(shown('offline-queue-banner')).toBe(false)
      expect(discardMock).not.toHaveBeenCalled()
      // Poza czatem nic nie zasłania ekranu, więc informacja wraca.
      await wrapper.setProps({ floating: false })
      expect(shown('offline-queue-banner')).toBe(true)
      expect(shown('offline-queue-close')).toBe(false)
    })

    it('zamknięta informacja o czekaniu wraca dopiero po opróżnieniu kolejki', async () => {
      login('u-a')
      mountBanner({ floating: true })
      await flushPromises()
      await close('offline-queue-banner')
      const [first] = queueState.entries
      await setQueue([first!, { ...first!, id: 'c' }])
      expect(shown('offline-queue-banner')).toBe(false)
      await setQueue([])
      await setQueue([first!])
      expect(shown('offline-queue-banner')).toBe(true)
    })

    it('zamknięcie panelu przez jedną osobę nie ukrywa kolejki następnej', async () => {
      login('u-a')
      mountBanner({ floating: true })
      await flushPromises()
      await close('offline-queue-banner')
      queueState.entries = [{ id: 'z', kind: 'chat.message.send', state: 'queued', ownerId: 'u-b' }]
      login('u-b')
      await flushPromises()
      expect(shown('offline-queue-banner')).toBe(true)
    })

    it('zamknięta odmowa nie wraca, ale następna odmowa znowu pokazuje panel', async () => {
      login('u-a')
      queueState.entries = [failedEntry('x')]
      mountBanner({ floating: true })
      await flushPromises()
      await close('offline-queue-failed')
      expect(shown('offline-queue-failed')).toBe(false)
      await setQueue([failedEntry('x'), failedEntry('y')])
      expect(shown('offline-queue-failed')).toBe(true)
    })
  })
})
