// Minimalny generator PDF (tylko stdlib Node) na potrzeby seeda: jeden lub
// kilka stron A4, czcionka Helvetica, tekst ASCII (polskie znaki transliterowane).
// Uwaga: licznik `xref` liczymy z rzeczywistych przesunięć bajtowych.

const POLISH = {
  ą: 'a',
  ć: 'c',
  ę: 'e',
  ł: 'l',
  ń: 'n',
  ó: 'o',
  ś: 's',
  ź: 'z',
  ż: 'z',
  Ą: 'A',
  Ć: 'C',
  Ę: 'E',
  Ł: 'L',
  Ń: 'N',
  Ó: 'O',
  Ś: 'S',
  Ź: 'Z',
  Ż: 'Z',
}

/** Transliteruje polskie znaki i usuwa wszystko poza drukowalnym ASCII. */
export function toPdfAscii(value) {
  return String(value ?? '')
    .replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (ch) => POLISH[ch] || ch)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
}

const escapeLiteral = (value) =>
  toPdfAscii(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

const clip = (value, max) => {
  const text = toPdfAscii(value)
  return text.length > max ? `${text.slice(0, Math.max(0, max - 3))}...` : text
}

/**
 * Buduje prosty, poprawny plik PDF z tytułem, podtytułem i listą wierszy.
 *
 * @param {string} title tytuł dokumentu
 * @param {string} subtitle podtytuł (np. nazwa pielgrzymki)
 * @param {string[]} lines treść (każdy element to wiersz)
 * @returns {Buffer} zawartość pliku PDF
 */
export function buildSimplePdf(title, subtitle, lines = []) {
  const pageWidth = 595
  const pageHeight = 842
  const titleSize = 20
  const subtitleSize = 12
  const bodySize = 11
  const bodyLeading = 16
  const firstBodyY = 720
  const linesPerPage = Math.floor((firstBodyY - 60) / bodyLeading)

  const bodyLines = (Array.isArray(lines) ? lines : [lines])
    .flatMap((line) => String(line ?? '').split('\n'))
    .map((line) => clip(line, 92))

  const chunks = []
  for (let i = 0; i < bodyLines.length; i += linesPerPage) {
    chunks.push(bodyLines.slice(i, i + linesPerPage))
  }
  if (chunks.length === 0) chunks.push([])

  const pageCount = chunks.length
  // Obiekty: 1 catalog, 2 pages, potem pary (page, content), na końcu font.
  const fontObjectNumber = 3 + pageCount * 2
  const objects = []
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  const kids = chunks.map((_, index) => `${3 + index * 2} 0 R`).join(' ')
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`)

  for (const [index, pageLines] of chunks.entries()) {
    const contentObjectNumber = 4 + index * 2
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
        `/Resources << /Font << /F1 ${fontObjectNumber} 0 R >> >> ` +
        `/Contents ${contentObjectNumber} 0 R >>`,
    )

    const ops = [
      'BT',
      `/F1 ${titleSize} Tf`,
      `50 ${pageHeight - 70} Td`,
      `(${escapeLiteral(clip(title, 70))}) Tj`,
    ]
    if (subtitle) {
      ops.push(`/F1 ${subtitleSize} Tf`, `0 -26 Td`, `(${escapeLiteral(clip(subtitle, 90))}) Tj`)
    }
    ops.push(`/F1 ${bodySize} Tf`, `0 -40 Td`)
    let first = true
    for (const line of pageLines) {
      if (!first) ops.push(`0 -${bodyLeading} Td`)
      first = false
      ops.push(`(${escapeLiteral(line)}) Tj`)
    }
    ops.push('ET')
    const stream = ops.join('\n')
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
  }

  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')

  let body = '%PDF-1.4\n'
  const offsets = [0]
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(body, 'latin1'))
    body += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
  }
  const xrefOffset = Buffer.byteLength(body, 'latin1')
  const total = objects.length + 1
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`
  for (let i = 1; i < total; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  const trailer = `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(body + xref + trailer, 'latin1')
}
