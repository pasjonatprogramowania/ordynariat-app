/** Każda liczba z tłumaczenia wzorcowego (godziny, numery, ceny) jest w wyniku. */
export default (output, context) => {
  const text = String(output)
  const missing = (String(context.vars.reference).match(/\d+/g) ?? []).filter((run) => !text.includes(run))
  return {
    pass: missing.length === 0,
    score: missing.length === 0 ? 1 : 0,
    reason: missing.length === 0 ? 'liczby zachowane' : `brak liczb: ${missing.join(', ')}`,
  }
}
