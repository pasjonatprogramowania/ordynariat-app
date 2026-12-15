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

/** Element, którego `offsetTop` kłamie (względny do przodka, nie kontenera). */
const elementAt = (top: number): HTMLElement => {
  const el = document.createElement('div')
  Object.defineProperty(el, 'offsetTop', { value: 10 })
  el.getBoundingClientRect = () => ({ top, bottom: top + 40, height: 40 }) as DOMRect
  return el
}

describe('scrollToElement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getScrollTarget.mockReturnValue(document.body)
    Object.defineProperty(document.body, 'scrollTop', { value: 300, configurable: true })
    document.body.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
  })

  it('przewija do elementu z offsetem i animacją', () => {
    const el = elementAt(120)

    scrollToElement(el, 100)

    expect(getScrollTarget).toHaveBeenCalledWith(el)
    // 120 (widok) + 300 (przewinięcie kontenera) - 100 (offset) = 320.
    expect(setVerticalScrollPosition).toHaveBeenCalledWith(document.body, 320, 300)
  })

  it('bez offsetu liczy pozycję względem przewiniętego kontenera, nie offsetTop', () => {
    const el = elementAt(120)

    scrollToElement(el)

    expect(setVerticalScrollPosition).toHaveBeenCalledWith(document.body, 420, 300)
  })

  it('gdy Quasar nie znajdzie kontenera, bierze najbliższy .q-page-container', () => {
    getScrollTarget.mockReturnValue(null)
    const container = document.createElement('div')
    container.className = 'q-page-container'
    Object.defineProperty(container, 'scrollTop', { value: 300, configurable: true })
    container.getBoundingClientRect = () => ({ top: 56 }) as DOMRect
    const el = elementAt(341)
    container.appendChild(el)

    scrollToElement(el)

    // 341 (widok) - 56 (góra kontenera) + 300 (przewinięcie) = 585.
    expect(setVerticalScrollPosition).toHaveBeenCalledWith(container, 585, 300)
  })

  it('bez animacji przy prefers-reduced-motion', () => {
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn().mockReturnValue({ matches: true }),
      configurable: true,
    })
    const el = elementAt(120)

    scrollToElement(el)

    expect(setVerticalScrollPosition).toHaveBeenCalledWith(document.body, 420, 0)
  })
})
