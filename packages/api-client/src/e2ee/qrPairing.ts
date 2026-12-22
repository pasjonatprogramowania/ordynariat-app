/**
 * Issue #723: parowanie urządzeń QR w czacie E2E (zero-knowledge).
 * Format QR jest walidowany w całości przed użyciem - kod z QR-a jest danymi
 * niezaufanymi (może pochodzić z podmienionego obrazka), więc każdy segment ma
 * ścisły kształt, a transport tylko przekazuje dane do API.
 */
import { z } from 'zod'
import type { PocketBaseClient } from '../client.js'

const QR_PREFIX = 'ordynariat-e2ee-pair'
const QR_VERSION = 'v1'
const MIN_EPHEMERAL_PUB = 40
const MAX_EPHEMERAL_PUB = 200

const pairingPayloadSchema = z.object({
  pairingId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  ephemeralPub: z
    .string()
    .min(MIN_EPHEMERAL_PUB)
    .max(MAX_EPHEMERAL_PUB)
    .regex(/^[A-Za-z0-9+/=]+$/),
  verifyCode: z.string().regex(/^\d{4}$/),
})

export type QrPairingPayload = z.infer<typeof pairingPayloadSchema>

/** Buduje treść QR. Rzuca, gdy dane są niepełne - nie chcemy kodu, którego nie da się odczytać. */
export const encodeQrPairingPayload = (data: QrPairingPayload): string => {
  const parsed = pairingPayloadSchema.parse(data)
  return [QR_PREFIX, QR_VERSION, parsed.pairingId, parsed.ephemeralPub, parsed.verifyCode].join(':')
}

/** Czyta treść QR; `null` dla nieznanego formatu, wersji lub śmieci. */
export const parseQrPairingPayload = (raw: string): QrPairingPayload | null => {
  if (typeof raw !== 'string') return null
  const parts = raw.trim().split(':')
  if (parts.length !== 5) return null
  if (parts[0] !== QR_PREFIX || parts[1] !== QR_VERSION) return null
  const result = pairingPayloadSchema.safeParse({
    pairingId: parts[2],
    ephemeralPub: parts[3],
    verifyCode: parts[4],
  })
  return result.success ? result.data : null
}

export interface QrPairingCreated {
  id: string
  verifyCode: string
  expiresAt: string
}

export interface QrPairingApproveInput {
  pairingId: string
  verifyCode: string
  wrappedPayload: string
}

/** 202 = telefon czeka na zatwierdzenie; 200 = ładunek odebrany (serwer czyści go od razu). */
export type QrPairingConsumeResult = { status: 'pending' } | { status: 'completed'; wrappedPayload: string }

export interface QrPairingTransport {
  createPairing(ephemeralPub: string): Promise<QrPairingCreated>
  approvePairing(input: QrPairingApproveInput): Promise<{ ok: boolean }>
  consumePairing(pairingId: string): Promise<QrPairingConsumeResult>
}

const PAIRINGS_PATH = '/api/ordynariat/chat/e2ee/pairings'

export const createQrPairingTransport = (client: PocketBaseClient): QrPairingTransport => ({
  createPairing: (ephemeralPub) => client.post<QrPairingCreated>(PAIRINGS_PATH, { ephemeralPub }),
  approvePairing: ({ pairingId, verifyCode, wrappedPayload }) =>
    client.post<{ ok: boolean }>(`${PAIRINGS_PATH}/${encodeURIComponent(pairingId)}/approve`, {
      verifyCode,
      wrappedPayload,
    }),
  consumePairing: (pairingId) =>
    client.post<QrPairingConsumeResult>(`${PAIRINGS_PATH}/${encodeURIComponent(pairingId)}/consume`, {}),
})
