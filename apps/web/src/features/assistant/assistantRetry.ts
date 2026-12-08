import type { UIMessage } from 'vue-llm'

/** Co zostaje po błędzie: historia sprzed ostatniego pytania i treść tego pytania do ponowienia. */
export function splitForRetry(messages: UIMessage[]): { history: UIMessage[]; text: string } | null {
  const last = messages.map((m) => m.role).lastIndexOf('user')
  if (last === -1) return null
  const text = (messages[last]?.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('')
  return { history: messages.slice(0, last), text }
}
