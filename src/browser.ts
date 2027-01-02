// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// The Browser panel: the page of the person's own browser on their computer, as
// images, while the panel is open and the app on screen. A sheet or the pane, as the other items of the menu. Each
// image is acknowledged once drawn: the computer sends the next only then. Nothing is kept.
// While the computer says `control` (a hand-over, or no run in the account) the person's pointer and keys go to
// the page as `browser_input` events; otherwise the panel is view only, and the computer drops events anyway.
// The address field follows the same rule: editable with control, read-only otherwise.
// A box of the browser itself over the page (a sign-in, a permission, "Open …?") is in no image of the page: while
// the computer says `box`, the images are of the browser's window, the same events work it, and Close it closes it.
import { type Closer, ICONS, h, icon } from "./dom";

/** What the panel needs of the page that shows it: whether the computer is online, and the way to it. */
export interface BrowserHost {
  readonly computer: boolean;
  send(message: object): Promise<boolean>;
}

/** Where the panel goes on the page: `shut` takes it away and calls `onClose`. */
export type BrowserPlace = (label: string, content: HTMLElement, onClose: () => void, inner: Closer) => { shut: () => void };

/** The Browser panel's page: never a chat item, never kept. */
export interface BrowserState {
  status: "starting" | "live" | "off" | "blocked";
  site: string; // the page's host, read by the computer's fixed code; "" with no page
  url: string; // the page's full address; "" with no page
  secure: boolean;
  back: boolean;
  forward: boolean;
  control: boolean; // the person's input goes to the page
  handover: string; // the open hand-over card's id, or ""
  tabs: number; // the browser's open pages
  incognito: boolean; // the page in view is of a context with nothing of the profile, and nothing of it is kept
  list?: BrowserTab[];
  tab?: number;
  dialog?: { kind: "alert" | "confirm" | "prompt" | "beforeunload"; text: string }; // the page's own dialog, open
  box?: boolean; // a box of the browser itself is open over the page: the images are of the browser's window
}

export interface BrowserTab {
  tab: number;
  site: string;
  topic?: number;
  whatsapp?: boolean;
}

export interface BrowserFrame {
  n: number;
  w: number; // the page's size in CSS px
  h: number;
  jpeg: string; // base64
  tab: number;
}

const STATUSES: readonly string[] = ["starting", "live", "off", "blocked"];
const DIALOGS: readonly string[] = ["alert", "confirm", "prompt", "beforeunload"];

export function browserState(msg: Record<string, unknown>): BrowserState | null {
  if (typeof msg.status !== "string" || !STATUSES.includes(msg.status)) return null;
  const site = typeof msg.site === "string" ? msg.site.slice(0, 255) : "";
  const handover = typeof msg.handover === "string" ? msg.handover.slice(0, 64) : "";
  const url = typeof msg.url === "string" ? msg.url.slice(0, 4096) : "";
  const whole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
  const list = Array.isArray(msg.list)
    ? msg.list
        .filter((x): x is { tab: number; site?: unknown; topic?: unknown } => !!x && whole(x.tab))
        .map((x) => ({ tab: x.tab, site: typeof x.site === "string" ? x.site.slice(0, 255) : "", ...(whole(x.topic) ? { topic: x.topic } : {}), ...((x as { whatsapp?: unknown }).whatsapp === true ? { whatsapp: true } : {}) }))
    : undefined;
  const inView = list && whole(msg.tab) ? { list, tab: msg.tab } : {};
  const d = msg.dialog as { kind?: unknown; text?: unknown } | undefined;
  const dialog = d && typeof d.kind === "string" && DIALOGS.includes(d.kind) ? { kind: d.kind as NonNullable<BrowserState["dialog"]>["kind"], text: typeof d.text === "string" ? d.text.slice(0, 500) : "" } : undefined;
  return { status: msg.status as BrowserState["status"], site, url, secure: msg.secure === true, back: msg.back === true, forward: msg.forward === true, control: msg.control === true, handover, tabs: whole(msg.tabs) ? msg.tabs : 0, incognito: msg.incognito === true, ...inView, ...(dialog ? { dialog } : {}), ...(msg.box === true ? { box: true } : {}) };
}

