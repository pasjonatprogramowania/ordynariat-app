// Dolny pasek: przypinanie zakładek w Ustawieniach (issue #365).
// Gość testuje zakładki publiczne bez sesji i bez backendu. Test zalogowany
// (limit 5, zakładki wymagające logowania) działa na pełnym stosie w CI.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'

const COUNT = 'settings-bottom-nav-count'
const pinToggle = (page: Page, id: string): Locator => page.getByTestId(`settings-bottom-nav-${id}`)
const barTab = (page: Page, id: string): Locator => page.getByTestId(`bottom-nav-${id}`)
const barTabs = (page: Page): Locator => page.getByTestId('bottom-nav').locator('.q-tab')

// Dolny pasek jest tylko na telefonie (AppShell: QFooter lt-md); bez tego widoku testy nie widzą paska.
test.use({ viewport: { width: 390, height: 844 } })

test.describe('dolny pasek - gość (zakładki publiczne)', () => {
  test('domyślnie gość widzi Modlitwę i Śpiewnik, a w Ustawieniach pięć zakładek publicznych', async ({
    page,
  }) => {
    await page.goto('/ustawienia')

    await expect(page.getByTestId('settings-bottom-nav')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 2 z 5')
    await expect(barTabs(page)).toHaveCount(2)
    await expect(barTab(page, 'modlitwy')).toBeVisible()
    await expect(barTab(page, 'spiewnik')).toBeVisible()
    // Zakładki wymagające logowania nie są pokazywane gościowi.
    await expect(pinToggle(page, 'plan')).toHaveCount(0)
    await expect(pinToggle(page, 'tlumacz')).toBeVisible()
  })

  test('przypięcie w Ustawieniach pojawia się na pasku po przeładowaniu, odpięcie znika', async ({
    page,
  }) => {
    await page.goto('/ustawienia')

    await pinToggle(page, 'tlumacz').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 3 z 5')
    await expect(barTab(page, 'tlumacz')).toBeVisible()

    await page.reload()
    await expect(barTab(page, 'tlumacz')).toBeVisible()
    await expect(pinToggle(page, 'tlumacz')).toHaveAttribute('aria-checked', 'true')

    await pinToggle(page, 'tlumacz').click()
    await expect(barTab(page, 'tlumacz')).toHaveCount(0)

    await page.reload()
    await expect(barTab(page, 'tlumacz')).toHaveCount(0)
    await expect(barTabs(page)).toHaveCount(2)
  })

  test('przypięta zakładka na pasku otwiera jej ekran', async ({ page }) => {
    await page.goto('/ustawienia')
    await pinToggle(page, 'tlumacz').click()

    await barTab(page, 'tlumacz').click()
    await expect(page).toHaveURL(/\/tlumacz$/)
  })

  test('limit 5: przy pełnym pasku nieprzypięte przełączniki są wyłączone i jest wyjaśnienie', async ({
    page,
  }) => {
    // 360 px to najwęższy telefon z planu (Z-22): pięć zakładek musi się w nim zmieścić.
    await page.setViewportSize({ width: 360, height: 640 })
    await page.goto('/ustawienia')
    // Gość ma pięć zakładek publicznych; po przypięciu trzech pozostałych pasek jest pełny.
    await pinToggle(page, 'tlumacz').click()
    await pinToggle(page, 'zapisane-offline').click()
    await pinToggle(page, 'zapis').click()

    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 5 z 5')
    await expect(page.getByText('Pasek jest pełny')).toBeVisible()
    await expect(barTabs(page)).toHaveCount(5)

    // Żadna zakładka nie wychodzi poza pasek (etykiety mogą się skracać ellipsis).
    const bar = await page.getByTestId('bottom-nav').boundingBox()
    expect(bar).not.toBeNull()
    for (let i = 0; i < 5; i += 1) {
      const tab = await barTabs(page).nth(i).boundingBox()
      expect(tab, `zakładka ${i}`).not.toBeNull()
      expect(tab!.x).toBeGreaterThanOrEqual(bar!.x - 0.5)
      expect(tab!.x + tab!.width).toBeLessThanOrEqual(bar!.x + bar!.width + 0.5)
    }
  })

  test('minimum 1: ostatnia zakładka nie da się odpiąć, a komunikat tłumaczy dlaczego', async ({ page }) => {
    await page.goto('/ustawienia')

    await pinToggle(page, 'spiewnik').click()
    await pinToggle(page, 'tlumacz').click()
    await pinToggle(page, 'modlitwy').click()

    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 1 z 5')
    await expect(page.getByText('Musi zostać co najmniej jedna zakładka')).toBeVisible()
    await expect(pinToggle(page, 'tlumacz')).toHaveAttribute('aria-disabled', 'true')

    // Kliknięcie w wyłączony przełącznik nic nie zmienia.
    await pinToggle(page, 'tlumacz').click({ force: true })
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 1 z 5')
    await expect(barTabs(page)).toHaveCount(1)
  })

  test('przełącznik, wiersz ustawień i przycisk resetu mają strefę dotyku co najmniej 44 px', async ({
    page,
  }) => {
    await page.goto('/ustawienia')
    const row = page.locator('.q-item', { has: pinToggle(page, 'tlumacz') })
    const box = await row.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)

    const reset = await page.getByTestId('settings-bottom-nav-reset').boundingBox()
    expect(reset?.height ?? 0).toBeGreaterThanOrEqual(44)

    const fontSize = async (testId: string): Promise<number> =>
      page.getByTestId(testId).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(await fontSize('settings-bottom-nav-hint')).toBeGreaterThanOrEqual(16)
    expect(await fontSize('settings-bottom-nav-count')).toBeGreaterThanOrEqual(16)
  })

  test('przywróć domyślne wraca do dwóch zakładek publicznych na pasku', async ({ page }) => {
    await page.goto('/ustawienia')
    await pinToggle(page, 'tlumacz').click()
    await expect(barTabs(page)).toHaveCount(3)

    await page.getByTestId('settings-bottom-nav-reset').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 2 z 5')
    await expect(barTabs(page)).toHaveCount(2)
  })
})

