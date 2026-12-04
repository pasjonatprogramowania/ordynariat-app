/** Provider promptfoo — wariant B: m2m100 + weryfikator Qwen3 0.6B (ADR-0061). */
import { translateAndVerify } from '../models.mjs'

export default class TranslateVerify {
  id() {
    return 'B-m2m100+qwen3-0.6b'
  }

  async callApi(_prompt, context) {
    const { source, sourceLang = 'fr', targetLang = 'pl' } = context.vars
    const { text, segments } = await translateAndVerify(source, sourceLang, targetLang)
    return {
      output: text,
      metadata: {
        flagged: segments.filter((s) => s.status === 'suspect').length,
        unchecked: segments.filter((s) => s.status === 'unchecked').length,
        changed: segments.some((s) => s.status === 'suspect' && s.suggestion),
      },
    }
  }
}
