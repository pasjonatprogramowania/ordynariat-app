import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_CONSENT_VERSION,
  DEFAULT_ASSISTANT_SETTINGS,
  cloudflareAssistantReady,
  cutAtToolCall,
  holdPartialToolTag,
  openRouterReady,
  parseAssistantSettings,
  parseNearbyArgs,
  parseOpenPageArgs,
  parseToolCallBlocks,
  toAssistantChatMessages,
  toAssistantToolSpecs,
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
      localModel: 'standard',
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
      localModel: 'standard',
    })
  })

  it('OpenRouter gotowy tylko z kluczem i aktualną zgodą', () => {
    const base = {
      mode: 'openrouter' as const,
      apiKey: 'sk-or-test',
      model: 'openrouter/auto',
      localModel: 'standard' as const,
    }
    expect(openRouterReady({ ...base, consentVersion: '' })).toBe(false)
    expect(openRouterReady({ ...base, consentVersion: '2020-01-01-v0' })).toBe(false)
    expect(openRouterReady({ ...base, apiKey: '  ', consentVersion: ASSISTANT_CONSENT_VERSION })).toBe(false)
    expect(openRouterReady({ ...base, mode: 'local', consentVersion: ASSISTANT_CONSENT_VERSION })).toBe(false)
    expect(openRouterReady({ ...base, consentVersion: ASSISTANT_CONSENT_VERSION })).toBe(true)
  })

  it('Cloudflare gotowy tylko dla zalogowanego online przy zgodzie i aktywnej konfiguracji', () => {
    const base = {
      ...DEFAULT_ASSISTANT_SETTINGS,
      mode: 'cloudflare' as const,
      cloudflareConsentVersion: '2026-12-13-v1',
    }
    expect(
      cloudflareAssistantReady(base, {
        isAuthenticated: true,
        isOnline: true,
        serverAvailable: true,
        expectedConsentVersion: '2026-12-13-v1',
      }),
    ).toBe(true)
    expect(
      cloudflareAssistantReady(base, {
        isAuthenticated: false,
        isOnline: true,
        serverAvailable: true,
        expectedConsentVersion: '2026-12-13-v1',
      }),
    ).toBe(false)
    expect(
      cloudflareAssistantReady(base, {
        isAuthenticated: true,
        isOnline: false,
        serverAvailable: true,
        expectedConsentVersion: '2026-12-13-v1',
      }),
    ).toBe(false)
    expect(
      cloudflareAssistantReady(
        { ...base, cloudflareConsentVersion: '' },
        {
          isAuthenticated: true,
          isOnline: true,
          serverAvailable: true,
          expectedConsentVersion: '2026-12-13-v1',
        },
      ),
    ).toBe(false)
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
  it('zamienia treść z częściami na tekst i przekazuje wyniki narzędzi', () => {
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
      { role: 'tool', content: '{"x":1}' },
      { role: 'assistant', content: 'O 9:00.' },
    ])
  })
})

