import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardSection, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AssistantLocalCard from './AssistantLocalCard.vue'

// Stan urządzenia podmieniamy per test; happy-dom nie ma WebGPU, więc domyślnie brak shader-f16.
const device = vi.hoisted(() => ({ hasF16WebGpu: false, lowMemory: false }))
vi.mock('@/composables/useDeviceCapabilities', async () => {
  const { ref } = await import('vue')
  return {
    useDeviceCapabilities: () => ({
      capabilities: ref({
        hasWebGpu: device.hasF16WebGpu,
        hasF16WebGpu: device.hasF16WebGpu,
        isMobile: true,
      }),
      assess: () =>
        device.lowMemory
          ? { level: 'warning', reasons: ['mobile', 'low-memory'] }
          : { level: 'ok', reasons: [] },
    }),
  }
})

const mountCard = (modelKey: 'small' | 'standard' | 'medium') =>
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
    device.lowMemory = false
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

describe('AssistantLocalCard: Bielik 1.5B (medium) przy małej pamięci (#462)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    device.hasF16WebGpu = true
    device.lowMemory = false
  })

  it('przy małej pamięci pokazuje wyraźne ostrzeżenie z rozmiarem, pamięcią i czasem', async () => {
    device.lowMemory = true
    const wrapper = mountCard('medium')
    await flushPromises()
    const banner = wrapper.get('[data-testid="assistant-local-low-memory"]')
    expect(banner.attributes('role')).toBe('alert')
    expect(banner.text()).toContain('1180 MB')
    expect(banner.text()).toContain('2,4 GB')
    expect(banner.text()).toContain('45 s')
    // Pobranie zostaje możliwe (świadomy wybór), ale ogólne ostrzeżenie nie dubluje komunikatu.
    expect(wrapper.find('[data-testid="assistant-model-warning"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assistant-local-download"]').exists()).toBe(true)
  })

  it('bez małej pamięci nie pokazuje ostrzeżenia o pamięci', async () => {
    const wrapper = mountCard('medium')
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-local-low-memory"]').exists()).toBe(false)
  })
})
