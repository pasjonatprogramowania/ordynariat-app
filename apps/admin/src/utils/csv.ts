/**
 * CSV zgodny z polskim Excelem (E3-13): separator `;`, BOM UTF-8,
 * cudzysłowy tylko tam, gdzie trzeba (pole z separatorem, cudzysłowem,
 * nową linią). Bez nowej zależności - standardowe API przeglądarki.
 */
export interface CsvColumn {
  readonly key: string
  readonly label: string
}

export type CsvValue = string | number | null | undefined

const escapeCell = (value: CsvValue): string => {
  const text = value === null || value === undefined ? '' : String(value)
  if (/[;"\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

export const toCsv = (
  rows: ReadonlyArray<Record<string, CsvValue>>,
  columns: ReadonlyArray<CsvColumn>,
): string => {
  const header = columns.map((column) => escapeCell(column.label)).join(';')
  const lines = rows.map((row) => columns.map((column) => escapeCell(row[column.key])).join(';'))
  return `\uFEFF${[header, ...lines].join('\r\n')}`
}

/** Pobranie pliku przez Blob; brak zapisu danych w cache/localStorage (E3-13 § 8). */
export const downloadCsv = (filename: string, csv: string): void => {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

/** Nazwa pliku: `uczestnicy-<slug>-RRRR-MM-DD.csv`. */
export const csvFilename = (slug: string, date = new Date()): string => {
  const iso = date.toISOString().slice(0, 10)
  return `uczestnicy-${slug || 'pielgrzymka'}-${iso}.csv`
}
