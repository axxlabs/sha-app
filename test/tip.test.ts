// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { homeName, infoPopup, longPress, tip } from "../src/dom";
import { render } from "../src/markdown";

const pointer = (el: Element, type: string, init: PointerEventInit = {}) =>
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerType: "touch", ...init }));
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const popup = () => document.querySelector<HTMLElement>('[role="tooltip"]');
const shown = () => (popup() && !popup()!.hidden ? popup()!.textContent : null);

/** A tap: down, up, click, at once. */
function tap(el: Element) {
  pointer(el, "pointerdown");
  pointer(el, "pointerup");
  click(el);
}

/** A long press: down, held, up, then the click the browser sends after it. Returns whether that click got through. */
function hold(el: Element, ms = 500): boolean {
  pointer(el, "pointerdown");
  vi.advanceTimersByTime(ms);
  pointer(el, "pointerup");
  const through = vi.fn();
  el.addEventListener("click", through);
  click(el);
  el.removeEventListener("click", through);
  return through.mock.calls.length > 0;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.advanceTimersByTime(2000); // no pointer just before: focus counts as the keyboard's
});
afterEach(() => {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("tips (SPEC §7.4)", () => {
  it("a tap opens and pins the tip of something with no action of its own; a second tap closes it", () => {
    const dot = tip(document.body.appendChild(document.createElement("span")), "New");
    const parent = vi.fn();
    document.body.addEventListener("click", parent);
    tap(dot);
    expect(shown()).toBe("New");
    expect(parent).not.toHaveBeenCalled(); // the tap was the tip's, not what it sits in
    vi.advanceTimersByTime(5000);
    expect(shown()).toBe("New"); // pinned
    tap(dot);
    expect(shown()).toBeNull();
  });

  it("a tap elsewhere or Escape closes it", () => {
    const dot = tip(document.body.appendChild(document.createElement("span")), "New");
    const other = document.body.appendChild(document.createElement("p"));
    tap(dot);
    pointer(popup()!, "pointerdown"); // on the tip itself: stays
    expect(shown()).toBe("New");
    pointer(other, "pointerdown");
    expect(shown()).toBeNull();
    tap(dot);
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    const later = vi.fn();
    document.addEventListener("keydown", later);
    document.body.dispatchEvent(esc);
    document.removeEventListener("keydown", later);
    expect(shown()).toBeNull();
    expect(esc.defaultPrevented).toBe(true); // it closed the tip, nothing else (collapse all checks this)
    expect(later).not.toHaveBeenCalled();
  });

  it("only one shows at a time", () => {
    const a = tip(document.body.appendChild(document.createElement("span")), "A");
    const b = tip(document.body.appendChild(document.createElement("span")), "B");
    tap(a);
    tap(b);
    expect(document.querySelectorAll('[role="tooltip"]').length).toBe(1);
    expect(shown()).toBe("B");
    expect(a.hasAttribute("aria-describedby")).toBe(false);
  });

  it("a button's long press shows its tip and drops the click; a tap is its action", () => {
    const b = tip(document.body.appendChild(document.createElement("button")), "Close the open topic", { press: true });
    const action = vi.fn();
    b.onclick = action;
    expect(hold(b)).toBe(false);
    expect(action).not.toHaveBeenCalled();
    expect(shown()).toBe("Close the open topic");
    tap(b);
    expect(action).toHaveBeenCalledTimes(1);
    expect(shown()).toBeNull(); // the tap down closed it, and showed nothing
  });

  it("a move past 10px, an early release or a cancel is no long press", () => {
    const b = tip(document.body.appendChild(document.createElement("button")), "Delete", { press: true });
    const action = vi.fn();
    b.onclick = action;
    pointer(b, "pointerdown", { clientX: 0, clientY: 0 });
    pointer(b, "pointermove", { clientX: 4, clientY: 4 }); // a tremble: still a press
    pointer(b, "pointermove", { clientX: 0, clientY: 12 });
    vi.advanceTimersByTime(600);
    expect(shown()).toBeNull();
    pointer(b, "pointerdown");
    vi.advanceTimersByTime(300);
    pointer(b, "pointerup");
    vi.advanceTimersByTime(300);
    expect(shown()).toBeNull();
    click(b);
    expect(action).toHaveBeenCalledTimes(1);
    pointer(b, "pointerdown");
    pointer(b, "pointercancel");
    vi.advanceTimersByTime(600);
    pointer(b, "pointerdown");
    document.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(600);
    expect(shown()).toBeNull();
  });

  it("the long touch's menu is stopped only after a long press", () => {
    const b = tip(document.body.appendChild(document.createElement("button")), "Delete", { press: true });
    const menu = () => {
      const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      b.dispatchEvent(e);
      return e.defaultPrevented;
    };
    pointer(b, "pointerdown", { pointerType: "mouse", button: 2 }); // a right click
    expect(menu()).toBe(false);
    pointer(b, "pointerdown");
    vi.advanceTimersByTime(500);
    expect(menu()).toBe(true);
  });

  it("a long press whose action does nothing leaves the click alone (a topic's title that all shows)", () => {
    const line = document.body.appendChild(document.createElement("div"));
    let fits = true;
    const reveal = vi.fn(() => (fits ? false : undefined));
    longPress(line, reveal);
    expect(hold(line)).toBe(true);
    fits = false;
    expect(hold(line)).toBe(false);
    expect(reveal).toHaveBeenCalledTimes(2);
    expect(line.dataset.press).toBe("");
  });

  it("the computer's name keeps all its text; a long press slides it along only when cut short", () => {
    const home = document.body.appendChild(homeName("The Lighthouse Cottage"));
    expect(home.textContent).toBe("The Lighthouse Cottage");
    expect(home.hasAttribute("title")).toBe(false);
    let full = 60;
    Object.defineProperty(home, "clientWidth", { get: () => 60 });
    Object.defineProperty(home, "scrollWidth", { get: () => full });
    hold(home);
    expect(home.classList.contains("reveal")).toBe(false); // it all shows
    full = 150;
    hold(home);
    expect(home.classList.contains("reveal")).toBe(true);
    expect(home.style.getPropertyValue("--shift")).toBe("-90px");
    expect(home.style.getPropertyValue("--reveal-time")).toBe("1.5s"); // the topic title's pace
    home.onanimationend!.call(home, new Event("animationend") as AnimationEvent); // jsdom fires none
    expect(home.classList.contains("reveal")).toBe(false);
  });

  it("hover with a mouse and focus from the keyboard open it, unpinned", () => {
    const who = tip(document.body.appendChild(document.createElement("span")), "sam@example.com");
    pointer(who, "pointerover", { pointerType: "mouse" });
    expect(shown()).toBe("sam@example.com");
    pointer(who, "pointerout", { pointerType: "mouse", relatedTarget: document.body });
    expect(shown()).toBeNull();
    pointer(who, "pointerover", { pointerType: "touch" }); // a finger doesn't hover
    expect(shown()).toBeNull();
    who.focus();
    expect(shown()).toBe("sam@example.com");
    who.blur();
    expect(shown()).toBeNull();
    pointer(who, "pointerdown"); // focus from a tap isn't the keyboard's: the click decides
    who.focus();
    expect(shown()).toBeNull();
  });

  it("is a tooltip, described by, focusable, with no title", () => {
    const icon = document.body.appendChild(document.createElement("span"));
    icon.title = "Done";
    tip(icon, "Done");
    expect(icon.hasAttribute("title")).toBe(false);
    expect(icon.tabIndex).toBe(0);
    const b = tip(document.body.appendChild(document.createElement("button")), "Stop", { press: true });
    expect(b.hasAttribute("tabindex")).toBe(false); // a button is focusable already
    icon.focus();
    expect(popup()!.getAttribute("role")).toBe("tooltip");
    expect(icon.getAttribute("aria-describedby")).toBe(popup()!.id);
    expect(document.getElementById(icon.getAttribute("aria-describedby")!)).toBe(popup());
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(icon.hasAttribute("aria-describedby")).toBe(false);
  });

  it("the card's (i) is a tip too: a tap pins its why", () => {
    const card = document.body.appendChild(document.createElement("article"));
    const info = infoPopup("A message is a send: always asked.", "Why am I asked?");
    card.append(info);
    expect(info.getAttribute("aria-label")).toBe("Why am I asked?");
    tap(info);
    expect(shown()).toBe("A message is a send: always asked.");
    expect(info.classList.contains("tip-on")).toBe(true);
  });

  it("a reply's labels open on a tap, from their HTML alone", () => {
    const sha = document.body.appendChild(document.createElement("div"));
    sha.innerHTML = render("write to sam@example.com");
    const label = sha.querySelector(".label")!;
    tap(label);
    expect(shown()).toBe("Email address");
  });

  it("goes inside an open dialog, a modal one being above the page", () => {
    const dialog = document.body.appendChild(document.createElement("dialog"));
    const who = tip(dialog.appendChild(document.createElement("span")), "https://example.com");
    tap(who);
    expect(popup()!.parentElement).toBe(dialog);
  });
});

describe("no title attributes (phones can't show them)", () => {
  it("src/ uses tips, never title", () => {
    const dir = join(__dirname, "../src");
    const bad: string[] = [];
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      readFileSync(join(dir, f), "utf8")
        .split("\n")
        .forEach((line, i) => {
          const hit =
            /\btitle=/.test(line) || // in HTML
            /\.title\s*=(?!=)/.test(line) || // an element's property
            /setAttribute\(\s*["']title["']/.test(line) ||
            (/\btitle:/.test(line) && /\bh\(|Object\.assign\(|class(Name)?:/.test(line)); // an element's attributes
          if (hit) bad.push(`${f}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(bad).toEqual([]);
  });
});
