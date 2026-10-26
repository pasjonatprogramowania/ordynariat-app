/**
 * Maskowanie adresu e-mail w logach (R-05, ADR-0010 pkt 9).
 *
 * Zasady: zachowaj pierwszą literę części lokalnej i całą domenę.
 * Adres jednoliterowy: `*@example.com`. Nigdy nie rzuca.
 */
export function maskEmail(email: string | null | undefined): string {
  if (email === null || email === undefined) return '***'
  const value = String(email).trim()
  if (value === '' || value.indexOf('@') <= 0) return '***'
  const at = value.lastIndexOf('@')
  const local = value.slice(0, at)
  const domain = value.slice(at + 1)
  if (!domain) return '***'
  const first = local.charAt(0)
  if (!first) return `*@${domain}`
  if (local.length === 1) return `*@${domain}`
  return `${first}***@${domain}`
}
