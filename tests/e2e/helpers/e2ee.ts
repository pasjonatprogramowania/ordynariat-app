import { expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Pierwszy z podanych stanów: `id` = element widoczny, `!id` = element zniknął; null po czasie.
 * Jedno oczekiwanie zamiast kilku równoległych `waitFor`: gdy dwa naraz zauważą element
 * z `addLocatorHandler`, Playwright 1.64 gubi jedno i wisi ono do końca limitu.
 */
const firstState = async <T extends string>(page: Page, states: T[], timeout: number): Promise<T | null> => {
  const ids: string[] = states
  const found = await page
    .waitForFunction(
      (wanted) =>
        wanted.find((id) => {
          const shown = document.querySelector(`[data-testid="${id.replace('!', '')}"]`)?.checkVisibility({
            visibilityProperty: true,
          })
          return id.startsWith('!') ? !shown : shown
        }),
      ids,
      { timeout },
    )
    .catch(() => null)
  const value = await found?.jsonValue()
  return states.find((state) => state === value) ?? null
}

/**
 * Szyfrowanie czatu (ADR-0060): w świeżym profilu przeglądarki pierwsze wejście do pokoju
 * pokazuje dialog. Dwa warianty:
 *  - pierwsza konfiguracja: jednorazowy kod odzyskiwania,
 *  - nowe urządzenie (konto demo ma już tożsamość na serwerze, a testy nie znają jej kodu):
 *    najpierw pasek „Historia szyfrowana jest niedostępna", a dialog otwiera „Przywróć kodem";
 *    scenariusz wybiera „Nie mam kodu" i zaczyna od nowa.
 * Zwraca kod odzyskiwania nowej tożsamości (albo `null`, gdy nic nie trzeba było robić —
 * tożsamość jest już w IndexedDB) i zatwierdza dialog, żeby nie zasłaniał reszty scenariusza.
 * Panel „Twoje wiadomości są chronione” leży nad nagłówkiem pokoju i bywa, że przychodzi dopiero
 * po resecie, więc zamykamy go przyciskiem wtedy, gdy się pojawi. `onNotice` działa tuż przed zamknięciem.
 */
export const ackE2eeDialog = async (
  page: Page,
  timeoutMs = 4_000,
  onNotice?: () => Promise<unknown>,
): Promise<string | null> => {
  await page.addLocatorHandler(page.getByTestId('e2ee-auto-protected-notice'), async (notice) => {
    await onNotice?.()
    // Przeładowanie strony może zabrać panel w trakcie kliknięcia. Gdy panel zostanie na ekranie,
    // Playwright i tak czeka po obsłudze na jego zniknięcie i przerwie test.
    await notice
      .getByRole('button', { name: 'OK' })
      .click({ timeout: 5_000 })
      .catch(() => undefined)
  })
  const dialog = page.getByTestId('e2ee-dialog')
  const openRecovery = page.getByTestId('e2ee-recover-open')
  // ADR-0120: przy zapieczętowanej kopii auto-odzysku UI pokazuje tylko dyskretną
  // informację zamiast dialogu, więc czekamy na pierwszy z trzech możliwych stanów.
  const state = await firstState(
    page,
    ['e2ee-dialog', 'e2ee-auto-protected-notice', 'e2ee-recover-open'],
    timeoutMs,
  )
  if (state === 'e2ee-auto-protected-notice') {
    // Zwykłe oczekiwanie uruchamia obsługę panelu, a ta go zamyka.
    await page.getByTestId(state).waitFor({ state: 'hidden' })
    return null
  }
  if (state === 'e2ee-recover-open') {
    await openRecovery.click()
    await dialog.waitFor({ state: 'visible', timeout: timeoutMs })
  } else if (state === null) {
    // Stan needs_recovery nie otwiera już dialogu sam; otwiera go dopiero akcja z paska.
    if (!(await openRecovery.isVisible())) return null
    await openRecovery.click()
    await dialog.waitFor({ state: 'visible', timeout: timeoutMs })
  }
  const noCode = page.getByTestId('e2ee-no-code')
  const code = page.getByTestId('e2ee-recovery-code')
  if (await noCode.isVisible()) {
    await noCode.click()
    await page.getByTestId('e2ee-reset').click()
    // Reset z zapieczętowaną kopią kończy się zamknięciem dialogu bez pokazania kodu.
    const outcome = await firstState(page, ['e2ee-recovery-code', '!e2ee-dialog'], 20_000)
    if (outcome === '!e2ee-dialog') return null
    // Ani kod, ani zamknięty dialog w 20 s: nie udawaj sukcesu, bo błąd wyskoczy dopiero później.
    if (outcome === null) throw new Error('okno szyfrowania nie zamknęło się po resecie')
  } else {
    await code.waitFor({ state: 'visible', timeout: 20_000 })
  }
  const value = (await code.innerText()).trim()
  // Zapis kodu trzeba świadomie potwierdzić: sam przycisk nie działa bez zaznaczenia.
  await expect(page.getByTestId('e2ee-ack')).toBeDisabled()
  await page.getByTestId('e2ee-ack-confirm').click()
  await expect(page.getByTestId('e2ee-ack')).toBeEnabled()
  await page.getByTestId('e2ee-ack').click()
  await dialog.waitFor({ state: 'hidden' })
  return value
}

export const openCodeInput = async (page: Page): Promise<void> => {
  const expansion = page.getByTestId('e2ee-code-expansion')
  const input = page.getByTestId('e2ee-code-input')
  // Panel może się jeszcze renderować; bez prostszych dróg (passkey/QR/OTP) input jest widoczny od razu.
  await expansion.or(input).first().waitFor({ state: 'visible', timeout: 15_000 })
  if (!(await input.isVisible())) await expansion.click()
  await expect(input).toBeVisible({ timeout: 15_000 })
}

/**
 * Konto demo admina to superadmin bez przypisania, a superadmin bez członkostwa nie dostaje kluczy
 * pokoi (ADR-0060). Przypisanie do pielgrzymki robi z niego sztab, czyli członka jej pokoi.
 */
export const assignStaffToPilgrimage = async (
  request: APIRequestContext,
  auth: { token: string; record: { id: string; assigned_pilgrimage?: string } },
  pilgrimageId: string,
): Promise<void> => {
  if (auth.record.assigned_pilgrimage === pilgrimageId) return
  const res = await request.patch(`/api/collections/users/records/${auth.record.id}`, {
    headers: { Authorization: auth.token },
    data: { assigned_pilgrimage: pilgrimageId },
  })
  expect(res.ok(), 'przypisanie admina do pielgrzymki').toBe(true)
}