test.describe('dolny pasek - zalogowany (pełny stos, CI)', () => {
  // Helper OTP ponawia z nowym adresem; 30 s nie mieściło dwóch prób w CI.
  test.describe.configure({ timeout: 120_000 })

  test('po zalogowaniu limit 5 obejmuje zakładki wymagające logowania', async ({ page }) => {
    await loginAs(page, uniqueEmail('e2e-bottom-nav'))
    await page.goto('/ustawienia')

    // Domyślnie: Plan, Modlitwa, Śpiewnik, Mapa, Czat.
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 5 z 5')
    await expect(barTab(page, 'plan')).toBeVisible()
    await expect(barTab(page, 'chat')).toBeVisible()
    await expect(page.locator('[data-testid="settings-bottom-nav"] .q-item').first()).toContainText('Plan')

    // Pełny pasek: Dokumenty nie da się przypiąć.
    await expect(pinToggle(page, 'dokumenty')).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByText('Pasek jest pełny')).toBeVisible()

    // Odpięcie Planu zwalnia miejsce.
    await pinToggle(page, 'plan').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 4 z 5')
    await expect(barTab(page, 'plan')).toHaveCount(0)
    await pinToggle(page, 'dokumenty').click()
    await expect(barTab(page, 'dokumenty')).toBeVisible()
  })

  test('na 360 px i przy 150% etykiety paska są jednoliniowe', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await loginAs(page, uniqueEmail('e2e-bottom-nav-labels'))
    await page.goto('/ustawienia')
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 5 z 5')
    // Długa nazwa z menu zamiast krótkiej domyślnej - sprawdza skracanie, nie tylko krótkie etykiety.
    await pinToggle(page, 'chat').click()
    await pinToggle(page, 'zapisane-offline').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 5 z 5')

    const labels = page.getByTestId('bottom-nav').locator('.q-tab__label')
    await expect(labels).toHaveCount(5)
    const singleLineAndNoOverflow = async (): Promise<void> => {
      for (let i = 0; i < 5; i += 1) {
        // Wiersze tekstu przez Range - getClientRects() bloku <div> zawsze zwraca 1.
        const lines = await labels.nth(i).evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
        })
        expect(lines).toBe(1)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    }
    await singleLineAndNoOverflow()

    await page.evaluate(() => {
      const key = 'ordynariat:prefs'
      const raw = localStorage.getItem(key)
      const prefs = raw ? JSON.parse(raw) : {}
      localStorage.setItem(key, JSON.stringify({ ...prefs, dark: false, fontScale: 150, locale: 'pl' }))
    })
    await page.reload()
    await expect(page.getByTestId('settings-bottom-nav')).toBeVisible()
    await singleLineAndNoOverflow()
  })

  test('wylogowanie: pasek gościa ma własne przypięcia, a przypięcia konta nie wpływają na gościa', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await loginAs(page, uniqueEmail('e2e-bottom-nav-scope'))
    await page.goto('/ustawienia')
    await pinToggle(page, 'plan').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 4 z 5')

    // Wylogowanie jak użytkownik: menu, „Wyloguj”, potwierdzenie.
    await page.getByRole('button', { name: 'Otwórz menu' }).click()
    const logout = page.getByTestId('nav-drawer').getByText('Wyloguj', { exact: true })
    // Lista menu jest dłuższa niż ekran telefonu (390×844): „Wyloguj” leży poniżej, trzeba ją przewinąć.
    await logout.scrollIntoViewIfNeeded()
    // Szuflada wjeżdża animacją: klikamy dopiero, gdy element jest na wierzchu w punkcie kliknięcia.
    await expect
      .poll(async () => {
        const box = await logout.boundingBox()
        if (!box) return ''
        return page.evaluate(
          ([x, y]) => document.elementFromPoint(x, y)?.textContent?.trim() ?? '',
          [box.x + box.width / 2, box.y + box.height / 2],
        )
      })
      .toBe('Wyloguj')
    await logout.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Wyloguj', exact: true }).click()
    // Wylogowanie kończy się przejściem na logowanie - dopiero wtedy sesja jest wyczyszczona.
    await expect(page).toHaveURL(/\/logowanie/)

    await page.goto('/ustawienia')
    await expect(barTabs(page)).toHaveCount(2)
    await expect(pinToggle(page, 'plan')).toHaveCount(0)
    await pinToggle(page, 'tlumacz').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 3 z 5')
  })
})
