import { flushPromises, mount } from '@vue/test-utils'
import {
  ClosePopup,
  QBtn,
  QIcon,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QMenu,
  QSeparator,
  Quasar,
} from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AssistantModelMenu from './AssistantModelMenu.vue'

// Stan urządzenia podmieniamy per test; happy-dom nie ma WebGPU, więc domyślnie brak shader-f16.
const device = vi.hoisted(() => ({ hasF16WebGpu: false }))
vi.mock('@/composables/useDeviceCapabilities', async () => {
  const { ref } = await import('vue')
  return {
    useDeviceCapabilities: () => ({
      capabilities: ref({
        hasWebGpu: device.hasF16WebGpu,
        hasF16WebGpu: device.hasF16WebGpu,
        isMobile: true,
      }),
      assess: () => ({ level: 'ok', reasons: [] }),
    }),
  }
})

const mountMenu = (current: 'standard' | 'small' = 'standard') =>
  mount(AssistantModelMenu, {
    props: { current },
    global: {
      plugins: [Quasar, i18n],
      directives: { ClosePopup },
      components: { QBtn, QIcon, QItem, QItemLabel, QItemSection, QList, QMenu, QSeparator },
    },
  })

const openMenu = async (wrapper: ReturnType<typeof mountMenu>): Promise<void> => {
  await wrapper.get('[data-testid="assistant-provider"]').trigger('click')
  await flushPromises()
}

// QMenu teleportuje listę do body; po wcześniejszych testach zostają dopasowania, więc bierzemy ostatnie.
const item = (testId: string): HTMLElement => {
  const found = [...document.body.querySelectorAll(`[data-testid="${testId}"]`)].at(-1)
  if (!found) throw new Error(`brak pozycji menu: ${testId}`)
  return found as HTMLElement
}

describe('AssistantModelMenu: mały Qwen wymaga WebGPU z shader-f16 (#460)', () => {
  beforeEach(() => {
    device.hasF16WebGpu = false
  })

  it('bez shader-f16 mały Qwen jest wyszarzony z powodem, a standard nadal wybieralny', async () => {
    const wrapper = mountMenu('standard')
    await openMenu(wrapper)
    expect(item('assistant-use-local-small').classList.contains('disabled')).toBe(true)
    expect(item('assistant-use-local-small').textContent).toContain(
      i18n.global.t('assistant.localModelNeedsWebGpuF16'),
    )
    expect(item('assistant-use-local').classList.contains('disabled')).toBe(false)
  })

  it('kliknięcie wyszarzonego małego Qwen nie wysyła wyboru do widoku', async () => {
    const wrapper = mountMenu('standard')
    await openMenu(wrapper)
    item('assistant-use-local-small').click()
    await flushPromises()
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('z shader-f16 mały Qwen jest dostępny i wybór trafia do widoku', async () => {
    device.hasF16WebGpu = true
    const wrapper = mountMenu('standard')
    await openMenu(wrapper)
    expect(item('assistant-use-local-small').classList.contains('disabled')).toBe(false)
    item('assistant-use-local-small').click()
    await flushPromises()
    expect(wrapper.emitted('select')?.[0]).toEqual(['small'])
  })
})
