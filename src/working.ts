// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// The working line: three dots and what the run does now: the words of its newest running action
// line, what it waits for, else "Thinking…", with the fade of what changes (motion.ts).
import { THINKING, workingWords } from "./acts";
import { h } from "./dom";
import { fadeIn } from "./motion";

export function workingLine(): { el: HTMLElement; words(waits: string, doing: string): void } {
  const text = h("span", { "aria-hidden": "true" });
  const el = h("div", { class: "working", role: "status", "aria-label": THINKING }, h("i"), h("i"), h("i"), text);
  return {
    el,
    /** Called at each draw of a topic with a run working, before the line is put in. `doing`: the words of the
     * run's newest running action line. */
    words(waits: string, doing: string): void {
      const said = workingWords(waits, doing);
      el.setAttribute("aria-label", said);
      if (text.textContent === ` ${said}`) return;
      text.textContent = ` ${said}`;
      if (el.isConnected) fadeIn(text);
    },
  };
}
