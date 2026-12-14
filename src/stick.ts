// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Bottom first, for everything that scrolls (SPEC §7.4.46-47, 2026-12-06): at the bottom when something
// changes, it stays at the bottom; anywhere else, what's on screen stays exactly where it is, whatever grows above
// or below it. One rule for the chat and the sheets: what's drawn (view.ts), what grows later (a run's record, an
// image loading, a line updated in place) and the keyboard opening or closing (a resize).
//
// Where the person is is known before each change: their own scrolling sets it, a change never does. The
// browser's scroll anchoring is off (style.css `overflow-anchor: none`): it would move the view a second time.
//
// What the person opens grows down from where they pressed (SPEC §7.4.103, 2026-12-07: "if user interacted with an
// element, the scroll shouldn't be locked"): for a short time after a press on a control in the content (Details,
// "N more", a card's buttons), what changes keeps that control where it was on screen, even at the bottom. Then the
// view is at the bottom only if the growth left it there; a scroll back to the bottom sticks again.

import { moving } from "./motion";

/** How close to the end counts as at it, in px. */
export const NEAR = 4;
/** Elements followed: the first ones on screen. */
const MAX_ROWS = 24;
const MAX_DEPTH = 5;
/** How long a press holds the view at what was pressed: the redraw, the fade, a sheet's answer. */
export const PRESS_HOLD_MS = 1000;
/** What a press on can open or change: the person's own controls, not the message box. */
const CONTROL = "button, summary, a, [role=button], [aria-expanded]";

/** How far the end is below the screen, in px. */
export const gapOf = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;

/** Whether `el` is at its bottom; `fit`: what a box with nothing to scroll counts as. */
export function isAtBottom(el: HTMLElement, fit: "bottom" | "top", near = NEAR): boolean {
  if (el.scrollHeight <= el.clientHeight) return fit === "bottom";
  return gapOf(el) <= near;
}

/** The scroll position that keeps `rows` where they were: their move, by the first two on screen that moved alike
 * (one that moved on its own, as a topic's line going to the end, doesn't take the view); else the first's. */
export function shiftOf(moves: number[]): number {
  for (let i = 0; i + 1 < moves.length; i++) if (Math.abs(moves[i]! - moves[i + 1]!) < 0.5) return moves[i]!;
  return moves[0] ?? 0;
}

export interface Stick {
  /** At the bottom, as of the person's last scroll. */
  pinned(): boolean;
  /** Go to the end, and stay there. */
  toBottom(): void;
  /** Something changed: at the bottom, stay there; else keep what's on screen in place. */
  check(): void;
  /** The view was moved on purpose (a topic opened, a match shown): where it is now is the person's place. */
  moved(): void;
  stop(): void;
}

/** Keep `scroller` bottom first while `content`, what's in it, changes. `fit`: whether a box with nothing to
 * scroll counts as at its bottom (the chat: yes; a sheet reads from its top: no). */
