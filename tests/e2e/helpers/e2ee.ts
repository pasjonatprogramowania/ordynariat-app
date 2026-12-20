import { expect, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Szyfrowanie czatu (ADR-0060): w świeżym profilu przeglądarki pierwsze wejście do pokoju
 * pokazuje dialog. Dwa warianty:
 *  - pierwsza konfiguracja: jednorazowy kod odzyskiwania,
 *  - nowe urządzenie (konto demo ma już tożsamość na serwerze, a testy nie znają jej kodu):
 *    najpierw pasek „Historia szyfrowana jest niedostępna", a dialog otwiera „Przywróć kodem";
 *    scenariusz wybiera „Nie mam kodu" i zaczyna od nowa.
 * Zwraca kod odzyskiwania nowej tożsamości (albo `null`, gdy nic nie trzeba było robić —
 * tożsamość jest już w IndexedDB) i zatwierdza dialog, żeby nie zasłaniał reszty scenariusza.
 */
export const ackE2eeDialog = async (page: Page, timeoutMs = 4_000): Promise<string | null> => {
  const dialog = page.getByTestId('e2ee-dialog')
  try {
    await dialog.waitFor({ state: 'visible', timeout: timeoutMs })
  } catch {
    // Stan needs_recovery nie otwiera już dialogu sam; otwiera go dopiero akcja z paska.
    const openRecovery = page.getByTestId('e2ee-recover-open')
    if (!(await openRecovery.isVisible())) return null
    await openRecovery.click()
    await dialog.waitFor({ state: 'visible', timeout: timeoutMs })
  }
  const noCode = page.getByTestId('e2ee-no-code')
  if (await noCode.isVisible()) {
    await noCode.click()
    await page.getByTestId('e2ee-reset').click()
  }
  const code = page.getByTestId('e2ee-recovery-code')
  await code.waitFor({ state: 'visible', timeout: 20_000 })
  const value = (await code.innerText()).trim()
  // Zapis kodu trzeba świadomie potwierdzić: sam przycisk nie działa bez zaznaczenia.
  await expect(page.getByTestId('e2ee-ack')).toBeDisabled()
  await page.getByTestId('e2ee-ack-confirm').click()
  await expect(page.getByTestId('e2ee-ack')).toBeEnabled()
  await page.getByTestId('e2ee-ack').click()
  await dialog.waitFor({ state: 'hidden' })
  return value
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
