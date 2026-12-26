/** Źródło „Plik lub link” (ADR-0146): zwykły odtwarzacz, którego dźwięk idzie też do tłumaczenia. */

/** Potok maszynowy słucha w 16 kHz; przeglądarka sama przelicza dźwięk pliku. */
const SAMPLE_RATE = 16000

/**
 * `onSamples` dostaje porcje `Float32Array`. Głośność głośników ustawia osobny suwak:
 * suwak odtwarzacza ściszałby także to, co słyszy tłumacz.
 */
export function createPlayer({ media, volume, onSamples, onReady, onError }) {
  let context = null
  let speakers = null
  let objectUrl = null
  let ready = false
  let connecting = null

  const applyVolume = () => {
    if (speakers) speakers.gain.value = Number(volume.value) / 100
  }
  volume.addEventListener('input', applyVolume)
  media.addEventListener('volumechange', () => {
    if (media.volume !== 1) media.volume = 1
    if (media.muted) media.muted = false
  })

  /** Buduje tor dźwięku; przeglądarka pozwala na to dopiero po kliknięciu. */
  async function connect() {
    if (!context) {
      const created = new AudioContext({ sampleRate: SAMPLE_RATE })
      try {
        await created.audioWorklet.addModule('player-worklet.js')
      } catch (error) {
        // Następne kliknięcie zbuduje tor od nowa, zamiast nadawać ciszę.
        created.close()
        throw error
      }
      context = created
      const source = created.createMediaElementSource(media)
      const tap = new AudioWorkletNode(created, 'player-tap', { numberOfOutputs: 0 })
      tap.port.onmessage = (event) => onSamples(event.data)
      speakers = created.createGain()
      source.connect(tap)
      source.connect(speakers).connect(created.destination)
      applyVolume()
    }
    if (context.state !== 'running') await context.resume()
  }
  /** Odtwarzacz i start transmisji mogą prosić o tor naraz: budowa jest jedna. */
  const connectOnce = () => {
    connecting ??= connect().finally(() => {
      connecting = null
    })
    return connecting
  }
  media.addEventListener('play', () => connectOnce().catch(onError))
  media.addEventListener('error', () => {
    ready = false
    if (objectUrl) onError('Odtwarzacz nie obsługuje tego pliku. Wybierz MP3, M4A, WAV albo MP4.')
  })
  // Sam dźwięk nie potrzebuje pustego prostokąta na obraz.
  media.addEventListener('loadedmetadata', () => {
    ready = true
    media.classList.toggle('player-audio', media.videoWidth === 0)
    onReady()
  })

  return {
    /** Czy odtwarzacz wczytał nagranie. */
    hasMedia: () => ready,
    /** Wkłada do odtwarzacza plik albo pobrany dźwięk. */
    load(blob) {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      ready = false
      objectUrl = URL.createObjectURL(blob)
      media.src = objectUrl
    },
    connect: connectOnce,
    play: () => media.play(),
    pause: () => media.pause(),
  }
}
