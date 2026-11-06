/**
 * Wspólne rozpoznanie braku miejsca w magazynie przeglądarki (A-04).
 * `QuotaExceededError` przychodzi z localStorage i IndexedDB, a przeglądarki
 * historyczne używają też nazw prefiksowanych.
 */
export const isQuotaExceededError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false
  const name = (error as { name?: unknown }).name
  return (
    name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || name === 'QUOTA_EXCEEDED_ERR'
  )
}
