import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, Quasar } from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import SavePointDialog from '../components/SavePointDialog.vue'

const store = vi.hoisted(() => ({ add: vi.fn(), error: null as string | null }))

vi.mock('@/stores/userPoints', () => ({ useUserPointsStore: () => store }))
vi.mock('@/app/notifyLater', () => ({ notifyLater: vi.fn() }))

const mountDialog = async () => {
  const wrapper = mount(SavePointDialog, {
    props: {
      modelValue: true,
      pilgrimageId: 'pil-1',
      lat: 52.22977,
      lng: 21.01178,
    },
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QCard, QCardActions, QCardSection, QDialog, QInput },
    },
  })
  await flushPromises()
  return wrapper
}

/** Pola dialogu są teleportowane do body - ustawiamy wartość natywnym zdarzeniem. */
const fill = async (selector: string, value: string): Promise<void> => {
  const field = document.body.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement | null
  expect(field).not.toBeNull()
  if (!field) return
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

const submitButton = (): HTMLButtonElement | null =>
  document.body.querySelector('[data-testid="save-point-submit"]')

describe('SavePointDialog (PR-11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    store.error = null
    store.add.mockResolvedValue(true)
    document.body.innerHTML = ''
  })

  it('blokuje zapis bez nazwy', async () => {
    await mountDialog()

    expect(submitButton()?.disabled).toBe(true)
    await fill('input[name="point-name"]', 'Postój')
    expect(submitButton()?.disabled).toBe(false)
  })

  it('zapisuje punkt ze współrzędnymi środka mapy', async () => {
    const wrapper = await mountDialog()
    await fill('input[name="point-name"]', 'Postój przy kaplicy')
    await fill('textarea[name="point-note"]', 'Woda i cień')

    submitButton()?.click()
    await flushPromises()

    expect(store.add).toHaveBeenCalledWith('pil-1', 'Postój przy kaplicy', 52.22977, 21.01178, 'Woda i cień')
    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
  })

  it('błąd zapisu zostawia formularz otwarty', async () => {
    store.add.mockResolvedValue(false)
    store.error = 'Brak sieci'
    const wrapper = await mountDialog()
    await fill('input[name="point-name"]', 'Postój')

    submitButton()?.click()
    await flushPromises()

    expect(wrapper.emitted('saved')).toBeUndefined()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })
})
