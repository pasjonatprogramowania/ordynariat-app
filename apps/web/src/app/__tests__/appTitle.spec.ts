/**
 * Sprawdza, czy nagłówek App.vue ustawia tytuł „Czat” na trasach chat i chat-room
 * zamiast domyślnej nazwy aplikacji.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { h, reactive, ref } from 'vue'
import pl from '@/locales/pl.json'
import App from '@/App.vue'

const routeState = reactive<{ name: string | undefined }>({ name: 'chat' })

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  RouterView: () => h('div'),
}))

vi.mock('@/app/composables/useUpdatePrompt', () => ({
  useUpdatePrompt: () => ({
    offlineReady: ref(false),
    dismissOfflineReady: vi.fn(),
  }),
}))

vi.mock('@/app/backButton', () => ({
  closeTopQuasarOverlay: () => false,
  installCordovaBackButton: () => () => undefined,
}))

vi.mock('@/app/notifyLater', () => ({ notifyLater: vi.fn() }))

// Test sprawdza tylko tytuł; warstwa danych wymaga Pinii i sieci, więc ją odcinamy.
vi.mock('@/app/appData', () => ({ initAppData: () => () => undefined }))

vi.mock('@/app/components/NetworkStatusBar.vue', () => ({
  default: () => h('div'),
}))

vi.mock('@ordynariat/ui/AppShell.vue', () => ({
  default: (props: { title: string }) => h('div', { 'data-testid': 'shell-title' }, props.title),
}))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

beforeEach(() => {
  routeState.name = 'chat'
})

describe('App.vue: tytuł strony czatu', () => {
  it('wyświetla „Czat” dla tras chat i chat-room', async () => {
    const wrapper = mount(App, {
      global: {
        plugins: [i18n],
        stubs: { RouterView: true, QBtn: true, QSeparator: true },
      },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="shell-title"]').text()).toBe('Czat')

    routeState.name = 'chat-room'
    await flushPromises()
    expect(wrapper.get('[data-testid="shell-title"]').text()).toBe('Czat')
  })
})

describe('App.vue: tytuł strony mszy na żywo', () => {
  it('pokazuje tytuł strony /msza w górnym pasku zamiast nazwy aplikacji', async () => {
    routeState.name = 'msza'
    const wrapper = mount(App, {
      global: {
        plugins: [i18n],
        stubs: { RouterView: true, QBtn: true, QSeparator: true },
      },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="shell-title"]').text()).toBe('Tłumaczenie mszy na żywo')
  })
})
