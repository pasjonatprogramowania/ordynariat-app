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
  routeState,
  sessionState,
  contextActive,
  handoffToWeb,
  setMode,
  installStorageSync,
  disposeStorageSync,
} = vi.hoisted(() => {
  const dispose = vi.fn()
  return {
    logoutSession: vi.fn(),
    handoffToWeb: vi.fn(),
    clearContext: vi.fn(),
    loadContext: vi.fn().mockResolvedValue(undefined),
    stopRealtimeChat: vi.fn(),
    resetChatState: vi.fn(),
    installBackButton: vi.fn(() => vi.fn()),
    pushRouter: vi.fn(),
    routeState: { name: 'admin-plan', meta: { titleKey: 'nav.plan' } },
    sessionState: { isAuthenticated: true, isStaff: true },
    contextActive: { id: 'p1', name: 'Pielgrzymka A', chatDisabled: false },
    setMode: vi.fn(),
    installStorageSync: vi.fn(() => dispose),
    disposeStorageSync: dispose,
  }
})

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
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
    ...sessionState,
    logout: logoutSession,
    handoffToWeb,
  }),
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    activeId: 'p1',
    hasContext: true,
    active: contextActive,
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

vi.mock('@/stores/viewMode', () => ({
  useAdminViewModeStore: () => ({
    mode: 'edit',
    setMode,
    installStorageSync,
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
  AppShell: { template: '<div><slot name="actions" /><slot name="drawer" /><slot /></div>' },
  ContextBar: { template: '<div />' },
  ContextGuardBanner: { template: '<div />' },
  'router-view': { template: '<div />' },
  ViewModeToggle: { template: '<div data-testid="admin-view-mode-toggle" />', props: ['modelValue'] },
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
    routeState.name = 'admin-plan'
    routeState.meta = { titleKey: 'nav.plan' }
    sessionState.isAuthenticated = true
    sessionState.isStaff = true
    contextActive.chatDisabled = false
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

  it('przy wyłączonym czacie pielgrzymki ukrywa menu Komunikacja i zatrzymuje czat', () => {
    contextActive.chatDisabled = true
    const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })

    expect(wrapper.find('[data-testid="admin-nav-chat"]').exists()).toBe(false)
    expect(stopRealtimeChat).toHaveBeenCalledTimes(1)
    expect(resetChatState).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('przy włączonym czacie pielgrzymki pokazuje menu Komunikacja bez zatrzymywania czatu', () => {
    const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })

    expect(wrapper.find('[data-testid="admin-nav-chat"]').exists()).toBe(true)
    expect(stopRealtimeChat).not.toHaveBeenCalled()
    expect(resetChatState).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('pokazuje przełącznik trybu w akcjach dla zalogowanego personelu', () => {
    const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })

    expect(wrapper.find('[data-testid="admin-view-mode-toggle"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it.each(['admin-login', 'admin-otp', 'admin-no-access'])(
    'ukrywa przełącznik trybu na ekranie %s',
    (name) => {
      routeState.name = name
      const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })

      expect(wrapper.find('[data-testid="admin-view-mode-toggle"]').exists()).toBe(false)
      wrapper.unmount()
    },
  )

  it('ukrywa przełącznik trybu bez sesji albo bez uprawnień personelu', () => {
    sessionState.isAuthenticated = false
    const unauthenticated = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })
    expect(unauthenticated.find('[data-testid="admin-view-mode-toggle"]').exists()).toBe(false)
    unauthenticated.unmount()

    sessionState.isAuthenticated = true
    sessionState.isStaff = false
    const notStaff = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })
    expect(notStaff.find('[data-testid="admin-view-mode-toggle"]').exists()).toBe(false)
    notStaff.unmount()
  })

  it('nie pokazuje pozycji menu Rejestr zgód (ADR-0101)', () => {
    const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })

    expect(wrapper.find('[data-testid="admin-nav-zgody"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('nie pokazuje pozycji menu Zapisy i Status (#650)', () => {
    const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })

    expect(wrapper.find('[data-testid="admin-nav-zapisy"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-nav-status"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('instaluje synchronizację storage przy montowaniu i sprząta przy odmontowaniu', () => {
    const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })

    expect(installStorageSync).toHaveBeenCalledTimes(1)
    wrapper.unmount()
    expect(disposeStorageSync).toHaveBeenCalledTimes(1)
  })

  it('usuwa Zapisane offline i prowadzi do wbudowanej Mszy na żywo bez przekierowania do web (issue #650)', () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { assign } as unknown as Location)
    const wrapper = mount(App, { global: { plugins: [i18n], stubs: globalStubs } })

    expect(wrapper.find('[data-testid="admin-nav-funkcje-offline"]').exists()).toBe(false)
    const mszaItem = wrapper.get('[data-testid="admin-nav-funkcje-msza"]')
    expect(mszaItem.attributes('to')).toBeDefined()
    expect(handoffToWeb).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
    wrapper.unmount()
    vi.unstubAllGlobals()
  })
})
