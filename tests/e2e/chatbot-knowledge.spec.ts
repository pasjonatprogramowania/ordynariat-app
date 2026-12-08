/**
 * Baza wiedzy asystenta (#362): to, co chatbot-knowledge.md mówi pielgrzymowi,
 * sprawdzane w przeglądarce tak, jak robi to użytkownik: menu, dolny pasek,
 * przekierowania dla gościa, etykiety na ekranach i przejście po zalogowaniu.
 * Etykiety w teście pochodzą z pl.json; spójność bazy wiedzy pilnuje check-chatbot-knowledge.
 */
import { expect, test, type Page } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'

// Pielgrzym używa telefonu (AGENTS.md § 14): menu ☰ i dolny pasek działają jak u niego.
test.use({ viewport: { width: 390, height: 844 } })

const GATED_ROUTES = [
  '/plan',
  '/mapa',
  '/chat',
  '/aktualnosci',
  '/dokumenty',
  '/kontakt',
  '/asystent',
  '/opinia-anonimowa',
  '/moje-konto',
]

const PUBLIC_PAGES: [string, string[]][] = [
  ['/ustawienia', ['Motyw', 'Rozmiar tekstu']],
  ['/tlumacz', ['Modele offline', 'Język źródłowy', 'Język docelowy']],
  ['/zapisane-offline', ['Zapisane offline']],
  ['/logowanie', ['Adres e-mail', 'Wyślij kod']],
]

/** Otwiera menu ☰ (na szerokim ekranie drawer może być już otwarty). */
async function openMenu(page: Page) {
  const drawer = page.getByTestId('nav-drawer')
  if (!(await drawer.isVisible())) {
    await page.getByRole('toolbar').getByLabel('Otwórz menu').click()
  }
  await expect(drawer).toBeVisible()
  return drawer
}

test.describe('baza wiedzy: gość', () => {
  test('menu zawiera pozycje z sekcji „Menu i dolny pasek”', async ({ page }) => {
    await page.goto('/ustawienia')
    const drawer = await openMenu(page)

    for (const label of [
      'Zapisz się',
      'Profil pielgrzyma',
      'Tłumacz offline',
      'Zapisane offline',
      'Kontakt',
      'Asystent',
      'Ustawienia',
      'Logowanie',
    ]) {
      await expect(drawer.getByText(label, { exact: true })).toBeVisible()
    }
  })

  test('dolny pasek na telefonie ma pięć zakładek', async ({ page }) => {
    // Domyślne pięć zakładek jest dla zalogowanego; gość ma dwie (bottom-nav-pinning).
    await loginAs(page, uniqueEmail('e2e-bar'))
    await page.goto('/ustawienia')

    for (const label of ['Plan', 'Modlitwa', 'Śpiewnik', 'Mapa', 'Czat']) {
      await expect(page.getByTestId('bottom-nav').getByText(label, { exact: true })).toBeVisible()
    }
  })

  test('ikona koła zębatego otwiera Ustawienia', async ({ page }) => {
    // Strona publiczna z górnym paskiem; /plan przekierowuje gościa na logowanie, gdzie paska nie ma.
    await page.goto('/tlumacz')
    // Przycisk z `:to` renderuje się jako link, nie jako button.
    await page.getByRole('link', { name: 'Ustawienia' }).first().click()

    await expect(page).toHaveURL(/\/ustawienia/)
    await expect(page.getByText('Rozmiar tekstu', { exact: true })).toBeVisible()
  })

  for (const route of GATED_ROUTES) {
    test(`${route} wymaga logowania i przekierowuje na Logowanie`, async ({ page }) => {
      await page.goto(route)

      await expect(page).toHaveURL(/\/logowanie/)
      await expect(page.getByTestId('login-email-input')).toBeVisible()
    })
  }

  for (const [route, labels] of PUBLIC_PAGES) {
    test(`${route} pokazuje etykiety z bazy wiedzy`, async ({ page }) => {
      await page.goto(route)

      for (const label of labels) {
        await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
      }
    })
  }

  test('nieznany adres pokazuje „Nie znaleziono strony” z przyciskiem „Plan pielgrzymki”', async ({
    page,
  }) => {
    await page.goto('/to-nie-istnieje')

    await expect(page.getByText('Nie znaleziono strony', { exact: true })).toBeVisible()
    await expect(page.getByText('Plan pielgrzymki', { exact: true }).first()).toBeVisible()
  })
})

test.describe('baza wiedzy: po zalogowaniu', () => {
  test('menu prowadzi do Asystenta po zalogowaniu', async ({ page }) => {
    await loginAs(page, uniqueEmail('kb362-menu'))
    await page.goto('/ustawienia')
    const drawer = await openMenu(page)

    await expect(drawer.getByText('Wyloguj', { exact: true })).toBeVisible()
    await drawer.getByTestId('nav-assistant').click()
    await expect(page).toHaveURL(/\/asystent/)
    await expect(page.getByText('Asystent w tym telefonie', { exact: true })).toBeVisible()
  })

  test('zakładki z instrukcji mają opisane przyciski i pola', async ({ page }) => {
    const email = uniqueEmail('kb362-tabs')
    await loginAs(page, email)

    await page.goto('/asystent')
    await expect(page.getByRole('button', { name: 'Użyj OpenRoutera (model w internecie)' })).toBeVisible()
    await page.getByRole('button', { name: 'Użyj OpenRoutera (model w internecie)' }).click()
    await expect(page.getByRole('button', { name: 'Włącz asystenta' })).toBeVisible()

    // Anonimowe opinie można wyłączyć w konfiguracji; wtedy strona mówi to wprost (sekcja „Gdy nie działa”).
    await page.goto('/opinia-anonimowa')
    await expect(
      page
        .getByText('Czego dotyczy opinia', { exact: true })
        .or(page.getByText('Anonimowa opinia jest wyłączona.', { exact: true })),
    ).toBeVisible()

    await page.goto('/mapa')
    await expect(page.getByRole('link', { name: 'Lista dodanych punktów' })).toBeVisible()

    await page.goto('/moje-konto')
    // Bez zapisu na pielgrzymkę strona pokazuje samo konto (adres e-mail); sekcje zapisu są tylko dla zapisanych.
    await expect(page.getByText(email, { exact: true })).toBeVisible()
  })
})
