/**
 * Logika instalacji PWA: detekcja przeglądarki, tryb standalone
 * i przechwycenie `beforeinstallprompt` (issue #423).
 */
import { describe, expect, it, vi } from 'vitest'
import {
  createInstallPrompt,
  detectInstallBrowser,
  initInstallPrompt,
  isStandaloneDisplay,
  type InstallTarget,
} from '../install'

const UA = {
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  chromeDesktop:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  edgeDesktop:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
  firefoxAndroid: 'Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0',
  firefoxDesktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  chromeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
}

const makeTarget = (options: { standalone?: boolean; standaloneDisplay?: boolean } = {}): InstallTarget =>
  Object.assign(new EventTarget(), {
    navigator: { standalone: options.standalone === true },
    matchMedia: (query: string) => ({
      matches: options.standaloneDisplay === true && query === '(display-mode: standalone)',
    }),
  })

const makePromptEvent = (outcome: 'accepted' | 'dismissed') =>
  Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(async () => undefined),
    userChoice: Promise.resolve({ outcome }),
  })

describe('detectInstallBrowser', () => {
  it('rozpoznaje Chrome na Androidzie i komputerze', () => {
    expect(detectInstallBrowser(UA.chromeAndroid)).toBe('chrome')
    expect(detectInstallBrowser(UA.chromeDesktop)).toBe('chrome')
  })

  it('przeglądarki Chromium (Edge) traktuje jak Chrome', () => {
    expect(detectInstallBrowser(UA.edgeDesktop)).toBe('chrome')
  })

  it('rozpoznaje Firefoksa na Androidzie i komputerze', () => {
    expect(detectInstallBrowser(UA.firefoxAndroid)).toBe('firefox')
    expect(detectInstallBrowser(UA.firefoxDesktop)).toBe('firefox')
  })

  it('Safari na iPhonie i Macu', () => {
    expect(detectInstallBrowser(UA.safariIphone)).toBe('safari')
    expect(detectInstallBrowser(UA.safariMac)).toBe('safari')
  })

  it('Chrome na iOS wymaga instrukcji Safari (WebKit)', () => {
    expect(detectInstallBrowser(UA.chromeIphone)).toBe('safari')
  })

  it('iPadOS z desktopowym UA rozpoznaje po liczbie punktów dotyku', () => {
    expect(detectInstallBrowser(UA.safariMac, { maxTouchPoints: 5 })).toBe('safari')
  })

  it('nieznaną przeglądarkę domyślnie traktuje jak Chrome', () => {
    expect(detectInstallBrowser('SomeBrowser/1.0')).toBe('chrome')
  })
})

describe('isStandaloneDisplay', () => {
  it('fałsz w zwykłej karcie przeglądarki', () => {
    expect(isStandaloneDisplay(makeTarget())).toBe(false)
  })

  it('prawda w trybie display-mode: standalone', () => {
    expect(isStandaloneDisplay(makeTarget({ standaloneDisplay: true }))).toBe(true)
  })

  it('prawda dla iOS navigator.standalone', () => {
    expect(isStandaloneDisplay(makeTarget({ standalone: true }))).toBe(true)
  })
})

describe('createInstallPrompt', () => {
  it('na starcie nie oferuje instalacji', () => {
    const prompt = createInstallPrompt(makeTarget())

    expect(prompt.canInstall.value).toBe(false)
    expect(prompt.installed.value).toBe(false)
  })

  it('przechwytuje beforeinstallprompt i blokuje domyślny pasek przeglądarki', () => {
    const target = makeTarget()
    const prompt = createInstallPrompt(target)
    const event = makePromptEvent('accepted')

    target.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(prompt.canInstall.value).toBe(true)
  })

  it('po akceptacji wywołuje prompt i oznacza aplikację jako zainstalowaną', async () => {
    const target = makeTarget()
    const prompt = createInstallPrompt(target)
    const event = makePromptEvent('accepted')
    target.dispatchEvent(event)

    await expect(prompt.promptInstall()).resolves.toBe('accepted')

    expect(event.prompt).toHaveBeenCalledTimes(1)
    expect(prompt.canInstall.value).toBe(false)
    expect(prompt.installed.value).toBe(true)
  })

  it('po odrzuceniu czyści jednorazowe zdarzenie bez oznaczania instalacji', async () => {
    const target = makeTarget()
    const prompt = createInstallPrompt(target)
    target.dispatchEvent(makePromptEvent('dismissed'))

    await expect(prompt.promptInstall()).resolves.toBe('dismissed')

    expect(prompt.canInstall.value).toBe(false)
    expect(prompt.installed.value).toBe(false)
  })

  it('bez zdarzenia instalacja jest niedostępna', async () => {
    const prompt = createInstallPrompt(makeTarget())

    await expect(prompt.promptInstall()).resolves.toBe('unavailable')
  })

  it('appinstalled potwierdza instalację wykonaną poza aplikacją', () => {
    const target = makeTarget()
    const prompt = createInstallPrompt(target)

    target.dispatchEvent(new Event('appinstalled'))

    expect(prompt.installed.value).toBe(true)
    expect(prompt.canInstall.value).toBe(false)
  })

  it('dispose zdejmuje nasłuch', () => {
    const target = makeTarget()
    const prompt = createInstallPrompt(target)
    prompt.dispose()

    target.dispatchEvent(makePromptEvent('accepted'))

    expect(prompt.canInstall.value).toBe(false)
  })

  it('initInstallPrompt zwraca jeden wspólny stan', () => {
    const target = makeTarget()

    expect(initInstallPrompt(target)).toBe(initInstallPrompt(target))
  })
})
