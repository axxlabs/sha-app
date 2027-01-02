// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Small DOM helpers shared by the app's screens.
import { bottomStick } from "./stick";
import { CALM_MS } from "./motion";
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else el.setAttribute(k, v);
  }
  for (const c of children) el.append(c);
  return el;
}

export function row(label: Node | string, control: Node | null, ...under: Node[]): HTMLElement {
  const box = control instanceof HTMLInputElement && (control.type === "checkbox" || control.type === "radio");
  return h(box ? "label" : "div", { class: "row" }, h("span", {}, label, ...under), ...(control ? [control] : []));
}

export function line(kind = ""): HTMLElement {
  return h("small", { class: kind, hidden: "" });
}

export function say(el: HTMLElement, text: string): void {
  el.textContent = text;
  el.hidden = !text;
}

export const OFF_ON: { id: "off" | "on"; name: string }[] = [
  { id: "off", name: "Off" },
  { id: "on", name: "On" },
];

export type Words = HTMLElement & { set(id: string): void; enable(on: boolean): void };

export function words<T extends string>(label: string, options: { id: T; name: string }[], current: T | "", pick: (id: T) => unknown): Words {
  const buttons = options.map((o) => h("button", { type: "button", role: "radio", value: o.id }, o.name));
  const el = h("span", { class: "opts", role: "radiogroup", "aria-label": label }, ...buttons) as Words;
  el.set = (id) => {
    for (const b of buttons) {
      b.setAttribute("aria-checked", String(b.value === id));
      b.tabIndex = b.value === id ? 0 : -1;
    }
  };
  el.enable = (on) => {
    for (const b of buttons) b.disabled = !on;
  };
  for (const b of buttons)
    b.onclick = () => {
      if (b.getAttribute("aria-checked") === "true") return;
      el.set(b.value);
      void pick(b.value as T);
    };
  el.onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + step + buttons.length) % buttons.length];
    next.focus();
    next.click();
  };
  el.set(current);
  return el;
}

export function action(text: string, removes = false): HTMLButtonElement {
  return h("button", { class: removes ? "cut" : "do", type: "button" }, text);
}

export function arrange(parent: HTMLElement, want: Node[]): void {
  const wanted = new Set(want);
  for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
  let cur = parent.firstChild;
  for (const n of want) {
    const holdsFocus = n.parentNode === parent && n.contains(document.activeElement);
    for (let next: ChildNode | null; holdsFocus && cur && cur !== n; cur = next) {
      next = cur.nextSibling;
      parent.append(cur);
    }
    if (n === cur) cur = cur.nextSibling;
    else parent.insertBefore(n, cur);
  }
}

export function icon(path: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = path; // static, from this file only
  return svg;
}

export const ICONS = {
  send: '<path d="M12 19V5"/><path d="M5 12l7-7 7 7"/>',
  compress: '<path d="M12 3v6"/><path d="M8 6l4 4 4-4"/><path d="M12 21v-6"/><path d="M8 18l4-4 4 4"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
  photo: '<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="10" r="1.5"/><path d="M21 15l-5-4-8 8"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/>',
  voice: '<path d="M4 10v4"/><path d="M8 6v12"/><path d="M12 3v18"/><path d="M16 7v10"/><path d="M20 10v4"/>',
  back: '<path d="M15 6l-6 6 6 6"/>', // the page's title: back to the list; the Browser panel's Back
  forward: '<path d="M9 6l6 6-6 6"/>',
  unlinked: '<path d="M18.8 12.3l1.7-1.7a5 5 0 00-7.1-7.1l-1.7 1.7M5.2 11.7l-1.7 1.7a5 5 0 007.1 7.1l1.7-1.7M8 2v3M2 8h3M16 19v3M19 16h3"/>',
  dot: '<circle cx="12" cy="12" r="5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.4 2.6 3.6 5.6 3.6 9s-1.2 6.4-3.6 9c-2.4-2.6-3.6-5.6-3.6-9s1.2-6.4 3.6-9z"/>',
  bubble: '<path d="M4 19.5V7a2 2 0 012-2h12a2 2 0 012 2v7a2 2 0 01-2 2H8z"/>',
  funnel: '<path d="M4 7h16M7 12h10M10 17h4"/>',
  layers: '<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4M4 16l8 4 8-4"/>',
  prompt: '<path d="M5 7l5 5-5 5M13 17h6"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  keys: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8"/>',
  incognito: '<path d="M3 11h18M7 11l1.5-6h7L17 11M10 16.5h4"/><circle cx="7.5" cy="16.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
};

