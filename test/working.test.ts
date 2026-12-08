// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORD_MS, WORKING_WORDS, workingLine } from "../src/working";

describe("the working line (SPEC §7.4.27)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });
  const word = (el: HTMLElement) => el.textContent!.trim().replace(/…$/, "");

  it("one random word per run, the same at each draw; another after 8 s; its name stays Working", () => {
    const w = workingLine(() => 0.5);
    w.words(false); // a run starts: the line isn't on the page yet
    document.body.append(w.el);
    const first = word(w.el);
    expect(WORKING_WORDS).toContain(first);
    expect(w.el.textContent).toBe(` ${first}…`);
    expect(w.el.getAttribute("aria-label")).toBe("Working");
    for (let i = 0; i < 5; i++) w.words(false); // each draw of the same run
    vi.advanceTimersByTime(WORD_MS - 1);
    expect(word(w.el)).toBe(first);
    vi.advanceTimersByTime(1);
    expect(word(w.el)).not.toBe(first);
    expect(WORKING_WORDS).toContain(word(w.el));
    expect(w.el.getAttribute("aria-label")).toBe("Working");
  });

  it("a new run picks anew; behind another request, it says so", () => {
    let r = 0;
    const w = workingLine(() => r);
    w.words(false);
    const first = word(w.el);
    r = 0.99;
    w.words(false); // not on the page: a new run
    expect(word(w.el)).not.toBe(first);
    document.body.append(w.el);
    w.words(true);
    expect(w.el.textContent).toBe(" sha is finishing someone else's request first…");
    vi.advanceTimersByTime(WORD_MS * 2);
    expect(w.el.textContent).toBe(" sha is finishing someone else's request first…");
  });
});
