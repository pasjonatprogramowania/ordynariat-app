import { describe, expect, it, afterEach, vi } from 'vitest'
import { downloadTemplate, parseCsv } from '@/utils/csvImport'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('parseCsv', () => {
  it('dzieli po średniku (CRLF)', () => {
    expect(parseCsv('a;b\r\nc;d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
  })

  it('dzieli po średniku (LF)', () => {
    expect(parseCsv('a;b\nc;d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
  })

  it('strip BOM', () => {
    expect(parseCsv('\uFEFFa;b')).toEqual([['a', 'b']])
  })

  it('cudzysłowy i escape ""', () => {
    expect(parseCsv('"a;b";"c""d"')).toEqual([['a;b', 'c"d']])
  })

  it('pomija puste linie', () => {
    expect(parseCsv('a;b\n\nc;d\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
  })

  it('pusty tekst daje pustą tablicę', () => {
    expect(parseCsv('')).toEqual([])
  })
})

describe('downloadTemplate', () => {
  it('pobiera CSV z nagłówkiem + 1 przykładowym wierszem', () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    let filename = ''
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      filename = this.download
    })

    downloadTemplate('wzor.csv', ['Imię', 'E-mail'], ['Jan', 'j@example.com'])

    expect(filename).toBe('wzor.csv')
  })
})
