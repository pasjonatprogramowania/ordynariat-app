/**
 * Anonimowe opinie: publiczny przełącznik i wysyłka bez danych osobowych.
 * Store nie może cache'ować treści opinii ani wymagać zalogowania.
 */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Feedback } from '@ordynariat/shared'
import { useFeedbackStore } from '../feedback'

const harness = vi.hoisted(() => ({
  feedback: { create: vi.fn(), settings: vi.fn() },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ loadRepos: async () => ({ feedback: harness.feedback }) }),
}))

const feedbackRecord = (overrides: Partial<Feedback> = {}): Feedback => ({
  id: 'fb-1',
  source: 'anonymous_survey',
  category: 'suggestion',
  message: 'Więcej wody na postojach',
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  harness.feedback.settings.mockResolvedValue({ ok: true, data: { anonymousEnabled: true } })
  harness.feedback.create.mockResolvedValue({ ok: true, data: feedbackRecord() })
  setActivePinia(createPinia())
})

describe('feedback: przełącznik anonimowych opinii', () => {
  it('wczytuje publiczną flagę bez logowania', async () => {
    const feedback = useFeedbackStore()

    await feedback.loadSettings()

    expect(feedback.anonymousEnabled).toBe(true)
    expect(feedback.error).toBeNull()
    expect(harness.feedback.settings).toHaveBeenCalledTimes(1)
    expect(Object.keys(localStorage)).toHaveLength(0)
  })

  it('błąd odczytu wyłącza formularz i pokazuje komunikat', async () => {
    harness.feedback.settings.mockResolvedValue({
      ok: false,
      error: { kind: 'server', message: 'Serwer nie odpowiada.', retryable: true },
    })
    const feedback = useFeedbackStore()

    await feedback.loadSettings()

    expect(feedback.anonymousEnabled).toBe(false)
    expect(feedback.error).toBe('Serwer nie odpowiada.')
  })
})

describe('feedback: wysyłka', () => {
  it('submitAnonymous ustawia source i przekazuje pełny formularz', async () => {
    const feedback = useFeedbackStore()

    const sent = await feedback.submitAnonymous({
      category: 'accessibility',
      message: 'Za mały kontrast w planie',
      university: 'wat',
      universityOther: undefined,
      gender: 'female',
      age: '25_34',
    })

    expect(sent).toBe(true)
    expect(harness.feedback.create).toHaveBeenCalledWith({
      source: 'anonymous_survey',
      category: 'accessibility',
      message: 'Za mały kontrast w planie',
      university: 'wat',
      universityOther: undefined,
      gender: 'female',
      age: '25_34',
    })
    expect(feedback.loading).toBe(false)
    expect(feedback.error).toBeNull()
  })

  it('submitSongReport używa stałego źródła i kategorii', async () => {
    harness.feedback.create.mockResolvedValue({
      ok: true,
      data: feedbackRecord({ source: 'song_report', category: 'song_report' }),
    })
    const feedback = useFeedbackStore()

    const sent = await feedback.submitSongReport({
      message: 'Błędny akord w refrenie',
      songSlug: 'barka',
      songTitle: 'Barka',
    })

    expect(sent).toBe(true)
    expect(harness.feedback.create).toHaveBeenCalledWith({
      source: 'song_report',
      category: 'song_report',
      message: 'Błędny akord w refrenie',
      songSlug: 'barka',
      songTitle: 'Barka',
    })
  })

  it('błąd zapisu zwraca false, zdejmuje loading i zachowuje komunikat', async () => {
    harness.feedback.create.mockResolvedValue({
      ok: false,
      error: { kind: 'forbidden', message: 'Anonimowa opinia jest wyłączona.', retryable: false },
    })
    const feedback = useFeedbackStore()

    const sent = await feedback.submitAnonymous({ category: 'other', message: 'Test' })

    expect(sent).toBe(false)
    expect(feedback.loading).toBe(false)
    expect(feedback.error).toBe('Anonimowa opinia jest wyłączona.')
  })
})
