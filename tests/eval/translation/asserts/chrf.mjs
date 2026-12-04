/**
 * chrF++ (Popović 2017): F-beta (beta=2) z n-gramów znakowych 1–6 i słownych 1–2.
 * Metryka niezależna od LLM; `pass` zawsze true — liczy się wynik w metryce `chrf`.
 */
const ngrams = (tokens, n) => {
  const counts = new Map()
  for (let i = 0; i + n <= tokens.length; i += 1) {
    const gram = tokens.slice(i, i + n).join('\u0001')
    counts.set(gram, (counts.get(gram) ?? 0) + 1)
  }
  return counts
}

const fScore = (hyp, ref, beta) => {
  let match = 0
  let hypTotal = 0
  let refTotal = 0
  for (const count of hyp.values()) hypTotal += count
  for (const count of ref.values()) refTotal += count
  for (const [gram, count] of hyp) match += Math.min(count, ref.get(gram) ?? 0)
  if (!hypTotal || !refTotal || !match) return 0
  const precision = match / hypTotal
  const recall = match / refTotal
  return ((1 + beta ** 2) * precision * recall) / (beta ** 2 * precision + recall)
}

export function chrfPlusPlus(hypothesis, reference) {
  const chars = (text) => [...text.replace(/\s+/g, '')]
  const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []
  const scores = []
  for (let n = 1; n <= 6; n += 1)
    scores.push(fScore(ngrams(chars(hypothesis), n), ngrams(chars(reference), n), 2))
  for (let n = 1; n <= 2; n += 1)
    scores.push(fScore(ngrams(words(hypothesis), n), ngrams(words(reference), n), 2))
  return scores.reduce((sum, value) => sum + value, 0) / scores.length
}

export default (output, context) => {
  const score = chrfPlusPlus(String(output), String(context.vars.reference))
  return { pass: true, score, reason: `chrF++ = ${(score * 100).toFixed(1)}` }
}
