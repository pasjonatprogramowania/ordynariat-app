/**
 * Prośba o trwały magazyn (A-04). W WebView i przeglądarce bez wsparcia
 * funkcja jest cichym brakiem akcji - zapis działa, tylko może zostać
 * wyczyszczony przez system przy braku miejsca.
 */
export const requestPersistentStorage = async (): Promise<boolean> => {
  try {
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
    if (!storage?.persist) return false
    if (await storage.persisted()) return true
    return await storage.persist()
  } catch {
    return false
  }
}
