// ADR-0117: jeden tekst odmowy i jeden komunikat strażnika tras dla wyłączonego czatu.
import { describe, expect, it } from 'vitest'
import { ref, watch } from 'vue'
import {
  chatViewOwnsNotice,
  isPilgrimageChatNotice,
  isChatOffError,
  isPilgrimageChatOffError,
  withOwnChatOffNotice,
} from '@/utils/chatAvailability'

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
    expect(isPilgrimageChatNotice('chat', true)).toBe(true)
    expect(isPilgrimageChatNotice('chat', false)).toBe(false)
    expect(isPilgrimageChatNotice('nagrania', true)).toBe(false)
    expect(isPilgrimageChatNotice(null, true)).toBe(false)
  })

  it('strażnik milczy przez całą wysyłkę, także gdy flaga zmienia się w jej ostatnim kroku', async () => {
    const chatOff = ref(false)
    const owned: boolean[] = []
    const stop = watch(chatOff, () => owned.push(chatViewOwnsNotice()))

    // Odmowa przy pobieraniu kluczy: flaga zmienia się długo przed końcem wysyłki.
    await withOwnChatOffNotice(async () => {
      chatOff.value = true
      await new Promise((resolve) => setTimeout(resolve))
      return 'odmowa'
    })
    // Odmowa samego zapisu: flaga zmienia się tuż przed zwróceniem wyniku.
    await withOwnChatOffNotice(async () => {
      chatOff.value = false
      return 'odmowa'
    })
    stop()

    expect(owned).toEqual([true, true])
    expect(chatViewOwnsNotice()).toBe(false)
  })

  it('nieudana wysyłka nie wycisza następnych komunikatów strażnika', async () => {
    await expect(withOwnChatOffNotice(() => Promise.reject(new Error('sieć')))).rejects.toThrow('sieć')
    expect(chatViewOwnsNotice()).toBe(false)
  })
})
