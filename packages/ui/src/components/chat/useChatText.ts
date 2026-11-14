import { useI18n } from 'vue-i18n'

export type ChatTranslate = (key: string, fallback?: string, params?: Record<string, unknown>) => string

export function useChatText(): { t: ChatTranslate } {
  let translate: ((key: string, params?: Record<string, unknown>) => string) | null = null
  try {
    const { t, te } = useI18n()
    translate = (key, params) => (te(key) ? (params ? t(key, params) : t(key)) : '')
  } catch {
    translate = null
  }

  const tf: ChatTranslate = (key, fallback = key, params) => {
    if (translate) {
      const resolved = translate(key, params)
      if (resolved && resolved !== key) return resolved
    }
    let out = fallback
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        out = out.replaceAll(`{${k}}`, String(v))
      }
    }
    return out
  }

  return { t: tf }
}
