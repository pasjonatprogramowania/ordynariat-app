import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardSection, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AssistantLocalCard from './AssistantLocalCard.vue'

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

const mountCard = (modelKey: 'small' | 'standard') =>
  mount(AssistantLocalCard, {
    props: { status: 'missing', error: '', sizeMb: 570, modelKey },
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardSection },
    },
  })

describe('AssistantLocalCard: mały Qwen wymaga WebGPU z shader-f16 (#460)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    device.hasF16WebGpu = false
  })

  it('bez shader-f16 nie pokazuje przycisku pobierania, tylko powód przed pobraniem', async () => {
    const wrapper = mountCard('small')
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-local-download"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="assistant-local-unsupported"]').text()).toContain('shader-f16')
  })

  it('z shader-f16 pokazuje przycisk pobierania i nie pokazuje blokady', async () => {
    device.hasF16WebGpu = true
    const wrapper = mountCard('small')
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-local-unsupported"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="assistant-local-download"]').text()).toContain('570 MB')
  })

  it('standard działa bez shader-f16 (fallback), więc pobieranie zostaje', async () => {
    const wrapper = mountCard('standard')
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-local-unsupported"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assistant-local-download"]').exists()).toBe(true)
  })
})
