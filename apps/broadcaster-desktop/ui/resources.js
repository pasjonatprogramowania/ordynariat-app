/** Diagnostyka zasobów (ADR-0163): opis odpowiedzi `get_resources` dla okna. */

const ROLES = {
  stt: 'Rozpoznawanie mowy',
  mt: 'Tłumaczenie',
  tts: 'Głos',
  denoiser: 'Filtr szumu',
}

const decimal = (value) => value.toFixed(1).replace('.', ',')
const gigabytes = (mib) => decimal(mib / 1024)
const memory = (mib) => (mib < 1024 ? `${mib} MB` : `${gigabytes(mib)} GB`)
const percent = (value) => `${decimal(value)}%`

function describeUsage(usage) {
  return [
    `RAM ${memory(usage.ram_mib)}`,
    usage.vram_mib ? `VRAM ${memory(usage.vram_mib)}` : '',
    `procesor ${percent(usage.cpu_percent)}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

function describeEngine(engine) {
  let details = 'Silnik nie odpowiada albo właśnie się wznawia.'
  if (engine.in_app) details = 'Pamięć jest w wierszu „Program i okno”.'
  else if (engine.usage) details = describeUsage(engine.usage)
  return {
    title: [ROLES[engine.name] ?? engine.name, engine.model].filter(Boolean).join(': '),
    // W trakcie wznawiania nie wiadomo jeszcze, gdzie silnik ruszy.
    place: engine.usage || engine.in_app ? (engine.on_gpu ? 'Karta graficzna' : 'Procesor') : '',
    details,
  }
}

/** Dlaczego na liście nie ma modeli; `translation` to wybrany tryb tłumaczenia. */
function describeMissing({ engines, engines_loading: loading }, translation) {
  if (engines.length > 0) return ''
  if (loading) {
    return 'Silniki lokalne wczytują się. Ich pamięć jest na razie w wierszu „Program i okno”.'
  }
  if (translation === 'machine_online') {
    return 'Modele działają w internecie, więc nie zajmują pamięci tego komputera.'
  }
  if (translation === 'machine_local') {
    return 'Silniki lokalne nie są uruchomione.'
  }
  return ''
}

/** Liczby zbiorcze, wiersze z modelami i uwaga. Nieznana wartość znika, zamiast udawać zero. */
export function describeResources(resources, translation) {
  const { app, engines, total, card } = resources
  const chips = [
    ['RAM programu', memory(total.ram_mib)],
    total.vram_mib !== null && ['VRAM programu', memory(total.vram_mib)],
    ['Procesor', percent(total.cpu_percent)],
    ['RAM komputera', `${gigabytes(resources.ram_used_mib)} z ${gigabytes(resources.ram_total_mib)} GB`],
    card && ['VRAM komputera', `${gigabytes(card.used_mib)} z ${gigabytes(card.total_mib)} GB`],
    card && card.percent !== null && ['Karta', `${card.percent}%`],
  ].filter(Boolean)
  return {
    chips,
    rows: [
      { title: 'Program i okno', place: 'Procesor', details: describeUsage(app) },
      ...engines.map(describeEngine),
    ],
    note: describeMissing(resources, translation),
  }
}
