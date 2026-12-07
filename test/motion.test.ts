// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FADE_MS, FADE_MS_REDUCED, fadeIn, watchMotion } from "../src/motion";

type Run = { el: Element; frames: Keyframe[]; opts: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn> };
let runs: Run[] = [];
let reduced = false;
const tick = () => new Promise((r) => setTimeout(r, 0)); // the observer's records

beforeEach(() => {
  runs = [];
  reduced = false;
  (HTMLElement.prototype as { animate?: unknown }).animate = function (this: Element, frames: Keyframe[], opts: KeyframeAnimationOptions) {
    const run = { el: this, frames, opts, cancel: vi.fn() };
    runs.push(run);
    return run as unknown as Animation;
  };
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q.includes("reduce") }));
});
afterEach(() => {
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("what opens or closes fades in, shortly (SPEC §7.4.93)", () => {
  it("fades in an element shown, opacity only; not one hidden, nor one set again the same", async () => {
    const menu = document.createElement("div");
    menu.hidden = true;
    document.body.append(menu);
    const mo = watchMotion(document.body);
    menu.hidden = false;
    await tick();
    expect(runs.map((r) => r.el)).toEqual([menu]);
    expect(runs[0]!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(runs[0]!.opts.duration).toBe(FADE_MS);
    expect(FADE_MS).toBeLessThanOrEqual(180);
    menu.hidden = true; // gone at once
    menu.setAttribute("hidden", ""); // set again
    await tick();
    expect(runs).toHaveLength(1);
    mo.disconnect();
  });

  it("a <details>: opened, what it holds under its summary; closed, the summary alone", async () => {
    const d = document.createElement("details");
    const sum = document.createElement("summary");
    const body = document.createElement("pre");
    d.append(sum, body);
    document.body.append(d);
    const mo = watchMotion(document.body);
    d.open = true;
    await tick();
    expect(runs.map((r) => r.el)).toEqual([body]);
    d.open = false;
    await tick();
    expect(runs.map((r) => r.el)).toEqual([body, d]);
    mo.disconnect();
  });

  it("a second change while a fade runs ends it at once", () => {
    const el = document.createElement("div");
    fadeIn(el);
    fadeIn(el);
    expect(runs[0]!.cancel).toHaveBeenCalled();
  });

  it("with reduced motion, a shorter fade only", () => {
    reduced = true;
    fadeIn(document.createElement("div"));
    expect(runs[0]!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(runs[0]!.opts.duration).toBe(FADE_MS_REDUCED);
  });
});
