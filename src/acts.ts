// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// What a run does, in words: its action lines and the working line. The chat and the voice page draw them from here.
import type { Item } from "./store";

/** What a line says and whether its call worked: `failed` from the computer. Its words end in " (didn't work)"
 * for apps from before the flag; with the flag, the glyph says it and the words don't. `why`: why it didn't work,
 * in a few words; "" from a computer before it. `running`: its call hasn't ended. */
export type ActState = { text: string; failed: boolean; why: string; running: boolean };
const DIDNT_WORK = " (didn't work)";
const UNFINISHED = "Didn't finish";

export function actState(it: Item): ActState {
  const failed = it.failed === true;
  const text = String(it.text);
  const why = failed && typeof it.why === "string" ? it.why.trim() : "";
  return { text: failed && text.endsWith(DIDNT_WORK) ? text.slice(0, -DIDNT_WORK.length) : text, failed, why, running: it.running === true };
}

/** A line still running in a topic with no run: its run ended without ending it (a restart). */
export const settled = (s: ActState, live: boolean): ActState => (s.running && !live ? { ...s, running: false, failed: true, why: UNFINISHED } : s);

/** A line's latest words and outcome, by its id: each `act_state` replaces the one before it (by seq). */
export function actTexts(all: Item[]): Map<string, ActState> {
  const out = new Map<string, ActState>();
  for (const it of all.filter((x) => x.t === "act_state" && typeof x.id === "string" && typeof x.text === "string").sort((a, b) => a.seq - b.seq)) out.set(String(it.id), actState(it));
  return out;
}

const WAITS: Record<string, string> = {
  model: "Waiting for a free slot…",
  browser: "Waiting for the browser…",
  limit: "Waiting for the provider's limit…",
};
export const THINKING = "Thinking…";

/** The working line's words: what the run waits for, else the words of its newest running action line, else "Thinking…". */
export const workingWords = (waits: string, doing: string): string => WAITS[waits] ?? (doing ? `${doing}…` : THINKING);

/** A run's lines in order, each with its latest state, and the newest of them that runs. */
export function runLines(lines: Item[], changes: Item[]): { all: ActState[]; doing?: ActState } {
  const latest = actTexts(changes);
  const all = [...lines].sort((a, b) => a.seq - b.seq).map((it) => (typeof it.id === "string" ? latest.get(it.id) : undefined) ?? actState(it));
  return { all, doing: all.filter((line) => line.running).pop() };
}
