/**
 * Sędzia `llm-rubric`: lokalny Qwen3-8B przez Ollamę (bez zewnętrznych API).
 * Model ustawiasz zmienną EVAL_JUDGE_MODEL; temperatura 0. Tryb myślenia włączony: bez niego
 * sędzia 8B przepuszczał zdania bez sensu i odwrócone znaczenie (walidacja 6/8, 2026-12-04).
 */
const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'
const MODEL = process.env.EVAL_JUDGE_MODEL ?? 'qwen3-8b-agent'

const toMessages = (prompt) => {
  try {
    const parsed = JSON.parse(prompt)
    if (Array.isArray(parsed)) return parsed
  } catch {
    // Zwykły tekst, nie lista wiadomości.
  }
  return [{ role: 'user', content: prompt }]
}

export default class OllamaJudge {
  id() {
    return `ollama-judge:${MODEL}`
  }

  async callApi(prompt) {
    const response = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: toMessages(prompt),
        stream: false,
        think: true,
        format: 'json',
        options: { temperature: 0, seed: 356 },
      }),
      signal: AbortSignal.timeout(120_000),
    })
    if (!response.ok) return { error: `Ollama HTTP ${response.status}` }
    const body = await response.json()
    return { output: body.message?.content ?? '' }
  }
}
