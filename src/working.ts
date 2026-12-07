// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// The working line (SPEC §7.4.27): three dots and one quiet word, "Pondering…", picked at random for each run and
// changed at most every 8 s while it works, with the fade of what changes (motion.ts). Its name stays "Working".
// Behind another person's request, it says so instead (SPEC §3.3).
import { h } from "./dom";
import { fadeIn } from "./motion";

export const WORKING_WORDS = [
  "Thinking", "Pondering", "Considering", "Musing", "Reflecting", "Weighing", "Mulling", "Sketching", "Drafting",
  "Composing", "Shaping", "Weaving", "Crafting", "Tinkering", "Arranging", "Sorting", "Gathering", "Piecing",
  "Exploring", "Wandering", "Searching", "Reading", "Noting", "Tracing", "Connecting", "Imagining", "Dreaming",
  "Brewing", "Kneading", "Polishing", "Tidying", "Untangling", "Distilling", "Planning", "Wondering", "Listening",
];
export const WORD_MS = 8000;
const QUEUED = "sha is finishing someone else's request first…";

export function workingLine(random: () => number = Math.random): { el: HTMLElement; words(queued: boolean): void } {
  const text = h("span", { "aria-hidden": "true" });
  const el = h("div", { class: "working", role: "status", "aria-label": "Working" }, h("i"), h("i"), h("i"), text);
  let word = "";
  let queued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pick = () => {
    const others = WORKING_WORDS.filter((w) => w !== word);
    word = others[Math.floor(random() * others.length)] ?? WORKING_WORDS[0]!;
    text.textContent = ` ${word}…`;
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (!el.isConnected || queued) return; // the run ended, or waits: the next run picks its own
      pick();
      fadeIn(text);
      later();
    }, WORD_MS);
  };
  return {
    el,
    /** Called at each draw of a topic with a run working, before the line is put in: a new run gets a new word. */
    words(q: boolean): void {
      const fresh = !el.isConnected || (queued && !q);
      queued = q;
      el.setAttribute("aria-label", q ? QUEUED : "Working");
      if (q) {
        clearTimeout(timer);
        timer = undefined;
        text.textContent = ` ${QUEUED}`;
        word = "";
        return;
      }
      if (fresh || !word) {
        pick();
        later();
      } else if (timer === undefined) later();
    },
  };
}
