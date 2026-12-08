/**
 * Kopiowanie tekstu z fallbackiem dla WebView: `navigator.clipboard` bywa
 * niedostępny albo odrzuca żądanie bez uprawnień. Wtedy zostaje zaznaczenie
 * ukrytego pola i `document.execCommand('copy')`. Wynik `false` znaczy, że
 * użytkownik musi skopiować tekst ręcznie — wołający nie może kłamać o sukcesie.
 *
 * Jedyna kopia w repo (ADR-0068). Toast i komunikaty trzyma `useClipboard`.
 */
export const copyText = async (text: string): Promise<boolean> => {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Przechodzimy do fallbacku — WebView może odmówić bez interakcji.
    }
  }

  if (typeof document === 'undefined') return false
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  try {
    return typeof document.execCommand === 'function' && document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
  }
}
