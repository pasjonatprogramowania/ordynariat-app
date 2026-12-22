// ADR-0117: jeden tekst odmowy i jeden komunikat strażnika tras dla wyłączonego czatu.
import { describe, expect, it } from 'vitest'
import { featureDisabledNoticeKey, isChatOffError, isPilgrimageChatOffError } from '@/utils/chatAvailability'

describe('chatAvailability (ADR-0117)', () => {
  it('odmowa pielgrzymki różni się od odmowy grupy', () => {
    const pilgrimage = { kind: 'forbidden', serverMessage: 'Czat jest wyłączony w tej pielgrzymce.' }
    const group = { kind: 'forbidden', serverMessage: 'Ta funkcja jest wyłączona dla Twojej grupy.' }

    expect(isPilgrimageChatOffError(pilgrimage)).toBe(true)
    expect(isPilgrimageChatOffError(group)).toBe(false)
    expect(isChatOffError(group)).toBe(true)
  })

  it('inny błąd albo brak błędu to nie odmowa czatu', () => {
    expect(isChatOffError({ kind: 'network', message: 'Brak połączenia' })).toBe(false)
    expect(isPilgrimageChatOffError(undefined)).toBe(false)
    expect(isPilgrimageChatOffError('Czat jest wyłączony w tej pielgrzymce.')).toBe(false)
  })

  it('czat wyłączony przez pielgrzymkę ma własny komunikat strażnika', () => {
    expect(featureDisabledNoticeKey('chat', true)).toBe('nav.chatPilgrimageDisabled')
    expect(featureDisabledNoticeKey('chat', false)).toBe('nav.featureDisabled')
    expect(featureDisabledNoticeKey('nagrania', true)).toBe('nav.featureDisabled')
    expect(featureDisabledNoticeKey(null, true)).toBe('nav.featureDisabled')
  })
})
