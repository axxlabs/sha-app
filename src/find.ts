// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// The filter's phrase, marked where it shows, and ▲ ▼ to go from one to the next, as a browser's find bar
// (SPEC §7.4 "Filter"). Only text nodes are split: links, code and attributes stay as they are.
import { icon } from "./dom";
import { fold } from "./view";

/** The filter's phrase, as it matches it: case and accents off, the ends trimmed, each run of spaces one space. */
export const phraseOf = (query: string): string => fold(query).trim().split(/\s+/).filter(Boolean).join(" ");

/** The phrase (phraseOf) as a pattern over folded text: each space in it matches any run of spaces. */
export function phraseRe(phrase: string): RegExp | null {
  if (!phrase) return null;
  const parts = phrase.split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(parts.join("\\s+"), "g");
}

/** Where the phrase is in `text`, as [start, end) in its own characters: case and accents ignored, as the filter. */
export function hits(text: string, phrase: string): [number, number][] {
  const re = phraseRe(phrase);
  if (!re || !text) return [];
  let folded = "";
  const from: number[] = []; // the original start of each folded character
  const to: number[] = []; // and its end
  let i = 0;
  for (const ch of text) {
    const f = fold(ch);
    for (let k = 0; k < f.length; k++) {
      from.push(i);
      to.push(i + ch.length);
    }
    folded += f;
    i += ch.length;
  }
  return [...folded.matchAll(re)].map((m) => [from[m.index]!, to[m.index + m[0].length - 1]!]);
}

const SKIP = "mark.hit, input, textarea, select, script, style, svg";

/** What each element was marked for (markOnce). */
const marked = new WeakMap<HTMLElement, { q: string; text: string }>();

/** Takes the marks out of `root`, its text as it was. */
export function unmark(root: HTMLElement): void {
  marked.delete(root);
  const parents = new Set<Node>();
  for (const m of root.querySelectorAll("mark.hit")) {
    if (m.parentNode) parents.add(m.parentNode);
    m.replaceWith(...m.childNodes);
  }
  for (const p of parents) p.normalize();
}

/** Marks every place the phrase shows in `root`'s text (after taking old marks out). Each text node on its own:
 * a phrase across a link's or bold's edge isn't marked. */
export function mark(root: HTMLElement, phrase: string): void {
  unmark(root);
  if (!phrase) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.parentElement?.closest(SKIP)) texts.push(n as Text);
  }
  for (const t of texts) {
    const found = hits(t.data, phrase);
    if (!found.length) continue;
    const parts: Node[] = [];
    let at = 0;
    for (const [s, e] of found) {
      if (s > at) parts.push(document.createTextNode(t.data.slice(at, s)));
      const m = document.createElement("mark");
      m.className = "hit";
      m.textContent = t.data.slice(s, e);
      parts.push(m);
      at = e;
    }
    if (at < t.data.length) parts.push(document.createTextNode(t.data.slice(at)));
    t.replaceWith(...parts);
  }
}

/** Marks `el` for `query` unless it already is, its text unchanged since. */
export function markOnce(el: HTMLElement, query: string): void {
  const was = marked.get(el);
  if (was && was.q === query && was.text === el.textContent) return;
  mark(el, phraseOf(query));
  marked.set(el, { q: query, text: el.textContent ?? "" });
}

export interface Finder {
  /** The count and the ▲ ▼ buttons, beside the field. */
  el: HTMLElement;
  /** What's drawn changed: count again, keep the current match. */
  refresh(): void;
  /** To the next (1) or previous (-1) match, round at the ends. */
  step(dir: 1 | -1): void;
}

/** Where a mark is, to find it again once drawn anew: its message (or topic line) and which mark in it. */
function keyOf(m: Element): string {
  const at = m.closest<HTMLElement>("[data-seq], [data-topic]");
  if (!at) return "";
  const which = [...at.querySelectorAll("mark.hit")].indexOf(m);
  return at.dataset.seq ? `s${at.dataset.seq}:${which}` : `t${at.dataset.topic}:${which}`;
}

/** Shown: not under something hidden, nor in a closed <details> (its summary shows). */
function shown(m: Element, root: Element): boolean {
  for (let e: Element | null = m; e && e !== root; e = e.parentElement) {
    if ((e as HTMLElement).hidden) return false;
    const d = e.parentElement;
    if (d instanceof HTMLDetailsElement && !d.open && e.tagName !== "SUMMARY") return false;
  }
  return true;
}

