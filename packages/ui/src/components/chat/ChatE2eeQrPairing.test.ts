import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatE2eeQrApproveDialog from './ChatE2eeQrApproveDialog.vue'
import ChatE2eeQrUnlockDialog from './ChatE2eeQrUnlockDialog.vue'
import ChatQrScannerDialog from './ChatQrScannerDialog.vue'
import { encodePairingQr, parsePairingQr } from './chatQrPairingPayload.js'

const payload = { pairingId: 'pair-1', verifyCode: '4821', ephemeralPub: 'ZWBoZW1lcmFs' }

const session = (expiresInMs = 60_000) => ({
  ...payload,
  expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
})

const mountUnlock = (overrides: Record<string, unknown> = {}) =>
  mount(ChatE2eeQrUnlockDialog, {
    props: {
      modelValue: true,
      startPairing: vi.fn().mockResolvedValue(session()),
      pollPairing: vi.fn().mockResolvedValue({ status: 'pending' as const }),
      pollIntervalMs: 10,
      ...overrides,
    },
    global: { plugins: [Quasar], stubs: { teleport: true } },
    attachTo: document.body,
  })

const mountApprove = (approvePairing = vi.fn().mockResolvedValue(undefined)) =>
  mount(ChatE2eeQrApproveDialog, {
    props: { modelValue: true, approvePairing },
    global: { plugins: [Quasar], stubs: { teleport: true, ChatQrScannerDialog: true } },
    attachTo: document.body,
  })

const scan = async (wrapper: ReturnType<typeof mountApprove>, value: string) => {
  await flushPromises()
  wrapper.findComponent(ChatQrScannerDialog).vm.$emit('scanned', value)
  await flushPromises()
}

describe('chatQrPairingPayload', () => {
  it('round-trip: encode → parse zwraca te same dane', () => {
    expect(parsePairingQr(encodePairingQr(payload))).toEqual({ ok: true, data: payload })
  })

  it('obcy kod QR jest odrzucany jako foreign', () => {
    expect(parsePairingQr('https://example.com')).toEqual({ ok: false, reason: 'foreign' })
    expect(parsePairingQr('.')).toEqual({ ok: false, reason: 'foreign' })
  })

  it('uszkodzony kod z naszym prefiksem jest invalid', () => {
    expect(parsePairingQr('ordynariat-e2ee-pair:v1:pair-1:12:key')).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(parsePairingQr('ordynariat-e2ee-pair:v1:pair-1:4821:')).toEqual({
      ok: false,
      reason: 'invalid',
    })
  })
})

describe('ChatE2eeQrUnlockDialog', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    // setImmediate zostaje prawdziwy: flushPromises z VTU czeka właśnie na niego.
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('pokazuje stan ładowania, zanim kod będzie gotowy', async () => {
    let resolvePairing: (value: ReturnType<typeof session>) => void = () => {}
    const startPairing = vi.fn(
      () =>
        new Promise<ReturnType<typeof session>>((resolve) => {
          resolvePairing = resolve
        }),
    )
    const wrapper = mountUnlock({ startPairing })
    await flushPromises()

    expect(wrapper.find('[data-testid="e2ee-qr-loading"]').exists()).toBe(true)

    resolvePairing(session())
    await flushPromises()
    expect(wrapper.find('[data-testid="e2ee-qr-image"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('ładowanie → QR + kod kontrolny + licznik, a po zatwierdzeniu emituje unlocked i zamyka dialog', async () => {
    const startPairing = vi.fn().mockResolvedValue(session())
    const pollPairing = vi
      .fn()
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'approved', wrappedPayload: 'wrapped-1' })
    const wrapper = mountUnlock({ startPairing, pollPairing })

    await flushPromises()

    expect(wrapper.find('[data-testid="e2ee-qr-image"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="e2ee-qr-verify-code"]').text()).toBe('4821')
    expect(wrapper.get('[data-testid="e2ee-qr-countdown"]').text()).toMatch(/^\d{2}:\d{2}$/)

    await vi.advanceTimersByTimeAsync(10)
    await flushPromises()
    expect(wrapper.emitted('unlocked')).toBeUndefined()

    await vi.advanceTimersByTimeAsync(10)
    await flushPromises()

    expect(wrapper.emitted('unlocked')).toEqual([[{ pairingId: 'pair-1', wrappedPayload: 'wrapped-1' }]])
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('po wygaśnięciu pokazuje komunikat i „Wygeneruj nowy kod”', async () => {
    const startPairing = vi.fn().mockResolvedValueOnce(session(-1000)).mockResolvedValueOnce(session())
    const wrapper = mountUnlock({ startPairing })
    await flushPromises()

    expect(wrapper.get('[data-testid="e2ee-qr-expired"]').text()).toContain('Kod wygasł')
    expect(wrapper.find('[data-testid="e2ee-qr-image"]').exists()).toBe(false)

    await wrapper.get('[data-testid="e2ee-qr-refresh"]').trigger('click')
    await flushPromises()

    expect(startPairing).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="e2ee-qr-image"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('ChatE2eeQrApproveDialog', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('zeskanowanie poprawnego QR pokazuje kod kontrolny, a potwierdzenie wywołuje approvePairing i emituje approved', async () => {
    const approvePairing = vi.fn().mockResolvedValue(undefined)
    const wrapper = mountApprove(approvePairing)

    await scan(wrapper, encodePairingQr(payload))

    expect(wrapper.get('[data-testid="e2ee-qr-confirm-code"]').text()).toBe('4821')

    await wrapper.get('[data-testid="e2ee-qr-confirm-btn"]').trigger('click')
    await flushPromises()

    expect(approvePairing).toHaveBeenCalledWith(payload)
    expect(wrapper.emitted('approved')).toEqual([['pair-1']])
    expect(wrapper.text()).toContain('Komputer został odblokowany')
    wrapper.unmount()
  })

  it('obcy QR pokazuje błąd i przycisk „Skanuj ponownie”', async () => {
    const wrapper = mountApprove()

    await scan(wrapper, 'https://example.com')

    expect(wrapper.get('[data-testid="e2ee-qr-scan-error"]').text()).toContain(
      'To nie jest kod odblokowania z tej aplikacji.',
    )
    expect(wrapper.find('[data-testid="e2ee-qr-scan-again"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="e2ee-qr-confirm-code"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each([
    [{ status: 410 }, 'Kod wygasł — odśwież kod na komputerze.'],
    [{ status: 403 }, 'Kod należy do innego konta lub jest nieaktualny.'],
    [new Error('boom'), 'Nie udało się odblokować komputera. Spróbuj ponownie.'],
  ])('błąd approvePairing (%o) pokazuje czytelny komunikat', async (error, message) => {
    const approvePairing = vi.fn().mockRejectedValue(error)
    const wrapper = mountApprove(approvePairing)

    await scan(wrapper, encodePairingQr(payload))
    await wrapper.get('[data-testid="e2ee-qr-confirm-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="e2ee-qr-approve-error"]').text()).toBe(message)
    expect(wrapper.emitted('approved')).toBeUndefined()
    wrapper.unmount()
  })

  it('„Anuluj” zamyka dialog bez wywołania approvePairing', async () => {
    const approvePairing = vi.fn().mockResolvedValue(undefined)
    const wrapper = mountApprove(approvePairing)

    await scan(wrapper, encodePairingQr(payload))
    await wrapper.get('[data-testid="e2ee-qr-cancel-btn"]').trigger('click')

    expect(approvePairing).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })
})
