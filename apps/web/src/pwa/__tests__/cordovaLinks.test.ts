import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installCordovaLinkHandler, resetCordovaLinkHandlerForTests } from '../cordovaLinks'

const open = vi.fn()

const setCordova = (value: unknown): void => {
  ;(window as unknown as Record<string, unknown>).cordova = value
}

describe('cordovaLinks', () => {
  beforeEach(() => {
    open.mockReset()
    resetCordovaLinkHandlerForTests()
    setCordova({ InAppBrowser: { open } })
  })

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).cordova
    resetCordovaLinkHandlerForTests()
    document.body.innerHTML = ''
  })

  it('otwiera zewnętrzny link target=_blank w systemowej przeglądarce', () => {
    installCordovaLinkHandler()
    const link = document.createElement('a')
    link.href = 'https://example.com/regulamin.pdf'
    link.target = '_blank'
    link.textContent = 'PDF'
    document.body.appendChild(link)

    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    link.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledWith('https://example.com/regulamin.pdf', '_system')
  })

  it('nie przechwytuje linków wewnętrznych ani schematów natywnych', () => {
    installCordovaLinkHandler()
    const internal = document.createElement('a')
    internal.href = '#/plan'
    internal.textContent = 'Plan'
    document.body.appendChild(internal)

    const geo = document.createElement('a')
    geo.href = 'geo:52.23,21.01'
    geo.target = '_blank'
    geo.textContent = 'Mapa'
    document.body.appendChild(geo)

    // happy-dom próbuje nawigować do geo:, więc blokujemy domyślną akcję
    // lokalnie; badamy tylko, czy nasz handler jej nie przechwytuje.
    for (const link of [internal, geo]) {
      link.addEventListener('click', (event) => event.preventDefault())
    }
    internal.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    geo.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    expect(open).not.toHaveBeenCalled()
  })
})
