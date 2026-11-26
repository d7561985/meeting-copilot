// Два канала float32 → чередующиеся int16, пачками по 100 мс (1600 кадров при 16 кГц).
class Pcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frames = 1600;
    this.buf = new Int16Array(this.frames * 2);
    this.n = 0;
  }
  process(inputs) {
    const [left, right] = [inputs[0]?.[0], inputs[0]?.[1]];
    if (!left) return true;
    for (let i = 0; i < left.length; i++) {
      this.buf[this.n * 2] = clip(left[i]);
      this.buf[this.n * 2 + 1] = clip(right ? right[i] : 0);
      if (++this.n === this.frames) {
        this.port.postMessage(this.buf.buffer.slice(0));
        this.n = 0;
      }
    }
    return true;
  }
}
const clip = (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
registerProcessor("pcm", Pcm);
