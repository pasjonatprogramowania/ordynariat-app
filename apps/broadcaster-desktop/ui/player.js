/** Źródło „Plik lub link” (ADR-0146): zwykły odtwarzacz, którego dźwięk idzie też do tłumaczenia. */

/** Potok maszynowy słucha w 16 kHz; przeglądarka sama przelicza dźwięk pliku. */
const SAMPLE_RATE = 16000

/**
 * `onSamples` dostaje porcje `Float32Array`. Głośność głośników ustawia osobny suwak:
 * suwak odtwarzacza ściszałby także to, co słyszy tłumacz.
 */
export function createPlayer({ media, volume, onSamples }) {
  let context = null
  let speakers = null
  let objectUrl = null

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
      context = created
      await created.audioWorklet.addModule('player-worklet.js')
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
  media.addEventListener('play', connect)
  // Sam dźwięk nie potrzebuje pustego prostokąta na obraz.
  media.addEventListener('loadedmetadata', () => {
    media.classList.toggle('player-audio', media.videoWidth === 0)
  })

  return {
    /** Czy jest co odtwarzać. */
    hasMedia: () => objectUrl !== null,
    /** Wkłada do odtwarzacza plik albo pobrany dźwięk. */
    load(blob) {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      objectUrl = URL.createObjectURL(blob)
      media.src = objectUrl
    },
    connect,
    play: () => media.play(),
    pause: () => media.pause(),
  }
}
