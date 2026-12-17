// ADR-0068: panel admina - linki do dysku per grupa (CRUD, grupy, sortowanie, akcje wiersza).
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDialog,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  Quasar,
  Notify,
} from 'quasar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ok, type DriveLink } from '@ordynariat/shared'
import i18n from '@/i18n'
import DriveLinksView from '../DriveLinksView.vue'

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

const { sessionState, contextState, repos } = vi.hoisted(() => ({
  sessionState: { canEdit: true, isStaff: true, userId: 'u1' },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    hasContext: true,
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    driveLinks: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() },
    groups: { listPage: vi.fn() },
  },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => sessionState,
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

vi.mock('@/stores/viewMode', () => ({
  useAdminViewModeStore: () => ({ isPreview: false }),
}))

const GROUP_A = { id: 'gA', pilgrimage: 'p1', name: 'Grupa A' }
const GROUP_B = { id: 'gB', pilgrimage: 'p1', name: 'Grupa B' }

const linkA: DriveLink = {
  id: 'dl1',
  pilgrimage: 'p1',
  description: 'Nuty grupy A',
  url: 'https://drive.google.com/drive/folders/a',
  groups: ['gA'],
  sortOrder: 1,
}
const linkAll: DriveLink = {
  id: 'dl2',
  pilgrimage: 'p1',
  description: 'Ogłoszenia dla wszystkich',
  url: 'https://drive.google.com/drive/folders/all',
  groups: [],
  sortOrder: 2,
}

const mountView = async () => {
  const wrapper = mount(DriveLinksView, {
    attachTo: document.body,
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QDialog,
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

/** Dialogi Quasara teleportują się do body - szukamy w dokumencie. */
const doc = (selector: string): HTMLElement | null => document.body.querySelector(selector)

/** Brak oczekiwanego wiersza to błąd testu, nie ciche pominięcie kliknięcia. */
function at<T>(items: T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new Error(`brak elementu o indeksie ${index}`)
  return item
}

/** Quasar przekazuje `data-testid` na natywny `<input>` (nie na opakowanie), więc szukamy obu wariantów. */
const typeInto = (selector: string, value: string): void => {
  const el = doc(selector)
  const input = (
    el && ['INPUT', 'TEXTAREA'].includes(el.tagName) ? el : el?.querySelector('input, textarea')
  ) as HTMLInputElement | null
  if (!input) throw new Error(`brak pola ${selector}`)
  input.value = value
  input.dispatchEvent(new Event('input'))
}

beforeEach(() => {
  sessionState.canEdit = true
  sessionState.isStaff = true
  vi.mocked(Notify.create).mockReset()
  repos.driveLinks.list.mockReset().mockResolvedValue(ok([linkA, linkAll]))
  repos.driveLinks.create.mockReset().mockResolvedValue(ok({ ...linkA, id: 'new' }))
  repos.driveLinks.update.mockReset().mockResolvedValue(ok(linkA))
  repos.driveLinks.remove.mockReset().mockResolvedValue(ok(undefined))
  repos.groups.listPage
    .mockReset()
    .mockResolvedValue(ok({ items: [GROUP_A, GROUP_B], page: 1, perPage: 200, totalItems: 2, totalPages: 1 }))
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('DriveLinksView (panel admina)', () => {
  it('lista pokazuje grupy przy linku; link bez grup ma etykietę „Wszyscy”', async () => {
    const wrapper = await mountView()

    expect(repos.driveLinks.list).toHaveBeenCalledWith('p1', {
      fresh: true,
      cacheScope: 'u1',
    })
    const rows = wrapper.findAll('[data-testid="drive-admin-row"]')
    expect(rows).toHaveLength(2)
    expect(at(rows, 0).text()).toContain('Nuty grupy A')
    expect(at(rows, 0).text()).toContain('Grupa A')
    expect(at(rows, 1).text()).toContain('Wszyscy')
  })

  it('dodanie linku z wybraną grupą zapisuje go dla pielgrzymki i odświeża listę', async () => {
    const wrapper = await mountView()

    await wrapper.find('[data-testid="drive-admin-add"]').trigger('click')
    await flushPromises()
    typeInto('[data-testid="drive-form-description"]', 'Nuty grupy B')
    typeInto('[data-testid="drive-form-url"]', 'https://drive.google.com/drive/folders/b')
    await doc('[data-testid="drive-form-group-gB"]')?.click()
    await flushPromises()
    await doc('[data-testid="drive-form-save"]')?.click()
    await flushPromises()

    expect(repos.driveLinks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        pilgrimage: 'p1',
        description: 'Nuty grupy B',
        url: 'https://drive.google.com/drive/folders/b',
        groups: ['gB'],
        sortOrder: expect.any(Number),
      }),
    )
    expect(repos.driveLinks.list).toHaveBeenCalledTimes(2)
  })

  it('negatywny: adres javascript: nie zostaje zapisany', async () => {
    const wrapper = await mountView()

    await wrapper.find('[data-testid="drive-admin-add"]').trigger('click')
    await flushPromises()
    typeInto('[data-testid="drive-form-description"]', 'Wstrzyknięty')
    typeInto('[data-testid="drive-form-url"]', 'javascript:alert(1)')
    await doc('[data-testid="drive-form-save"]')?.click()
    await flushPromises()

    expect(repos.driveLinks.create).not.toHaveBeenCalled()
    expect(doc('[data-testid="drive-form"]')).not.toBeNull()
    expect(document.body.querySelector('.q-field--error')).not.toBeNull()
  })

  it('edycja: odznaczenie wszystkich grup zapisuje pustą listę (link dla całej pielgrzymki)', async () => {
    const wrapper = await mountView()

    await at(wrapper.findAll('[data-testid="drive-admin-edit"]'), 0).trigger('click')
    await flushPromises()
    await doc('[data-testid="drive-form-group-gA"]')?.click()
    await flushPromises()
    await doc('[data-testid="drive-form-save"]')?.click()
    await flushPromises()

    expect(repos.driveLinks.update).toHaveBeenCalledWith('dl1', expect.objectContaining({ groups: [] }), {
      expectedUpdatedAt: undefined,
    })
  })

  it('usunięcie linku wymaga potwierdzenia', async () => {
    const wrapper = await mountView()

    await at(wrapper.findAll('[data-testid="drive-admin-delete"]'), 0).trigger('click')
    await flushPromises()
    expect(repos.driveLinks.remove).not.toHaveBeenCalled()

    await doc('[data-testid="drive-confirm-delete"]')?.click()
    await flushPromises()
    expect(repos.driveLinks.remove).toHaveBeenCalledWith('dl1')
  })

  it('brak zaznaczania zbiorczego: żadnych checkboxów, paska ani dialogu zbiorczego', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="drive-admin-select-all"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="drive-admin-select"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="drive-admin-bulk-delete"]').exists()).toBe(false)
    expect(doc('[data-testid="drive-bulk-confirm"]')).toBeNull()
  })

  it('przyciski Edytuj/Usuń to same ikony z etykietą dla czytnika i strefą 44×44', async () => {
    const wrapper = await mountView()
    const edit = at(wrapper.findAll('[data-testid="drive-admin-edit"]'), 0)
    const remove = at(wrapper.findAll('[data-testid="drive-admin-delete"]'), 0)

    expect(edit.text()).toBe('')
    expect(remove.text()).toBe('')
    expect(edit.find('.q-icon').exists()).toBe(true)
    expect(remove.find('.q-icon').exists()).toBe(true)
    expect(edit.attributes('aria-label')).toBe('Edytuj: Nuty grupy A')
    expect(remove.attributes('aria-label')).toBe('Usuń: Nuty grupy A')
    expect(edit.classes()).toContain('drive-admin-action')
    expect(remove.classes()).toContain('drive-admin-action')
  })

  it('akcje wiersza: kolejność i Edytuj/Usuń we wspólnym wierszu akcji, Edytuj/Usuń w osobnym opakowaniu', async () => {
    const wrapper = await mountView()
    const row = at(wrapper.findAll('[data-testid="drive-admin-row"]'), 0)
    const buttons = row.find('.drive-admin-buttons')

    expect(buttons.find('[data-testid="drive-admin-edit"]').exists()).toBe(true)
    expect(buttons.find('[data-testid="drive-admin-delete"]').exists()).toBe(true)
    const actionsRow = buttons.element.parentElement
    expect(actionsRow?.querySelector('[data-testid="drive-admin-reorder-up-dl1"]')).not.toBeNull()
    expect(actionsRow?.querySelector('[data-testid="drive-admin-reorder-down-dl1"]')).not.toBeNull()
  })

  it('opiekun bez prawa zapisu widzi listę, bez przycisków zmian', async () => {
    sessionState.canEdit = false

    const wrapper = await mountView()

    expect(wrapper.findAll('[data-testid="drive-admin-row"]')).toHaveLength(2)
    expect(wrapper.find('[data-testid="drive-admin-add"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="drive-admin-edit"]')).toHaveLength(0)
    expect(wrapper.findAll('[data-testid="drive-admin-delete"]')).toHaveLength(0)
  })

  it('dodawanie jest w dolnym pasku akcji', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('.utd-admin-bar [data-testid="drive-admin-add"]').exists()).toBe(true)
  })

  it('formularz oznacza wymagane pola i pokazuje limit 300 znaków', async () => {
    const wrapper = await mountView()

    await wrapper.find('[data-testid="drive-admin-add"]').trigger('click')
    await flushPromises()
    const description = doc('[data-testid="drive-form-description"]') as HTMLInputElement | null
    const url = doc('[data-testid="drive-form-url"]') as HTMLInputElement | null
    expect(description?.required).toBe(true)
    expect(description?.getAttribute('aria-required')).toBe('true')
    expect(url?.required).toBe(true)
    expect(url?.getAttribute('aria-required')).toBe('true')

    await doc('[data-testid="drive-form-save"]')?.click()
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 10))

    const body = document.body.innerText
    expect(body).toContain('300')
    expect(body).not.toContain('5000')
    // Fokus na pierwszym błędnym polu ustawia Quasar po zakończeniu przejścia dialogu;
    // w teście przejście jest stubem, więc sprawdzamy tylko oznaczenie pól i komunikat.
  })

  it('przesunięcie linku strzałką zapisuje spójne sortOrder bez pola numerycznego', async () => {
    const wrapper = await mountView()
    await wrapper.find('[data-testid="drive-admin-reorder-up-dl2"]').trigger('click')
    await flushPromises()

    expect(repos.driveLinks.update).toHaveBeenCalledWith(
      'dl2',
      { sortOrder: 1 },
      { expectedUpdatedAt: undefined },
    )
    expect(repos.driveLinks.update).toHaveBeenCalledWith(
      'dl1',
      { sortOrder: 2 },
      { expectedUpdatedAt: undefined },
    )
    wrapper.unmount()
  })
})
