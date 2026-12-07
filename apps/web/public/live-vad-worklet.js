/* eslint-disable no-undef */
/**
 * Przechwytywanie mikrofonu dla trybu mszy (issue #409).
 * Składa ramki render quantum (128 próbek) w paczki 1024 próbek (64 ms)
 * i przekazuje je do Web Workera. Zero przetwarzania w wątku UI.
 */
class LiveCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(1024)
    this.offset = 0
  }

  process(inputs) {
    const input = inputs[0] && inputs[0][0]
    if (!input) return true
    let read = 0
    while (read < input.length) {
      const take = Math.min(input.length - read, this.buffer.length - this.offset)
      this.buffer.set(input.subarray(read, read + take), this.offset)
      this.offset += take
      read += take
      if (this.offset === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer])
        this.buffer = new Float32Array(1024)
        this.offset = 0
      }
    }
    return true
  }
}

registerProcessor('live-capture', LiveCaptureProcessor)
