// Dolny pasek: przypinanie i kolejność zakładek w Ustawieniach (issue #365, #433, ADR-0075).
// Gość testuje zakładki publiczne bez sesji i bez backendu. Test zalogowany
// (limit 7, zakładki wymagające logowania) działa na pełnym stosie w CI.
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
  test('domyślnie gość widzi Modlitwę i Śpiewnik, a w Ustawieniach sześć zakładek publicznych', async ({
    page,
  }) => {
    await page.goto('/ustawienia')

    await expect(page.getByTestId('settings-bottom-nav')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 2 z 7')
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
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 3 z 7')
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

  test('sześć przypiętych: pasek przewija się poziomo w środku, strona nie (ADR-0075)', async ({ page }) => {
    // Gość ma sześć zakładek publicznych, więc limit 7 osiągnie tylko zalogowany (test niżej).
    await page.setViewportSize({ width: 360, height: 640 })
    await page.goto('/ustawienia')
    for (const id of ['tlumacz', 'zapisane-offline', 'zapis', 'msza']) {
      await pinToggle(page, id).click()
    }

    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 6 z 7')
    await expect(barTabs(page)).toHaveCount(6)
    await expect(page.getByTestId('bottom-nav')).toHaveClass(/q-tabs--scrollable/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  // 360 px: najwęższy telefon z planu testów. 320 px: Z-22-03 (pięć pozycji bez przewijania).
  for (const width of [360, 320]) {
    test(`pięć przypiętych mieści się na ${width} px bez przewijania, a żadna zakładka nie wychodzi poza pasek`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 640 })
      await page.goto('/ustawienia')
      await pinToggle(page, 'tlumacz').click()
      await pinToggle(page, 'zapisane-offline').click()
      await pinToggle(page, 'zapis').click()

      await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 5 z 7')
      await expect(barTabs(page)).toHaveCount(5)
      await expect(page.getByTestId('bottom-nav')).toHaveClass(/q-tabs--not-scrollable/)
      // Z-22-03: scrollWidth <= clientWidth samego paska (nie tylko strony).
      expect(await page.getByTestId('bottom-nav').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
        true,
      )
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

      // Żadna zakładka nie wychodzi poza pasek (etykiety mogą się skracać ellipsis).
      const bar = await page.getByTestId('bottom-nav').boundingBox()
      expect(bar).not.toBeNull()
      for (let i = 0; i < 5; i += 1) {
        const tab = await barTabs(page).nth(i).boundingBox()
        expect(tab, `zakładka ${i}`).not.toBeNull()
        expect(tab!.x).toBeGreaterThanOrEqual(bar!.x - 0.5)
        expect(tab!.x + tab!.width).toBeLessThanOrEqual(bar!.x + bar!.width + 0.5)
        // Z-22-03: każda pozycja ma pełną nazwę dla czytnika ekranu.
        const name = ((await barTabs(page).nth(i).textContent()) ?? '').trim()
        expect(name, `zakładka ${i} ma etykietę`).not.toBe('')
        await expect(barTabs(page).nth(i)).toHaveAccessibleName(name)
      }
    })
  }

  test('przeciągnięcie uchwytem zmienia kolejność paska od razu i zostaje po odświeżeniu (ADR-0075)', async ({
    page,
  }) => {
    await page.goto('/ustawienia')
    await expect(barTabs(page)).toHaveCount(2)
    await expect(barTabs(page).nth(0)).toHaveAttribute('data-testid', 'bottom-nav-modlitwy')

    // Uchwyt Modlitwy może leżeć pod dolną krawędzią ekranu: przewijamy go do widoku,
    // bo współrzędne myszy poza viewportem trafiają w <html>, a nie w uchwyt.
    await page.getByTestId('settings-bottom-nav-handle-modlitwy').scrollIntoViewIfNeeded()
    // Tylko uchwyt blokuje przewijanie dotykiem (ADR-0075, pkt 3).
    expect(
      await page
        .getByTestId('settings-bottom-nav-handle-modlitwy')
        .evaluate((el) => getComputedStyle(el).touchAction),
    ).toBe('none')
    // Mysz i dotyk dają te same zdarzenia wskaźnika; uchwyt przeciąga Modlitwę na pozycję Śpiewnika.
    const from = await page.getByTestId('settings-bottom-nav-handle-modlitwy').boundingBox()
    const to = await page.getByTestId('settings-bottom-nav-handle-spiewnik').boundingBox()
    expect(from).not.toBeNull()
    expect(to).not.toBeNull()
    const startX = from!.x + from!.width / 2
    const startY = from!.y + from!.height / 2
    const endY = to!.y + to!.height / 2
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX, startY + 8, { steps: 2 })
    await page.mouse.move(startX, endY, { steps: 8 })
    await page.mouse.up()

    await expect(barTabs(page).nth(0)).toHaveAttribute('data-testid', 'bottom-nav-spiewnik')
    await expect(barTabs(page).nth(1)).toHaveAttribute('data-testid', 'bottom-nav-modlitwy')

    await page.reload()
    await expect(barTabs(page).nth(0)).toHaveAttribute('data-testid', 'bottom-nav-spiewnik')
  })

  test('przyciski w górę i w dół zmieniają kolejność klawiaturą, a fokus zostaje przy przesuwanym wierszu', async ({
    page,
  }) => {
    await page.goto('/ustawienia')

    await page.getByTestId('settings-bottom-nav-down-modlitwy').focus()
    await page.keyboard.press('Enter')
    await expect(barTabs(page).nth(0)).toHaveAttribute('data-testid', 'bottom-nav-spiewnik')
    // Modlitwa jest teraz ostatnia, więc „w dół” jest wyłączone i fokus przechodzi na „w górę”.
    await expect(page.getByTestId('settings-bottom-nav-up-modlitwy')).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(barTabs(page).nth(0)).toHaveAttribute('data-testid', 'bottom-nav-modlitwy')

    await page.reload()
    await expect(barTabs(page).nth(0)).toHaveAttribute('data-testid', 'bottom-nav-modlitwy')
  })

  test('minimum 1: ostatnia zakładka nie da się odpiąć, a komunikat tłumaczy dlaczego', async ({ page }) => {
    await page.goto('/ustawienia')

    await pinToggle(page, 'spiewnik').click()
    await pinToggle(page, 'tlumacz').click()
    await pinToggle(page, 'modlitwy').click()

    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 1 z 7')
    await expect(page.getByText('Musi zostać co najmniej jedna zakładka')).toBeVisible()
    await expect(pinToggle(page, 'tlumacz')).toHaveAttribute('aria-disabled', 'true')

    // Kliknięcie w wyłączony przełącznik nic nie zmienia.
    await pinToggle(page, 'tlumacz').click({ force: true })
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 1 z 7')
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
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 2 z 7')
    await expect(barTabs(page)).toHaveCount(2)
  })
})

