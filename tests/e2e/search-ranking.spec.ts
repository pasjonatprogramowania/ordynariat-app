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
    await expect(page.locator(RESULT_ROWS).first()).toBeVisible()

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
    await expect(page.locator(RESULT_ROWS).first()).toBeVisible()

    await page.locator('input[name="songbook-search"]').fill('nie ma problemu')

    const firstRow = page.locator(RESULT_ROWS).first()
    await expect(firstRow.locator(HIGHLIGHT)).toHaveText('Nie ma problemu', { timeout: 15000 })
    await expect(firstRow.locator(CAPTION)).toHaveCount(0)
  })

  test('modlitwa: fraza z treści pokazuje fragment z podświetleniem', async ({ page }) => {
    await page.goto('/modlitwy')
    await expect(page.locator(RESULT_ROWS).first()).toBeVisible()

    await page.locator('input[name="prayers-search"]').fill('chroniac wdowe')

    const firstRow = page.locator(RESULT_ROWS).first()
    await expect(firstRow.locator(CAPTION).locator(HIGHLIGHT)).toHaveText('chroniąc wdowę', {
      timeout: 15000,
    })
    await expect(firstRow).toContainText('Modlitwa do św. Serapii')
  })
})
