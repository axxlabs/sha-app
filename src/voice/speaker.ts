// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
const LEAD = 0.03;

export class Speaker {
  private audio: AudioContext | null = null;
  private until = 0;
  private playing = new Set<AudioBufferSourceNode>();
  private whenQuiet: (() => void) | null = null;

  wake(): void {
    this.audio ??= new AudioContext();
    void this.audio.resume();
  }

  play(rate: number, pcm: Uint8Array): void {
    const audio = this.audio;
    const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength >> 1);
    if (!audio || !samples.length) return;
    const sound = audio.createBuffer(1, samples.length, rate);
    const data = sound.getChannelData(0);
    for (let i = 0; i < samples.length; i++) data[i] = samples[i] / 32768;
    const source = audio.createBufferSource();
    source.buffer = sound;
    source.connect(audio.destination);
    const start = Math.max(audio.currentTime + LEAD, this.until);
    this.until = start + sound.duration;
    this.playing.add(source);
    source.onended = () => {
      this.playing.delete(source);
      if (!this.playing.size) this.quiet();
    };
    source.start(start);
  }

  private quiet(): void {
    const told = this.whenQuiet;
    this.whenQuiet = null;
    told?.();
  }

  ended(then: () => void): void {
    this.whenQuiet = then;
    if (!this.playing.size) this.quiet();
  }

  stop(): void {
    this.whenQuiet = null;
    for (const source of this.playing) {
      source.onended = null;
      source.stop();
    }
    this.playing.clear();
    this.until = 0;
  }
}
