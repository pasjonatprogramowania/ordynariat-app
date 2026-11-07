// Smoke test stosu (D-07, D-10): healthz, strona główna, panel i deep-link.
// Selektory celowo niezależne od treści (id #app), żeby test nie pękał
// przy zmianie tekstów. HTTP przez request, render tylko przez page.
import { test, expect } from '@playwright/test'

test('GET /healthz zwraca 200 i treść ok', async ({ request }) => {
  const odpowiedz = await request.get('/healthz')
  expect(odpowiedz.status()).toBe(200)
  expect((await odpowiedz.text()).trim()).toBe('ok')
})

test('strona główna ładuje aplikację (widoczny #app)', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#app')).toBeVisible()
})

test('/plan bez sesji przekierowuje do logowania, nie pokazuje pustego planu', async ({ page }) => {
  await page.goto('/plan')
  // Strażnik (router/guards.ts) wyprzedza EmptyState z PlanView: gość ląduje na logowaniu.
  await expect(page).toHaveURL(/\/logowanie/)
  await expect(page.getByTestId('login-email-input')).toBeVisible()
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await expect(page.getByTestId('plan-empty')).toBeHidden()
})

test('/admin/ ładuje panel (status 200 i widoczny #app)', async ({ page }) => {
  const odpowiedz = await page.goto('/admin/')
  expect(odpowiedz?.status()).toBe(200)
  await expect(page.locator('#app')).toBeVisible()
})

test('deep-link /spiewnik/barka zwraca 200 i aplikację (fallback SPA)', async ({ page }) => {
  const odpowiedz = await page.goto('/spiewnik/barka')
  expect(odpowiedz?.status()).toBe(200)
  await expect(page.locator('#app')).toBeVisible()
})
