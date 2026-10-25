import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { manifestOptions } from '../manifest'

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public')
const INDEX_HTML = join(PUBLIC_DIR, '..', 'index.html')

const pngSize = (file: string) => {
  const header = readFileSync(join(PUBLIC_DIR, file))
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20), bytes: header }
}

describe('manifest PWA', () => {
  it('zawiera komplet pól wymaganych przy instalacji', () => {
    expect(manifestOptions.id).toBe('/pielgrzym/')
    expect(manifestOptions.lang).toBe('pl')
    expect(manifestOptions.dir).toBe('ltr')
    expect(manifestOptions.description?.length).toBeGreaterThan(10)
    expect(manifestOptions.start_url).toBe('/plan')
    expect(manifestOptions.scope).toBe('/')
    expect(manifestOptions.display_override).toContain('standalone')
    expect(manifestOptions.orientation).toBe('portrait')
    expect(manifestOptions.categories).toContain('travel')
  })

  it('ma ikonę 180x180 dla iOS i ikonę maskowalną', () => {
    const icons = manifestOptions.icons ?? []
    expect(icons.some((icon) => icon.sizes === '180x180')).toBe(true)
    expect(icons.some((icon) => String(icon.purpose ?? '').includes('maskable'))).toBe(true)
  })

  it('ma co najmniej dwa zrzuty ekranu w formacie narrow', () => {
    const screenshots = manifestOptions.screenshots ?? []
    expect(screenshots.length).toBeGreaterThanOrEqual(2)
    for (const screenshot of screenshots) {
      expect(screenshot.form_factor).toBe('narrow')
      expect(screenshot.sizes).toBe('1080x1920')
    }
  })

  it('wszystkie pliki ikon istnieją i mają zadeklarowane wymiary', () => {
    for (const icon of manifestOptions.icons ?? []) {
      const file = String(icon.src).replace(/^\//, '')
      expect(existsSync(join(PUBLIC_DIR, file)), file).toBe(true)
      const size = pngSize(file)
      expect(`${size.width}x${size.height}`).toBe(icon.sizes)
    }
  })

  it('wszystkie zrzuty ekranu istnieją i mają wymiary 1080x1920', () => {
    for (const screenshot of manifestOptions.screenshots ?? []) {
      const file = String(screenshot.src).replace(/^\//, '')
      expect(existsSync(join(PUBLIC_DIR, file)), file).toBe(true)
      const size = pngSize(file)
      expect(`${size.width}x${size.height}`).toBe('1080x1920')
    }
  })

  it('ikona maskowalna różni się od zwykłej 512 (ma margines bezpieczeństwa)', () => {
    const regular = pngSize('icons/icon-512.png').bytes
    const maskable = pngSize('icons/icon-maskable-512.png').bytes
    expect(Buffer.compare(regular, maskable)).not.toBe(0)
  })

  it('index.html ma apple-touch-icon 180 i theme-color dla obu motywów', () => {
    const html = readFileSync(INDEX_HTML, 'utf8')

    expect(html).toContain('rel="apple-touch-icon"')
    expect(html).toContain('icon-180.png')
    expect((html.match(/name="theme-color"/g) ?? []).length).toBe(2)
    expect(html).toContain('prefers-color-scheme: dark')
  })
})
