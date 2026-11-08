import { afterEach, describe, expect, it } from 'vitest'
import { userAppHref } from '../userAppHref'

type CordovaWindow = Window & { cordova?: unknown }

afterEach(() => {
  delete (window as CordovaWindow).cordova
})

describe('userAppHref', () => {
  it('na webie prowadzi do logowania pielgrzyma z jawnym przełączeniem konta', () => {
    expect(userAppHref()).toBe('/logowanie?switch=1')
  })

  it('w Cordovie prowadzi do webowego index.html z hashem (osobna aplikacja w APK)', () => {
    ;(window as CordovaWindow).cordova = {}
    expect(userAppHref()).toBe('../index.html#/logowanie?switch=1')
  })
})
