/**
 * Fabryka użytkowników (T-03) — model domenowy z `@ordynariat/shared`.
 * Haseł nie ma (logowanie OTP, ADR-0003).
 */
import type { User } from '@ordynariat/shared'
import { createFactory } from './index.js'

export const makeUser = createFactory<User>((seq) => ({
  id: `test-user-${seq}`,
  email: `uzytkownik${seq}@example.com`,
  name: `Użytkownik Przykładowy ${seq}`,
  role: 'user',
  consentMarketing: false,
}))
