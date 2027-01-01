const CHUNK = 8000;

class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(CHUNK);
    this.held = 0;
    this.port.onmessage = () => {
      this.send();
      this.port.postMessage(null);
    };
  }

  send() {
    if (!this.held) return;
    const out = this.samples.slice(0, this.held).buffer;
    this.held = 0;
    this.port.postMessage(out, [out]);
  }

  process(inputs) {
    const heard = inputs[0]?.[0];
    if (!heard) return true;
    for (const sample of heard) {
      this.samples[this.held++] = Math.max(-1, Math.min(1, sample)) * 32767;
      if (this.held === CHUNK) this.send();
    }
    return true;
  }
}

registerProcessor("mic", Mic);
