// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Live diagnostics (SPEC §7.4.43): the computer's CPU, memory and GPU, every few seconds while the app is open,
// one line each in the tip of the computer's state in the header (main.ts). Each part only when the computer could
// read it.
import type { ModelHeld, Stats } from "./client";

export type Level = "ok" | "warn" | "hot";
export const loadLevel = (pct: number): Level => (pct >= 85 ? "hot" : pct >= 60 ? "warn" : "ok");
export const tempLevel = (c: number): Level => (c >= 85 ? "hot" : c >= 70 ? "warn" : "ok");

const gb = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));

export interface Chip {
  label: string; // CPU | RAM | GPU
  load?: number; // percent, the bar
  temp?: number; // °C
  full: string; // the numbers in full, in its tip
}

/** One chip per part the computer could read. */
export function statsChips(s: Stats): Chip[] {
  const out: Chip[] = [];
  if (s.cpu) {
    const full = [s.cpu.load !== undefined ? `CPU ${s.cpu.load}%` : "CPU", s.cpu.temp !== undefined ? `${s.cpu.temp}°C` : ""].filter(Boolean).join(" · ");
    out.push({ label: "CPU", ...(s.cpu.load !== undefined ? { load: s.cpu.load } : {}), ...(s.cpu.temp !== undefined ? { temp: s.cpu.temp } : {}), full });
  }
  if (s.mem) out.push({ label: "RAM", load: Math.round((100 * s.mem.used) / s.mem.total), full: `RAM ${gb(s.mem.used)} of ${gb(s.mem.total)} GB` });
  if (s.gpu) out.push({ label: "GPU", load: s.gpu.load, temp: s.gpu.temp, full: `GPU ${s.gpu.load}% · ${s.gpu.temp}°C · VRAM ${gb(s.gpu.mem)} of ${gb(s.gpu.mem_total)} GB` });
  return out;
}

const mib = (v: number) => `${gb(v / 1024)} GB`;

export const layersOnCard = (l: { card: number; total: number }) => (l.card === l.total ? `all ${l.total} on the card` : `${l.card} of ${l.total} on the card`);

/** What the model server holds, one line each (SPEC §7.4.129-135). The split of the weights between the card and
 * RAM is `fit`'s, at load. */
export function modelLines(m: ModelHeld): string[] {
  const card = m.device === "gpu";
  const head = [`Model ${m.id}`, m.ctx ? `${Math.round(m.ctx / 1024)}k context` : "", m.slots && m.slots > 1 ? `${m.slots} slots` : "", m.state !== "loaded" ? m.state : ""];
  const out = [head.filter(Boolean).join(" · ")];
  if (m.name) out.push([`File ${m.name}`, m.weights ? mib(m.weights) : ""].filter(Boolean).join(" · "));
  out.push(card ? ["Weights: card, rest in RAM (fit)", m.fit_target ? `${mib(m.fit_target)} kept free` : ""].filter(Boolean).join(" · ") : "Weights: RAM (no card)");
  if (m.layers) out.push(`Layers · ${layersOnCard(m.layers)}`);
  if (m.kv) out.push(`KV cache ${m.kv[0] === m.kv[1] ? m.kv[0] : `K ${m.kv[0]}, V ${m.kv[1]}`}${card ? "" : " · RAM"}`);
  if (m.cache_ram !== undefined) out.push(m.cache_ram ? `Prompt cache up to ${mib(m.cache_ram)} · RAM` : "Prompt cache off");
  if (m.vision !== undefined) out.push([`Vision${m.vision ? ` ${mib(m.vision)}` : ""}`, card && !m.vision_ram ? "card" : "RAM"].join(" · "));
  return out;
}
