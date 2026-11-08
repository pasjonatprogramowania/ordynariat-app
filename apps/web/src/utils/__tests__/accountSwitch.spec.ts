import { describe, expect, it } from 'vitest'
import { wantsAccountSwitch } from '../accountSwitch'

describe('wantsAccountSwitch', () => {
  it('wykrywa ?switch=1 w ścieżce (web, history mode)', () => {
    expect(wantsAccountSwitch('https://apka.example.com/logowanie?switch=1')).toBe(true)
  })

  it('zwykłe /logowanie bez parametru nie przełącza', () => {
    expect(wantsAccountSwitch('https://apka.example.com/logowanie')).toBe(false)
  })

  it('wykrywa switch w hashu (Cordova, hash-router)', () => {
    expect(wantsAccountSwitch('http://localhost/index.html#/logowanie?switch=1')).toBe(true)
  })

  it('hash bez parametru nie przełącza', () => {
    expect(wantsAccountSwitch('http://localhost/index.html#/logowanie')).toBe(false)
  })

  it('podobna nazwa parametru nie wystarcza', () => {
    expect(wantsAccountSwitch('https://apka.example.com/logowanie?noswitch=1')).toBe(false)
    expect(wantsAccountSwitch('https://apka.example.com/logowanie?switcheroo=x')).toBe(false)
  })

  it('pusty/błędny adres to brak przełączenia', () => {
    expect(wantsAccountSwitch('')).toBe(false)
    expect(wantsAccountSwitch('not a url at all :::')).toBe(false)
  })
})
