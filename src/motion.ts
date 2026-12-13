// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// What opens or closes shows with a short fade (SPEC §7.4.92-93): the list and a topic (view.ts), and anything
// shown by its `hidden` or `open` attribute (a <details>, a folded action list, the ⋯ menu, the filter, a sheet).
// Opacity only: nothing moves or scales, so nothing moves under stick.ts's measures, and the page takes input at
// once. A second change while a fade runs ends it at once and starts its own.

export const FADE_MS = 140;
export const FADE_MS_REDUCED = 80;
export const EASE = "cubic-bezier(0.2, 0, 0, 1)"; // a soft ease-out

export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const running = new WeakMap<Element, Animation>();

/** Fade el in; with reduced motion, a shorter fade. Without the Web Animations API, nothing. */
export function fadeIn(el: Element): void {
  running.get(el)?.cancel(); // jump to the end
  running.delete(el);
  if (typeof (el as HTMLElement).animate !== "function") return;
  const a = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reducedMotion() ? FADE_MS_REDUCED : FADE_MS, easing: EASE });
  running.set(el, a);
  a.onfinish = () => {
    if (running.get(el) === a) running.delete(el);
  };
}

/** Fade in what opens or closes under root, from now on. */
export function watchMotion(root: Node): MutationObserver {
  const mo = new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target as Element;
      if (!el.isConnected) continue;
      const had = r.oldValue !== null;
      const has = el.hasAttribute(r.attributeName!);
      if (had === has) continue; // set again, the same
      if (r.attributeName === "hidden") {
        if (!has) fadeIn(el); // shown
      } else if (el.tagName === "DETAILS") {
        // Opened: what it holds comes in under its summary; closed: the summary alone, as it contracts.
        if (has) for (const c of el.children) if (c.tagName !== "SUMMARY") fadeIn(c);
        if (!has) fadeIn(el);
      } else if (has) fadeIn(el); // a dialog shown
    }
  });
  mo.observe(root, { subtree: true, attributes: true, attributeFilter: ["hidden", "open"], attributeOldValue: true });
  return mo;
}
