import { describe, expect, it, afterEach, vi } from 'vitest'
import { downloadCsv, toCsv } from '@/utils/csv'

type MutableWindow = Window & { cordova?: unknown }

const setCordova = (value: unknown): void => {
  ;(window as MutableWindow).cordova = value
}

const setShare = (
  canShare: ((data?: ShareData) => boolean) | undefined,
  share: ((data?: ShareData) => Promise<void>) | undefined,
): void => {
  Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true })
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
}

afterEach(() => {
  delete (window as MutableWindow).cordova
  setShare(undefined, undefined)
  vi.restoreAllMocks()
})

describe('toCsv formula injection (issue #303)', () => {
  const cols = [{ key: 'name', label: 'Imię' }] as const

  it.each(['=2+2', '+2+2', '-2+2', '@SUM(A1)', '\t2+2', '\r2+2'])(
    'prefixuje apostrofem wartość %j',
    (payload) => {
      const csv = toCsv([{ name: payload }], [...cols])
      // contains: split('\r\n') łamałby się na payloadzie z \r
      expect(csv).toContain(`'${payload}`)
    },
  )

  it('neutralizuje payload =cmd|...', () => {
    const payload = "=cmd|'/c calc'!A0"
    const csv = toCsv([{ name: payload }], [...cols])
    expect(csv.split('\r\n')[1]).toBe(`'${payload}`)
  })

  it('cytuje po prefixie gdy pole ma separator', () => {
    const csv = toCsv([{ name: '=a;b' }], [...cols])
    expect(csv.split('\r\n')[1]).toBe(`"'=a;b"`)
  })

  it('nie rusza zwykłych wartości', () => {
    const csv = toCsv([{ name: 'Jan Kowalski' }], [...cols])
    expect(csv.split('\r\n')[1]).toBe('Jan Kowalski')
  })
})

describe('downloadCsv', () => {
  it('web: tworzy link z nazwą pliku i zwraca true', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    let filename = ''
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      filename = this.download
    })

    await expect(downloadCsv('uczestnicy.csv', 'a;b')).resolves.toBe(true)
    expect(filename).toBe('uczestnicy.csv')
  })

  it('Cordova bez Web Share: nie kłamie o sukcesie i nie klika linku', async () => {
    setCordova({})
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click')

    await expect(downloadCsv('uczestnicy.csv', 'a;b')).resolves.toBe(false)
    expect(click).not.toHaveBeenCalled()
  })

  it('Cordova z arkuszem systemowym: true dopiero po udostępnieniu', async () => {
    setCordova({})
    setShare(
      () => true,
      async () => undefined,
    )

    await expect(downloadCsv('uczestnicy.csv', 'a;b')).resolves.toBe(true)
  })
})
