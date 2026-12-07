// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEYS_STAY_MS, keysHint } from "../src/keys";

const pointer = (el: Element, type: string, pointerType: string) => {
  const e = new MouseEvent(type, { bubbles: type !== "pointerenter" && type !== "pointerleave" });
  Object.defineProperty(e, "pointerType", { value: pointerType });
  el.dispatchEvent(e);
};

describe("the keys hint (SPEC §7.4.95)", () => {
  let box: HTMLElement;
  const list = () => box.querySelector(".keys-list") as HTMLElement;
  const button = () => box.querySelector(".keys-btn") as HTMLButtonElement;
  beforeEach(() => {
    vi.useFakeTimers();
    box = keysHint([["Alt N", "new topic"], ["Esc", "close"]]);
    document.body.append(box, document.createElement("button"));
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("is a named glyph until the pointer comes; then the list, which stays 10 s after it goes", () => {
    expect(list().hidden).toBe(true);
    expect(button().getAttribute("aria-label")).toBe("Keyboard shortcuts");
    pointer(box, "pointerenter", "mouse");
    expect(list().hidden).toBe(false);
    expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(list().textContent).toBe("Alt Nnew topicEscclose");
    pointer(box, "pointerleave", "mouse");
    vi.advanceTimersByTime(KEYS_STAY_MS - 1);
    expect(list().hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(list().hidden).toBe(true);
    expect(button().getAttribute("aria-expanded")).toBe("false");
  });

  it("a return within the 10 s keeps it open; the countdown starts again when it goes", () => {
    pointer(box, "pointerenter", "mouse");
    pointer(box, "pointerleave", "mouse");
    vi.advanceTimersByTime(9_000);
    pointer(box, "pointerenter", "mouse");
    vi.advanceTimersByTime(KEYS_STAY_MS * 2);
    expect(list().hidden).toBe(false);
    pointer(box, "pointerleave", "mouse");
    vi.advanceTimersByTime(KEYS_STAY_MS);
    expect(list().hidden).toBe(true);
  });

  it("the focus opens it; the focus going starts the same countdown", () => {
    button().focus();
    expect(list().hidden).toBe(false);
    (document.body.lastElementChild as HTMLButtonElement).focus();
    vi.advanceTimersByTime(KEYS_STAY_MS - 1);
    expect(list().hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(list().hidden).toBe(true);
  });

  it("a tap toggles it", () => {
    pointer(button(), "pointerdown", "touch");
    button().focus(); // a tap focuses the button before its click
    button().click();
    expect(list().hidden).toBe(false);
    pointer(button(), "pointerdown", "touch");
    button().click();
    expect(list().hidden).toBe(true);
  });
});