// Dotyk: osobny kontekst z hasTouch, żeby CDP wysyłał prawdziwe zdarzenia dotyku (ADR-0075, pkt 3).
test.describe('dolny pasek - dotyk (gość)', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })
  // CDP (newCDPSession) istnieje tylko w Chromium; w WebKit test pomijamy z jawnym powodem.
  test.skip(({ browserName }) => browserName !== 'chromium', 'Dotyk przez CDP wymaga Chromium')

  test('przeciągnięcie palcem uchwytem zmienia kolejność paska i zostaje po odświeżeniu (ADR-0075)', async ({
    page,
  }) => {
    await page.goto('/ustawienia')
    await expect(barTabs(page)).toHaveCount(2)
    await expect(barTabs(page).nth(0)).toHaveAttribute('data-testid', 'bottom-nav-modlitwy')

    const handle = page.getByTestId('settings-bottom-nav-handle-modlitwy')
    await handle.scrollIntoViewIfNeeded()
    const from = await handle.boundingBox()
    const to = await page.getByTestId('settings-bottom-nav-handle-spiewnik').boundingBox()
    expect(from).not.toBeNull()
    expect(to).not.toBeNull()
    const x = from!.x + from!.width / 2
    const startY = from!.y + from!.height / 2
    const endY = to!.y + to!.height / 2

    // Zapamiętujemy typ pierwszego zdarzenia wskaźnika, żeby test nie przeszedł jako mysz.
    await page.evaluate(() => {
      const w = window as Window & { __pointerType?: string }
      document.addEventListener(
        'pointerdown',
        (e) => {
          w.__pointerType = e.pointerType
        },
        { capture: true, once: true },
      )
    })
    // Start dotyku, kilka ruchów palca w dół, koniec dotyku.
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: startY }] })
    for (let step = 1; step <= 8; step += 1) {
      const y = startY + ((endY - startY) * step) / 8
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

    expect(await page.evaluate(() => (window as Window & { __pointerType?: string }).__pointerType)).toBe(
      'touch',
    )

    await expect(barTabs(page).nth(0)).toHaveAttribute('data-testid', 'bottom-nav-spiewnik')
    await page.reload()
    await expect(barTabs(page).nth(0)).toHaveAttribute('data-testid', 'bottom-nav-spiewnik')
  })
})

