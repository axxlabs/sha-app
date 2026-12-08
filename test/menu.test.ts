// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENU_GRACE_MS, menu, topMenu } from "../src/dom";

const pointer = (el: Element, type: string, pointerType: string, relatedTarget: Element | null = null) => {
  const e = new MouseEvent(type, { bubbles: type === "pointerdown", relatedTarget });
  Object.defineProperty(e, "pointerType", { value: pointerType });
  el.dispatchEvent(e);
};

describe("the ⋯ menu (SPEC §7.4.80)", () => {
  let m: ReturnType<typeof menu>;
  beforeEach(() => {
    vi.useFakeTimers();
    m = menu(["Filter", "Security", "Prompt", "Settings"]);
    document.body.append(m.button, m.list);
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("opens on hover; stays while the mouse is on the button or the menu; closes 300 ms after it leaves both", () => {
    pointer(m.button, "pointerenter", "mouse");
    expect(m.isOpen()).toBe(true);
    expect(m.button.getAttribute("aria-expanded")).toBe("true");
    pointer(m.button, "pointerleave", "mouse", m.list); // onto the menu
    pointer(m.list, "pointerenter", "mouse");
    vi.advanceTimersByTime(MENU_GRACE_MS * 3);
    expect(m.isOpen()).toBe(true);
    pointer(m.list, "pointerleave", "mouse", document.body);
    vi.advanceTimersByTime(MENU_GRACE_MS - 1);
    expect(m.isOpen()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(m.isOpen()).toBe(false);
  });

  it("a return within the delay keeps it open; a mouse click keeps it open", () => {
    pointer(m.button, "pointerenter", "mouse");
    pointer(m.button, "pointerleave", "mouse", document.body);
    vi.advanceTimersByTime(MENU_GRACE_MS - 50);
    pointer(m.button, "pointerenter", "mouse");
    m.button.dispatchEvent(new MouseEvent("click", { detail: 1 }));
    vi.advanceTimersByTime(MENU_GRACE_MS * 3);
    expect(m.isOpen()).toBe(true);
  });

  it("a tap toggles it; a touch never opens it by hover; Enter opens it into its first item, Escape closes it", () => {
    pointer(m.button, "pointerenter", "touch");
    expect(m.isOpen()).toBe(false);
    pointer(m.button, "pointerdown", "touch");
    m.button.dispatchEvent(new MouseEvent("click", { detail: 1 }));
    expect(m.isOpen()).toBe(true);
    pointer(m.button, "pointerdown", "touch");
    m.button.dispatchEvent(new MouseEvent("click", { detail: 1 }));
    expect(m.isOpen()).toBe(false);
    m.button.dispatchEvent(new MouseEvent("click", { detail: 0 })); // Enter
    expect(m.isOpen()).toBe(true);
    expect(document.activeElement).toBe(m.items[0]);
    m.items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(m.isOpen()).toBe(false);
  });
});

describe("Feedback in the ⋯ menu (SPEC §7.4.80, §7.7.11)", () => {
  afterEach(() => document.body.replaceChildren());
  const shown = (m: ReturnType<typeof topMenu>) => m.items.filter((i) => !i.hidden).map((i) => i.textContent);

  it("is absent until the gateway is known to take reports, then between Prompt and Settings", () => {
    const m = topMenu();
    expect(shown(m)).toEqual(["Filter", "Security", "Prompt", "Settings"]);
    m.reports(true);
    expect(shown(m)).toEqual(["Filter", "Security", "Prompt", "Feedback", "Settings"]);
    m.reports(false);
    expect(shown(m)).toEqual(["Filter", "Security", "Prompt", "Settings"]);
  });

  it("the arrow keys skip it while it is off", () => {
    const m = topMenu();
    document.body.append(m.button, m.list);
    m.show(true);
    m.prompt.focus();
    m.prompt.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(m.settings);
    m.reports(true);
    m.prompt.focus();
    m.prompt.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(m.feedback);
  });
});
