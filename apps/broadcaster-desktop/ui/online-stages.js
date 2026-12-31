// Czysta logika okna wyboru usług online (#667): bez DOM, testowana w node:test.
// Nazwy pól i wartości muszą zgadzać się z `OnlineStages` w Rust (serde snake_case).

/** Kolejność języków jak w oknie (te same kody co `SUPPORTED_LANGUAGES`). */
export const LANGUAGES = ['fr', 'it', 'es', 'pt', 'de', 'en', 'pl']

/** Gotowe głosy Gemini (te same nazwy co `GEMINI_VOICES` w Rust). */
export const GEMINI_VOICES = [
  'Zephyr',
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat',
]

/** Zestawy usług; nieznany wraca do Gemini, nigdy do droższego trybu. */
const PRESETS = ['openrouter', 'openrouter_speech', 'gemini', 'custom', 'speech_to_speech']

/** Koszt trybu mowa na mowę, pokazywany przed startem (ADR-0124). */
export const SPEECH_COST =
  'Tłumaczenie mowa na mowę kosztuje około 2,2 USD za godzinę, także w czasie ciszy. Opłata idzie z konta Twojego klucza Gemini.'

/** Koszt mowy na mowę przez OpenRouter, pokazywany przed startem (ADR-0129). */
export const OPENROUTER_SPEECH_COST =
  'Tłumaczenie mowa na mowę przez OpenRouter kosztuje około 2 USD za godzinę mszy. Opłata idzie z konta Twojego klucza OpenRouter.'

/** Koszt trzech modeli przez OpenRouter, pokazywany przed startem (ADR-0164). */
export const OPENROUTER_COST =
  'Tłumaczenie przez OpenRouter kosztuje około 1,10 USD za godzinę ciągłej mowy. Opłata idzie z konta Twojego klucza OpenRouter. Głos z mikrofonu trafia do internetu.'

/** Czy zestaw jest płatny za godzinę i wymaga pytania przed startem. */
export function isPaidPreset(preset) {
  return preset === 'openrouter' || preset === 'openrouter_speech' || preset === 'speech_to_speech'
}

/** Tekst pytania o koszt dla płatnego zestawu. */
export function presetCost(preset) {
  if (preset === 'openrouter') return OPENROUTER_COST
  return preset === 'openrouter_speech' ? OPENROUTER_SPEECH_COST : SPEECH_COST
}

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

/** Głosy każdego providera jako tekst (stary settings.json dostaje puste). */
function normalizeVoices(voices = {}) {
  return {
    gemini: String(voices?.gemini ?? ''),
    google_cloud: String(voices?.google_cloud ?? ''),
    inworld: String(voices?.inworld ?? ''),
  }
}

/** Ustawienia z formularza z domyślnymi wartościami (także dla starego settings.json). */
function normalize(values) {
  // Brak zapisanych ustawień (nowa instalacja) wybiera trzy modele przez OpenRouter.
  // Stary zapis bez presetu albo z presetem „gemini” zostaje przy Gemini.
  const preset = values == null ? 'openrouter' : pick(PRESETS, values.preset, 'gemini')
  const saved = values ?? {}
  return {
    preset,
    stt: pick(STT_PROVIDERS, saved.stt, 'gemini'),
    mt: pick(MT_PROVIDERS, saved.mt, 'gemini'),
    tts: pick(TTS_PROVIDERS, saved.tts, 'gemini'),
    source_lang: pick(LANGUAGES, saved.source_lang, 'fr'),
    target_lang: pick(LANGUAGES, saved.target_lang, 'pl'),
    voices: normalizeVoices(saved.voices),
    workers_ai_account_id: String(saved.workers_ai_account_id ?? ''),
  }
}

/** Etapy po uwzględnieniu presetu: gotowe zestawy używają tylko klucza i głosu Gemini. */
export function effectiveStages(values) {
  const settings = normalize(values)
  if (settings.preset !== 'custom') {
    return { stt: 'gemini', mt: 'gemini', tts: 'gemini' }
  }
  return { stt: settings.stt, mt: settings.mt, tts: settings.tts }
}

/** Czy pokazywać własny wybór etapów (tylko przy zestawie „Własny wybór usług”). */
export function showsCustomStages(preset) {
  return preset === 'custom'
}

/** Czy wybrane usługi rozumieją włoski i łacinę obok głównego języka mszy (#900). */
export function showsMultiLangHint(values) {
  const settings = normalize(values)
  if (['openrouter', 'openrouter_speech', 'gemini'].includes(settings.preset)) return true
  if (settings.preset === 'custom') return settings.mt !== 'workers_ai'
  return false
}

/** Czy potrzebne jest pole identyfikatora konta Cloudflare. */
export function needsWorkersAccount(values) {
  return effectiveStages(values).mt === 'workers_ai'
}

/** Zestawy z jednym kluczem OpenRouter i głosem wybranym przez aplikację. */
function usesOnlyOpenRouter(values) {
  return ['openrouter', 'openrouter_speech'].includes(normalize(values).preset)
}

/** Klucze sekretów potrzebne dla wyboru: bez powtórzeń, w kolejności etapów. */
export function visibleKeyFields(values) {
  if (usesOnlyOpenRouter(values)) return ['openrouter_api_key']
  const stages = effectiveStages(values)
  return [...new Set([STT_KEYS[stages.stt], MT_KEYS[stages.mt], TTS_KEYS[stages.tts]])]
}

/** Pola głosu widoczne w oknie: tylko provider efektywnej syntezy mowy. */
export function visibleVoiceFields(values) {
  if (usesOnlyOpenRouter(values)) return []
  const { tts } = effectiveStages(values)
  return TTS_PROVIDERS.filter((provider) => provider === tts)
}

/** Podpowiedź pola głosu providera; Google Cloud zależy od języka docelowego. */
export function voiceHint(values, provider) {
  const settings = normalize(values)
  if (provider === 'inworld') return 'Inworld wymaga nazwy głosu.'
  if (provider === 'google_cloud') {
    return settings.target_lang === 'pl'
      ? 'Puste pole = domyślny głos polski.'
      : 'Dla tego języka nazwa głosu jest wymagana.'
  }
  return '„Domyślny” oznacza głos wybrany przez aplikację.'
}

/** Czy widoczne wiersze kluczy trzeba przestawić (kolejność różni się od wybranej). */
export function needsReorder(current, desired) {
  return desired.some((key, index) => current[index] !== key)
}

/** Ustawienia online z formularza: dokładnie pola `OnlineStages`. */
export function settingsFromForm(values) {
  return normalize(values)
}

/** Wartości formularza z ustawień online (stary settings.json dostaje domyślne). */
export function formFromSettings(settings) {
  return normalize(settings)
}
