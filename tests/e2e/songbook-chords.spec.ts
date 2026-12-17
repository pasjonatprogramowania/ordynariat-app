// Śpiewnik: każdy akord z katalogu ma prawdziwy diagram (gitara i ukulele,
// tonacja oryginalna i ±2 półtonu) - issue #573.
//
// Zamiast odwiedzać setki pieśni, budujemy zbiór unikalnych akordów z API
// i wybieramy zachłannie minimalną liczbę pieśni pokrywających cały zbiór
// (set cover). Każda wybrana pieśń jest sprawdzana w 3 tonacjach × 2 instrumentach.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

interface SongRecord {
  slug: string
  lines?: Array<{ text?: string; chords?: string }>
}

interface RecordsPage {
  items: SongRecord[]
  page: number
  totalPages: number
}

/** Wszystkie opublikowane pieśni przez API, bez odwiedzania stron. */
async function fetchSongs(request: APIRequestContext): Promise<SongRecord[]> {
  const songs: SongRecord[] = []
  let page = 1
  let totalPages = 1
  do {
    const response = await request.get('/api/collections/songs/records', {
      params: { page, perPage: 500, fields: 'slug,lines', filter: 'is_published=true' },
    })
    expect(response.ok(), `API pieśni: ${response.status()}`).toBe(true)
    const data = (await response.json()) as RecordsPage
    songs.push(...data.items)
    totalPages = data.totalPages
    page += 1
  } while (page <= totalPages)
  return songs
}

/** Akordy z wersów pieśni, zdeduplikowane per slug (ta sama pieśń bywa w kilku pielgrzymkach). */
function chordsBySlug(songs: SongRecord[]): Map<string, Set<string>> {
  const bySlug = new Map<string, Set<string>>()
  for (const song of songs) {
    const chords = bySlug.get(song.slug) ?? new Set<string>()
    for (const line of song.lines ?? []) {
      for (const chord of String(line.chords ?? '')
        .split(/\s+/)
        .filter(Boolean))
        chords.add(chord)
    }
    bySlug.set(song.slug, chords)
  }
  return bySlug
}

/** Zachłanny set cover: najmniejsza liczba pieśni pokrywających wszystkie akordy. */
function pickSongs(bySlug: Map<string, Set<string>>): { selected: string[]; chords: number } {
  const remaining = new Set([...bySlug.values()].flatMap((chords) => [...chords]))
  const total = remaining.size
  const selected: string[] = []
  while (remaining.size > 0) {
    let bestSlug = ''
    let bestCover = 0
    for (const [slug, chords] of bySlug) {
      let cover = 0
      for (const chord of chords) if (remaining.has(chord)) cover += 1
      if (cover > bestCover) {
        bestSlug = slug
        bestCover = cover
      }
    }
    if (!bestSlug) break
    selected.push(bestSlug)
    for (const chord of bySlug.get(bestSlug) ?? []) remaining.delete(chord)
  }
  return { selected, chords: total }
}

/** Każdy widoczny akord ma narysowane SVG (nie fallback) i niepustą geometrię. */
async function expectRenderedDiagrams(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="chord-fallback"]')).toHaveCount(0)
  const diagrams = page.locator('[data-testid="chord-diagram"]')
  const count = await diagrams.count()
  expect(count).toBeGreaterThan(0)
  for (let index = 0; index < count; index += 1) {
    const diagram = diagrams.nth(index)
    await expect(diagram).toHaveAttribute('data-chord', /.+/)
    // svguitar rysuje palce i barré jako circle/rect z klasami `finger*`/`barre*` (bez `path`).
    await expect(diagram.locator('svg [class*="finger"], svg [class*="barre"]').first()).toBeAttached()
    const box = await diagram.locator('svg').boundingBox()
    expect(box?.width ?? 0).toBeGreaterThan(0)
  }
}

test.describe('Śpiewnik - pokrycie diagramów akordów', () => {
  test('set cover katalogu: brak fallbacku w tonacji 0, +2 i -2, gitara i ukulele', async ({
    page,
    request,
  }) => {
    const songs = await fetchSongs(request)
    const bySlug = chordsBySlug(songs)
    const { selected, chords } = pickSongs(bySlug)
    test.skip(selected.length === 0, 'Brak pieśni z akordami w tej bazie')

    test.info().annotations.push({
      type: 'set-cover',
      description: `${songs.length} pieśni, ${chords} akordów, ${selected.length} wybranych: ${selected.join(', ')}`,
    })

    for (const slug of selected) {
      await page.goto(`/spiewnik/${slug}`)
      const chordButton = page.locator('button.utd-chord').first()
      await expect(chordButton).toBeVisible({ timeout: 15_000 })

      for (let step = 0; step < 3; step += 1) {
        await expectRenderedDiagrams(page)

        // Gitara → ukulele → gitara: przełączenie działa dla wszystkich diagramów.
        const toggle = page.locator('[role="button"][title*="ukulele"]').first()
        await toggle.click()
        await expect(page.locator('.utd-chord-diagram--ukulele').first()).toBeVisible()
        await expectRenderedDiagrams(page)
        await page.locator('[role="button"][title*="wrócić"]').first().click()

        if (step < 2) {
          const before = ((await chordButton.textContent()) ?? '').trim()
          await chordButton.click()
          await expect(chordButton).not.toHaveText(before)
        }
      }
    }
  })
})
