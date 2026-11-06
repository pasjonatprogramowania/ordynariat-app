import { describe, expect, it, vi } from 'vitest'
import { subscribeNetworkStatus } from '../networkEvents'

describe('subscribeNetworkStatus', () => {
  it('słucha online/offline wysyłanych przez Cordovę na document', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeNetworkStatus(listener)

    document.dispatchEvent(new Event('offline'))
    document.dispatchEvent(new Event('online'))

    expect(listener.mock.calls).toEqual([['offline'], ['online']])
    unsubscribe()
  })

  it('słucha online/offline przeglądarki na window', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeNetworkStatus(listener)

    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('offline'))

    expect(listener.mock.calls).toEqual([['online'], ['offline']])
    unsubscribe()
  })

  it('po odsubskrybowaniu nie reaguje na zdarzenia', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeNetworkStatus(listener)
    unsubscribe()

    window.dispatchEvent(new Event('online'))
    document.dispatchEvent(new Event('online'))

    expect(listener).not.toHaveBeenCalled()
  })
})