// A photo for sha: at most 1600 px on its longest side, re-encoded as JPEG, which also drops its

const PANE_MEDIA = "(min-width: 1400px)"; // the pane is 30% of it, 420 to 520 px; keep in step with style.css

// Tips: what a thing is, or its numbers in full, in one popup shared by the whole app, so one
// shows at a time. With a mouse, hovering shows it; with the keyboard, focusing does. A tap pins it on something
// with no action of its own; a long press does on a button or a topic's line, and the click after it is dropped.
// A tap elsewhere, a second tap or Escape closes it. A scroll that moves what a hover's tip is about closes it; a
// pinned or focused one follows what it's about, as the chat moves under it by itself (the phone's keyboard closing
// after the tap, content growing), and goes when that leaves the screen. Never `title`: a phone can't show one.
const PRESS_MS = 450;
const PRESS_SLOP = 10; // px the finger may drift before a press is a scroll
const tipNodes = new WeakMap<Element, Node>();
const pressActions = new WeakMap<Element, () => boolean>();
let popup: HTMLElement | null = null;
let anchor: HTMLElement | null = null;
let pinned = false;
let anchorTop = 0;
let byPointer = false; // the focus that follows a tap or click is not the keyboard asking
let pressing: { el: HTMLElement; x: number; y: number; timer: number } | null = null;
let pressed: Element | null = null; // a long press fired here: its click and menu are dropped

/** Gives `el` a tip. `press`: `el` has an action of its own (a button), so a long press shows the tip, not a tap.
 * Call again to change the text; the tip updates if showing. */
export function tip(el: HTMLElement, content: string | Node, opts: { press?: boolean } = {}): HTMLElement {
  listen();
  el.removeAttribute("title");
  if (typeof content === "string") {
    el.dataset.tip = content;
    tipNodes.delete(el);
  } else {
    el.dataset.tip = "";
    tipNodes.set(el, content);
  }
  if (!el.matches("button, a[href], input, select, textarea") && !el.hasAttribute("tabindex")) el.tabIndex = 0;
  if (opts.press) longPress(el, () => el.hasAttribute("data-tip") && (show(el, true), true));
  if (anchor === el) {
    fill();
    place();
  }
  return el;
}

/** Takes `el`'s tip away (one `tip` gave it): it shows no more, and `el` leaves the tab order again. */
export function untip(el: HTMLElement): void {
  if (!el.hasAttribute("data-tip")) return;
  if (anchor === el) hide();
  delete el.dataset.tip;
  tipNodes.delete(el);
  if (el.tabIndex === 0 && !el.matches("button, a[href], input, select, textarea")) el.removeAttribute("tabindex");
}

/** A long press (450 ms, held still) on `el` runs `action`; when it returns anything but false, the click that
 * follows is dropped and the long touch's menu doesn't open. */
export function longPress(el: HTMLElement, action: () => boolean | void): void {
  listen();
  el.dataset.press = "";
  pressActions.set(el, () => action() !== false);
}

/** Slides a cut-short one-line text along to its end, then back: `box` clips, its one `span` child moves (style.css
 * `.reveal`). False when it all shows already. */
export function reveal(box: HTMLElement): boolean {
  if (box.scrollWidth <= box.clientWidth) return false;
  const shift = box.scrollWidth - box.clientWidth;
  box.style.setProperty("--shift", `-${shift}px`);
  box.style.setProperty("--reveal-time", `${Math.max(1.2, shift / 60)}s`);
  box.classList.remove("reveal");
  void box.offsetWidth; // restart the animation
  box.classList.add("reveal");
  box.onanimationend = () => box.classList.remove("reveal");
  return true;
}

function fill(): void {
  if (!popup || !anchor) return;
  const node = tipNodes.get(anchor);
  popup.classList.toggle("rich", !!node); // drawn (tips.ts), not lines of text
  popup.replaceChildren(node ?? anchor.dataset.tip ?? "");
}

