import { describe, expect, it, vi } from 'vitest'
import { documents } from '../documents'

describe('documents', () => {
  it('ma unikalne identyfikatory', () => {
    const ids = documents.map((doc) => doc.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('wpis PDF wskazuje plik w public/documents', () => {
    const doc = documents.find((entry) => entry.id === 'nasza-sluzba-12-2025')
    expect(doc?.file).toBe(`${import.meta.env.BASE_URL}documents/NASZA_SLUZBA_12_2025.pdf`)
  })

  it('ścieżka PDF respektuje BASE_URL', async () => {
    vi.resetModules()
    vi.stubEnv('BASE_URL', '/podstrona/')
    const { documents: based } = await import('../documents')
    const doc = based.find((entry) => entry.id === 'nasza-sluzba-12-2025')

    expect(doc?.file).toBe('/podstrona/documents/NASZA_SLUZBA_12_2025.pdf')

    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('dokumenty bez pliku nie mają ścieżki', () => {
    const doc = documents.find((entry) => entry.id === 'regulamin')
    expect(doc?.file).toBeUndefined()
  })
})
