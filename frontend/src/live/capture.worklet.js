// Average each input interval into one 16 kHz sample. Carry fractional
// intervals across render quanta, including at the common 44.1 kHz rate.
class MicrophonePCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.remaining = this.ratio;
    this.sum = 0;
    this.samples = new Int16Array(640);
    this.position = 0;
    this.energy = 0;
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const value of input) {
      let width = 1;
      while (width > 1e-9) {
        const part = Math.min(width, this.remaining);
        this.sum += value * part;
        width -= part;
        this.remaining -= part;
        if (this.remaining > 1e-9) continue;
        const sample = Math.max(-1, Math.min(1, this.sum / this.ratio));
        this.samples[this.position++] = Math.round(sample * (sample < 0 ? 32768 : 32767));
        this.energy += sample * sample;
        this.remaining = this.ratio;
        this.sum = 0;
        if (this.position === this.samples.length) {
          const pcm = this.samples.buffer;
          this.port.postMessage({ pcm, level: Math.sqrt(this.energy / this.position) }, [pcm]);
          this.samples = new Int16Array(640);
          this.position = 0;
          this.energy = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("chroma-microphone", MicrophonePCM);