export function bottomStick(scroller: HTMLElement, content: HTMLElement, opts: { fit?: "bottom" | "top" } = {}): Stick {
  const fit = opts.fit ?? "bottom";
  let pinned = isAtBottom(scroller, fit);
  let lastTop = scroller.scrollTop;
  let lastH = scroller.scrollHeight;
  let lastC = scroller.clientHeight;
  let rows: [Element, number][] = []; // the first elements on screen, by where they are in the content
  let touching = false;
  // The control last pressed, its ancestors (if it's drawn anew, the nearest one still there holds the view), where
  // each was in the content, and until when.
  let held: { els: [Element, number][]; until: number } | null = null;

  /** Where el is in the content: the same whatever the scroll. */
  const place = (r: DOMRect, view: DOMRect) => r.top - view.top + scroller.scrollTop;

  /** Note where things are now. */
  function record(): void {
    const view = scroller.getBoundingClientRect();
    const top = view.top;
    const bottom = top + scroller.clientHeight;
    const out: [Element, number][] = [];
    const walk = (parent: Element, depth: number) => {
      for (const el of parent.children) {
        if (out.length >= MAX_ROWS) return;
        const r = el.getBoundingClientRect();
        if (r.bottom - r.top <= 0 || r.bottom <= top || moving(el, content)) continue; // not drawn, above the screen, or moving
        if (r.top >= bottom) return; // below it: the rest is too
        // Cut by the screen's top edge: what's inside it, as it may grow above the edge
        if (r.top < top && depth < MAX_DEPTH && el.children.length) walk(el, depth + 1);
        else out.push([el, place(r, view)]);
      }
    };
    walk(content, 0);
    rows = out;
    lastTop = scroller.scrollTop;
    lastH = scroller.scrollHeight;
    lastC = scroller.clientHeight;
  }

  function end(): void {
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (scroller.scrollTop < max - 0.5) scroller.scrollTop = max;
  }

  function check(): void {
    const top = scroller.scrollTop;
    const h = scroller.scrollHeight;
    const c = scroller.clientHeight;
    if (held && (Date.now() > held.until || Math.abs(top - lastTop) > 0.5)) held = null; // over, or the person scrolled
    const at = held?.els.find(([el]) => content.contains(el));
    if (at) {
      const by = place(at[0].getBoundingClientRect(), scroller.getBoundingClientRect()) - at[1];
      if (Math.abs(by) >= 0.5) scroller.scrollTop = scroller.scrollTop + by;
      held!.els = held!.els.map(([el]) => [el, place(el.getBoundingClientRect(), scroller.getBoundingClientRect())]);
      pinned = isAtBottom(scroller, fit);
      record();
      return;
    }
    // The person scrolled (or something scrolled on purpose): where they are now decides. Not when the box got
    // smaller, as that moves the scroll by itself (the keyboard closing, something taken away).
    if (Math.abs(top - lastTop) > 0.5 && h >= lastH && c <= lastC) pinned = isAtBottom(scroller, fit, touching && top < lastTop ? 0.5 : NEAR);
    if (pinned) end();
    else {
      const view = scroller.getBoundingClientRect();
      const moves = rows.filter(([el]) => content.contains(el) && !moving(el, content)).map(([el, at]) => place(el.getBoundingClientRect(), view) - at);
      const by = shiftOf(moves);
      if (Math.abs(by) >= 0.5) scroller.scrollTop = scroller.scrollTop + by;
      pinned = isAtBottom(scroller, fit); // something went and the end came up to the screen's: at it now
    }
    record();
  }

  const onTouch = (e: TouchEvent) => {
    touching = e.touches.length > 0;
  };
  // A press (a click, a tap, Enter or Space) on a control: noted before the control's own handler changes anything.
  const onPress = (e: Event) => {
    const t = e.target instanceof Element ? e.target.closest(CONTROL) : null;
    if (!t || !content.contains(t) || t.closest(".composer-in")) return;
    const view = scroller.getBoundingClientRect();
    const els: [Element, number][] = [];
    for (let el: Element | null = t; el && el !== content; el = el.parentElement) els.push([el, place(el.getBoundingClientRect(), view)]);
    held = { els, until: Date.now() + PRESS_HOLD_MS };
    record();
  };
  content.addEventListener("click", onPress, true);
  scroller.addEventListener("scroll", check, { passive: true });
  scroller.addEventListener("touchstart", onTouch, { passive: true });
  scroller.addEventListener("touchend", onTouch, { passive: true });
  scroller.addEventListener("touchcancel", onTouch, { passive: true });
  // What grows later (an image, a record in Details, the keyboard): after layout, before it's painted.
  const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => check());
  ro?.observe(scroller);
  ro?.observe(content);
  record();

  return {
    pinned: () => pinned,
    toBottom(): void {
      held = null;
      end();
      pinned = true;
      record();
    },
    check,
    moved(): void {
      held = null;
      pinned = isAtBottom(scroller, fit);
      record();
    },
    stop(): void {
      ro?.disconnect();
      content.removeEventListener("click", onPress, true);
      scroller.removeEventListener("scroll", check);
      scroller.removeEventListener("touchstart", onTouch);
      scroller.removeEventListener("touchend", onTouch);
      scroller.removeEventListener("touchcancel", onTouch);
    },
  };
}