function show(el: HTMLElement, pin: boolean): void {
  if (anchor && anchor !== el) hide();
  popup ??= h("div", { class: "tip", role: "tooltip", id: "tip", hidden: "" });
  anchor = el;
  pinned = pin;
  fill();
  // Inside an open dialog, a modal one being above everything else on the page.
  const home = el.closest("dialog") ?? document.body;
  if (popup.parentElement !== home) home.append(popup);
  popup.hidden = false;
  el.setAttribute("aria-describedby", popup.id);
  el.classList.add("tip-on");
  place();
}

function hide(): void {
  if (anchor) {
    anchor.removeAttribute("aria-describedby");
    anchor.classList.remove("tip-on");
  }
  if (popup) popup.hidden = true;
  anchor = null;
  pinned = false;
}

// The area that clips what a tip is about: the chat (the message box under it), else the window.
function areaOf(el: Element): { top: number; bottom: number } {
  const area = (el.closest("main") ?? document.documentElement).getBoundingClientRect();
  return { top: Math.max(area.top, 0), bottom: Math.min(area.bottom || window.innerHeight, window.innerHeight) };
}

// A scroll or the window resized: a hover's tip goes when what it's about moved; a pinned or focused one follows
// it, while some of it is on screen.
function follow(): void {
  if (!anchor) return;
  const at = anchor.getBoundingClientRect();
  if (!pinned && anchor !== document.activeElement && Math.abs(at.top - anchorTop) >= 1) return hide();
  const area = areaOf(anchor);
  if (at.height > 0 && at.bottom > area.top && at.top < area.bottom) place();
  else hide();
}

// Under what it's about, or above when it fits only there; fitting neither, on the side with more room, as tall as
// that room and scrolled inside. The chat's own area clips it (the message box under it). Kept inside the window's width.
function place(): void {
  if (!popup || !anchor) return;
  const at = anchor.getBoundingClientRect();
  anchorTop = at.top;
  const { top: areaTop, bottom } = areaOf(anchor);
  const height = popup.scrollHeight + popup.offsetHeight - popup.clientHeight;
  const below = bottom - at.bottom - 10;
  const above = at.top - areaTop - 8;
  const up = height > below && (height <= above || above > below);
  const room = up ? above : below;
  popup.classList.toggle("up", up);
  popup.style.maxHeight = height > room ? `${Math.floor(room)}px` : "";
  const top = up ? at.top - Math.min(height, room) - 6 : at.bottom + 6;
  const width = popup.getBoundingClientRect().width;
  const left = Math.max(8, Math.min(at.left + at.width / 2 - width / 2, window.innerWidth - width - 8));
  popup.style.top = `${Math.round(top)}px`;
  popup.style.left = `${Math.round(left)}px`;
}

function cancelPress(): void {
  if (pressing) clearTimeout(pressing.timer);
  pressing = null;
}

