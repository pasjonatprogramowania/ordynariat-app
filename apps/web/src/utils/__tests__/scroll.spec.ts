/**
 * Przewijanie do elementu przez kontener Quasara (nie window).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { scrollToElement } from '../scroll.js'

const { getScrollTarget, setVerticalScrollPosition } = vi.hoisted(() => ({
  getScrollTarget: vi.fn(),
  setVerticalScrollPosition: vi.fn(),
}))

vi.mock('quasar', () => ({
  scroll: { getScrollTarget, setVerticalScrollPosition },
}))

describe('scrollToElement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getScrollTarget.mockReturnValue(document.body)
  })

  it('przewija do elementu z offsetem i animacją', () => {
    const el = document.createElement('div')
    Object.defineProperty(el, 'offsetTop', { value: 420 })

    scrollToElement(el, 100)

    expect(getScrollTarget).toHaveBeenCalledWith(el)
    expect(setVerticalScrollPosition).toHaveBeenCalledWith(document.body, 320, 300)
  })

  it('bez animacji przy prefers-reduced-motion', () => {
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn().mockReturnValue({ matches: true }),
      configurable: true,
    })
    const el = document.createElement('div')
    Object.defineProperty(el, 'offsetTop', { value: 420 })

    scrollToElement(el)

    expect(setVerticalScrollPosition).toHaveBeenCalledWith(document.body, 420, 0)
  })
})