/** A thin chevron, up or down. */
const chevron = (up: boolean) => icon(up ? '<path d="M6 15l6-6 6 6"/>' : '<path d="M6 9l6 6 6-6"/>');

/** The ▲ ▼ and "3 of 12" for the filter `box` over what `root` shows. The stops: every mark on screen, in order;
 * a collapsed topic's messages aren't drawn, so its matches aren't stops. */
export function finder(box: HTMLInputElement, root: HTMLElement, clear: () => void): Finder {
  const count = document.createElement("span");
  count.className = "find-count";
  count.setAttribute("aria-live", "polite");
  const button = (label: string, up: boolean, dir: 1 | -1) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "find-btn";
    b.setAttribute("aria-label", label);
    b.append(chevron(up));
    b.onpointerdown = (e) => e.preventDefault(); // the field keeps the focus (and a phone its keyboard)
    b.onclick = () => step(dir);
    return b;
  };
  const prev = button("Previous match", true, -1);
  const next = button("Next match", false, 1);
  const el = document.createElement("div");
  el.className = "find";
  el.append(count, prev, next);
  let current: Element | null = null;
  let index = -1;
  let last: { el: Element; key: string }[] = []; // the stops as last counted

  const stops = (): Element[] => [...root.querySelectorAll("mark.hit")].filter((m) => shown(m, root));
  const setCurrent = (e: Element | null) => {
    current?.classList.remove("current");
    current = e;
    current?.classList.add("current");
  };

  function refresh(): void {
    const all = stops();
    const keyed = all.map((e) => ({ el: e, key: keyOf(e) }));
    if (current && !all.includes(current)) {
      // Drawn anew or out of sight: the same mark if it's there again, else the nearest one after it that is.
      const byKey = new Map(keyed.filter((k) => k.key).map((k) => [k.key, k.el]));
      const was = last.findIndex((k) => k.el === current);
      let to: Element | null = null;
      for (let i = Math.max(was, 0); was >= 0 && i < last.length && !to; i++) to = byKey.get(last[i]!.key) ?? null;
      if (!to && all.length && index >= 0) to = all[Math.min(index, all.length - 1)]!;
      setCurrent(to);
    }
    last = keyed;
    index = current ? all.indexOf(current) : -1;
    const on = !!box.value.trim();
    count.hidden = !on;
    count.textContent = index >= 0 ? `${index + 1} of ${all.length}` : String(all.length);
    prev.disabled = next.disabled = !all.length;
  }

  function step(dir: 1 | -1): void {
    refresh();
    const all = stops();
    if (!all.length) return;
    const at = current ? all.indexOf(current) : -1;
    const to = at < 0 ? (dir > 0 ? 0 : all.length - 1) : (at + dir + all.length) % all.length;
    setCurrent(all[to]!);
    index = to;
    (all[to] as HTMLElement).scrollIntoView?.({ block: "center" });
    refresh();
  }

  // Something opened or closed inside a message (its details): what shows changed, count again.
  new MutationObserver(() => box.value.trim() && refresh()).observe(root, {
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden", "open"],
  });

  box.addEventListener("input", () => {
    setCurrent(null);
    index = -1;
    refresh();
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      box.blur(); // Escape leaves the field, and clears it first
      if (!box.value) return;
      e.preventDefault();
      e.stopPropagation(); // the filter, not the open topic
      return clear();
    }
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const back = e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey);
    const on = e.key === "ArrowDown" || (e.key === "Enter" && !e.shiftKey);
    if (!back && !on) return;
    e.preventDefault();
    step(back ? -1 : 1);
  });
  // Ctrl/Cmd+F or Alt+F goes to the filter, not the browser's find: that only finds what's drawn, and the filter
  // searches everything (2026-11-30). e.code: Alt+F types ƒ on a Mac.
  document.addEventListener("keydown", (e) => {
    const ctrlF = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f";
    const altF = e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyF";
    if ((ctrlF || altF) && !e.shiftKey && box.isConnected) {
      e.preventDefault();
      box.focus();
      box.select();
    }
  });
  // Ctrl/Cmd+G, Shift for back, as a browser's find; not while typing somewhere else (the message box).
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || e.altKey || !box.value.trim() || !box.isConnected) return;
    if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g")) return;
    const a = document.activeElement;
    if (a && a !== box && a.matches("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;
    e.preventDefault();
    step(e.shiftKey ? -1 : 1);
  });
  refresh();
  return { el, refresh, step };
}
