// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// The working line (SPEC §7.4.27): three dots and one random word, "Mining…", picked at random for each run and
// changed at most every 8 s while it works, with the fade of what changes (motion.ts). Its name stays "Working".
// While the run waits for a slot of the model or for the browser, it says so instead (SPEC §3.3), and while one of its
// action lines runs, it shows that line's words.
import { h } from "./dom";
import { fadeIn } from "./motion";

export const WORKING_WORDS = [
  "Mining", "Crafting", "Smelting", "Enchanting", "Brewing", "Tunneling", "Spelunking", "Excavating", "Building",
  "Farming", "Taming", "Trading", "Fishing", "Exploring", "Forging", "Digging", "Redstoning", "Sprinting", "Bartering",
  "Respawning",
];
export const WORD_MS = 8000;
const WAITS: Record<string, string> = { model: "Waiting for a free slot…", browser: "Waiting for the browser…" };

export function workingLine(random: () => number = Math.random): { el: HTMLElement; words(waits: string, doing: string): void } {
  const text = h("span", { "aria-hidden": "true" });
  const el = h("div", { class: "working", role: "status", "aria-label": "Working" }, h("i"), h("i"), h("i"), text);
  let word = "";
  let doing = "";
  let queued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const put = (words: string, label: string, fade: boolean) => {
    el.setAttribute("aria-label", label);
    if (text.textContent === ` ${words}`) return;
    text.textContent = ` ${words}`;
    if (fade) fadeIn(text);
  };
  const show = (fade: boolean) => put(doing ? `${doing}…` : `${word}…`, doing || "Working", fade);
  const pick = () => {
    const others = WORKING_WORDS.filter((w) => w !== word);
    word = others[Math.floor(random() * others.length)] ?? WORKING_WORDS[0]!;
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (!el.isConnected || queued) return; // the run ended, or waits: the next run picks its own
      pick();
      show(true);
      later();
    }, WORD_MS);
  };
  return {
    el,
    /** Called at each draw of a topic with a run working, before the line is put in: a new run gets a new word.
     * `doing`: the words of the run's newest running action line, shown instead of the word while it runs. */
    words(waits: string, now: string): void {
      const said = WAITS[waits];
      const fresh = !el.isConnected || (queued && !said);
      queued = !!said;
      doing = now;
      if (said) {
        clearTimeout(timer);
        timer = undefined;
        word = "";
        put(said, said, false);
        return;
      }
      if (fresh || !word) {
        pick();
        later();
      } else if (timer === undefined) later();
      show(!fresh);
    },
  };
}
