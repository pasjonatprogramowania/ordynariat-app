// Czysta logika okna wyboru usług online (#667): bez DOM, testowana w node:test.
// Nazwy pól i wartości muszą zgadzać się z `OnlineStages` w Rust (serde snake_case).

/** Kolejność języków jak w oknie (te same kody co `SUPPORTED_LANGUAGES`). */
export const LANGUAGES = ['fr', 'it', 'es', 'pt', 'de', 'en', 'pl']

/** Providerzy rozpoznawania mowy. */
export const STT_PROVIDERS = ['gemini', 'google_cloud', 'soniox']

/** Providerzy tłumaczenia. */
export const MT_PROVIDERS = ['gemini', 'open_router', 'workers_ai']

/** Providerzy syntezy mowy. */
export const TTS_PROVIDERS = ['gemini', 'google_cloud', 'inworld']

const STT_KEYS = {
  gemini: 'gemini_api_key',
  google_cloud: 'google_cloud_api_key',
  soniox: 'soniox_api_key',
}

const MT_KEYS = {
  gemini: 'gemini_api_key',
  open_router: 'openrouter_api_key',
  workers_ai: 'workers_ai_api_key',
}

const TTS_KEYS = {
  gemini: 'gemini_api_key',
  google_cloud: 'google_cloud_api_key',
  inworld: 'inworld_api_key',
}

function pick(allowed, value, fallback) {
  return allowed.includes(value) ? value : fallback
}

/** Ustawienia z formularza z domyślnymi wartościami (także dla starego settings.json). */
function normalize(values = {}) {
  return {
    preset: values.preset === 'custom' ? 'custom' : 'gemini',
    stt: pick(STT_PROVIDERS, values.stt, 'gemini'),
    mt: pick(MT_PROVIDERS, values.mt, 'gemini'),
    tts: pick(TTS_PROVIDERS, values.tts, 'gemini'),
    source_lang: pick(LANGUAGES, values.source_lang, 'fr'),
    target_lang: pick(LANGUAGES, values.target_lang, 'pl'),
    voice: String(values.voice ?? ''),
    workers_ai_account_id: String(values.workers_ai_account_id ?? ''),
  }
}

/** Etapy po uwzględnieniu presetu: Gemini wymusza Gemini wszędzie. */
export function effectiveStages(values) {
  const settings = normalize(values)
  if (settings.preset === 'gemini') {
    return { stt: 'gemini', mt: 'gemini', tts: 'gemini' }
  }
  return { stt: settings.stt, mt: settings.mt, tts: settings.tts }
}

/** Czy pokazywać własny wybór etapów (tylko przy zestawie „Własny wybór usług”). */
export function showsCustomStages(preset) {
  return preset === 'custom'
}

/** Czy potrzebne jest pole identyfikatora konta Cloudflare. */
export function needsWorkersAccount(values) {
  return effectiveStages(values).mt === 'workers_ai'
}

/** Klucze sekretów potrzebne dla wyboru: bez powtórzeń, w kolejności etapów. */
export function visibleKeyFields(values) {
  const stages = effectiveStages(values)
  return [...new Set([STT_KEYS[stages.stt], MT_KEYS[stages.mt], TTS_KEYS[stages.tts]])]
}

/** Etykieta i podpowiedź pola głosu dla efektywnej syntezy mowy. */
export function voiceField(values) {
  if (effectiveStages(values).tts === 'inworld') {
    return { label: 'Głos', hint: 'Inworld wymaga nazwy głosu.' }
  }
  return { label: 'Głos (opcjonalnie)', hint: 'Puste pole = domyślny głos usługi.' }
}

/** Ustawienia online z formularza: dokładnie pola `OnlineStages`. */
export function settingsFromForm(values) {
  return normalize(values)
}

/** Wartości formularza z ustawień online (stary settings.json dostaje domyślne). */
export function formFromSettings(settings) {
  return normalize(settings)
}
