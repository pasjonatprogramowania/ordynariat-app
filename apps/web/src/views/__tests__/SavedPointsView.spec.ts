import { flushPromises, mount } from '@vue/test-utils'
import {
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  Quasar,
} from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import SavedPointsView from '../SavedPointsView.vue'

const harness = vi.hoisted(() => ({
  points: [{ id: 'p1', user: 'u1', pilgrimage: 'pil-1', name: 'Postój', lat: 52.2, lng: 21.01, note: '' }],
  remove: vi.fn(),
  add: vi.fn(),
  load: vi.fn(),
  notify: vi.fn(),
}))

vi.mock('@/stores/userPoints', () => ({
  useUserPointsStore: () => ({
    points: harness.points,
    load: harness.load,
    remove: harness.remove,
    add: harness.add,
  }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pil-1' } }),
}))

vi.mock('@/app/notifyLater', () => ({ notifyLater: harness.notify }))

const mountView = async () => {
  const wrapper = mount(SavedPointsView, {
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QDialog,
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

describe('SavedPointsView (PR-11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.remove.mockResolvedValue(true)
    harness.add.mockResolvedValue(true)
    document.body.innerHTML = ''
  })

  it('usunięcie punktu wymaga potwierdzenia', async () => {
    const wrapper = await mountView()

    await wrapper.get('[aria-label="Usuń"]').trigger('click')
    expect(harness.remove).not.toHaveBeenCalled()

    const confirm = document.body.querySelector(
      '[data-testid="saved-point-delete-confirm"]',
    ) as HTMLElement | null
    expect(confirm).not.toBeNull()
    confirm?.click()
    await flushPromises()

    expect(harness.remove).toHaveBeenCalledWith('p1')
  })

  it('po usunięciu oferuje cofnięcie, które przywraca punkt', async () => {
    const wrapper = await mountView()

    await wrapper.get('[aria-label="Usuń"]').trigger('click')
    const confirm = document.body.querySelector(
      '[data-testid="saved-point-delete-confirm"]',
    ) as HTMLElement | null
    confirm?.click()
    await flushPromises()

    const options = harness.notify.mock.calls.at(-1)?.[0] as {
      actions?: Array<{ handler?: () => void }>
    }
    expect(options.actions).toHaveLength(1)
    options.actions?.[0]?.handler?.()
    await flushPromises()

    expect(harness.add).toHaveBeenCalledWith('pil-1', 'Postój', 52.2, 21.01, '')
  })
})
