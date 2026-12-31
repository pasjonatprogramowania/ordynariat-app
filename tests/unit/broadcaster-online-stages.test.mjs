import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  GEMINI_VOICES,
  LANGUAGES,
  MT_PROVIDERS,
  OPENROUTER_COST,
  OPENROUTER_SPEECH_COST,
  SPEECH_COST,
  STT_PROVIDERS,
  TTS_PROVIDERS,
  effectiveStages,
  formFromSettings,
  isPaidPreset,
  needsWorkersAccount,
  settingsFromForm,
  showsCustomStages,
  showsMultiLangHint,
  needsReorder,
  presetCost,
  visibleKeyFields,
  visibleVoiceFields,
  voiceHint,
} from '../../apps/broadcaster-desktop/ui/online-stages.js'

// Niezależna tabela oczekiwań (oracle), nie import z modułu.
const STT_KEY = {
  gemini: 'gemini_api_key',
  google_cloud: 'google_cloud_api_key',
  soniox: 'soniox_api_key',
}
const MT_KEY = {
  gemini: 'gemini_api_key',
  open_router: 'openrouter_api_key',
  workers_ai: 'workers_ai_api_key',
}
const TTS_KEY = {
  gemini: 'gemini_api_key',
  google_cloud: 'google_cloud_api_key',
  inworld: 'inworld_api_key',
}

const BASE = {
  preset: 'custom',
  stt: 'gemini',
  mt: 'gemini',
  tts: 'gemini',
  source_lang: 'fr',
  target_lang: 'pl',
  voices: { gemini: '', google_cloud: '', inworld: '' },
  workers_ai_account_id: '',
}

const EMPTY_VOICES = { gemini: '', google_cloud: '', inworld: '' }

const ACCOUNT_ID = '0123456789abcdef0123456789abcdef'

test('lista języków to te same kody co w Rust', () => {
  assert.deepEqual(LANGUAGES, ['fr', 'it', 'es', 'pt', 'de', 'en', 'pl'])
})

const RUST_ONLINE_STAGES = readFileSync(
  fileURLToPath(new URL('../../apps/broadcaster-desktop/src-tauri/src/online_stages.rs', import.meta.url)),
  'utf8',
)

/** Nazwy głosów z `pub const GEMINI_VOICES` w Rust (jedyne źródło listy, bez kopii w teście). */
function rustGeminiVoices(source) {
  const block = /pub const GEMINI_VOICES: &\[&str\] = &\[([^\]]*)\];/.exec(source)
  assert.ok(block, 'brak stałej GEMINI_VOICES w online_stages.rs')
  return [...block[1].matchAll(/"([^"]+)"/g)].map((match) => match[1])
}

test('lista głosów Gemini to te same nazwy co GEMINI_VOICES w Rust', () => {
  assert.notEqual(rustGeminiVoices(RUST_ONLINE_STAGES).length, 0, 'pusta lista z Rust')
  assert.deepEqual(GEMINI_VOICES, rustGeminiVoices(RUST_ONLINE_STAGES))
})

test('preset Gemini wymusza Gemini na wszystkich etapach', () => {
  const stages = effectiveStages({
    ...BASE,
    preset: 'gemini',
    stt: 'soniox',
    mt: 'open_router',
    tts: 'inworld',
  })
  assert.deepEqual(stages, { stt: 'gemini', mt: 'gemini', tts: 'gemini' })
})

test('własny wybór zachowuje wybrane etapy', () => {
  const stages = effectiveStages({ ...BASE, stt: 'soniox', mt: 'workers_ai', tts: 'inworld' })
  assert.deepEqual(stages, { stt: 'soniox', mt: 'workers_ai', tts: 'inworld' })
})

test('preset ukrywa własny wybór etapów', () => {
  assert.equal(showsCustomStages('gemini'), false)
  assert.equal(showsCustomStages('custom'), true)
})

test('każda kombinacja etapów pokazuje dokładnie swoje klucze, bez powtórzeń', () => {
  for (const stt of STT_PROVIDERS) {
    for (const mt of MT_PROVIDERS) {
      for (const tts of TTS_PROVIDERS) {
        const values = { ...BASE, stt, mt, tts }
        const expected = [...new Set([STT_KEY[stt], MT_KEY[mt], TTS_KEY[tts]])]
        assert.deepEqual(visibleKeyFields(values), expected, `${stt} ${mt} ${tts}`)
      }
    }
  }
})

test('preset Gemini pokazuje tylko klucz Gemini', () => {
  assert.deepEqual(
    visibleKeyFields({ ...BASE, preset: 'gemini', stt: 'soniox', mt: 'workers_ai', tts: 'inworld' }),
    ['gemini_api_key'],
  )
})