let listening = false;
// At once: a reply's labels (markdown.ts) carry `data-tip` in their HTML.
if (typeof document !== "undefined") listen();
function listen(): void {
  if (listening) return;
  listening = true;
  const on = <K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K]) => void) => document.addEventListener(type, fn, true);
  const tipOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>("[data-tip]") : null);
  const inside = (t: EventTarget | null) => t instanceof Node && !!((anchor && anchor.contains(t)) || popup?.contains(t));
  on("pointerover", (e) => {
    const el = tipOf(e.target);
    if (e.pointerType === "mouse" && el && el !== anchor) show(el, false);
  });
  on("pointerout", (e) => {
    if (e.pointerType === "mouse" && anchor && !pinned && inside(e.target) && !inside(e.relatedTarget)) hide();
  });
  on("focusin", (e) => {
    const el = e.target as HTMLElement;
    if (el.hasAttribute?.("data-tip") && !byPointer && el !== anchor) show(el, false);
  });
  on("focusout", (e) => {
    if (e.target === anchor && !pinned) hide();
  });
  on("pointerdown", (e) => {
    byPointer = true;
    pressed = null;
    cancelPress();
    // Elsewhere, or a button pressed for its action: the tip goes.
    if (anchor && (!inside(e.target) || (anchor.hasAttribute("data-press") && !popup?.contains(e.target as Node)))) hide();
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-press]") : null;
    if (!el || e.button > 0) return;
    const timer = window.setTimeout(() => {
      pressing = null;
      if (pressActions.get(el)?.()) pressed = el;
    }, PRESS_MS);
    pressing = { el, x: e.clientX, y: e.clientY, timer };
  });
  on("pointermove", (e) => {
    if (pressing && Math.hypot(e.clientX - pressing.x, e.clientY - pressing.y) > PRESS_SLOP) cancelPress();
  });
  on("pointerup", cancelPress);
  on("pointercancel", cancelPress);
  on("scroll", (e) => {
    if (popup?.contains(e.target as Node)) return;
    cancelPress();
    follow();
  });
  window.addEventListener("resize", follow);
  on("click", (e) => {
    if (pressed && e.target instanceof Node && pressed.contains(e.target)) {
      pressed = null; // the long press's own click: not a tap
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    pressed = null;
    const el = tipOf(e.target);
    if (!el || el.hasAttribute("data-press")) return; // a button's tap is its action
    e.stopPropagation();
    if (anchor === el && pinned) hide();
    else show(el, true);
  });
  on("contextmenu", (e) => {
    if (pressed && e.target instanceof Node && pressed.contains(e.target)) e.preventDefault(); // a long touch isn't a menu
  });
  on("keydown", () => {
    byPointer = false;
  });
}

export type Closer = [isOpen: () => boolean, close: () => void];

export const tipCloser: Closer = [() => !!anchor, () => hide()];

export function pinTip(el: HTMLElement): HTMLElement | null {
  show(el, true);
  return popup;
}

/** Back (Android's edge swipe, the browser's button) closes what Escape closes, one thing at a time, and with all
 * closed leaves the app, as Back does anywhere. One history entry of ours stands for each thing open, its depth in
 * its state; entries are added only just after a tap or key, since Chrome's Back skips the entry a page adds others
 * from without one, and taken off as things close. */
export function holdHistory(closers: Closer[]): () => void {
  const openCount = () => closers.filter(([isOpen]) => isOpen()).length;
  const depth = () => Number((history.state as { sha?: number } | null)?.sha) || 0;
  let held = depth();
  let unholding = false;
  const unhold = () => {
    const open = openCount();
    if (unholding || open >= held) return;
    unholding = true;
    history.go(open - held);
    held = open;
  };
  const hold = () => {
    if (unholding) return;
    while (held < openCount()) history.pushState({ sha: ++held }, "");
    unhold();
  };
  const holdSoon = () => setTimeout(hold, 0);
  document.addEventListener("click", holdSoon, true);
  document.addEventListener("keydown", holdSoon, true);
  window.addEventListener("popstate", () => {
    held = depth();
    if (unholding) {
      unholding = false;
      return;
    }
    closers.find(([isOpen]) => isOpen())?.[1]();
    unhold();
  });
  return hold;
}

/** A small (i) button with its tip: a card's "why". */
/** A menu button (⋯) and its menu: the one framed surface (style.css .menu). A press on the button opens or closes
 * it; an item, a press elsewhere, Escape or Tab closes it; ↑ ↓ move between the items. */
/** Opens while a mouse or pen is over any of `zones`; closes `ms` after it has left them all, unless it comes back
 * first (the ⋯ menu, the key hints). `later` starts the same countdown (the focus going); `cancel` stops it. */
export function hoverHold(zones: HTMLElement[], open: () => void, close: () => void, ms: number): { later(): void; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const later = () => {
    cancel();
    timer = setTimeout(() => {
      timer = undefined;
      close();
    }, ms);
  };
  const pointer = (e: Event) => {
    const t = (e as PointerEvent).pointerType;
    return t === "mouse" || t === "pen";
  };
  for (const z of zones) {
    z.addEventListener("pointerenter", (e) => {
      if (!pointer(e)) return;
      cancel();
      open();
    });
    z.addEventListener("pointerleave", (e) => {
      if (pointer(e) && !zones.some((o) => o.contains((e as PointerEvent).relatedTarget as Node | null))) later();
    });
  }
  return { later, cancel };
}

