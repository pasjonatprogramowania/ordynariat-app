import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installCordovaLinkHandler, resetCordovaLinkHandlerForTests } from '@ordynariat/shared/cordova'

const open = vi.fn()

const setCordova = (value: unknown): void => {
  ;(window as unknown as Record<string, unknown>).cordova = value
}

const deleteCordova = (): void => {
  delete (window as unknown as Record<string, unknown>).cordova
}

const addLink = (href: string, target = '_blank'): HTMLAnchorElement => {
  const link = document.createElement('a')
  link.href = href
  link.target = target
  link.textContent = 'link'
  // happy-dom nie nawiguje; blokujemy domyślną akcję lokalnie, żeby badanie
  // dotyczyło wyłącznie naszego handlera (propagacja zostaje bez zmian).
  link.addEventListener('click', (event) => event.preventDefault())
  document.body.appendChild(link)
  return link
}

const click = (link: HTMLAnchorElement): MouseEvent => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true })
  link.dispatchEvent(event)
  return event
}

describe('cordovaLinks', () => {
  beforeEach(() => {
    open.mockReset()
    resetCordovaLinkHandlerForTests()
    setCordova({ InAppBrowser: { open } })
  })

  afterEach(() => {
    deleteCordova()
    resetCordovaLinkHandlerForTests()
    document.body.innerHTML = ''
  })

  it('otwiera zewnętrzny link target=_blank w systemowej przeglądarce', () => {
    installCordovaLinkHandler()
    const event = click(addLink('https://example.com/regulamin.pdf'))

    expect(event.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledWith('https://example.com/regulamin.pdf', '_system')
  })

  it('nie przechwytuje linków wewnętrznych ani schematów natywnych', () => {
    installCordovaLinkHandler()
    click(addLink('#/plan', ''))
    click(addLink('geo:52.23,21.01'))

    expect(open).not.toHaveBeenCalled()
  })

  it('instaluje się, gdy plugin pojawi się po starcie (brak cordova w window)', () => {
    deleteCordova()
    installCordovaLinkHandler()
    setCordova({ InAppBrowser: { open } })
    click(addLink('https://example.com/'))

    expect(open).toHaveBeenCalledWith('https://example.com/', '_system')
  })

  it('ponawia próbę po deviceready, gdy plugin dojdzie później', () => {
    deleteCordova()
    installCordovaLinkHandler()
    document.dispatchEvent(new Event('deviceready'))
    setCordova({ InAppBrowser: { open } })
    click(addLink('https://example.com/kalendarz'))

    expect(open).toHaveBeenCalledWith('https://example.com/kalendarz', '_system')
  })

  it('nie kieruje lokalnego /documents/... do _system', () => {
    installCordovaLinkHandler()
    click(addLink('/documents/NASZA_SLUZBA_12_2025.pdf'))

    expect(open).not.toHaveBeenCalled()
  })

  it('na webie (bez pluginu) nie przechwytuje żadnych linków', () => {
    deleteCordova()
    installCordovaLinkHandler()
    click(addLink('https://example.com/'))

    expect(open).not.toHaveBeenCalled()
  })
})
