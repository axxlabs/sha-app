// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Live diagnostics (SPEC §7.4.43): the computer's CPU, memory and GPU, every few seconds while the app is open,
// one line each in the tip of the computer's state in the header (main.ts). Each part only when the computer could
// read it.
import type { ModelHeld, Placement, Stats } from "./client";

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

export interface ModelRow {
  label: string;
  value: string;
  warn?: true;
}

export const placed = (p: Placement) => [p.card ? `${mib(p.card)} card` : "", p.ram ? `${mib(p.ram)} RAM` : ""].filter(Boolean).join(", ") || mib(0);

export function modelRows(m: ModelHeld): ModelRow[] {
  const good = !!m.layers && m.layers.card === m.layers.total && !(m.fit ?? []).some((f) => f.includes("overflowing"));
  return [
    ...(m.fit ?? []).map((f) => ({ label: "Fit", value: f, ...(good ? {} : { warn: true as const }) })),
    ...(m.slots && m.slot_ctx ? [{ label: "Slots", value: `${m.slots} × ${Math.round(m.slot_ctx / 1024)}k` }] : []),
    ...(m.in_use ? [{ label: "In use", value: `${m.in_use.used} of ${m.in_use.total}` }] : []),
    ...(m.context_mem ? [{ label: "Context memory", value: placed(m.context_mem) }] : []),
    ...(m.weights_mem ? [{ label: "Weights", value: placed(m.weights_mem) }] : []),
    ...(m.ngram ? [{ label: "N-gram table", value: `${mib(m.ngram)} RAM` }] : []),
  ];
}

export const modelName = (m: ModelHeld) => (m.state === "loaded" ? m.id : `${m.id} · ${m.state}`);

export function modelLines(m: ModelHeld): string[] {
  return [`Model ${modelName(m)}`, ...modelRows(m).map((r) => `${r.label} · ${r.value}`)];
}