/** How long the ⋯ menu stays after the pointer leaves it and its button. */
export const MENU_GRACE_MS = 300;

/** The ⋯ menu: a mouse over its button opens it, and it closes a moment after the mouse leaves both;
 * a tap toggles it; the focus or Enter opens it, Escape closes it. */
export function menu(entries: [label: string, iconPath: string][]): { button: HTMLButtonElement; list: HTMLElement; items: HTMLButtonElement[]; show(on: boolean, focusFirst?: boolean): void; isOpen(): boolean } {
  const button = h("button", { class: "menu-btn", type: "button", "aria-label": "Menu", "aria-haspopup": "menu", "aria-expanded": "false" }, icon(ICONS.more));
  const items = entries.map(([label, iconPath]) => h("button", { type: "button", role: "menuitem" }, icon(iconPath), label));
  const list = h("div", { class: "menu", role: "menu", "aria-label": "Menu", hidden: "" }, ...items);
  const isOpen = () => !list.hidden;
  let hold: { later(): void; cancel(): void } | null = null;
  const show = (on: boolean, focusFirst = true) => {
    hold?.cancel();
    if (list.hidden === on) {
      list.hidden = !on;
      button.setAttribute("aria-expanded", String(on));
    }
    if (on && focusFirst) items[0]?.focus();
  };
  hold = hoverHold([button, list], () => show(true, false), () => show(false), MENU_GRACE_MS);
  let tapped = false;
  button.addEventListener("pointerdown", (e) => {
    tapped = e.pointerType === "touch";
  });
  // A tap toggles; Enter opens, into its first item; a click with the mouse finds it open, and keeps it so.
  button.onclick = (e) => {
    if (tapped) show(!isOpen());
    else if (e.detail === 0) show(true);
    else show(true, false);
    tapped = false;
  };
  button.addEventListener("focus", (e) => {
    // The keyboard came to it; not back from the menu (Escape).
    if (!tapped && !list.contains(e.relatedTarget as Node | null) && button.matches(":focus-visible")) show(true, false);
  });
  list.addEventListener("click", (e) => {
    if ((e.target as Element).closest("[role=menuitem]")) show(false);
  });
  document.addEventListener("pointerdown", (e) => {
    if (isOpen() && !list.contains(e.target as Node) && !button.contains(e.target as Node)) show(false);
  });
  list.addEventListener("keydown", (e) => {
    const shown = items.filter((i) => !i.hidden); // an item can be off (Feedback, while the gateway takes no reports)
    const at = shown.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      shown[(at + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      show(false);
      if (e.key === "Escape") {
        e.preventDefault();
        button.focus();
      }
    }
  });
  return { button, list, items, show, isOpen };
}

/** The header's ⋯ menu. Feedback shows only while the gateway takes problem reports, which each sync
 * says; until one does, it stays off. */
export function topMenu() {
  const m = menu([
    ["Browser", ICONS.globe],
    ["Feedback", ICONS.bubble],
    ["Filter", ICONS.funnel],
    ["Memory", ICONS.layers],
    ["Prompt", ICONS.prompt],
    ["Security", ICONS.shield],
    ["Settings", ICONS.sliders],
  ]);
  const [browser, feedback, filter, memory, prompt, security, settings] = m.items as HTMLButtonElement[];
  feedback.hidden = true;
  const reports = (on: boolean) => {
    feedback.hidden = !on;
  };
  return { ...m, filter, browser, security, prompt, memory, feedback, settings, reports };
}

/** An image the app shows: only these types, as the computer sends them (sha_local/items.py IMAGE_TYPES). */
export const isImage = (img: { mime?: string; b64?: string } | undefined): img is { mime: string; b64: string } =>
  !!img && /^image\/(png|jpeg|webp)$/.test(img.mime ?? "");

export function picture(image: { mime: string; b64: string }, alt: string): HTMLElement {
  return h("img", { class: "picture", alt, src: `data:${image.mime};base64,${image.b64}` });
}

/** A text button whose tip says why: a tap pins it (a card's "Why sha asks"). */
export function infoPopup(content: string | Node, label: string): HTMLButtonElement {
  const info = h("button", { class: "why", type: "button" }, label) as HTMLButtonElement;
  tip(info, content);
  return info;
}

/** A question in the app's own colours, instead of the browser's confirm(): `ok` names what happens ("Delete"),
 * `danger` when it can't be undone (then Cancel has the focus). Escape, Cancel or a click outside: false. */
export function ask(text: string | Node, ok: string, danger = true, no = "Cancel", title = ""): Promise<boolean> {
  return new Promise((resolve) => {
    const cancel = h("button", { type: "button" }, no);
    const yes = h("button", { class: danger ? "yes danger" : "yes", type: "button" }, ok);
    const dialog = h("dialog", { class: "ask", "aria-label": title || ok }, title ? h("h2", {}, title) : "", h("p", {}, text), h("div", { class: "ask-actions" }, cancel, yes)) as HTMLDialogElement;
    const done = (answer: boolean) => {
      closeSoftly(dialog);
      resolve(answer);
    };
    cancel.onclick = () => done(false);
    yes.onclick = () => done(true);
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      done(false);
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) done(false); // the backdrop
    });
    document.body.append(dialog);
    dialog.showModal();
    (danger ? cancel : yes).focus();
  });
}

