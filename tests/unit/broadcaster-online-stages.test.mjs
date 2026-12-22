import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LANGUAGES,
  MT_PROVIDERS,
  STT_PROVIDERS,
  TTS_PROVIDERS,
  effectiveStages,
  formFromSettings,
  needsWorkersAccount,
  settingsFromForm,
  showsCustomStages,
  visibleKeyFields,
  voiceField,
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
  voice: '',
  workers_ai_account_id: '',
}

const ACCOUNT_ID = '0123456789abcdef0123456789abcdef'

test('lista języków to te same kody co w Rust', () => {
  assert.deepEqual(LANGUAGES, ['fr', 'it', 'es', 'pt', 'de', 'en', 'pl'])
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

test('pole głosu zależy od efektywnej syntezy', () => {
  assert.deepEqual(voiceField({ ...BASE, tts: 'inworld' }), {
    label: 'Głos',
    hint: 'Inworld wymaga nazwy głosu.',
  })
  assert.deepEqual(voiceField({ ...BASE, tts: 'google_cloud' }), {
    label: 'Głos (opcjonalnie)',
    hint: 'Puste pole = domyślny głos usługi.',
  })
  assert.deepEqual(voiceField({ ...BASE, preset: 'gemini', tts: 'inworld' }), {
    label: 'Głos (opcjonalnie)',
    hint: 'Puste pole = domyślny głos usługi.',
  })
})

test('ustawienia z formularza mają dokładnie pola OnlineStages', () => {
  const settings = settingsFromForm({
    ...BASE,
    stt: 'soniox',
    mt: 'workers_ai',
    tts: 'inworld',
    source_lang: 'de',
    voice: 'Ana',
    workers_ai_account_id: ACCOUNT_ID,
  })
  assert.deepEqual(Object.keys(settings).sort(), [
    'mt',
    'preset',
    'source_lang',
    'stt',
    'target_lang',
    'tts',
    'voice',
    'workers_ai_account_id',
  ])
  assert.deepEqual(settings, {
    preset: 'custom',
    stt: 'soniox',
    mt: 'workers_ai',
    tts: 'inworld',
    source_lang: 'de',
    target_lang: 'pl',
    voice: 'Ana',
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
    voice: 'fr-FR-Neural2-A',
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
    voice: '',
    workers_ai_account_id: '',
  })
})
