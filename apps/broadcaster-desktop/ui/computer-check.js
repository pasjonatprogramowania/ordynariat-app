/** Próba komputera przed mszą (#971): teksty i decyzje okna. Ocenę robi Rust. */

/** Co ile okno pyta o postęp trwającej próby. */
export const CHECK_POLL_MS = 500

const PHASES = {
  engines: 'Próba komputera: uruchamiam silniki lokalne…',
  voice: 'Próba komputera: przygotowuję mowę…',
}

/** `RRRR-MM-DD_GG-MM-SS` jako `DD.MM.RRRR, GG:MM`. */
function shownDate(checkedAt) {
  const [, year, month, day, hour, minute] = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})/.exec(checkedAt) ?? []
  return year ? `${day}.${month}.${year}, ${hour}:${minute}` : checkedAt
}

const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`

const STALE = 'Wynik jest nieaktualny: zmieniły się modele albo podział pracy. Powtórz próbę.'

/** Stan próby dla sekcji „Modele lokalne”: zdanie główne i porada. */
export function describeComputerCheck({ progress, result }) {
  if (progress.running) {
    const text =
      PHASES[progress.phase] ?? `Próba komputera trwa: ${progress.elapsed_s} z ${progress.total_s} s mowy.`
    return { text, advice: 'Nie zamykaj programu. Start transmisji przerwie próbę.' }
  }
  if (progress.error) return { text: progress.error, advice: result ? startNote({ progress, result }) : '' }
  if (!result) return { text: 'Tego komputera jeszcze nie sprawdzano.', advice: '' }
  const lost = result.lost > 0 ? `, zgubione zdania: ${result.lost}` : ''
  return {
    text: `${result.title}. Najwyższe opóźnienie ${seconds(result.max_latency_ms)}${lost} (${shownDate(result.checked_at)}).`,
    advice: result.stale ? STALE : result.advice,
  }
}

/** Jedno zdanie o próbie przy starcie transmisji lokalnej. */
export function startNote({ progress, result }) {
  // Wynik przychodzi dopiero po próbie, więc jego brak w jej trakcie nic nie znaczy.
  if (progress.running) return 'Start przerywa próbę komputera.'
  if (!result) return 'Tego komputera jeszcze nie sprawdzano. Zrób próbę w ustawieniach przed mszą.'
  if (result.stale) return `Ostatnia próba komputera: ${result.title}. ${STALE}`
  return `Próba komputera (${shownDate(result.checked_at)}): ${result.title}. ${result.advice}`
}

/**
 * Czy po pobraniu modeli próba ma ruszyć sama: komplet plików, tryb lokalny, bez transmisji
 * i bez aktualnego wyniku.
 */
export function shouldAutoCheck({ models, check, translation, broadcasting }) {
  return (
    translation === 'machine_local' &&
    !broadcasting &&
    !check.progress.running &&
    models.length > 0 &&
    models.every((model) => model.downloaded) &&
    (!check.result || check.result.stale)
  )
}
