import { describe, expect, it } from 'vitest'
import { createAssistantStorage, memoryKeyValue } from './storage'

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
})
