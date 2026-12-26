/** Podgląd kroków transmisji (ADR-0146): opis fragmentów mowy z dziennika sesji. */

const STATES = {
  caught: 'Rozpoznawanie',
  heard: 'Tłumaczenie',
  translated: 'Przygotowanie głosu',
  voiced: 'Czeka na swoją kolej',
  playing: 'Słychać teraz',
  sent: 'Nadane',
  silent: 'Bez słów',
  paused: 'Pauza',
  dropped: 'Pominięte',
  failed: 'Błąd',
}

const LANGUAGES = { fr: 'francuski', it: 'włoski', la: 'łacina', pl: 'polski' }

const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`

/** Czas od początku sesji jako `mm:ss`. */
function clock(ms) {
  const total = Math.floor(ms / 1000)
  return [Math.floor(total / 60), total % 60].map((part) => String(part).padStart(2, '0')).join(':')
}

/** Teksty jednego fragmentu; krok bez pomiaru nie pokazuje zera. */
export function describeStep(row) {
  const times = [
    ['Rozpoznanie', row.stt_ms],
    ['Tłumaczenie', row.mt_ms],
    ['Głos', row.tts_ms],
    ['Opóźnienie', row.delay_ms],
  ]
  return {
    label: STATES[row.state] ?? row.state,
    heading: [clock(row.caught_ms), `mowa ${seconds(row.speech_ms)}`, LANGUAGES[row.language] ?? row.language]
      .filter(Boolean)
      .join(' · '),
    source: row.source,
    translated: row.translated,
    details: [...times.filter(([, ms]) => ms > 0).map(([name, ms]) => `${name} ${seconds(ms)}`), row.note]
      .filter(Boolean)
      .join(' · '),
  }
}

/** Ile fragmentów czeka na każdy krok i ile przepadło. */
export function countSteps(rows) {
  const count = (...states) => rows.filter((row) => states.includes(row.state)).length
  return {
    recognition: count('caught'),
    translation: count('heard'),
    voice: count('translated'),
    output: count('voiced', 'playing'),
    lost: count('dropped', 'failed'),
  }
}

/** Nazwa dziennika z czasu komputera: `RRRR-MM-DD_GG-MM-SS` (Rust przyjmuje tylko taki zapis). */
export function sessionName(date = new Date()) {
  const two = (value) => String(value).padStart(2, '0')
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-')
  return `${day}_${[date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('-')}`
}
