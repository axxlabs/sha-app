// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Live diagnostics in the header (SPEC §7.4 "Live diagnostics"): the computer's CPU, memory and GPU, every few
// seconds while the app is open. Small: one chip each, a load bar and the temperature, coloured by how high they
// are; the numbers in full in one tip for the panel (hover, focus or a tap). On a phone, the bars only. Each part
// only when the computer could read it.
import type { Stats } from "./client";
import { h, tip } from "./dom";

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

interface Row {
  chip: HTMLElement;
  bar: HTMLElement;
  fill: HTMLElement;
  temp: HTMLElement;
}

// Stacked in a grid (the chip itself is `display: contents`), each row with its three cells, empty or not.
function row(label: string): Row {
  const fill = h("i", {});
  const bar = h("span", { "aria-hidden": "true" }, fill);
  const temp = h("span", { class: "temp" });
  return { chip: h("span", { class: "chip" }, h("b", {}, label), bar, temp), bar, fill, temp };
}

function update(r: Row, c: Chip): void {
  r.chip.setAttribute("aria-label", c.full);
  r.bar.className = c.load !== undefined ? `bar ${loadLevel(c.load)}` : "";
  r.fill.style.width = `${c.load !== undefined ? Math.max(0, Math.min(100, c.load)) : 0}%`;
  r.temp.className = c.temp !== undefined ? `temp ${tempLevel(c.temp)}` : "temp";
  r.temp.textContent = c.temp !== undefined ? `${c.temp}°` : "";
}

/** The panel: hidden until the first reading, and again when the computer goes offline. One tip for the whole
 * panel, every line in it; the rows are updated in place, so an open tip shows the new numbers. */
export function statsPanel() {
  const el = h("div", { class: "stats", hidden: "", role: "status", "aria-label": "Your computer's load and temperatures" });
  const rows = new Map<string, Row>();
  return {
    el,
    show(s: Stats): void {
      const chips = statsChips(s);
      const now = chips.map((c) => {
        let r = rows.get(c.label);
        if (!r) rows.set(c.label, (r = row(c.label)));
        update(r, c);
        return r.chip;
      });
      if (now.length !== el.children.length || now.some((c, i) => el.children[i] !== c)) el.replaceChildren(...now);
      tip(el, chips.map((c) => c.full).join("\n"));
      el.hidden = !chips.length;
    },
    hide(): void {
      el.hidden = true;
    },
  };
}
