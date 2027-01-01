// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import { loudness } from "./speaker";

export const MIC_RATE = 16000;

export interface Mic {
  close(): Promise<void>;
  level(): number;
}

export async function openMic(heard: (pcm: Uint8Array) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const audio = new AudioContext({ sampleRate: MIC_RATE });
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
    void audio.close();
  };
  try {
    await audio.audioWorklet.addModule("/mic-worklet.js");
  } catch (e) {
    release();
    throw e;
  }
  const source = audio.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(audio, "mic", { numberOfInputs: 1, numberOfOutputs: 0 });
  let last: () => void = () => {};
  node.port.onmessage = (e) => (e.data ? heard(new Uint8Array(e.data as ArrayBuffer)) : last());
  const meter = Object.assign(audio.createAnalyser(), { fftSize: 512 });
  source.connect(node);
  source.connect(meter);
  return {
    level: () => loudness(meter),
    close: () =>
      new Promise((done) => {
        last = () => {
          source.disconnect();
          release();
          done();
        };
        node.port.postMessage(null);
      }),
  };
}
