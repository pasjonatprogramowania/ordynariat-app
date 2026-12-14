import { describe, expect, it } from 'vitest'
// Happy-dom nie ładuje stylów SFC, więc regułę układu sprawdzamy w źródle komponentu (#448).
import source from './AssistantChat.vue?raw'

describe('AssistantChat: ostatnia pozycja nad dolną nawigacją (#448)', () => {
  it('na wąskim ekranie (lt-md) przewijana lista ma dopełnienie dolne ponad nawigację i pasek bezpieczeństwa', () => {
    expect(source).toMatch(
      /@media \(max-width: 1023\.98px\) \{[^}]*\.assistant-chat__scroll \{[^}]*padding-bottom:[^;]*env\(safe-area-inset-bottom\)/,
    )
  })
})
