import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_CONSENT_VERSION,
  DEFAULT_ASSISTANT_SETTINGS,
  openRouterReady,
  parseAssistantSettings,
  toAssistantChatMessages,
  visibleAssistantText,
} from './assistant'

describe('ustawienia asystenta (ADR-0064)', () => {
  it('domyślnie model lokalny, bez klucza i bez zgody', () => {
    expect(parseAssistantSettings(null)).toEqual(DEFAULT_ASSISTANT_SETTINGS)
    expect(DEFAULT_ASSISTANT_SETTINGS).toEqual({
      mode: 'local',
      apiKey: '',
      model: 'openrouter/auto',
      consentVersion: '',
    })
    expect(openRouterReady(DEFAULT_ASSISTANT_SETTINGS)).toBe(false)
  })

  it('uszkodzony zapis wraca do ustawień domyślnych', () => {
    expect(parseAssistantSettings('{nie-json')).toEqual(DEFAULT_ASSISTANT_SETTINGS)
    expect(parseAssistantSettings(JSON.stringify({ mode: 'chmura', apiKey: 5 }))).toEqual(
      DEFAULT_ASSISTANT_SETTINGS,
    )
  })

  it('przycina klucz i model; pusty model zastępuje domyślnym', () => {
    const raw = JSON.stringify({
      mode: 'openrouter',
      apiKey: '  sk-or-test  ',
      model: '   ',
      consentVersion: ASSISTANT_CONSENT_VERSION,
    })
    expect(parseAssistantSettings(raw)).toEqual({
      mode: 'openrouter',
      apiKey: 'sk-or-test',
      model: 'openrouter/auto',
      consentVersion: ASSISTANT_CONSENT_VERSION,
    })
  })

  it('OpenRouter gotowy tylko z kluczem i aktualną zgodą', () => {
    const base = { mode: 'openrouter' as const, apiKey: 'sk-or-test', model: 'openrouter/auto' }
    expect(openRouterReady({ ...base, consentVersion: '' })).toBe(false)
    expect(openRouterReady({ ...base, consentVersion: '2020-01-01-v0' })).toBe(false)
    expect(openRouterReady({ ...base, apiKey: '  ', consentVersion: ASSISTANT_CONSENT_VERSION })).toBe(false)
    expect(openRouterReady({ ...base, mode: 'local', consentVersion: ASSISTANT_CONSENT_VERSION })).toBe(false)
    expect(openRouterReady({ ...base, consentVersion: ASSISTANT_CONSENT_VERSION })).toBe(true)
  })
})

describe('tekst modelu lokalnego bez bloku myślenia (ADR-0064 pkt 2)', () => {
  it('ukrywa pusty i niepusty blok <think> na początku odpowiedzi', () => {
    expect(visibleAssistantText('<think>\n\n</think>\n\nMsza o 9:00.')).toBe('Msza o 9:00.')
    expect(visibleAssistantText('<think>rozważam</think>Tak.')).toBe('Tak.')
  })

  it('niezamknięty blok <think> to jeszcze nic do pokazania', () => {
    expect(visibleAssistantText('<think>\nrozwa')).toBe('')
    expect(visibleAssistantText('<thi')).toBe('')
  })

  it('zwykły tekst bez zmian, także z <think> w środku', () => {
    expect(visibleAssistantText('Odpowiedź')).toBe('Odpowiedź')
    expect(visibleAssistantText('A <think> B')).toBe('A <think> B')
  })
})

describe('wiadomości dla modelu lokalnego', () => {
  it('zamienia treść z częściami na tekst i pomija wiadomości narzędzi', () => {
    expect(
      toAssistantChatMessages([
        { role: 'system', content: 'Bądź zwięzły.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Kiedy ' },
            { type: 'text', text: 'msza?' },
          ],
        },
        { role: 'tool', content: '{"x":1}' },
        { role: 'assistant', content: 'O 9:00.' },
      ]),
    ).toEqual([
      { role: 'system', content: 'Bądź zwięzły.' },
      { role: 'user', content: 'Kiedy msza?' },
      { role: 'assistant', content: 'O 9:00.' },
    ])
  })
})
