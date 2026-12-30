/**
 * Długi strumień MP3 przez MediaSource (#1000, ADR-0159). Chromium od 161 zbiera
 * ponad minutę dźwięku, zanim `<audio>` zacznie grać taki strumień z adresu.
 */
const FIRST_BROKEN_CHROMIUM = 161
const MIME = 'audio/mpeg'
/** Tyle zagranego dźwięku zostaje w pamięci. */
const KEEP_BEHIND_S = 30

/** Czy ta przeglądarka potrzebuje MediaSource, żeby zagrać strumień od razu. */
export function needsMediaSource(userAgent: string): boolean {
  const version = /Chrom(?:e|ium)\/(\d+)/.exec(userAgent)?.[1]
  return (
    Number(version ?? 0) >= FIRST_BROKEN_CHROMIUM &&
    typeof MediaSource !== 'undefined' &&
    MediaSource.isTypeSupported(MIME)
  )
}

export interface Mp3Stream {
  /** Adres `blob:` dla elementu audio. */
  src: string
  /** Przerywa pobieranie bez zdarzeń `ended` i `error`. */
  close: () => void
}

/**
 * Pobiera strumień i dokłada go do elementu audio. Koniec albo zerwanie daje `ended`
 * po dograniu zapasu, a brak jakichkolwiek danych `error`. Ciszy bez błędu pilnuje odtwarzacz.
 */
export function openMp3Stream(el: HTMLAudioElement, url: string): Mp3Stream {
  const media = new MediaSource()
  const abort = new AbortController()
  const src = URL.createObjectURL(media)
  let received = false

  async function pump(): Promise<void> {
    try {
      const buffer = media.addSourceBuffer(MIME)
      const settled = () =>
        new Promise((resolve) => buffer.addEventListener('updateend', resolve, { once: true }))
      const response = await fetch(url, { signal: abort.signal, cache: 'no-store' })
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
      const reader = response.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done || abort.signal.aborted) break
        const old = el.currentTime - KEEP_BEHIND_S
        if (buffer.buffered.length > 0 && buffer.buffered.start(0) < old) {
          const removed = settled()
          buffer.remove(0, old)
          await removed
        }
        const appended = settled()
        buffer.appendBuffer(value)
        await appended
        received = true
      }
    } catch {
      // Powód nie zmienia dalszych kroków: odtwarzacz łączy się od nowa z nowym biletem.
    }
    if (abort.signal.aborted) return
    // Po błędzie dekodowania połączenie zajmowałoby miejsce słuchacza w Icecaście.
    abort.abort()
    if (media.readyState !== 'open') return
    if (received) media.endOfStream()
    else media.endOfStream('network')
  }

  media.addEventListener('sourceopen', () => void pump(), { once: true })
  return {
    src,
    close: () => {
      abort.abort()
      URL.revokeObjectURL(src)
    },
  }
}
