import { describe, expect, it } from 'vitest'
import { clearAssistantData, createAssistantStorage, memoryKeyValue, type KeyValue } from './storage'

const msg = (id: string, text: string) => ({
  id,
  role: 'user' as const,
  parts: [{ type: 'text' as const, text }],
})

describe('historia asystenta w urządzeniu (ADR-0064 pkt 5)', () => {
  it('zapis, odczyt i usunięcie rozmowy', async () => {
    const storage = createAssistantStorage(memoryKeyValue())
    expect(await storage.load('default')).toBeNull()
    await storage.save('default', [msg('a', 'Kiedy msza?')])
    expect(await storage.load('default')).toEqual([msg('a', 'Kiedy msza?')])
    await storage.remove('default')
    expect(await storage.load('default')).toBeNull()
  })

  it('uszkodzony wpis daje pustą historię, a nie wyjątek', async () => {
    const kv = memoryKeyValue()
    await kv.set('default', [{ id: 1, role: 'x' }, 'śmieci'])
    const storage = createAssistantStorage(kv)
    expect(await storage.load('default')).toEqual([])
    await kv.set('inna', { nie: 'tablica' })
    expect(await storage.load('inna')).toBeNull()
  })

  it('zapisuje najwyżej 200 ostatnich wiadomości', async () => {
    const storage = createAssistantStorage(memoryKeyValue())
    const many = Array.from({ length: 205 }, (_, i) => msg(`m${i}`, `p${i}`))
    await storage.save('default', many)
    const back = await storage.load('default')
    expect(back).toHaveLength(200)
    expect(back?.[0]?.id).toBe('m5')
  })

  it('błąd magazynu nie przerywa rozmowy', async () => {
    const broken = {
      get: () => Promise.reject(new Error('idb')),
      set: () => Promise.reject(new Error('idb')),
      del: () => Promise.reject(new Error('idb')),
      clear: () => Promise.reject(new Error('idb')),
    }
    const storage = createAssistantStorage(broken)
    expect(await storage.load('default')).toBeNull()
    await expect(storage.save('default', [msg('a', 'x')])).resolves.toBeUndefined()
    await expect(storage.remove('default')).resolves.toBeUndefined()
  })

  it('czyszczenie po wylogowaniu czeka na trwający zapis (bez wyścigu)', async () => {
    const mem = memoryKeyValue()
    // Zapis kończy się później niż czyszczenie — bez kolejki historia wróciłaby po wylogowaniu.
    const slow: KeyValue = {
      ...mem,
      set: (k, v) => new Promise<void>((resolve) => setTimeout(() => void mem.set(k, v).then(resolve), 20)),
    }
    const storage = createAssistantStorage(slow)
    await Promise.all([storage.save('default', [msg('a', 'tajne')]), clearAssistantData(slow)])
    expect(await mem.get('default')).toBeUndefined()
  })

  it('odczyt po wylogowaniu czeka na zakończenie czyszczenia', async () => {
    const mem = memoryKeyValue()
    let release!: () => void
    let started!: () => void
    const clearStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    const slow: KeyValue = {
      ...mem,
      clear: () =>
        new Promise<void>((resolve) => {
          release = resolve
          started()
        }),
    }
    const clearing = clearAssistantData(slow)
    const storage = createAssistantStorage(mem)
    let loaded = false
    const load = Promise.resolve(storage.load('default')).then((value) => {
      loaded = true
      return value
    })
    await clearStarted
    expect(loaded).toBe(false)
    release()
    await clearing
    expect(await load).toBeNull()
  })

  it('w historii nie ma wyników narzędzi na urządzeniu, tekst odpowiedzi zostaje (ADR-0072 pkt 2)', async () => {
    const storage = createAssistantStorage(memoryKeyValue())
    await storage.save('local', [
      msg('q', 'Gdzie toaleta?'),
      {
        id: 'a',
        role: 'assistant',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'a-0',
            toolName: 'find_nearby_points',
            args: { category: 'toaleta' },
            state: 'result',
            result: { points: [{ name: 'WC przy wejściu', category: 'toaleta', distanceM: 120 }] },
          },
          { type: 'text', text: 'Toaleta jest przy wejściu.' },
        ],
      },
    ])
    const saved = JSON.stringify(await storage.load('local'))
    expect(saved).not.toContain('distanceM')
    expect(saved).not.toContain('find_nearby_points')
    expect(saved).toContain('Toaleta jest przy wejściu.')
  })

  it('wiadomość złożona tylko z wyniku narzędzia na urządzeniu znika z historii', async () => {
    const storage = createAssistantStorage(memoryKeyValue())
    await storage.save('local', [
      msg('q', 'Co dziś?'),
      {
        id: 'a',
        role: 'assistant',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'a-0',
            toolName: 'today_plan',
            args: {},
            state: 'result',
            result: { day: { title: 'Dzień drugi', dayNumber: 2 }, nextEvent: null },
          },
        ],
      },
    ])
    expect(await storage.load('local')).toEqual([msg('q', 'Co dziś?')])
  })

  it('wyniki narzędzi spoza urządzenia (np. wyszukiwanie w sieci) zostają w historii', async () => {
    const storage = createAssistantStorage(memoryKeyValue())
    await storage.save('default', [
      {
        id: 'a',
        role: 'assistant',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'a-0',
            toolName: 'web_search',
            args: { query: 'msza' },
            state: 'result',
            result: { hits: 1 },
          },
        ],
      },
    ])
    expect(JSON.stringify(await storage.load('default'))).toContain('web_search')
  })
})
