// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited

export const EASE = "cubic-bezier(0.33, 1, 0.68, 1)";
export const CALM_MS = 420;
export const SLOW_MS = 480;
export const FADE_MS_REDUCED = 80;
export const RISE_PX = 6;

export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const running = new WeakMap<Element, Animation>();

function run(el: Element, frames: Keyframe[], ms: number): void {
  running.get(el)?.cancel();
  if (typeof (el as HTMLElement).animate !== "function") return;
  const a = el.animate(frames, { duration: ms, easing: EASE });
  running.set(el, a);
  a.onfinish = a.oncancel = () => {
    if (running.get(el) === a) running.delete(el);
  };
}

export function settle(el: Element, ms = CALM_MS, rise = RISE_PX): void {
  if (reducedMotion()) return run(el, [{ opacity: 0 }, { opacity: 1 }], FADE_MS_REDUCED);
  run(el, [{ opacity: 0, translate: `0 ${rise}px` }, { opacity: 1, translate: "none" }], ms);
}

export function fadeIn(el: Element): void {
  run(el, [{ opacity: 0 }, { opacity: 1 }], reducedMotion() ? FADE_MS_REDUCED : CALM_MS);
}

export function glide(el: Element, fromTop: number): void {
  running.get(el)?.cancel();
  const by = fromTop - el.getBoundingClientRect().top;
  if (reducedMotion() || Math.abs(by) < 1) return;
  run(el, [{ transform: `translateY(${by}px)` }, { transform: "none" }], CALM_MS);
}

export function moving(el: Element, root: Element): boolean {
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (running.has(at)) return true;
    if (at === root) return false;
  }
  return false;
}

export function watchMotion(root: Node): MutationObserver {
  const mo = new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target as Element;
      if (!el.isConnected || el.hasAttribute("data-still")) continue;
      const had = r.oldValue !== null;
      const has = el.hasAttribute(r.attributeName!);
      if (had === has) continue;
      const shown = r.attributeName === "hidden" ? !has : has;
      if (el.tagName === "DETAILS") {
        if (!has) fadeIn(el);
        else for (const c of el.children) if (c.tagName !== "SUMMARY") settle(c);
      } else if (shown) settle(el);
      else if (running.has(el)) run(el, [{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }], reducedMotion() ? FADE_MS_REDUCED : CALM_MS);
    }
  });
  mo.observe(root, { subtree: true, attributes: true, attributeFilter: ["hidden", "open"], attributeOldValue: true });
  return mo;
}
