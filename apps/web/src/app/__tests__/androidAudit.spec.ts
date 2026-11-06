/**
 * Testy zachowań z audytu Android, których implementacje (A-04, A-05) nie są
 * jeszcze w bazie. Świadomie `skip`, żeby nie udawać pokrycia — po wdrożeniu
 * issue wystarczy usunąć `.skip`.
 */
import { describe, expect, it } from 'vitest'

describe('A-04/A-05 (oczekują wdrożenia)', () => {
  it.skip('zdarzenie online na document uruchamia flush kolejki (A-04)', () => {
    expect.fail('A-04: appData ma nasłuchiwać document, nie window.')
  })

  it.skip('sesje web i admin mają osobne klucze (A-05)', () => {
    expect.fail('A-05: SessionStore ma przyjmować prefiks ordynariat:web/admin.')
  })
})