test('pole konta Cloudflare tylko dla Workers AI we własnym wyborze', () => {
  assert.equal(needsWorkersAccount({ ...BASE, mt: 'workers_ai' }), true)
  assert.equal(needsWorkersAccount({ ...BASE, mt: 'open_router' }), false)
  assert.equal(needsWorkersAccount({ ...BASE, preset: 'gemini', mt: 'workers_ai' }), false)
})

test('pole głosu pokazuje tylko efektywną syntezę mowy', () => {
  assert.deepEqual(visibleVoiceFields({ ...BASE, tts: 'inworld' }), ['inworld'])
  assert.deepEqual(visibleVoiceFields({ ...BASE, tts: 'google_cloud' }), ['google_cloud'])
  assert.deepEqual(visibleVoiceFields({ ...BASE, tts: 'gemini' }), ['gemini'])
  assert.deepEqual(visibleVoiceFields({ ...BASE, preset: 'gemini', tts: 'inworld' }), ['gemini'])
})

test('podpowiedź głosu Google Cloud zależy od języka docelowego', () => {
  assert.equal(
    voiceHint({ ...BASE, tts: 'google_cloud', target_lang: 'pl' }, 'google_cloud'),
    'Puste pole = domyślny głos polski.',
  )
  const french = voiceHint({ ...BASE, tts: 'google_cloud', target_lang: 'fr' }, 'google_cloud')
  assert.match(french, /wymagana/)
  assert.notEqual(french, voiceHint({ ...BASE, tts: 'google_cloud', target_lang: 'pl' }, 'google_cloud'))
})

test('podpowiedzi pozostałych głosów', () => {
  assert.equal(voiceHint(BASE, 'inworld'), 'Inworld wymaga nazwy głosu.')
  assert.equal(voiceHint(BASE, 'gemini'), '„Domyślny” oznacza głos wybrany przez aplikację.')
})

test('wiersze kluczy przestawia tylko zmiana kolejności', () => {
  assert.equal(needsReorder(['gemini', 'soniox'], ['gemini', 'soniox']), false)
  assert.equal(needsReorder(['soniox', 'gemini'], ['gemini', 'soniox']), true)
  assert.equal(needsReorder([], ['gemini']), true)
})

test('ustawienia z formularza mają dokładnie pola OnlineStages', () => {
  const settings = settingsFromForm({
    ...BASE,
    stt: 'soniox',
    mt: 'workers_ai',
    tts: 'inworld',
    source_lang: 'de',
    voices: { ...EMPTY_VOICES, inworld: 'Ana' },
    workers_ai_account_id: ACCOUNT_ID,
  })
  assert.deepEqual(Object.keys(settings).sort(), [
    'mt',
    'preset',
    'source_lang',
    'stt',
    'target_lang',
    'tts',
    'voices',
    'workers_ai_account_id',
  ])
  assert.deepEqual(settings, {
    preset: 'custom',
    stt: 'soniox',
    mt: 'workers_ai',
    tts: 'inworld',
    source_lang: 'de',
    target_lang: 'pl',
    voices: { ...EMPTY_VOICES, inworld: 'Ana' },
    workers_ai_account_id: ACCOUNT_ID,
  })
})

test('round trip: ustawienia → formularz → ustawienia', () => {
  const values = {
    preset: 'custom',
    stt: 'google_cloud',
    mt: 'open_router',
    tts: 'google_cloud',
    source_lang: 'it',
    target_lang: 'fr',
    voices: { gemini: 'Kore', google_cloud: 'fr-FR-Neural2-A', inworld: '' },
    workers_ai_account_id: ACCOUNT_ID,
  }
  assert.deepEqual(formFromSettings(settingsFromForm(values)), values)
  assert.deepEqual(settingsFromForm(formFromSettings(values)), values)
})

test('brakujące pola dostają wartości domyślne', () => {
  assert.deepEqual(formFromSettings({}), {
    preset: 'gemini',
    stt: 'gemini',
    mt: 'gemini',
    tts: 'gemini',
    source_lang: 'fr',
    target_lang: 'pl',
    voices: EMPTY_VOICES,
    workers_ai_account_id: '',
  })
})

test('mowa na mowę: jeden klucz i głos Gemini, bez wyboru etapów', () => {
  const values = { ...BASE, preset: 'speech_to_speech', stt: 'soniox', mt: 'workers_ai', tts: 'inworld' }
  assert.equal(formFromSettings(values).preset, 'speech_to_speech')
  assert.equal(settingsFromForm(values).preset, 'speech_to_speech')
  assert.equal(showsCustomStages(values.preset), false)
  assert.deepEqual(visibleKeyFields(values), ['gemini_api_key'])
  assert.deepEqual(visibleVoiceFields(values), ['gemini'])
  assert.equal(needsWorkersAccount(values), false)
})

