import { describe, expect, it } from 'vitest'
import { isIosDevice } from '../useDeviceCapabilities'

describe('isIosDevice (#462: limit pamięci karty na iOS)', () => {
  it('rozpoznaje iPhone i iPad z iPadOS, który podaje się jako Mac', () => {
    expect(
      isIosDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 }),
    ).toBe(true)
    expect(
      isIosDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }),
    ).toBe(true)
  })

  it('nie myli Androida ani Maca bez ekranu dotykowego z iOS', () => {
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7)', maxTouchPoints: 5 })).toBe(
      false,
    )
    expect(
      isIosDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 }),
    ).toBe(false)
  })
})
