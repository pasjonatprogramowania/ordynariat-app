/**
 * Dzieli treść modlitwy na sekcje po kilka zdań - czytelne akapity zamiast ściany tekstu.
 */
export function splitPrayerSections(body: string, sentencesPerSection = 3): string[] {
  const normalized = body.replace(/\s+/g, ' ').trim()
  if (!normalized) return []

  const sentences = normalized.split(/(?<=[.!?]) (?=[A-ZĄĆĘŁŃÓŚŹŻ„"«])/u)
  const size = Math.max(1, Math.floor(sentencesPerSection))
  const sections: string[] = []

  for (let index = 0; index < sentences.length; index += size) {
    sections.push(sentences.slice(index, index + size).join(' '))
  }

  return sections
}