test('nieznany zestaw wraca do Gemini, a nie do droższego trybu', () => {
  assert.equal(formFromSettings({ preset: 'nieznany' }).preset, 'gemini')
})

test('trzy modele OpenRouter: jeden klucz, bez pól głosu, zapis i odczyt bez zmian', () => {
  const values = { ...BASE, preset: 'openrouter', stt: 'soniox', mt: 'workers_ai', tts: 'inworld' }
  assert.equal(formFromSettings(settingsFromForm(values)).preset, 'openrouter')
  assert.deepEqual(visibleKeyFields(values), ['openrouter_api_key'])
  assert.deepEqual(visibleVoiceFields(values), [])
  assert.equal(showsCustomStages(values.preset), false)
  assert.equal(needsWorkersAccount(values), false)
  assert.equal(showsMultiLangHint(values), true)
})

test('mowa na mowę OpenRouter: round trip presetu', () => {
  const values = { ...BASE, preset: 'openrouter_speech', stt: 'soniox', mt: 'workers_ai', tts: 'inworld' }
  const form = formFromSettings(values)
  assert.equal(form.preset, 'openrouter_speech')
  assert.equal(settingsFromForm(form).preset, 'openrouter_speech')
  assert.equal(formFromSettings(settingsFromForm(form)).preset, 'openrouter_speech')
})

test('mowa na mowę OpenRouter potrzebuje tylko klucza OpenRouter', () => {
  const values = { ...BASE, preset: 'openrouter_speech', stt: 'soniox', mt: 'workers_ai', tts: 'inworld' }
  assert.deepEqual(visibleKeyFields(values), ['openrouter_api_key'])
  assert.deepEqual(visibleVoiceFields(values), [])
  assert.equal(needsWorkersAccount(values), false)
  assert.equal(showsCustomStages(values.preset), false)
})

test('nowa instalacja bez zapisanych ustawień wybiera trzy modele przez OpenRouter', () => {
  assert.equal(formFromSettings(undefined).preset, 'openrouter')
  assert.equal(formFromSettings(null).preset, 'openrouter')
})

test('zapisane ustawienia bez presetu albo z gemini zostają przy Gemini', () => {
  assert.equal(formFromSettings({}).preset, 'gemini')
  assert.equal(formFromSettings({ preset: 'gemini' }).preset, 'gemini')
})

test('płatne zestawy pytają o zgodę przed startem', () => {
  assert.equal(isPaidPreset('openrouter'), true)
  assert.equal(isPaidPreset('openrouter_speech'), true)
  assert.equal(isPaidPreset('speech_to_speech'), true)
  assert.equal(isPaidPreset('gemini'), false)
  assert.equal(isPaidPreset('custom'), false)
})

test('pytanie o koszt mowy na mowę OpenRouter', () => {
  assert.match(OPENROUTER_SPEECH_COST, /około 2 USD za godzinę/)
  assert.equal(presetCost('openrouter'), OPENROUTER_COST)
  assert.match(OPENROUTER_COST, /0,80 USD/)
  assert.equal(presetCost('openrouter_speech'), OPENROUTER_SPEECH_COST)
  assert.equal(presetCost('speech_to_speech'), SPEECH_COST)
  assert.notEqual(OPENROUTER_SPEECH_COST, SPEECH_COST)
})

test('podpowiedź o włoskim i łacinie zależy od wybranych usług', () => {
  assert.equal(showsMultiLangHint({ ...BASE, preset: 'openrouter_speech' }), true)
  assert.equal(showsMultiLangHint({ ...BASE, preset: 'gemini' }), true)
  assert.equal(showsMultiLangHint({ ...BASE, preset: 'custom', mt: 'gemini' }), true)
  assert.equal(showsMultiLangHint({ ...BASE, preset: 'custom', mt: 'open_router' }), true)
  assert.equal(showsMultiLangHint({ ...BASE, preset: 'custom', mt: 'workers_ai' }), false)
  assert.equal(showsMultiLangHint({ ...BASE, preset: 'speech_to_speech' }), false)
})

test('okno ustawień opisuje główny język mszy i podpowiedź wielojęzyczności', () => {
  const html = readFileSync(
    fileURLToPath(new URL('../../apps/broadcaster-desktop/ui/index.html', import.meta.url)),
    'utf8',
  )
  assert.match(html, /<span>Główny język mszy<\/span>/)
  assert.match(html, /aria-describedby="source-lang-hint"/)
  assert.match(
    html,
    /<span id="source-lang-hint" class="hint"\s*>Włoski program rozpozna sam\. Łacina bez karty/,
  )
})
