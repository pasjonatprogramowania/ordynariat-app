/** Ustawienia asystenta w localStorage urządzenia (ADR-0064). */
import { parseAssistantSettings, type AssistantSettings } from '@ordynariat/shared'

export const ASSISTANT_SETTINGS_KEY = 'ordynariat:assistant:settings-v1'

export function loadAssistantSettings(): AssistantSettings {
  try {
    return parseAssistantSettings(localStorage.getItem(ASSISTANT_SETTINGS_KEY))
  } catch {
    return parseAssistantSettings(null)
  }
}

export function saveAssistantSettings(s: AssistantSettings): void {
  // Normalizacja tym samym schematem co odczyt — zapis i odczyt dają to samo.
  const clean = parseAssistantSettings(JSON.stringify(s))
  localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(clean))
}

export function clearAssistantSettings(): void {
  localStorage.removeItem(ASSISTANT_SETTINGS_KEY)
}
