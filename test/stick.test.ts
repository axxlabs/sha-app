// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { describe, expect, it } from "vitest";
import { bottomStick, isAtBottom, shiftOf } from "../src/stick";

/** A box of 300px over rows of `heights`, in jsdom. */
function box(heights: number[]) {
  const scroller = document.createElement("div");
  const content = document.createElement("div");
  scroller.append(content);
  const rows = heights.map(() => content.appendChild(document.createElement("p")));
  const hs = [...heights];
  let top = 0;
  const total = () => hs.reduce((a, b) => a + b, 0);
  Object.defineProperty(scroller, "clientHeight", { value: 300, configurable: true });
  Object.defineProperty(scroller, "scrollHeight", { get: () => Math.max(300, total()), configurable: true });
  Object.defineProperty(scroller, "scrollTop", { get: () => top, set: (v: number) => (top = Math.max(0, Math.min(v, Math.max(300, total()) - 300))), configurable: true });
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 300 }) as DOMRect;
  content.getBoundingClientRect = () => ({ top: -top, bottom: total() - top }) as DOMRect;
  rows.forEach((r, i) => {
    r.getBoundingClientRect = () => {
      const y = hs.slice(0, i).reduce((a, b) => a + b, 0) - top;
      return { top: y, bottom: y + hs[i]! } as DOMRect;
    };
  });
  const scroll = (v: number) => {
    top = v;
    scroller.dispatchEvent(new Event("scroll"));
  };
  return { scroller, content, hs, scroll, top: () => top, end: () => Math.max(300, total()) - 300 };
}

describe("bottom first (SPEC §7.4 \"Scrolling\")", () => {
  it("moves by the first two rows that moved alike", () => {
    expect(shiftOf([])).toBe(0);
    expect(shiftOf([40])).toBe(40);
    expect(shiftOf([900, -100, -100])).toBe(-100); // a line that went to the end doesn't take the view
    expect(shiftOf([0, 0, 50])).toBe(0); // grew on screen: what's above it stays
  });

  it("counts a box with nothing to scroll as at its bottom for the chat, not for a sheet", () => {
    const b = box([100]);
    expect(isAtBottom(b.scroller, "bottom")).toBe(true);
    expect(isAtBottom(b.scroller, "top")).toBe(false);
  });

  it("at the bottom, stays there as a row grows; scrolled up, nothing on screen moves", () => {
    const b = box([200, 200, 200, 200]);
    const stick = bottomStick(b.scroller, b.content);
    b.scroll(b.end());
    b.hs[3] = 400; // an image loads in the last row
    stick.check();
    expect(b.top()).toBe(b.end());
    b.scroll(300); // reading up
    b.hs[3] = 600; // grows below the screen
    stick.check();
    expect(b.top()).toBe(300);
    b.hs[0] = 350; // and above it
    stick.check();
    expect(b.top()).toBe(450); // the rows on screen didn't move
    expect(stick.pinned()).toBe(false);
  });

  it("at the bottom, what the person opens grows down from what they pressed; what comes by itself still sticks", () => {
    const b = box([200, 200, 200, 200]);
    const stick = bottomStick(b.scroller, b.content);
    b.scroll(b.end()); // 500: the last row's top at 100 on screen
    b.hs.push(100); // a new message comes: at the end
    b.content.append(document.createElement("p"));
    stick.check();
    expect(b.top()).toBe(b.end());
    expect(stick.pinned()).toBe(true);
    // A press on Details in the row now at the screen's top; its records open under it.
    const row = b.content.children[3] as HTMLElement;
    const details = row.appendChild(document.createElement("button"));
    details.getBoundingClientRect = () => row.getBoundingClientRect();
    const before = row.getBoundingClientRect().top;
    details.addEventListener("click", () => (b.hs[3] = 500));
    details.click();
    stick.check();
    expect(row.getBoundingClientRect().top).toBe(before); // still where it was pressed
    expect(b.top()).toBeLessThan(b.end()); // grew downwards, past the screen's end
    expect(stick.pinned()).toBe(false);
    // Back at the bottom, it sticks again.
    b.scroll(b.end());
    b.hs.push(100);
    b.content.append(document.createElement("p"));
    stick.check();
    expect(b.top()).toBe(b.end());
  });

  it("a sheet read from its top doesn't follow what grows under it", () => {
    const b = box([100, 100]);
    const stick = bottomStick(b.scroller, b.content, { fit: "top" });
    b.hs.push(400);
    b.content.append(document.createElement("p"));
    stick.check();
    expect(b.top()).toBe(0);
  });
});
