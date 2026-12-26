/** Zbiera próbki z odtwarzacza (mono) w porcje po 128 ms i oddaje je oknu. */
class PlayerTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Float32Array(2048)
    this.filled = 0
  }

  process([input]) {
    // Pauza nie daje kanałów: do potoku idzie wtedy cisza, tak jak z mikrofonu.
    const frames = input[0]?.length ?? 128
    for (let i = 0; i < frames; i += 1) {
      let sum = 0
      for (const channel of input) sum += channel[i]
      this.chunk[this.filled] = input.length ? sum / input.length : 0
      this.filled += 1
      if (this.filled === this.chunk.length) {
        this.port.postMessage(this.chunk.slice())
        this.filled = 0
      }
    }
    return true
  }
}

registerProcessor('player-tap', PlayerTap)
