/**
 * StaffLoginCodeView (ADR-0097): wybór osoby w zakresie roli, generowanie
 * kodu i pokazanie go personelowi. Zakres pilnuje serwer - widok wybiera
 * tylko właściwe źródło listy (admin: konta, opiekun: uczestnicy grupy).
 */
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import StaffLoginCodeView from '../StaffLoginCodeView.vue'

const { sessionState, repos, notify, copy } = vi.hoisted(() => ({
  sessionState: {
    isAdmin: true,
    isGuardian: false,
    user: { id: 'u-admin', role: 'admin', assignedPilgrimage: 'p1' },
  },
  repos: {
    users: { listPage: vi.fn(), staffLoginCode: vi.fn() },
    participants: { listPage: vi.fn() },
  },
  notify: vi.fn(),
  copy: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => sessionState,
  adminRepos: repos,
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: notify }, copyToClipboard: copy }
})

const adminUser = (id: string, email: string) => ({
  id,
  email,
  name: '',
  role: 'user',
  assignedPilgrimage: 'p1',
})

async function mountView() {
  const wrapper = mount(StaffLoginCodeView, {
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QIcon,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('StaffLoginCodeView - kod logowania od personelu (ADR-0097)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionState.isAdmin = true
    sessionState.isGuardian = false
    sessionState.user = { id: 'u-admin', role: 'admin', assignedPilgrimage: 'p1' }
    repos.users.listPage.mockReset()
    repos.users.staffLoginCode.mockReset()
    repos.participants.listPage.mockReset()
    notify.mockReset()
    copy.mockClear()
    repos.users.listPage.mockResolvedValue({
      ok: true,
      data: { items: [adminUser('u1', 'a@example.com')], totalItems: 1, page: 1 },
    })
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [{ id: 'pa1', user: 'u2', firstName: 'Jan', lastName: 'Nowak', email: 'j@example.com' }],
        totalItems: 1,
        page: 1,
      },
    })
    repos.users.staffLoginCode.mockResolvedValue({
      ok: true,
      data: { otpId: 'o1', code: '654321', expiresAt: '2026-12-15T12:15:00.000Z' },
    })
  })

  it('admin szuka w kontach użytkowników', async () => {
    const wrapper = await mountView()
    expect(repos.users.listPage).toHaveBeenCalled()
    expect(repos.participants.listPage).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('opiekun szuka wyłącznie w uczestnikach własnej grupy', async () => {
    sessionState.isAdmin = false
    sessionState.isGuardian = true
    sessionState.user = { id: 'u-op', role: 'opiekun', assignedPilgrimage: 'p1' }

    const wrapper = await mountView()

    expect(repos.users.listPage).not.toHaveBeenCalled()
    expect(repos.participants.listPage).toHaveBeenCalled()
    const [pilgrimageId, options] = repos.participants.listPage.mock.calls[0] as [string, { filter?: string }]
    expect(pilgrimageId).toBe('p1')
    expect(options.filter ?? '').toContain('user != ""')
    wrapper.unmount()
  })

  it('wyszukiwanie trafia do filtra po debounce', async () => {
    const wrapper = await mountView()
    await wrapper.findComponent(QInput).setValue('nowak')
    await new Promise((resolve) => setTimeout(resolve, 400))
    await flushPromises()

    const last = repos.users.listPage.mock.calls.at(-1) as [{ filter?: string }]
    expect(last[0].filter ?? '').toContain('name ~ "nowak"')
    wrapper.unmount()
  })

  it('wyszukiwanie escapuje backslash przed cudzysłowem, więc fraza nie wychodzi z filtra (#245)', async () => {
    const wrapper = await mountView()
    await wrapper.findComponent(QInput).setValue('a\\" || id != "')
    await new Promise((resolve) => setTimeout(resolve, 400))
    await flushPromises()

    const last = repos.users.listPage.mock.calls.at(-1) as [{ filter?: string }]
    expect(last[0].filter ?? '').toContain('name ~ "a\\\\\\" || id != \\""')
    wrapper.unmount()
  })

  it('generuje kod dla wybranej osoby i pokazuje ważność', async () => {
    const wrapper = await mountView()
    await wrapper.get('[data-testid="staff-login-code-person-u1"]').trigger('click')
    await wrapper.get('[data-testid="staff-login-code-generate"]').trigger('click')
    await flushPromises()

    expect(repos.users.staffLoginCode).toHaveBeenCalledWith('u1')
    expect(wrapper.get('[data-testid="staff-login-code-value"]').text()).toBe('654321')
    expect(wrapper.get('[data-testid="staff-login-code-expiry"]').text().length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('kopiuje kod i potwierdza to komunikatem', async () => {
    const wrapper = await mountView()
    await wrapper.get('[data-testid="staff-login-code-person-u1"]').trigger('click')
    await wrapper.get('[data-testid="staff-login-code-generate"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="staff-login-code-copy"]').trigger('click')
    await flushPromises()

    expect(copy).toHaveBeenCalledWith('654321')
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
    wrapper.unmount()
  })

  it('błąd serwera (np. osoba spoza grupy) jest widoczny', async () => {
    repos.users.staffLoginCode.mockResolvedValue({
      ok: false,
      error: { message: 'Ta osoba nie należy do Twojej grupy.' },
    })
    const wrapper = await mountView()
    await wrapper.get('[data-testid="staff-login-code-person-u1"]').trigger('click')
    await wrapper.get('[data-testid="staff-login-code-generate"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="staff-login-code-error"]').text()).toContain(
      'Ta osoba nie należy do Twojej grupy.',
    )
    wrapper.unmount()
  })
})
