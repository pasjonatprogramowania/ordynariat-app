/**
 * Parser CSV do dialogów importu (separator `;`, jak polski Excel).
 * Plik NIGDY nie opuszcza pamięci przeglądarki — parsujemy tekst z QFile
 * (QFile działa w WebView Cordova; zapis wzoru idzie arkuszem udostępniania).
 */
import { isCordovaApp, shareFile } from '@ordynariat/shared/cordova/files'

/**
 * Parsuje tekst CSV na wiersze pól. Separator `;`, cudzysłowy z escape `""`,
 * strip BOM, łamanie CRLF/LF, puste linie pomijane.
 */
export const parseCsv = (text: string): string[][] => {
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let i = 0

  const endCell = (): void => {
    row.push(cell)
    cell = ''
  }
  const endRow = (): void => {
    endCell()
    // Pomijamy tylko gołą pustą linię (jedna pusta komórka).
    if (!(row.length === 1 && (row[0] as string).trim() === '')) rows.push(row)
    row = []
  }

  while (i < input.length) {
    const char = input[i] as string
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          cell += '"'
          i += 2
        } else {
          quoted = false
          i += 1
        }
      } else {
        cell += char
        i += 1
      }
    } else if (char === '"') {
      quoted = true
      i += 1
    } else if (char === ';') {
      endCell()
      i += 1
    } else if (char === '\r' && input[i + 1] === '\n') {
      endRow()
      i += 2
    } else if (char === '\n' || char === '\r') {
      endRow()
      i += 1
    } else {
      cell += char
      i += 1
    }
  }
  // Ostatni wiersz bez końcowej nowej linii — ale nie goły pusty tekst.
  if (row.length > 0 || cell !== '') endRow()
  return rows
}

const escapeCell = (value: string): string => {
  if (/[;"\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

/**
 * Szablon CSV: nagłówek + 1 przykładowy wiersz. Web: Blob download;
 * Cordova (APK): arkusz udostępniania, bo WebView nie pobiera plików.
 */
export const downloadTemplate = async (
  filename: string,
  headers: string[],
  example: string[],
): Promise<void> => {
  const csv = `\uFEFF${headers.map(escapeCell).join(';')}\r\n${example.map(escapeCell).join(';')}`
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  if (isCordovaApp()) {
    await shareFile(filename, blob)
    return
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
