/** Wykrywa URL-e w tekście i zwraca segmenty do bezpiecznego renderowania (bez v-html). */
const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g

export type LinkSegment = { type: 'text'; value: string } | { type: 'link'; value: string; href: string }

export function linkify(text: string): LinkSegment[] {
  if (!text) return []
  const out: LinkSegment[] = []
  let last = 0
  let m: RegExpExecArray | null
  const re = new RegExp(URL_RE)
  while ((m = re.exec(text)) !== null) {
    const raw = m[1]
    if (!raw) continue
    const clean = raw.replace(/[),.;!?]+$/g, '')
    const trailing = raw.slice(clean.length)
    if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) })
    out.push({ type: 'link', value: clean, href: clean })
    if (trailing) out.push({ type: 'text', value: trailing })
    last = m.index + raw.length
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) })
  return out.length ? out : [{ type: 'text', value: text }]
}

export function isImageUrl(url: string): boolean {
  return /\.(webp|jpg|jpeg|png|gif)(\?|$)/i.test(url)
}
