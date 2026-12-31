/**
 * Dzieli treść modlitwy na sekcje po kilka zdań - czytelne akapity zamiast ściany tekstu.
 */
export function splitPrayerSections(body: string, sentencesPerSection = 3): string[] {
  const normalized = body.replace(/\s+/g, ' ').trim()
  if (!normalized) return []

  // Tekst nie ma już znaków nowej linii, więc `\n` bezpiecznie oznacza granicę zdań.
  const sentences = normalized.replace(/([.!?]) (?=[A-ZĄĆĘŁŃÓŚŹŻ„"«])/gu, '$1\n').split('\n')
  const size = Math.max(1, Math.floor(sentencesPerSection))
  const sections: string[] = []

  for (let index = 0; index < sentences.length; index += size) {
    sections.push(sentences.slice(index, index + size).join(' '))
  }

  return sections
}
