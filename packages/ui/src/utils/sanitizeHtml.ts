/**
 * Sanityzacja treści rich text (R-07).
 *
 * Jedna biblioteka (DOMPurify) z białą listą tagów i atrybutów. Wynik wolno
 * wstawiać do DOM wyłącznie przez komponent `RichText.vue`.
 */
import DOMPurify from 'dompurify'
import { escapeHtml } from './escapeText.js'

const ALLOWED_TAGS = ['p', 'br', 'strong', 'b', 'em', 'i', 'ul', 'ol', 'li', 'h2', 'h3', 'a', 'blockquote']

const ALLOWED_ATTR = ['href', 'target', 'rel']

const ALLOWED_URI = /^(?:https?:|mailto:)/i

const configure = (): typeof DOMPurify | null => (typeof window === 'undefined' ? null : DOMPurify)

const hardenLinks = (html: string): string =>
  html.replace(/<a\b([^>]*)>/gi, (_match, attributes: string) => {
    const cleaned = attributes.replace(/\s(?:target|rel)="[^"]*"/gi, '')
    return `<a${cleaned} target="_blank" rel="noopener noreferrer">`
  })

export function sanitizeRichText(html: string | null | undefined): string {
  if (html === null || html === undefined || html === '') return ''
  const purifier = configure()
  // Poza przeglądarką nie ma DOM - zwracamy czysty tekst zamiast ryzykować.
  if (!purifier) return escapeHtml(String(html))
  const clean = purifier.sanitize(String(html), {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP: ALLOWED_URI,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math'],
    FORBID_ATTR: ['style', 'srcset', 'formaction'],
  })
  return hardenLinks(clean)
}