describe('wywołania narzędzi w modelu lokalnym (ADR-0077)', () => {
  it('przekazuje wywołania modelu i wyniki zgodnie z szablonem Qwen3', () => {
    expect(
      toAssistantChatMessages([
        { role: 'user', content: 'Gdzie toaleta?' },
        {
          role: 'assistant',
          content: 'Sprawdzę.',
          toolCalls: [{ name: 'find_nearby_points', args: { category: 'toaleta' } }],
        },
        { role: 'tool', content: '{"points":[]}' },
      ]),
    ).toEqual([
      { role: 'user', content: 'Gdzie toaleta?' },
      {
        role: 'assistant',
        content: 'Sprawdzę.',
        tool_calls: [
          { type: 'function', function: { name: 'find_nearby_points', arguments: { category: 'toaleta' } } },
        ],
      },
      { role: 'tool', content: '{"points":[]}' },
    ])
  })

  it('brak argumentów zamienia na pusty obiekt', () => {
    expect(
      toAssistantChatMessages([
        { role: 'assistant', content: '', toolCalls: [{ name: 'today_plan', args: undefined }] },
      ]),
    ).toEqual([
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ type: 'function', function: { name: 'today_plan', arguments: {} } }],
      },
    ])
  })

  it('definicje narzędzi w formacie funkcji (type: function)', () => {
    const parameters = { type: 'object', properties: {}, additionalProperties: false }
    expect(toAssistantToolSpecs([{ name: 'today_plan', description: 'Plan dnia.', parameters }])).toEqual([
      { type: 'function', function: { name: 'today_plan', description: 'Plan dnia.', parameters } },
    ])
  })

  it('odczytuje wywołanie z tagami Qwen3 i pomija blok myślenia', () => {
    expect(
      parseToolCallBlocks(
        '<think>\n\n</think>\n\nSprawdzę.\n<tool_call>\n{"name": "today_plan", "arguments": {}}\n</tool_call>',
      ),
    ).toEqual({ calls: [{ name: 'today_plan', arguments: {} }], valid: true })
  })

  it('brak argumentów daje pusty obiekt, a dwa wywołania dają dwa wpisy', () => {
    expect(
      parseToolCallBlocks(
        '<tool_call>{"name": "today_plan"}</tool_call><tool_call>{"name": "open_page", "arguments": {"page": "mapa"}}</tool_call>',
      ),
    ).toEqual({
      calls: [
        { name: 'today_plan', arguments: {} },
        { name: 'open_page', arguments: { page: 'mapa' } },
      ],
      valid: true,
    })
  })

  it('zwykła odpowiedź bez wywołań jest poprawna i pusta', () => {
    expect(parseToolCallBlocks('Msza o 9:00.')).toEqual({ calls: [], valid: true })
  })

  it('niepoprawny JSON, niezamknięty tag i zła postać argumentów są nieważne', () => {
    expect(parseToolCallBlocks('<tool_call>{"name": "today_plan"</tool_call>').valid).toBe(false)
    expect(parseToolCallBlocks('<tool_call>{"name": "today_plan"}').valid).toBe(false)
    expect(parseToolCallBlocks('<tool_call>{"name": "today_plan", "arguments": "x"}</tool_call>').valid).toBe(
      false,
    )
    expect(parseToolCallBlocks('<tool_call>{"name": ""}</tool_call>').valid).toBe(false)
  })

  it('tekst przed wywołaniem zostaje, znaczniki nie trafiają do dymka', () => {
    expect(cutAtToolCall('Sprawdzę.<tool_call>{"name": "x"}</tool_call>')).toBe('Sprawdzę.')
    expect(cutAtToolCall('Bez narzędzi.')).toBe('Bez narzędzi.')
  })

  it('nie pokazuje początku znacznika, który dopiero przychodzi w strumieniu', () => {
    expect(holdPartialToolTag('Sprawdzę. <too')).toBe('Sprawdzę. ')
    expect(holdPartialToolTag('Sprawdzę. <')).toBe('Sprawdzę. ')
    expect(holdPartialToolTag('a < b')).toBe('a < b')
    expect(holdPartialToolTag('Gotowe.')).toBe('Gotowe.')
  })
})

describe('argumenty narzędzi od modelu (ADR-0077, AGENTS §8.2)', () => {
  it('czyta kategorię i limit, a pole o złym typie pomija bez wyjątku', () => {
    expect(parseNearbyArgs({ category: 'toaleta', limit: 3 })).toEqual({ category: 'toaleta', limit: 3 })
    expect(parseNearbyArgs({ category: 'sklepy', limit: 'dużo' })).toEqual({ category: 'sklepy' })
    expect(parseNearbyArgs({ category: 5, limit: 2 })).toEqual({ limit: 2 })
  })

  it('brak argumentów albo wartość, która nie jest obiektem, daje pusty zestaw', () => {
    expect(parseNearbyArgs(undefined)).toEqual({})
    expect(parseNearbyArgs(null)).toEqual({})
    expect(parseNearbyArgs('toaleta')).toEqual({})
  })

  it('nazwę strony bierze tylko z tekstowego pola page', () => {
    expect(parseOpenPageArgs({ page: 'mapa' })).toBe('mapa')
    expect(parseOpenPageArgs({ page: 7 })).toBeNull()
    expect(parseOpenPageArgs({})).toBeNull()
    expect(parseOpenPageArgs(null)).toBeNull()
  })
})
