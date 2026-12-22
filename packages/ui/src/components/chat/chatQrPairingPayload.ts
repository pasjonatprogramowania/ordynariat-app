/**
 * Format kodu QR parowania E2EE (komputer ↔ telefon): jednoznaczny prefiks,
 * identyfikator parowania, 4-cyfrowy kod kontrolny i efemeryczny klucz publiczny.
 * Czysty helper bez zależności od sieci i UI.
 */
export interface PairingQrData {
  pairingId: string
  verifyCode: string
  ephemeralPub: string
}

export type PairingQrParseResult =
  { ok: true; data: PairingQrData } | { ok: false; reason: 'foreign' | 'invalid' }

const PREFIX = 'ordynariat-e2ee-pair:v1:'
const VERIFY_CODE_RE = /^\d{4}$/

export const encodePairingQr = (input: PairingQrData): string =>
  `${PREFIX}${input.pairingId}:${input.verifyCode}:${input.ephemeralPub}`

export const parsePairingQr = (raw: string): PairingQrParseResult => {
  const value = raw.trim()
  if (!value.startsWith(PREFIX)) return { ok: false, reason: 'foreign' }
  const [pairingId = '', verifyCode = '', ...rest] = value.slice(PREFIX.length).split(':')
  const ephemeralPub = rest.join(':')
  if (!pairingId || !VERIFY_CODE_RE.test(verifyCode) || !ephemeralPub) {
    return { ok: false, reason: 'invalid' }
  }
  return { ok: true, data: { pairingId, verifyCode, ephemeralPub } }
}
