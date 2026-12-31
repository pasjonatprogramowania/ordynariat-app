/**
 * Dzieli treść modlitwy na czytelne sekcje po kilka zdań.
 *
 * Normalizuje białe znaki, tnie po `[.!?]` poprzedzonym spacją i wielką literą
 * (także polską) lub cudzysłowem, a następnie grupuje zdania w sekcje.
 * Zwraca pustą tablicę dla pustego tekstu.
 */
export function splitPrayerSections(body: string, sentencesPerSection = 3): string[] {
  const text = body.replace(/\s+/g, ' ').trim()
  if (!text) return []

  const size = Math.max(1, Math.floor(sentencesPerSection))
  // Tekst nie ma już znaków nowej linii, więc `\n` bezpiecznie oznacza granicę zdań.
  const sentences = text.replace(/([.!?]) (?=[A-ZĄĆĘŁŃÓŚŹŻ„"«])/gu, '$1\n').split('\n')
  const sections: string[] = []
  for (let index = 0; index < sentences.length; index += size) {
    sections.push(sentences.slice(index, index + size).join(' '))
  }
  return sections
}