/** A notice in the app's own colours, instead of the browser's alert(). */
export function tell(text: string): Promise<void> {
  return new Promise((resolve) => {
    const ok = h("button", { class: "yes", type: "button" }, "OK");
    const dialog = h("dialog", { class: "ask", role: "alertdialog" }, h("p", {}, text), h("div", { class: "ask-actions" }, ok)) as HTMLDialogElement;
    const done = () => {
      closeSoftly(dialog);
      resolve();
    };
    ok.onclick = done;
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      done();
    });
    document.body.append(dialog);
    dialog.showModal();
    ok.focus();
  });
}

/** A panel (Settings, Prompt): a pane beside the chat on a wide screen, which stays usable; on a narrow one, a
 * sheet over it. One opened from another goes over it. `shut` closes and removes it, then calls `onClose`. */
export function openSheet(label: string, content: Node, onClose: () => void, inner?: Closer): { dialog: HTMLDialogElement; shut: () => void } {
  const dialog = h("dialog", { class: "sheet", "aria-label": label }, content) as HTMLDialogElement;
  document.body.append(dialog);
  const sheet = { dialog, inner };
  sheets.push(sheet);
  const wide = matchMedia(PANE_MEDIA);
  const place = () => {
    if (dialog.open) dialog.close();
    document.body.classList.toggle("with-pane", wide.matches);
    if (wide.matches) dialog.show();
    else dialog.showModal();
  };
  place();
  wide.addEventListener("change", place);
  // Bottom first as the chat (stick.ts), read from its top: it follows what grows only once scrolled to its end.
  const stuck = content instanceof HTMLElement ? bottomStick(dialog, content, { fit: "top" }) : null;
  let shutting = false;
  const shut = () => {
    if (shutting) return;
    shutting = true;
    sheets.splice(sheets.indexOf(sheet), 1);
    stuck?.stop();
    wide.removeEventListener("change", place);
    closeSoftly(dialog, () => {
      if (!document.querySelector("dialog.sheet[open]")) document.body.classList.remove("with-pane");
    });
    onClose();
  };
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    shut();
  });
  return { dialog, shut };
}

function closeSoftly(dialog: HTMLDialogElement, after?: () => void): void {
  dialog.close();
  setTimeout(() => {
    dialog.remove();
    after?.();
  }, CALM_MS);
}

const sheets: { dialog: HTMLDialogElement; inner?: Closer }[] = [];

function closeStep(dialog: HTMLDialogElement): void {
  const inner = sheets.find((s) => s.dialog === dialog)?.inner;
  if (inner?.[0]()) inner[1]();
  else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
}

const topModal = () => [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].filter((d) => d.matches(":modal")).pop();

export const topSheet = (): HTMLDialogElement | undefined => sheets[sheets.length - 1]?.dialog;

export const modalCloser: Closer = [() => !!topModal(), () => closeStep(topModal()!)];

export const paneCloser: Closer = [() => sheets.length > 0, () => closeStep(sheets[sheets.length - 1].dialog)];
