import { describe, expect, it, vi } from 'vitest'
import { avatarDataUri, avatarSvg, createAvatarCache } from './avatar.js'

const CELL_RE = /<rect x="(\d+)" y="(\d+)" width="1" height="1"\/>/g

const cellsOf = (svg: string): Array<{ x: number; y: number }> =>
  [...svg.matchAll(CELL_RE)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }))

describe('avatarSvg (issue #370: awatar z uid, lokalnie)', () => {
  it('ten sam uid daje identyczny SVG', () => {
    expect(avatarSvg('u-42')).toBe(avatarSvg('u-42'))
  })

  it('różne uid dają różne wzory', () => {
    expect(avatarSvg('u-1')).not.toBe(avatarSvg('u-2'))
  })

  it('ma stały viewBox i nie zawiera tekstu ani skryptów', () => {
    const svg = avatarSvg('u-42')

    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 7 7"/)
    expect(svg).not.toMatch(/<text|<script|<foreignObject|\son[a-z]+=/i)
  })

  it('wzór jest lustrzany wokół osi pionowej', () => {
    const cells = cellsOf(avatarSvg('u-42'))

    expect(cells.length).toBeGreaterThan(0)
    for (const cell of cells) {
      expect(cells).toContainEqual({ x: 6 - cell.x, y: cell.y })
    }
  })

  it('stabilność: pinowany wynik dla znanego uid (zmiana hasza zmienia awatary wszystkich)', () => {
    expect(avatarSvg('u-42')).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 7 7" shape-rendering="crispEdges">' +
        '<rect width="7" height="7" fill="#D9D8D2"/>' +
        '<g fill="#34474D">' +
        '<rect x="1" y="1" width="1" height="1"/><rect x="5" y="1" width="1" height="1"/>' +
        '<rect x="2" y="2" width="1" height="1"/><rect x="4" y="2" width="1" height="1"/><rect x="3" y="2" width="1" height="1"/>' +
        '<rect x="1" y="3" width="1" height="1"/><rect x="5" y="3" width="1" height="1"/><rect x="3" y="3" width="1" height="1"/>' +
        '<rect x="1" y="4" width="1" height="1"/><rect x="5" y="4" width="1" height="1"/><rect x="3" y="4" width="1" height="1"/>' +
        '<rect x="2" y="5" width="1" height="1"/><rect x="4" y="5" width="1" height="1"/><rect x="3" y="5" width="1" height="1"/>' +
        '</g></svg>',
    )
  })

  it('1000 różnych uid: liczba wzorów zgodna z oczekiwaniem dla losowego rozkładu', () => {
    const svgs = new Set(Array.from({ length: 1000 }, (_, i) => avatarSvg(`uid-${i}`)))
    // 3 wolne kolumny × 5 wierszy = 2^15 wzorów × 3 kolory; kolizje wynikają tylko z przestrzeni.
    const space = 2 ** 15 * 3
    const expected = space * (1 - Math.exp(-1000 / space))

    expect(svgs.size).toBeGreaterThanOrEqual(expected * 0.95)
  })
})

describe('avatarSvg: pusty wzór', () => {
  it('uid z zerowymi bitami wzoru dostaje środkowy kafelek zamiast pustego awatara', () => {
    const svg = avatarSvg('u-18928')
    expect(svg).toContain('<rect x="3" y="3" width="1" height="1"/>')
    expect(svg).not.toContain('<g fill="#34474D"></g>')
  })
})

describe('avatarDataUri', () => {
  it('zwraca data URI SVG, który po dekodowaniu równa się avatarSvg', () => {
    const prefix = 'data:image/svg+xml;charset=utf-8,'
    const uri = avatarDataUri('u-42')

    expect(uri.startsWith(prefix)).toBe(true)
    expect(decodeURIComponent(uri.slice(prefix.length))).toBe(avatarSvg('u-42'))
  })
})

describe('createAvatarCache (generowanie dokładnie raz na uid)', () => {
  it('wywołuje generator raz na każde uid i zwraca zapisaną wartość', () => {
    const generate = vi.fn(avatarDataUri)
    const get = createAvatarCache(generate)

    const first = get('u-1')
    expect(get('u-1')).toBe(first)
    get('u-1')
    get('u-2')

    expect(generate).toHaveBeenCalledTimes(2)
    expect(generate).toHaveBeenNthCalledWith(1, 'u-1')
    expect(generate).toHaveBeenNthCalledWith(2, 'u-2')
  })
})
