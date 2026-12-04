/** Provider promptfoo — wariant A: sam m2m100 (ADR-0059). */
import { translate } from '../models.mjs'

export default class TranslateOnly {
  id() {
    return 'A-m2m100'
  }

  async callApi(_prompt, context) {
    const { source, sourceLang = 'fr', targetLang = 'pl' } = context.vars
    const pairs = await translate(source, sourceLang, targetLang)
    return { output: pairs.map((p) => p.translation).join('\n\n') }
  }
}
