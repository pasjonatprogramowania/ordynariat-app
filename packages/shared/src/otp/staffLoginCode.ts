/**
 * Kod logowania wygenerowany przez personel panelu (ADR-0097).
 *
 * Odpowiedź `POST /api/ordynariat/staff/login-code`: sam kod pokazujemy
 * personelowi raz, a `otpId` służy wyłącznie do weryfikacji standardowym
 * `auth-with-otp`. Nigdzie nie zapisujemy kodu trwale.
 */
import { z } from 'zod'

export const staffLoginCodeSchema = z.object({
  otpId: z.string().min(1),
  code: z.string().regex(/^\d{4,12}$/),
  expiresAt: z.string().min(1),
})

export type StaffLoginCode = z.infer<typeof staffLoginCodeSchema>
