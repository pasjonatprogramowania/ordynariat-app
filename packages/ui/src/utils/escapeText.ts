/**
 * Escapowanie tekstu do HTML (R-07) - używane przy każdej interpolacji
 * do popupów Leaflet i innych miejsc składających HTML z danych.
 */
const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(text: string | null | undefined): string {
  if (text === null || text === undefined) return ''
  return String(text).replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char)
}
