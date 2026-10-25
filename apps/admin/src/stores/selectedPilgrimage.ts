/**
 * Utrwalenie kontekstu panelu - wybór organizatora żyje pod osobnym kluczem
 * niż kontekst pielgrzyma (`ordynariat:pilgrimage`), bo to inny kontekst
 * na tym samym urządzeniu (E3-03).
 */
export const ADMIN_PILGRIMAGE_KEY = 'ordynariat:admin:pilgrimage'

export interface StoredAdminPilgrimage {
  id: string
  name: string
  selectedAt: string
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const storage = (override?: StorageLike | null): StorageLike | null => {
  if (override !== undefined) return override
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Odczyt wyboru; uszkodzony wpis to brak wyboru (nie błąd). */
export const readStoredPilgrimage = (override?: StorageLike | null): StoredAdminPilgrimage | null => {
  const raw = storage(override)?.getItem(ADMIN_PILGRIMAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<StoredAdminPilgrimage>
    if (typeof parsed.id !== 'string' || parsed.id.length === 0) return null
    return {
      id: parsed.id,
      name: typeof parsed.name === 'string' ? parsed.name : '',
      selectedAt: typeof parsed.selectedAt === 'string' ? parsed.selectedAt : '',
    }
  } catch {
    return null
  }
}

export const writeStoredPilgrimage = (value: StoredAdminPilgrimage, override?: StorageLike | null): void => {
  try {
    storage(override)?.setItem(ADMIN_PILGRIMAGE_KEY, JSON.stringify(value))
  } catch {
    /* tryb prywatny - wybór żyje tylko w pamięci */
  }
}

export const clearStoredPilgrimage = (override?: StorageLike | null): void => {
  try {
    storage(override)?.removeItem(ADMIN_PILGRIMAGE_KEY)
  } catch {
    /* brak storage - nic do czyszczenia */
  }
}
