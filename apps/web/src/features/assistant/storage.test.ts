import { describe, expect, it } from 'vitest'
import {
  clearAssistantData,
  createAssistantArchive,
  createAssistantStorage,
  memoryKeyValue,
  type KeyValue,
} from './storage'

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

  it('w historii nie ma wyników narzędzi na urządzeniu, tekst odpowiedzi zostaje (ADR-0077 pkt 2)', async () => {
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

describe('archiwum rozmów w urządzeniu (ADR-0080)', () => {
  const reply = (id: string, text: string) => ({ ...msg(id, text), role: 'assistant' as const })

  it('dodaje rozmowę z tytułem z pierwszego pytania; najnowsza pierwsza', async () => {
    const archive = createAssistantArchive(memoryKeyValue())
    expect(await archive.list('default')).toEqual([])
    await archive.add('default', [msg('a', 'Kiedy msza?'), reply('b', 'O 9:00')])
    await archive.add('default', [msg('c', 'x'.repeat(120))])
    const list = await archive.list('default')
    expect(list.map((e) => e.title)).toEqual(['x'.repeat(80), 'Kiedy msza?'])
    expect(list[1]?.messages).toHaveLength(2)
    expect(typeof list[0]?.updatedAt).toBe('number')
  })

  it('pusta rozmowa nie trafia do archiwum; tryby mają osobne archiwa', async () => {
    const archive = createAssistantArchive(memoryKeyValue())
    await archive.add('default', [])
    await archive.add('local', [msg('a', 'lokalnie')])
    expect(await archive.list('default')).toEqual([])
    expect(await archive.list('local')).toHaveLength(1)
  })

  it('trzyma najwyżej 20 rozmów, starsze wypadają', async () => {
    const archive = createAssistantArchive(memoryKeyValue())
    for (let i = 0; i < 22; i++) await archive.add('default', [msg(`m${i}`, `pytanie ${i}`)])
    const list = await archive.list('default')
    expect(list).toHaveLength(20)
    expect(list[0]?.title).toBe('pytanie 21')
    expect(list.at(-1)?.title).toBe('pytanie 2')
  })

  it('take zwraca wiadomości i usuwa wpis; remove i clear usuwają', async () => {
    const archive = createAssistantArchive(memoryKeyValue())
    await archive.add('default', [msg('a', 'pierwsza')])
    await archive.add('default', [msg('b', 'druga')])
    const [second, first] = await archive.list('default')
    expect(await archive.take('default', first!.id)).toEqual([msg('a', 'pierwsza')])
    expect(await archive.take('default', first!.id)).toBeNull()
    await archive.remove('default', second!.id)
    expect(await archive.list('default')).toEqual([])
    await archive.add('default', [msg('c', 'trzecia')])
    await archive.clear('default')
    expect(await archive.list('default')).toEqual([])
  })

  it('uszkodzone wpisy są pomijane, a błąd magazynu daje pustą listę', async () => {
    const kv = memoryKeyValue()
    await kv.set('archive:default', [
      { id: 1 },
      'śmieci',
      { id: 'ok', title: 't', updatedAt: 1, messages: [msg('a', 't')] },
    ])
    expect((await createAssistantArchive(kv).list('default')).map((e) => e.id)).toEqual(['ok'])
    const broken: KeyValue = {
      get: () => Promise.reject(new Error('idb')),
      set: () => Promise.reject(new Error('idb')),
      del: () => Promise.reject(new Error('idb')),
      clear: () => Promise.reject(new Error('idb')),
    }
    const archive = createAssistantArchive(broken)
    expect(await archive.list('default')).toEqual([])
    await expect(archive.add('default', [msg('a', 'x')])).resolves.toBeUndefined()
  })

  it('wylogowanie czyści archiwum', async () => {
    const kv = memoryKeyValue()
    const archive = createAssistantArchive(kv)
    await archive.add('default', [msg('a', 'tajne')])
    await clearAssistantData(kv)
    expect(await archive.list('default')).toEqual([])
  })

  it('archiwum nie zapisuje wyników narzędzi na urządzeniu (ADR-0077 pkt 2)', async () => {
    const kv = memoryKeyValue()
    const archive = createAssistantArchive(kv)
    await archive.add('local', [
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
    const saved = JSON.stringify(await archive.list('local'))
    expect(saved).not.toContain('distanceM')
    expect(saved).not.toContain('find_nearby_points')
    expect(saved).toContain('Toaleta jest przy wejściu.')
  })
})
