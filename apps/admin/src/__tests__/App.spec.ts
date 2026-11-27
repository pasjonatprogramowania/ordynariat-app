import { mount } from '@vue/test-utils'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createI18n } from 'vue-i18n'
import App from '../App.vue'

const {
  logoutSession,
  clearContext,
  loadContext,
  stopRealtimeChat,
  resetChatState,
  installBackButton,
  pushRouter,
} = vi.hoisted(() => ({
  logoutSession: vi.fn(),
  clearContext: vi.fn(),
  loadContext: vi.fn().mockResolvedValue(undefined),
  stopRealtimeChat: vi.fn(),
  resetChatState: vi.fn(),
  installBackButton: vi.fn(() => vi.fn()),
  pushRouter: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ name: 'admin-plan', meta: { titleKey: 'nav.plan' } }),
  useRouter: () => ({
    push: pushRouter,
    replace: pushRouter,
    back: vi.fn(),
    options: { history: { state: { back: null } } },
  }),
}))

vi.mock('@ordynariat/shared/cordova/backButton', () => ({
  installCordovaBackButton: installBackButton,
  closeTopQuasarOverlay: () => false,
  exitCordovaApp: vi.fn(),
}))

vi.mock('@/composables/useRefreshOnResume', () => ({
  useRefreshOnResume: vi.fn(),
}))

vi.mock('@/stores/adminSession', () => ({
  adminRepos: { auth: { refresh: vi.fn().mockResolvedValue({ ok: true }) } },
  useAdminSessionStore: () => ({
    isAuthenticated: true,
    isStaff: true,
    logout: logoutSession,
  }),
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    activeId: 'p1',
    hasContext: true,
    clear: clearContext,
    load: loadContext,
  }),
}))

vi.mock('@/stores/chat', () => ({
  useAdminChatStore: () => ({
    stopRealtime: stopRealtimeChat,
    resetState: resetChatState,
  }),
}))

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  missingWarn: false,
  fallbackWarn: false,
  messages: { pl: {} },
})

const globalStubs = {
  AppShell: { template: '<div><slot name="drawer" /><slot /></div>' },
  ContextBar: { template: '<div />' },
  ContextGuardBanner: { template: '<div />' },
  'router-view': { template: '<div />' },
  'q-list': { template: '<div><slot /></div>' },
  'q-item': { template: '<button><slot /></button>' },
  'q-item-section': { template: '<span><slot /></span>' },
  'q-item-label': { template: '<span><slot /></span>' },
  'q-icon': { template: '<i />' },
  'q-separator': { template: '<hr />' },
  'q-tooltip': { template: '<span />' },
}

describe('Admin App.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejestruje obsługę przycisku Back w Cordovie po zamontowaniu', () => {
    const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })
    expect(installBackButton).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('przy wylogowaniu zamyka realtime i czyści stan czatu admina', async () => {
    const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })
    await wrapper.find('[data-testid="admin-logout"]').trigger('click')

    expect(logoutSession).toHaveBeenCalledTimes(1)
    expect(clearContext).toHaveBeenCalledTimes(1)
    expect(stopRealtimeChat).toHaveBeenCalledTimes(1)
    expect(resetChatState).toHaveBeenCalledTimes(1)
    expect(pushRouter).toHaveBeenCalledWith({ name: 'admin-login' })
    wrapper.unmount()
  })
})
