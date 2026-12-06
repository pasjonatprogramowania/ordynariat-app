// Odtwarzacz nagrań (ADR-0065): stan i sterowanie jednym HTMLAudioElement.
// Element audio jest podmieniany atrapą (EventTarget), żeby test nie zależał od przeglądarki.
import { describe, expect, it, vi } from 'vitest'
import { PLAYBACK_RATES, useAudioPlayer } from '../useAudioPlayer'

class FakeAudio extends EventTarget {
  /** Kolejność przypisań w `load` - crossOrigin musi wyprzedzić src. */
  writes: string[] = []
  private _src = ''
  private _crossOrigin: string | null = null
  get src() {
    return this._src
  }
  set src(value: string) {
    this.writes.push('src')
    this._src = value
  }
  get crossOrigin() {
    return this._crossOrigin
  }
  set crossOrigin(value: string | null) {
    this.writes.push('crossOrigin')
    this._crossOrigin = value
  }
  currentTime = 0
  duration = Number.NaN
  playbackRate = 1
  paused = true
  loadCalls = 0
  playImpl: () => Promise<void> = () => Promise.resolve()

  play() {
    return this.playImpl().then(() => {
      this.paused = false
      this.dispatchEvent(new Event('play'))
    })
  }

  pause() {
    this.paused = true
    this.dispatchEvent(new Event('pause'))
  }

  load() {
    this.loadCalls += 1
  }

  removeAttribute(name: string) {
    if (name === 'src') this.src = ''
  }

  emit(type: string) {
    this.dispatchEvent(new Event(type))
  }
}

const track = { id: 'r1', src: '/api/files/recordings/r1/stacja-1.m4a', title: 'Stacja I' }

function setup(options: { onProgress?: (id: string, seconds: number) => void; now?: () => number } = {}) {
  const audio = new FakeAudio()
  const player = useAudioPlayer({
    createAudio: () => audio as unknown as HTMLAudioElement,
    ...options,
  })
  return { audio, player }
}

describe('useAudioPlayer', () => {
  it('load ustawia źródło, crossOrigin i bieżącą prędkość', () => {
    const { audio, player } = setup()
    player.setRate(1.25)
    player.load(track)
    expect(audio.src).toBe(track.src)
    expect(audio.crossOrigin).toBe('anonymous')
    expect(audio.writes).toEqual(['crossOrigin', 'src'])
    expect(audio.playbackRate).toBe(1.25)
    expect(player.current.value?.id).toBe('r1')
  })

  it('play i pause odzwierciedlają stan elementu audio', async () => {
    const { player } = setup()
    player.load(track)
    await player.play()
    expect(player.playing.value).toBe(true)
    player.pause()
    expect(player.playing.value).toBe(false)
  })

  it('toggle przełącza odtwarzanie', async () => {
    const { player } = setup()
    player.load(track)
    await player.toggle()
    expect(player.playing.value).toBe(true)
    await player.toggle()
    expect(player.playing.value).toBe(false)
  })

  it('seek ogranicza pozycję do przedziału 0..długość', () => {
    const { audio, player } = setup()
    player.load(track)
    audio.duration = 100
    audio.emit('loadedmetadata')
    expect(player.duration.value).toBe(100)
    player.seek(250)
    expect(audio.currentTime).toBe(100)
    player.seek(-5)
    expect(audio.currentTime).toBe(0)
  })

  it('startAt ustawia pozycję po wczytaniu metadanych (wznowienie)', () => {
    const { audio, player } = setup()
    player.load(track, 42)
    audio.duration = 300
    audio.emit('loadedmetadata')
    expect(audio.currentTime).toBe(42)
  })

  it('setRate przyjmuje tylko dozwolone prędkości', () => {
    const { audio, player } = setup()
    expect(PLAYBACK_RATES).toEqual([0.75, 1, 1.25, 1.5])
    expect(() => player.setRate(0.5)).toThrow(RangeError)
    player.setRate(1.5)
    expect(audio.playbackRate).toBe(1.5)
  })

  it('zablokowane przez przeglądarkę odtwarzanie nie ustawia playing', async () => {
    const { audio, player } = setup()
    player.load(track)
    audio.playImpl = () => Promise.reject(new DOMException('blocked', 'NotAllowedError'))
    await player.play()
    expect(player.playing.value).toBe(false)
  })

  it('dispose zatrzymuje dźwięk, czyści źródło i odpina zdarzenia', async () => {
    const { audio, player } = setup()
    player.load(track)
    await player.play()
    player.dispose()
    expect(audio.paused).toBe(true)
    expect(audio.src).toBe('')
    expect(audio.loadCalls).toBeGreaterThan(0)
    expect(player.current.value).toBeNull()
    audio.currentTime = 5
    audio.emit('timeupdate')
    expect(player.currentTime.value).toBe(0)
  })

  it('onEnded wywołuje się po zakończeniu utworu (autoodtwarzanie następnego)', () => {
    const onEnded = vi.fn()
    const audio = new FakeAudio()
    const player = useAudioPlayer({ createAudio: () => audio as unknown as HTMLAudioElement, onEnded })
    player.load(track)
    audio.emit('ended')
    expect(onEnded).toHaveBeenCalledTimes(1)
    expect(player.playing.value).toBe(false)
  })

  it('po dispose onEnded już się nie wywołuje', () => {
    const onEnded = vi.fn()
    const audio = new FakeAudio()
    const player = useAudioPlayer({ createAudio: () => audio as unknown as HTMLAudioElement, onEnded })
    player.load(track)
    player.dispose()
    audio.emit('ended')
    expect(onEnded).not.toHaveBeenCalled()
  })

  it('zapis postępu co najwyżej raz na 5 s odtwarzania', () => {
    const onProgress = vi.fn()
    let now = 0
    const { audio, player } = setup({ onProgress, now: () => now })
    player.load(track)

    audio.currentTime = 1
    now = 1000
    audio.emit('timeupdate')
    audio.currentTime = 2
    now = 2000
    audio.emit('timeupdate')
    audio.currentTime = 7
    now = 6000
    audio.emit('timeupdate')

    expect(onProgress).toHaveBeenCalledTimes(2)
    expect(onProgress).toHaveBeenLastCalledWith('r1', 7)
  })
})