test.describe('dolny pasek - zalogowany (pełny stos, CI)', () => {
  // Helper OTP ponawia z nowym adresem; 30 s nie mieściło dwóch prób w CI.
  test.describe.configure({ timeout: 120_000 })

  test('po zalogowaniu limit 7 obejmuje zakładki wymagające logowania; ósma nie da się przypiąć', async ({
    page,
  }) => {
    await loginAs(page, uniqueEmail('e2e-bottom-nav'))
    await page.goto('/ustawienia')

    // Domyślnie: Plan, Modlitwa, Śpiewnik, Mapa, Czat.
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 5 z 7')
    await expect(barTab(page, 'plan')).toBeVisible()
    await expect(barTab(page, 'chat')).toBeVisible()
    await expect(page.locator('[data-testid="settings-bottom-nav"] .q-item').first()).toContainText('Plan')

    // Szósta i siódma zakładka dają się przypiąć (limit 7).
    await pinToggle(page, 'dokumenty').click()
    await pinToggle(page, 'nagrania').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 7 z 7')

    // Pełny pasek: ósma zakładka nie da się przypiąć, a komunikat tłumaczy dlaczego.
    await expect(pinToggle(page, 'kontakt')).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByText('Pasek jest pełny')).toBeVisible()

    // Odpięcie Planu zwalnia miejsce.
    await pinToggle(page, 'plan').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 6 z 7')
    await expect(barTab(page, 'plan')).toHaveCount(0)
    await pinToggle(page, 'kontakt').click()
    await expect(barTab(page, 'kontakt')).toBeVisible()
  })

  test('na 360 px i przy 150% etykiety paska są jednoliniowe', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await loginAs(page, uniqueEmail('e2e-bottom-nav-labels'))
    await page.goto('/ustawienia')
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 5 z 7')
    // Długa nazwa z menu zamiast krótkiej domyślnej - sprawdza skracanie, nie tylko krótkie etykiety.
    await pinToggle(page, 'chat').click()
    await pinToggle(page, 'zapisane-offline').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 5 z 7')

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

  test('siedem przypiętych na 360 px: pasek przewija się poziomo, strona nie (ADR-0075)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await loginAs(page, uniqueEmail('e2e-bottom-nav-seven'))
    await page.goto('/ustawienia')
    await pinToggle(page, 'dokumenty').click()
    await pinToggle(page, 'nagrania').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 7 z 7')

    await expect(barTabs(page)).toHaveCount(7)
    await expect(page.getByTestId('bottom-nav')).toHaveClass(/q-tabs--scrollable/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test('wylogowanie: pasek gościa ma własne przypięcia, a przypięcia konta nie wpływają na gościa', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await loginAs(page, uniqueEmail('e2e-bottom-nav-scope'))
    await page.goto('/ustawienia')
    await pinToggle(page, 'plan').click()
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 4 z 7')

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
    await expect(page.getByTestId(COUNT)).toHaveText('Na pasku: 3 z 7')
  })
})
