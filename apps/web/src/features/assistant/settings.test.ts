import { beforeEach, describe, expect, it } from 'vitest'
import { ASSISTANT_CONSENT_VERSION } from '@ordynariat/shared'
import {
  ASSISTANT_SETTINGS_KEY,
  clearAssistantSettings,
  loadAssistantSettings,
  saveAssistantSettings,
} from './settings'

describe('zapis ustawień asystenta w urządzeniu (ADR-0064)', () => {
  beforeEach(() => localStorage.clear())

  it('zapis i odczyt z localStorage, czyszczenie usuwa wpis', () => {
    expect(loadAssistantSettings().mode).toBe('local')
    saveAssistantSettings({
      mode: 'openrouter',
      apiKey: ' sk-or-test ',
      model: 'openai/gpt-4o-mini',
      consentVersion: ASSISTANT_CONSENT_VERSION,
      localModel: 'standard',
    })
    expect(loadAssistantSettings()).toEqual({
      mode: 'openrouter',
      apiKey: 'sk-or-test',
      model: 'openai/gpt-4o-mini',
      consentVersion: ASSISTANT_CONSENT_VERSION,
      localModel: 'standard',
    })
    clearAssistantSettings()
    expect(localStorage.getItem(ASSISTANT_SETTINGS_KEY)).toBeNull()
  })
})
