import { describe, expect, it, vi } from 'vitest'

// #451: zapis historii nie może ciągnąć modułu narzędzi (geolokalizacja, plan, mapa) przez import.
// Jeśli storage.ts importuje localTools.ts, fabryka poniżej rzuca i import się nie udaje.
vi.mock('./localTools', () => {
  throw new Error('storage.ts nie może importować localTools.ts (#451)')
})

describe('storage.ts bez zależności od localTools.ts (#451)', () => {
  it('ładuje się bez modułu narzędzi i zachowuje nazwę bazy', async () => {
    const storage = await import('./storage')
    expect(storage.ASSISTANT_DB).toBe('ordynariat-assistant')
  })
})