export function browserFrame(msg: Record<string, unknown>): BrowserFrame | null {
  const { n, w, h, jpeg, tab } = msg;
  const sized = [n, w, h].every((v) => typeof v === "number" && Number.isInteger(v) && v > 0);
  const whole = typeof tab === "number" && Number.isInteger(tab) && tab >= 0;
  return sized && whole && typeof jpeg === "string" ? { n: n as number, w: w as number, h: h as number, jpeg, tab } : null;
}

export interface BrowserUi {
  frame(f: BrowserFrame): void;
  state(s: BrowserState): void;
  online(on: boolean): void; // the computer connected or went
  shut(): void;
}

const SAYS: Record<BrowserState["status"], string> = {
  starting: "Starting the browser…",
  live: "",
  off: "The browser is not available.",
  blocked: "This page is not shown.",
};

// The protocol's limits: one `browser_input` per 150 ms, 64 events, 16,000 bytes.
const EVERY = 150;
const MAX_EV = 64;
const MAX_BYTES = 16_000;
const MAX_TEXT = 2000;
// Keys the page gets by name; any other key arrives as text through the sink's `input`. Ctrl/Meta with one of
// LETTERS too (select all, copy, cut, undo, redo); not V: a paste comes as text.
const KEYS = new Set(["Enter", "Backspace", "Tab", "Escape", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Space"]);
const LETTERS = /^[acxzy]$/i;
const SENTINEL = "."; // the sink's only character: a phone keyboard's Backspace shows as the value going empty
// Touch: a finger that moves this far within PRESS_MS scrolls; one held still that long presses.
const SLOP = 8;
const PRESS_MS = 250;
const MAX_ZOOM = 4;

type Ev = (string | number | boolean)[];
type Touch = { mode: "wait" | "scroll" | "press" | "zoom"; x0: number; y0: number; rx: number; ry: number; timer: number };

export function openBrowser(client: BrowserHost, place: BrowserPlace, onClose: () => void, titleOf: (topic: number) => string): BrowserUi {
  const button = (label: string, path: string) => h("button", { class: "icon-btn", type: "button", "aria-label": label }, icon(path));
  const back = button("Back", ICONS.back);
  const forward = button("Forward", ICONS.forward);
  // The page's full address; with control, Enter opens what's typed: an address or a bare host (https), no search.
  const address = h("input", { class: "browser-address", type: "url", inputmode: "url", autocomplete: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "go", "aria-label": "Address" });
  const tabs = h("span", { class: "browser-tabs", role: "img", hidden: "" }); // the browser's open pages
  const keyboard = button("Keyboard", ICONS.keys);
  keyboard.hidden = !matchMedia("(pointer: coarse)").matches; // a phone's keyboard opens only when asked
  const done = h("button", { class: "browser-done", type: "button", hidden: "" }, "Done");
  const close = button("Close", ICONS.close);
  const watching = h("p", { class: "browser-watch", hidden: "" }, "sha is working. Watch only.");
  const img = h("img", { alt: "The page in sha's browser", hidden: "" }) as HTMLImageElement;
  const says = h("p", { class: "browser-says", role: "status" });
  // The page's own alert, confirm or prompt: the stream doesn't show Chromium's dialogs, so it's drawn here.
  const askFrom = h("p", { class: "fine" });
  const askText = h("p", {});
  const askField = h("input", { type: "text", "aria-label": "Answer" }) as HTMLInputElement;
  const ok = h("button", { class: "primary", type: "button" }, "OK");
  const cancel = h("button", { type: "button" }, "Cancel");
  const ask = h("div", { class: "browser-ask", role: "alertdialog", hidden: "" }, askFrom, askText, askField, h("div", { class: "actions" }, ok, cancel));
  // The key sink: one hidden password field, never in a form, so the phone's keyboard neither predicts,
  // learns nor offers to save what's typed, and a dead key's letter arrives composed, as text.
  const sink = h("input", { class: "browser-sink", type: "password", autocomplete: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "go", "aria-label": "Type into the page" }) as HTMLInputElement;
  sink.value = SENTINEL;
  const screen = h("div", { class: "browser-screen" }, img, says, ask);
  const box = h("div", { class: "browser-view" }, screen, sink);
  const tabRow = h("div", { class: "browser-tab-row", role: "radiogroup", "aria-label": "Tabs", hidden: "" });
  const incognito = h("p", { class: "browser-incognito", hidden: "" }, icon(ICONS.incognito), "Incognito");
  const closeBox = h("button", { type: "button" }, "Close it");
  const asks = h("p", { class: "browser-box", role: "status", hidden: "" }, "The browser asks.", closeBox);
  const content = h("div", { class: "sheet-in browser" }, h("header", {}, h("h2", {}, "Browser"), watching, done, close), h("div", { class: "browser-bar" }, back, forward, address, tabs, keyboard), tabRow, incognito, asks, box);

  let state: BrowserState | null = null;
  let online = client.computer;
  let drawn = 0; // the newest image drawn
  let early: BrowserFrame | null = null;
  let size = { w: 1, h: 1 }; // the drawn image's page size, in CSS px
  let shown = false; // an image of the page that's live now is drawn
  const live = () => online && state?.status === "live";
  const control = () => live() && shown && !!state?.control; // input goes to the page
  const view = (on: boolean, tab?: number) => {
    if (client.computer) void client.send({ t: "browser_view", on, ...(on && tab !== undefined ? { tab } : {}) });
  };

  // ---- Out: acks and events in one frame per EVERY ms at most; the first at once, later ones gathered meanwhile.
  let queue: Ev[] = [];
  let ack = 0; // an image drawn, not yet acknowledged
  let sentAt = 0;
  let timer = 0;
  let lastEv = 0; // when the previous event was made: each carries the time since, so a drag keeps its shape
  const flush = () => {
    timer = 0;
    sentAt = Date.now();
    let ev = queue.slice(0, MAX_EV);
    while (ev.length > 1 && JSON.stringify(ev).length > MAX_BYTES) ev = ev.slice(0, ev.length >> 1);
    queue = queue.slice(ev.length);
    if (!ack && !ev.length) return; // what waited was dropped: control ended
    void client.send({ t: "browser_input", ...(ack ? { ack } : {}), ...(ev.length ? { ev, ...(state?.tab !== undefined ? { tab: state.tab } : {}) } : {}) });
    ack = 0;
    if (queue.length) soon();
  };
  const soon = () => {
    if (!timer) timer = window.setTimeout(flush, Math.max(0, sentAt + EVERY - Date.now()));
  };
  const dt = () => {
    const now = Date.now();
    const d = Math.min(500, now - lastEv);
    lastEv = now;
    return d;
  };
  const send = (e: Ev) => {
    if (!control()) return;
    const prev = queue[queue.length - 1];
    if (e[0] === "w" && prev?.[0] === "w") {
      // A wheel still waiting takes this one's distance too: a trackpad or a finger sends dozens a second
      prev[4] = clampDelta(Number(prev[4]) + Number(e[4]));
      prev[5] = clampDelta(Number(prev[5]) + Number(e[5]));
    } else queue.push(e);
    soon();
  };
  const at = (cx: number, cy: number): [number, number] => {
    const r = img.getBoundingClientRect(); // with the local zoom, so any size and zoom map exactly
    const x = Math.round(((cx - r.left) / r.width) * size.w);
    const y = Math.round(((cy - r.top) / r.height) * size.h);
    return [Math.max(0, Math.min(size.w - 1, x)), Math.max(0, Math.min(size.h - 1, y))];
  };
  const onPage = (e: MouseEvent) => {
    const r = screen.getBoundingClientRect();
    return !img.hidden && !ask.contains(e.target as Node) && e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
  };
  const pointer = (kind: string, e: { clientX: number; clientY: number }) => send([kind, dt(), ...at(e.clientX, e.clientY)]);

  // ---- Mouse and pen: the left button only (another opens Chromium's own menus, which the stream doesn't show).
  let movedAt = 0;
  let pressed = false;
  // ---- Touch: a tap clicks, a moving finger scrolls, a held one presses and drags; two fingers zoom this view only.
  const fingers = new Map<number, { x: number; y: number }>();
  let touch: Touch | null = null;
  let zoom = { s: 1, tx: 0, ty: 0 };
  let pinch: { d: number; s: number; qx: number; qy: number } | null = null; // qx, qy: the image point under the fingers
  const middle = () => {
    const [a, b] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  };
  const layout = () => {
    const r = screen.getBoundingClientRect();
    return { x: r.left, y: r.top, w: img.offsetWidth, h: img.offsetHeight };
  };
  const setZoom = (s: number, tx: number, ty: number) => {
    const l = layout();
    // The image always covers its own place: no panning past its edges.
    zoom = { s, tx: Math.min(0, Math.max(l.w * (1 - s), tx)), ty: Math.min(0, Math.max(l.h * (1 - s), ty)) };
    img.style.transform = s === 1 ? "" : `translate(${zoom.tx}px, ${zoom.ty}px) scale(${s})`;
  };

  box.addEventListener("pointerdown", (e) => {
    if (!onPage(e)) return; // the page's dialog has its own buttons
    e.preventDefault(); // no drag of the image, no focus moved, no mouse events after
    if (e.pointerType !== "touch") {
      if (e.button !== 0 || !control()) return;
      sink.focus({ preventScroll: true }); // from now every key goes to the page
      box.setPointerCapture(e.pointerId);
      pressed = true;
      pointer("d", e);
      return;
    }
    box.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) {
      if (touch?.mode === "press") pointer("u", e);
      if (touch) clearTimeout(touch.timer);
      touch = { mode: "zoom", x0: 0, y0: 0, rx: 0, ry: 0, timer: 0 };
      const m = middle();
      const l = layout();
      pinch = { d: m.d, s: zoom.s, qx: (m.x - l.x - zoom.tx) / zoom.s, qy: (m.y - l.y - zoom.ty) / zoom.s };
      return;
    }
    if (fingers.size > 1) return;
    const t: Touch = { mode: "wait", x0: e.clientX, y0: e.clientY, rx: 0, ry: 0, timer: 0 };
    t.timer = window.setTimeout(() => {
      if (touch !== t || t.mode !== "wait") return;
      t.mode = "press"; // held still: pressed where it is; moves now drag
      const f = fingers.get(e.pointerId) ?? { x: t.x0, y: t.y0 };
      pointer("m", { clientX: f.x, clientY: f.y });
      pointer("d", { clientX: f.x, clientY: f.y });
    }, PRESS_MS);
    touch = t;
  });
  box.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "touch") {
      if (!onPage(e) && !pressed) return;
      const now = Date.now();
      if (now - movedAt < (pressed ? 25 : 50)) return;
      movedAt = now;
      pointer("m", e);
      return;
    }
    const f = fingers.get(e.pointerId);
    if (!f || !touch) return;
    const [dx, dy] = [e.clientX - f.x, e.clientY - f.y];
    f.x = e.clientX;
    f.y = e.clientY;
    if (touch.mode === "zoom" && pinch && fingers.size === 2) {
      const m = middle();
      const s = Math.max(1, Math.min(MAX_ZOOM, (pinch.s * m.d) / pinch.d));
      const l = layout();
      setZoom(s, m.x - l.x - s * pinch.qx, m.y - l.y - s * pinch.qy);
    } else if (touch.mode === "wait" && Math.hypot(e.clientX - touch.x0, e.clientY - touch.y0) > SLOP) {
      clearTimeout(touch.timer);
      touch.mode = "scroll";
    }
    if (touch.mode === "scroll") {
      // The content follows the finger: its distance in page pixels, the fractions kept for the next move
      const k = size.w / img.getBoundingClientRect().width;
      touch.rx -= dx * k;
      touch.ry -= dy * k;
      const [wx, wy] = [Math.trunc(touch.rx), Math.trunc(touch.ry)];
      touch.rx -= wx;
      touch.ry -= wy;
      if (wx || wy) send(["w", dt(), ...at(e.clientX, e.clientY), wx, wy]);
    } else if (touch.mode === "press" && Date.now() - movedAt >= 25) {
      movedAt = Date.now();
      pointer("m", e);
    }
  });
  const lift = (e: PointerEvent) => {
    if (e.pointerType !== "touch") {
      if (!pressed || (e.type === "pointerup" && e.button !== 0)) return;
      pressed = false;
      pointer("u", e);
      return;
    }
    if (!fingers.delete(e.pointerId) || !touch) return;
    if (touch.mode === "zoom") {
      if (!fingers.size) [touch, pinch] = [null, null];
      return;
    }
    clearTimeout(touch.timer);
    if (touch.mode === "wait" && e.type === "pointerup") {
      pointer("m", e); // a tap: there first, so the page sees the pointer arrive as it would a mouse
      pointer("d", e);
      pointer("u", e);
    } else if (touch.mode === "press") pointer("u", e);
    touch = null;
  };
  box.addEventListener("pointerup", lift);
  box.addEventListener("pointercancel", lift);
  box.addEventListener(
    "wheel",
    (e) => {
      if (!onPage(e)) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? size.h : 1; // lines, pages, or pixels
      send(["w", dt(), ...at(e.clientX, e.clientY), clampDelta(e.deltaX * unit), clampDelta(e.deltaY * unit)]);
    },
    { passive: false },
  );

  // ---- Keys. Text, whatever typed it (keyboard, phone, dead key, paste), is the value beyond the sentinel; the value
  // gone is Backspace. It's cleared at once: nothing typed stays here.
  const typed = () => {
    const v = sink.value;
    sink.value = SENTINEL;
    sink.setSelectionRange(1, 1);
    if (!v) return send(["k", dt(), "Backspace", 0]);
    const text = v.startsWith(SENTINEL) ? v.slice(1) : v;
    for (let i = 0; i < text.length; i += MAX_TEXT) send(["t", dt(), text.slice(i, i + MAX_TEXT)]);
  };
  sink.addEventListener("input", (e) => {
    if (!(e as InputEvent).isComposing) typed(); // a dead key's accent waits for its letter
  });
  sink.addEventListener("compositionend", typed);
  sink.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const key = e.key === " " ? "Space" : e.key;
    const mods = (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
    const named = KEYS.has(key) ? key : (e.ctrlKey || e.metaKey) && LETTERS.test(key) ? key.toUpperCase() : "";
    if (!named) return;
    e.preventDefault();
    send(["k", dt(), named, mods]);
  });
  keyboard.onclick = () => (document.activeElement === sink ? sink.blur() : sink.focus());

  closeBox.onclick = () => send(["x"]);
  back.onclick = () => send(["b"]);
  forward.onclick = () => send(["f"]);
  address.addEventListener("keydown", (e) => {
    if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
    e.preventDefault();
    const to = e.key === "Enter" ? toAddress(address.value) : "";
    if (e.key === "Enter" && !to) return;
    if (to) send(["n", to]);
    address.blur();
  });
  address.addEventListener("blur", () => paint()); // what's typed and not opened goes
  const answer = (accept: boolean) => {
    send(["j", accept, ...(accept && state?.dialog?.kind === "prompt" ? [askField.value.slice(0, MAX_TEXT)] : [])]);
    askField.value = "";
    ask.hidden = true; // until the computer says another is open
  };
  ok.onclick = () => answer(true);
  cancel.onclick = () => answer(false);
  askField.addEventListener("keydown", (e) => {
    if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
    e.preventDefault();
    answer(e.key === "Enter");
  });
  // Done ends the hand-over: its card approved, from here.
  done.onclick = () => {
    if (state?.handover) void client.send({ t: "approval_reply", id: state.handover, decision: "approve" });
  };

  let drawnRow = "";
  let asked = ""; // the dialog drawn: the same one again keeps what's typed in it
  const paint = () => {
    says.textContent = !online ? "Connection lost." : !state ? SAYS.starting : SAYS[state.status] || (state.site ? "" : "No page is open.");
    says.hidden = !says.textContent;
    img.hidden = !live() || !shown;
    watching.hidden = !live() || state?.control !== false;
    incognito.hidden = !live() || !state?.incognito;
    const can = control();
    asks.hidden = !live() || !shown || !state?.box;
    closeBox.hidden = !can;
    // Not while the person types in it: a state from the stream would take their text
    if (document.activeElement !== address) address.value = live() ? (state?.url ?? "") : "";
    address.classList.toggle("insecure", live() && !!state?.site && !state?.secure);
    address.readOnly = !can;
    const n = state?.tabs;
    const list = (state?.list ?? []).map((t) => ({ ...t, title: t.topic === undefined ? "" : titleOf(t.topic) }));
    const row = JSON.stringify([list, state?.tab]);
    if (row !== drawnRow) {
      drawnRow = row;
      tabRow.hidden = list.length < 2;
      tabRow.replaceChildren(
        ...list.map((t) => {
          const b = h("button", { type: "button", role: "radio", "aria-checked": String(t.tab === state?.tab) }, h("span", {}, t.whatsapp ? "WhatsApp" : t.site || "No page"), ...(t.title ? [h("small", {}, t.title)] : []));
          b.onclick = () => view(true, t.tab);
          return b;
        }),
      );
      tabRow.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    tabs.hidden = n === undefined || !tabRow.hidden;
    tabs.textContent = String(n ?? "");
    tabs.setAttribute("aria-label", n === 1 ? "1 tab" : `${n ?? 0} tabs`);
    box.classList.toggle("control", can);
    back.disabled = !can || !state?.back;
    forward.disabled = !can || !state?.forward;
    keyboard.disabled = !can;
    sink.disabled = !can; // which also takes the focus from it: keys go back to the app
    done.hidden = !online || !state?.handover;
    if (!can) queue = [];
    const d = can ? state?.dialog : undefined;
    const key = d ? `${state?.site}\n${d.kind}\n${d.text}` : "";
    if (key === asked) return;
    asked = key;
    ask.hidden = !d;
    askFrom.textContent = `${state?.site || "The page"} says:`;
    askText.textContent = d?.text ?? "";
    askField.hidden = d?.kind !== "prompt";
    cancel.hidden = d?.kind === "alert";
    askField.value = "";
  };
  const seen = () => view(document.visibilityState === "visible"); // a hidden app asks for no images
  document.addEventListener("visibilitychange", seen);
  let open = true;
  const { shut } = place("Browser", content, () => {
    open = false;
    clearTimeout(timer);
    view(false);
    document.removeEventListener("visibilitychange", seen);
    onClose();
  }, [() => document.activeElement === sink, () => sink.blur()]);
  close.onclick = shut;
  paint();
  view(true);

  const ui: BrowserUi = {
    async frame(f) {
      if (!open) return;
      if (f.tab !== state?.tab) {
        early = f;
        ack = f.n;
        return soon();
      }
      if (f.n <= drawn) {
        ack = f.n;
        return soon();
      }
      drawn = f.n;
      img.src = `data:image/jpeg;base64,${f.jpeg}`;
      await img.decode().catch(() => undefined); // drawn, or not an image: either way the next may come
      if (!open) return;
      ack = f.n; // goes with the next events, or alone
      soon();
      if (f.tab !== state?.tab) return;
      size = { w: f.w, h: f.h };
      shown = true;
      paint();
    },
    state(s) {
      if (s.tab !== state?.tab) [shown, queue, drawn] = [false, [], 0];
      state = s;
      if (s.status !== "live") [shown, drawn] = [false, 0]; // the next stream numbers its images afresh
      paint();
      const f = early;
      early = null;
      if (f && f.tab === s.tab) void ui.frame(f);
    },
    online(on) {
      if (on && !online) view(true); // a reconnected computer has forgotten who's watching
      online = on;
      paint();
    },
    shut,
  };
  return ui;
}

const clampDelta = (v: number) => Math.max(-10000, Math.min(10000, Math.round(v)));

// What the person typed as an address: as written with http(s), else https; nothing for what isn't one.
const toAddress = (text: string): string => {
  const t = text.trim();
  if (!t || /\s/.test(t)) return ""; // words with spaces are no address
  try {
    return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).href;
  } catch {
    return "";
  }
};
