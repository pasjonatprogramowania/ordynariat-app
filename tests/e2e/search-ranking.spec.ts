// Wyszukiwanie w śpiewniku i modlitwach (issue #361): trafienie w tytule jest wyżej
// niż w treści, trafienie w treści pokazuje wers z podświetloną frazą, a fraza bez
// polskich znaków podświetla oryginalne słowo z diakrytykami.
// Dane: pieśń „Nie ma problemu” i modlitwa „Modlitwa do św. Serapii” z seeda (ten sam
// w CI i lokalnie), bo tylko opublikowane, seedowane rekordy są widoczne publicznie.
import { test, expect } from '@playwright/test'

const RESULT_ROWS = '.q-page .q-list .q-item'
const HIGHLIGHT = 'mark'
const CAPTION = '.q-item__label--caption'

test.describe('Wyszukiwanie - ranking i fragment wersu', () => {
  test('trafienie w treści: pieśń pierwsza, wers z podświetloną frazą bez polskich znaków', async ({
    page,
  }) => {
    await page.goto('/spiewnik')
    await expect(page.locator(RESULT_ROWS).first()).toBeVisible({ timeout: 15000 })

    await page.locator('input[name="songbook-search"]').fill('ciezary swiata')

    // Podświetlenie pojawia się dopiero po wyszukaniu, więc nie łapie listy sprzed zapytania.
    const firstRow = page.locator(RESULT_ROWS).first()
    await expect(firstRow.locator(CAPTION).locator(HIGHLIGHT)).toHaveText('ciężary świata', {
      timeout: 15000,
    })
    await expect(firstRow).toContainText('Nie ma problemu')
    await expect(firstRow.locator(CAPTION)).toContainText('ciężary świata')
  })

  test('trafienie w tytule: pieśń na górze, podświetlony tytuł i bez wiersza z treścią', async ({ page }) => {
    await page.goto('/spiewnik')
    await expect(page.locator(RESULT_ROWS).first()).toBeVisible({ timeout: 15000 })

    await page.locator('input[name="songbook-search"]').fill('nie ma problemu')

    const firstRow = page.locator(RESULT_ROWS).first()
    await expect(firstRow.locator(HIGHLIGHT)).toHaveText('Nie ma problemu', { timeout: 15000 })
    await expect(firstRow.locator(CAPTION)).toHaveCount(0)
  })

  test('mobile: snippet 14 px, status wyników, X 44 px i chipy pod tekstem', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await page.goto('/spiewnik')
    await expect(page.locator(RESULT_ROWS).first()).toBeVisible({ timeout: 15000 })

    await page.locator('input[name="songbook-search"]').fill('ciezary swiata')
    const firstRow = page.locator(RESULT_ROWS).first()
    await expect(firstRow.locator(CAPTION).locator(HIGHLIGHT)).toHaveText('ciężary świata', {
      timeout: 15000,
    })
    await expect(page.getByTestId('songbook-search-status')).toHaveText('Znaleziono: 1')
    await expect(firstRow.locator(CAPTION)).toHaveCSS('font-size', '14px')

    const clear = page.locator('.q-field__focusable-action').first()
    await expect(clear).toHaveAttribute('aria-label', 'Wyczyść')
    const clearBox = await clear.boundingBox()
    expect(clearBox?.width ?? 0).toBeGreaterThanOrEqual(44)
    expect(clearBox?.height ?? 0).toBeGreaterThanOrEqual(44)

    const main = await firstRow.locator('.utd-result__main').boundingBox()
    const meta = await firstRow.locator('.utd-result__meta').boundingBox()
    expect(main).not.toBeNull()
    expect(meta).not.toBeNull()
    if (!main || !meta) return
    expect(meta.y).toBeGreaterThanOrEqual(main.y + main.height - 1)
  })

  test('modlitwa: fraza z treści pokazuje fragment z podświetleniem', async ({ page }) => {
    // Tryb publiczny renderuje do 200 pozycji; pod obciążeniem pełnej suity
    // pierwszy render przekraczał 30 s budżet testu.
    test.slow()
    await page.goto('/modlitwy')
    await expect(page.locator(RESULT_ROWS).first()).toBeVisible({ timeout: 15000 })

    const searchInput = page.locator('input[name="prayers-search"]')
    const firstRow = page.locator(RESULT_ROWS).first()
    // Przy zimnym starcie publiczna lista potrafi się jeszcze raz zainicjalizować
    // po wpisaniu frazy i wyczyścić pole; powtarzamy wpis, aż lista pokaże wynik.
    let searchApplied = false
    for (let attempt = 0; attempt < 3 && !searchApplied; attempt += 1) {
      await searchInput.fill('chroniac wdowe')
      searchApplied = await expect(firstRow)
        .toContainText('Modlitwa do św. Serapii', { timeout: 15_000 })
        .then(() => true)
        .catch(() => false)
    }
    await expect(firstRow).toContainText('Modlitwa do św. Serapii', { timeout: 15_000 })
    await expect(firstRow.locator(CAPTION).locator(HIGHLIGHT)).toHaveText('chroniąc wdowę', {
      timeout: 30_000,
    })
  })
})
