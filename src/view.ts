// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// The chat view (SPEC §4.1, §7.4). `items` is the only state; draw() derives everything shown from it: with no
// topic open, the 30 newest topics, oldest to newest by their last message, then Needs
// input, one line each; with a topic open, that topic alone, as a page, with the composer at its end (SPEC §7.4.6, §7.4.17). Each item's element is made once and kept, so a card keeps what's
// typed in it. Everything else only changes the state and calls invalidate().
import { type PromptMix, type Schedule, type Topic, type TopicMeta, lastTime, groups, nextTime, scheduledNow, topicsOf } from "./fold";
import { ICONS, arrange as place, icon, longPress, reveal, tip, untip } from "./dom";
import { mark, markOnce, phraseOf, phraseRe, unmark } from "./find";
import { bottomStick } from "./stick";
import { everyWords, nextWords } from "./topics";
import { SLOW_MS, glide, settle } from "./motion";
import { barTip, tokenTotal } from "./tips";
import type { Item } from "./store";
import type { LiveContext, TokenRow } from "./client";

export interface ViewDeps {
  col: HTMLElement; // where the chat goes
  scroller: HTMLElement; // what scrolls
  working: HTMLElement; // the working line ("Thinking…", working.ts), in the topic that has a run working (SPEC §3.3)
  workingWords?(waits: string, doing: string): void; // its words: working, what the run waits for, or its running line
  composer: HTMLElement; // the message box: inside the open topic, or in `footer` for a new topic
  footer: HTMLElement; // the bar at the bottom: shown only when every topic is collapsed
  node(it: Item): HTMLElement | null; // an item's element (null: not shown)
  runRow?(it: Item, group: number): HTMLElement | null;
  resolve(it: Item, state: string, el: HTMLElement): void; // show a card's answer on its element
  behind?(n: number): number; // the topic n's message waits for (0: none), SPEC §3.3.15-20
  strip?(n: number, s: Schedule, running: boolean, waiting: boolean): HTMLElement; // a scheduled topic's strip (SPEC §4.1); `running`: it has a run: its Stop works
  remove?(n: number): void; // the open topic's Delete topic (SPEC §4.1)
  welcome?: HTMLElement; // what sha is, while there are no topics yet (SPEC §7.4): the app's words, not a message
  opened?(n: number | null): void; // the open topic changed (the composer's placeholder)
  /** Drawn: the open topic's title, the page's title (null: the list shows), and whether a different topic needs
   * input or has something new, which the list would show but doesn't while a topic is open. */
  page?(title: string | null, elsewhere: boolean, mark: HTMLElement | null): void;
  mark?(topic: number, marked: boolean): void;
  frame?: (fn: () => void) => void; // requestAnimationFrame (tests: run now)
  see?(topic: number, seq: number): void; // the person saw topic up to seq here: tell the computer (SPEC §4.1.25-28)
  news?(any: boolean): void; // whether any topic has something the person hasn't seen (the tab's icon)
  looking?(): boolean; // the person is looking at the app (tests: always)
  reply?(topic: number, text: string): void; // a reply link tapped: sent as the person's message (SPEC §7.4.30-33)
  drawn?(): void; // drawn again: the filter's ▲ ▼ count again (find.ts)
}

/** Lower case, accents off: "Café" finds "cafe" (as the computer's search.fold). */
export function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

/** The prompt bar's parts, in the person's words (SPEC §7.4). */
export const PART_NAMES: Record<string, string> = {
  system: "System prompt",
  tools: "Tool definitions",
  context: "Context: you, the topics going on",
  topic: "This topic's messages",
  request: "This request",
};

/** The last call's share of its prompt found in the cache, in whole percent; null when the computer didn't say. */
export function cacheHit(c: { cached?: number; new?: number } | undefined): number | null {
  if (!c || c.cached === undefined || c.new === undefined || c.cached + c.new <= 0) return null;
  return Math.round((100 * c.cached) / (c.cached + c.new));
}

/** The context bar's tip (SPEC §7.4.40-42): the total and every part of the window, then, from a task's
 * latest model call, its cache, speeds, step and the sub-task running. `stored`: the topic's
 * latest request, its last call's cache, for when no call came since the computer started (SPEC §7.4.128). */
export function barLines(size: number, parts: [string, number][], c?: LiveContext, stored?: PromptMix, usage?: TokenRow[]): string[] {
  const total = parts.length ? parts.reduce((s, [, n]) => s + n, 0) : (c?.tokens ?? 0);
  const pct = (n: number) => `${((100 * n) / size).toFixed(n && (100 * n) / size < 1 ? 1 : 0)}%`;
  const out = [
    `Context: ${total.toLocaleString()} of ${size.toLocaleString()} tokens (${pct(total)})`,
    ...parts.map(([kind, n]) => `${PART_NAMES[kind] ?? kind}: ${n.toLocaleString()} (${pct(n)})`),
  ];
  const call = c ?? stored; // no call since the computer started: the one kept with the topic (SPEC §7.4.128)
  const hit = cacheHit(call);
  if (hit !== null) out.push(`Last call: cached ${call!.cached!.toLocaleString()}, new ${call!.new!.toLocaleString()} (${hit}% hit)`);
  const said = (v?: number) => (v === undefined ? "not reported" : v.toLocaleString());
  const t = usage?.length ? tokenTotal(usage) : null;
  if (t) out.push(`Topic tokens: new ${said(t.in)}, cached ${said(t.cached)}, out ${said(t.out)}`);
  if (!c) return out;
  const speeds = [c.read !== undefined ? `reading ${c.read.toLocaleString()} tok/s` : "", c.write !== undefined ? `writing ${c.write.toLocaleString()} tok/s` : ""].filter(Boolean).join(", ");
  if (speeds) out.push(speeds[0].toUpperCase() + speeds.slice(1));
  if (c.step !== undefined) out.push(c.steps ? `Step ${c.step} of ${c.steps}` : `Step ${c.step}`);
  if (c.sub) out.push(c.sub.of === 1 ? "Sub-task running" : `Sub-task ${c.sub.n} of ${c.sub.of} running`);
  if (c.model) out.push(`Model: ${c.model}`);
  return out;
}

/** What a person reads in a chat item, for the filter (as the computer's search.item_text). */
export function itemText(it: Item): string {
  if (it.t === "msg" || it.t === "act") return typeof it.text === "string" ? it.text : "";
  if (it.t === "approval") {
    const fields = Array.isArray(it.fields) ? (it.fields as { value?: unknown }[]) : [];
    return `${typeof it.title === "string" ? it.title : ""} ${fields.filter((f) => f).map((f) => String(f.value ?? "")).join(" ")}`;
  }
  return "";
}

/** What a line says and whether its call worked: `failed` from the computer. Its words end in " (didn't work)"
 * for apps from before the flag; with the flag, the glyph says it and the words don't. `why`: why it didn't work,
 * in a few words (SPEC §7.4.122-124); "" from a computer before it. `running`: its call hasn't ended. */
export type ActState = { text: string; failed: boolean; why: string; running: boolean };
const DIDNT_WORK = " (didn't work)";
const UNFINISHED = "Didn't finish";

function actState(it: Item): ActState {
  const failed = it.failed === true;
  const text = String(it.text);
  const why = failed && typeof it.why === "string" ? it.why.trim() : "";
  return { text: failed && text.endsWith(DIDNT_WORK) ? text.slice(0, -DIDNT_WORK.length) : text, failed, why, running: it.running === true };
}

/** A line still running in a topic with no run: its run ended without ending it (a restart). */
const settled = (s: ActState, live: boolean): ActState => (s.running && !live ? { ...s, running: false, failed: true, why: UNFINISHED } : s);

/** A line's glyph and words: moving dots while its call runs, ✓ when it worked, ✗ when it didn't, and then its
 * words' tip says why. The glyph is made again only when it changes, so the dots never restart on a redraw. */
function showAct(el: HTMLElement, s: ActState): void {
  el.classList.toggle("failed", s.failed);
  el.classList.toggle("running", s.running);
  el.setAttribute("aria-label", s.running ? "sha is doing" : s.failed ? "sha tried, didn't work" : "sha did");
  const tick = el.querySelector<HTMLElement>(":scope > .tick");
  const words = el.querySelector<HTMLElement>(":scope > .act-text");
  const mark = s.running ? "dots" : s.failed ? "\u2717" : "\u2713";
  if (tick && tick.dataset.mark !== mark) {
    tick.dataset.mark = mark;
    tick.replaceChildren(...(s.running ? [document.createElement("i"), document.createElement("i"), document.createElement("i")] : [mark]));
  }
  if (!words) return;
  if (words.textContent !== s.text) words.textContent = s.text;
  if (s.why) {
    if (words.dataset.tip !== s.why) tip(words, s.why);
  } else untip(words);
}

/** One thing a request did (SPEC §7.4.34-36): the computer's line, a glyph and its words. A line with an
 * id (a `for_each`'s) is updated in place by its `act_state` items and holds its items' lines under it. */
export function actNode(it: Item): HTMLElement | null {
  if (typeof it.text !== "string") return null;
  const el = document.createElement("div");
  el.className = "act";
  el.setAttribute("role", "note");
  const tick = document.createElement("span");
  tick.className = "tick";
  tick.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.className = "act-text";
  el.append(tick, text);
  showAct(el, actState(it));
  return el;
}

/** A line's latest words and outcome, by its id: each `act_state` replaces the one before it (by seq). */
export function actTexts(all: Item[]): Map<string, ActState> {
  const out = new Map<string, ActState>();
  for (const it of all.filter((x) => x.t === "act_state" && typeof x.id === "string" && typeof x.text === "string").sort((a, b) => a.seq - b.seq)) out.set(String(it.id), actState(it));
  return out;
}

const MAX_ARRIVALS = 6;
const HELD_WORDS = { queued: "Queued", "not-sent": "Not sent" };
const MAX_LISTED = 30;
const MARK_FADE_MS = 2500;
const TICK_MS = 1600;

export function chatView(d: ViewDeps) {
  const items = new Map<number, Item>();
  const els = new Map<number, HTMLElement>();
  const pending = new Map<string, { el: HTMLElement; topic: number }>(); // sent from here, not echoed back yet
  const lines = new Map<number, HTMLElement>(); // each topic's line
  const boxes = new Map<number, HTMLElement>(); // the open topic's box
  const strips = new Map<number, { key: string; el: HTMLElement }>();
  const heads = new Map<string, HTMLElement>();
  const removers = new Map<number, HTMLElement>(); // each open topic's Delete topic button
  const markers = new Map<number, HTMLButtonElement>();
  const answered = new Set<number>(); // cards already shown as answered
  const synced = new Map<number, TopicMeta>(); // the sync's list of topics (SPEC §6.5)
  const lives = new Map<number, LiveContext>(); // each topic's latest model call, from the computer (SPEC §7.4)
  const usages = new Map<number, TokenRow[]>();
  let syncedAt = 0; // the last item it was made at: a cached `topic` item up to it never beats it (SPEC §6.6)
  const frame = d.frame ?? ((fn: () => void) => requestAnimationFrame(fn));
  let open: number | null = null;
  let queued = false;
  let wantBottom = false;
  let scrollTo: number | null = null; // a topic just opened: its end comes to the bottom on the next draw
  let listAt: { top: number; pinned: boolean } | null = null; // where the list was when a topic opened from it
  let collapsed: { top: number; pinned: boolean } | null = null; // back to the list: where it goes on the next draw
  let shownPage: boolean | null = null; // what the last draw showed: a topic (true) or the list (false)
  let shownTopic: number | null = null;
  let shownTop = 0;
  const echoed = new Set<number>();
  let waitingSeqs = new Set<number>();
  const seenHere = new Map<number, number>(); // marks seen on this device or told by another, not in the meta yet
  const looking = d.looking ?? (() => document.visibilityState === "visible" && document.hasFocus());
  // ↓: floating at the bottom of the chat while its end (the open topic's, else the chat's) is below the screen, and
  // goes there; it turns into ↓ new while the open topic has something the person hasn't seen (SPEC §4.1.25-28,
  // 2026-11-30). Another topic's news never turns it.
  const newBelow = document.createElement("button");
  newBelow.type = "button";
  newBelow.className = "new-below";
  newBelow.hidden = true;
  /** How far the end is below the screen, in pixels: the open topic's (its box ends with its message box), else the
   * chat's. */
  const toEnd = () => {
    const box = open === null ? undefined : boxes.get(open);
    if (box?.isConnected) return box.getBoundingClientRect().bottom - d.scroller.getBoundingClientRect().bottom;
    return d.scroller.scrollHeight - d.scroller.scrollTop - d.scroller.clientHeight;
  };
  newBelow.onclick = () => {
    if (lastInChat()) return stick.toBottom();
    d.scroller.scrollTop += toEnd() + 8;
    stick.moved();
  };
  function showEnd(): void {
    const fresh = open !== null && unseenEls().length > 0;
    newBelow.hidden = !fresh && toEnd() < 80;
    if (newBelow.hidden) return;
    newBelow.textContent = fresh ? "↓ new" : "↓";
    newBelow.classList.toggle("only-arrow", !fresh); // a disc while it shows only the arrow
    newBelow.setAttribute("aria-label", open === null ? "Go to the end" : "Go to the end of this topic");
    // Just above the chat's bottom edge: over the message box at the bottom, never on it.
    newBelow.style.bottom = `calc(${Math.max(0, window.innerHeight - d.scroller.getBoundingClientRect().bottom) + 14}px + env(safe-area-inset-bottom))`;
  }
  document.body.append(newBelow);

  // Bottom first (SPEC §7.4.46-47, 2026-12-06): at the bottom, the chat stays there as anything grows;
  // anywhere else, what's on screen stays put (stick.ts).
  const stick = bottomStick(d.scroller, d.col, { fit: "bottom" });
  const atBottom = () => stick.pinned();
  const toBottom = () => stick.toBottom();
  /** The open topic is the whole page: its end is the chat's end. */
  const lastInChat = () => {
    const box = open === null ? undefined : boxes.get(open);
    return !!box?.isConnected && !box.nextElementSibling;
  };

  /** The open topic's unseen elements, in order. */
  function unseenEls(): HTMLElement[] {
    const t = open === null ? undefined : listed.find((x) => x.n === open);
    return (t?.unseen ?? []).map((seq) => els.get(seq)).filter((el): el is HTMLElement => !!el && d.col.contains(el));
  }

  /** What's on screen in the open topic while the person looks is seen: the mark moves on, here and on the
   * computer, and the ↓ button says new while something in it is unseen. */
  let seenTimer: ReturnType<typeof setTimeout> | null = null;
  function checkSeen(): void {
    seenTimer = null;
    if (open === null) return showEnd();
    const view = d.scroller.getBoundingClientRect();
    if (looking()) {
      let upTo = 0;
      for (const el of unseenEls()) {
        const r = el.getBoundingClientRect();
        if (r.bottom > view.top && r.top < view.bottom) upTo = Math.max(upTo, Number(el.dataset.seq));
      }
      // News this device no longer keeps (pruned) can't come on screen: opening its topic sees it.
      const t = listed.find((x) => x.n === open);
      for (const seq of t?.unseen ?? []) if (!items.has(seq)) upTo = Math.max(upTo, seq);
      if (upTo > (seenHere.get(open) ?? 0)) {
        seenHere.set(open, upTo);
        d.see?.(open, upTo);
        invalidate();
      }
    }
    showEnd();
  }
  function seeSoon(): void {
    if (seenTimer === null) seenTimer = setTimeout(checkSeen, 300);
  }
  d.scroller.addEventListener("scroll", seeSoon, { passive: true });
  window.addEventListener("resize", seeSoon); // the keyboard opening or closing moves the chat's bottom edge

  function elementFor(it: Item): HTMLElement | null {
    let el = els.get(it.seq);
    if (!el) {
      let made: HTMLElement | null;
      try {
        made = d.node(it);
      } catch (e) {
        // One item that can't be drawn must not break the chat on every open: show it as plain text
        console.error("item not drawn", e);
        made = document.createElement("div");
        made.className = "sha";
        made.textContent = String((it as { text?: unknown }).text ?? "");
      }
      if (!made) return null;
      made.dataset.seq = String(it.seq);
      els.set(it.seq, made);
      el = made;
    }
    return el;
  }

  function setOpen(n: number | null): void {
    if (n === open) return;
    // Back to the list: it is where it was when the topic opened (2026-11-29: closing a topic jumped the chat to
    // its end). The list's place is kept when a topic opens from it.
    if (open === null && n !== null) listAt = { top: d.scroller.scrollTop, pinned: stick.pinned() };
    if (n === null && open !== null) collapsed = listAt ?? { top: 0, pinned: true };
    open = n;
    if (n !== null) scrollTo = n;
    d.opened?.(n);
    invalidate();
  }

  function head(label: string): HTMLElement {
    let el = heads.get(label);
    if (!el) {
      el = document.createElement("div");
      el.className = label === "Needs input" ? "day needs" : "day";
      el.textContent = label;
      heads.set(label, el);
    }
    return el;
  }

  let showAll = false;
  const hiddenWords = document.createElement("span");
  const hiddenButton = document.createElement("button");
  hiddenButton.type = "button";
  hiddenButton.onclick = () => {
    showAll = !showAll;
    invalidate();
  };
  const hiddenLine = document.createElement("div");
  hiddenLine.className = "hidden-topics";
  hiddenLine.append(hiddenWords, hiddenButton);
  function showHidden(n: number): HTMLElement {
    const topics = n === 1 ? "topic" : "topics";
    hiddenWords.textContent = showAll ? `${n} older ${topics}` : `${n} ${topics} hidden`;
    hiddenButton.textContent = showAll ? "Hide" : "Show";
    hiddenButton.setAttribute("aria-expanded", String(showAll));
    hiddenButton.setAttribute("aria-label", `${showAll ? "Hide" : "Show"} ${n} older ${topics}`);
    return hiddenLine;
  }

  let listed: Topic[] = []; // the topics as last drawn
  let order: number[] = []; // their numbers in the order on screen (Needs input last)

  /** Why topic t's message hasn't been answered yet: another topic's run comes first. "" when it hasn't one. */
  function behindWords(t: Topic): { icon: string; line: string } | null {
    const a = d.behind?.(t.n) ?? 0;
    if (!a) return null;
    // By its title: the list shows no numbers (SPEC §7.4.12).
    const other = listed.find((x) => x.n === a);
    const name = other?.title ? `“${other.title}”` : "another topic";
    return other?.needsInput
      ? { icon: `Waiting for an answer in ${name}`, line: `sha answers after a reply in ${name}.` }
      : { icon: `Waiting for ${name} to finish`, line: `sha answers after ${name} is done.` };
  }

  const behindLines = new Map<number, HTMLElement>();
  function behindLine(n: number, text: string): HTMLElement {
    let el = behindLines.get(n);
    if (!el) {
      el = document.createElement("div");
      el.className = "working behind";
      el.setAttribute("role", "status");
      behindLines.set(n, el);
    }
    if (el.textContent !== text) el.textContent = text;
    return el;
  }

  /** sha works in topic t: it has a run that doesn't wait for the person (SPEC §3.3: the computer says so). */
  const works = (t: Topic) => !!t.run && t.run.waits !== "card";

  function glyphOf(t: Topic): { kind: string; words: string } {
    if (works(t)) return { kind: "dots", words: "sha is working on it" };
    const behind = behindWords(t);
    if (behind) return { kind: "bars", words: behind.icon };
    if (scheduledNow(t) && t.schedule) return { kind: "clock", words: `Checks on its own · next ${nextTime(t.schedule.next)}` };
    if (t.state === "failed") return { kind: "failed", words: "Couldn't be done" };
    return { kind: "ring", words: "" };
  }

  function glyphParts(kind: string): Node[] {
    if (kind === "ring") return [Object.assign(icon(ICONS.dot), { classList: "ring" })];
    if (kind === "clock") return [Object.assign(icon('<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'), { classList: "clock" })];
    if (kind === "failed") return [document.createTextNode("!")];
    if (kind === "bars") return [document.createElement("i"), document.createElement("i")];
    const at = Date.now() % 4000;
    return [0, 1, 2].map((i) => Object.assign(document.createElement("i"), { style: `animation-delay: ${i * 300 - at}ms` }));
  }

  // The topic filter (SPEC §7.4.51-53): topic → how many of its items match; null when not filtering.
  let matches: Map<number, number> | null = null;
  let query = ""; // its phrase, marked in the titles and the open topic's messages (find.ts)

  function line(t: Topic): HTMLElement {
    let el = lines.get(t.n);
    if (!el) {
      el = document.createElement("div");
      el.className = "fold";
      el.dataset.topic = String(t.n); // find.ts: a title's marks, found again when drawn anew
      el.setAttribute("role", "button");
      el.tabIndex = 0;
      const n = t.n;
      const toggle = () => {
        setOpen(n);
      };
      // A long press shows the whole title, scrolling it along (2026-12-01): the line stays one line, cut short.
      const line = el;
      longPress(line, () => {
        const title = line.querySelector<HTMLElement>(".title");
        return !!title && reveal(title); // it all shows already: a click opens
      });
      el.onclick = (e) => {
        if ((e as PointerEvent).pointerType === "touch" && (e.target as Element).closest("time")) return;
        toggle();
      };
      el.onkeydown = (e) => {
        if (e.target === el && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          toggle();
        }
      };
      lines.set(t.n, el);
    }
    const glyph = glyphOf(t);
    const title = document.createElement("span");
    title.className = "title";
    const titleText = document.createElement("span"); // what scrolls on a long press
    titleText.textContent = t.title;
    title.append(titleText);
    const time = document.createElement("time");
    time.textContent = lastTime(t.last, Date.now() / 1000);
    const hits = matches?.get(t.n) ?? 0;
    const count = hits ? [tip(Object.assign(document.createElement("span"), { className: "match-count", textContent: String(hits) }), `${hits} ${hits === 1 ? "match" : "matches"}`)] : [];
    const mark = marker(t, glyph);
    place(el, [...(mark ? [mark] : []), title, ...count, time]);
    el.classList.toggle("waiting", t.needsInput);
    // The card's question is in the row's name; the row itself stays one line (2026-12-07).
    const question = t.needsInput && t.question ? ` · ${t.question}` : "";
    el.setAttribute("aria-label", `${t.n ? `Topic ${t.n}: ` : ""}${t.title} · ${time.textContent}${t.marked ? " · Marked" : ""}${glyph.words ? ` · ${glyph.words}` : ""}${t.unseen.length ? " · New" : ""}${question}`);
    return el;
  }

  function markButton(): HTMLButtonElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "bookmark";
    el.dataset.glyph = "ring";
    el.append(...glyphParts("ring"));
    longPress(el, () => false);
    return el;
  }

  const markWords = (t: Topic, words = "") => `${t.marked ? "Remove mark" : "Mark topic"}${words ? ` · ${words}` : ""}`;

  function markLabel(button: HTMLButtonElement, t: Topic): void {
    const label = markWords(t);
    if (button.dataset.tip === label) return;
    button.setAttribute("aria-label", label);
    tip(button, label, { press: true });
  }

  function marker(t: Topic, glyph: { kind: string; words: string }): HTMLButtonElement | null {
    if (!d.mark || !t.n) return null;
    let el = markers.get(t.n);
    if (!el) {
      el = markButton();
      markers.set(t.n, el);
    }
    const button = el;
    button.onclick = (e) => {
      e.stopPropagation();
      d.mark?.(t.n, !t.marked);
      const fade = { duration: MARK_FADE_MS, easing: "ease-out" };
      button.animate([{ offset: 0, color: "var(--ink)", opacity: 1 }], fade);
      button.querySelector(".ring")?.animate([{ offset: 0, fillOpacity: 1 }], fade);
    };
    if (glyph.kind === "dots" || button.dataset.glyph !== glyph.kind) {
      button.dataset.glyph = glyph.kind;
      button.replaceChildren(...glyphParts(glyph.kind));
    }
    button.classList.toggle("unread", t.unseen.length > 0);
    button.setAttribute("aria-label", markWords(t, glyph.words));
    if (glyph.kind === "clock" && t.schedule) tip(button, `${nextWords(t.schedule, Date.now() / 1000, nextTime)} · ${everyWords(t.schedule)}`, { press: true });
    else untip(button);
    return button;
  }

  const headMark = markButton();
  function headMarker(t: Topic): HTMLButtonElement | null {
    if (!d.mark || !t.n) return null;
    headMark.onclick = () => d.mark?.(t.n, !t.marked);
    headMark.classList.toggle("marked", t.marked);
    markLabel(headMark, t);
    return headMark;
  }

  function stripFor(t: Topic): HTMLElement | null {
    if (!t.schedule || !d.strip) return null;
    const running = !!t.run; // its Stop works only then
    const waiting = !!d.behind?.(t.n);
    const key = JSON.stringify(t.schedule) + running + waiting;
    let s = strips.get(t.n);
    if (!s || s.key !== key) {
      s = { key, el: d.strip(t.n, t.schedule, running, waiting) };
      strips.set(t.n, s);
    }
    return s.el;
  }

  /** An item's line under its `for_each` line (SPEC §7.4.34-36), in order. */
  function nest(line: HTMLElement, node: HTMLElement): void {
    let subs = line.querySelector<HTMLElement>(":scope > .act-subs");
    if (!subs) {
      subs = document.createElement("div");
      subs.className = "act-subs";
      subs.setAttribute("role", "group");
      line.append(subs);
    }
    if (node.parentElement !== subs) subs.append(node);
  }

  function box(t: Topic, states: Map<string, string>, acts: Map<string, ActState>, notSent: Set<number>): HTMLElement {
    let el = boxes.get(t.n);
    if (!el) {
      el = document.createElement("section");
      el.className = "topic-box";
      boxes.set(t.n, el);
    }
    // The title is the page's title, in the header (SPEC §7.4): the page starts with Delete topic.
    const want: Node[] = [];
    if (d.remove && t.n) want.push(remover(t.n));
    // The strip is at the end, over the message box, always (2026-11-30: "move the scheduled poll stick to
    // bottom... let's be bottom centric"): an opened topic shows its end.
    const strip = stripFor(t);
    const actLines = new Map<string, HTMLElement>(); // the for_each lines drawn so far, by id
    // A run's row (SPEC §7.4.37, §7.4.345) ends each group of its action lines, or shows where it starts if it has
    // none: its `steps` item comes first, and the next run's ends it.
    let run: { it: Item; el: HTMLElement; at: number; groups: number } | null = null;
    let inGroup = false;
    let doing = "";
    const endGroup = () => {
      const row = run && inGroup ? (run.groups ? d.runRow?.(run.it, run.groups) : run.el) : null;
      if (row && run) {
        want.push(row);
        run.groups++;
      }
      inGroup = false;
    };
    const endRun = () => {
      endGroup();
      if (run && !run.groups) want.splice(run.at, 0, run.el);
      run = null;
    };
    for (const it of t.items) {
      const node = elementFor(it);
      if (!node) continue;
      if (it.t === "steps") {
        endRun();
        run = { it, el: node, at: want.length, groups: 0 };
        continue;
      }
      if (it.t === "act") {
        const id = typeof it.id === "string" ? it.id : "";
        const now = settled((id ? acts.get(id) : undefined) ?? actState(it), !!t.run);
        showAct(node, now); // updated in place
        if (now.running) doing = now.text;
        if (id) actLines.set(id, node);
        const under = typeof it.under === "string" ? actLines.get(it.under) : undefined;
        if (under) {
          nest(under, node);
          continue;
        }
      }
      if (it.t === "msg" && it.role === "me") showHeld(node, notSent.has(it.seq) ? "not-sent" : waitingSeqs.has(it.seq) ? "queued" : null);
      if (it.t !== "act") endGroup();
      want.push(node);
      if (it.t === "act") inGroup = true;
      const state = it.t === "approval" ? states.get(String(it.id)) : undefined;
      if (state && !answered.has(it.seq)) {
        answered.add(it.seq);
        d.resolve(it, state, node);
      }
    }
    endRun();
    const sent = [...pending.values()].filter((p) => p.topic === t.n);
    const working = works(t);
    if (working) d.workingWords?.(t.run?.waits ?? "", doing);
    const latest = [...t.items].reverse().find((it) => it.t === "msg" || it.t === "approval");
    liven(sent.length || working || t.needsInput || latest?.t !== "msg" || latest.role !== "sha" ? undefined : els.get(latest.seq), t.n);
    want.push(...sent.map((p) => p.el));
    if (working) want.push(d.working);
    const behind = working ? null : behindWords(t);
    if (behind) want.push(behindLine(t.n, behind.line));
    if (strip) want.push(strip);
    want.push(d.composer);
    const bar = promptBar(t);
    if (bar) want.push(bar);
    place(el, foldActs(want));
    return el;
  }

  function showHeld(node: HTMLElement, held: keyof typeof HELD_WORDS | null): void {
    for (const k of Object.keys(HELD_WORDS)) node.classList.toggle(k, k === held);
    let note = node.querySelector<HTMLElement>(":scope > .note");
    if (!held) return note?.remove();
    note ??= node.appendChild(Object.assign(document.createElement("span"), { className: "note" }));
    if (note.textContent !== HELD_WORDS[held]) note.textContent = HELD_WORDS[held];
  }

  const openParts = () => [...((open === null ? undefined : boxes.get(open))?.querySelectorAll<HTMLElement>("details[open] > summary, .task-edit .quiet") ?? [])];
  const unfolded = new WeakSet<HTMLElement>();
  const folders = new WeakMap<HTMLElement, { button: HTMLButtonElement; words: HTMLElement; texts: string[] }>();
  function foldActs(want: Node[]): Node[] {
    const isAct = (n: Node | undefined): n is HTMLElement => n instanceof HTMLElement && n.classList.contains("act");
    const isRow = (n: Node | undefined): n is HTMLElement => n instanceof HTMLElement && n.classList.contains("run-row");
    const out: Node[] = [];
    for (let i = 0; i < want.length; ) {
      if (!isAct(want[i])) {
        if (isRow(want[i])) (want[i] as HTMLElement).hidden = false;
        out.push(want[i++]);
        continue;
      }
      let j = i;
      while (isAct(want[j])) j++;
      const group = want.slice(i, j) as HTMLElement[];
      const tail = isRow(want[j]) ? [want[j] as HTMLElement] : [];
      i = j + tail.length;
      const lines = group.flatMap((g) => [g, ...g.querySelectorAll<HTMLElement>(".act")]);
      const first = group[0];
      const folded = !unfolded.has(first);
      for (const g of group) g.hidden = folded;
      for (const r of tail) r.hidden = folded;
      let f = folders.get(first);
      if (!f) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "act-more";
        const chev = document.createElement("span");
        chev.className = "chev";
        chev.setAttribute("aria-hidden", "true");
        chev.textContent = "\u203a";
        const words = document.createElement("span");
        words.className = "words";
        words.textContent = "details";
        button.append(chev, words);
        let ticker = 0;
        const stop = () => {
          window.clearInterval(ticker);
          ticker = 0;
          words.textContent = "details";
        };
        button.onclick = () => {
          stop();
          if (unfolded.has(first)) unfolded.delete(first);
          else unfolded.add(first);
          invalidate();
        };
        const shown = { button, words, texts: [] as string[] };
        button.onpointerenter = (e) => {
          if (e.pointerType !== "mouse" || ticker || button.getAttribute("aria-expanded") === "true") return;
          let at = 0;
          const show = () => {
            words.textContent = shown.texts[at++ % shown.texts.length] ?? "details";
            words.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
          };
          show();
          ticker = window.setInterval(show, TICK_MS);
        };
        button.onpointerleave = stop;
        folders.set(first, (f = shown));
      }
      const order = (l: HTMLElement) => Number(l.dataset.seq) + (l.classList.contains("running") ? 1e15 : 0);
      f.texts = [...lines].sort((x, y) => order(y) - order(x)).map((l) => l.querySelector(":scope > .act-text")?.textContent ?? "");
      f.button.setAttribute("aria-expanded", String(!folded));
      f.button.setAttribute("aria-label", `Details, ${lines.length} ${lines.length === 1 ? "action" : "actions"}`);
      out.push(f.button, ...group, ...tail);
    }
    return out;
  }

  /** The prompt bar (SPEC §7.4.40-42): 2 px under the open topic's message box, its last line; its full width the
   * model's window, filled by what the topic's latest model call held, one colour per part. No label: the numbers,
   * the share of the call's prompt found in the cache among them, are its name and its tip. Live while a task runs
   * (`context`, each model call); else what its latest request held. Updated in place, so an open tip follows. */
  const bars = new Map<number, { el: HTMLElement; bar: HTMLElement }>();
  function promptBar(t: Topic): HTMLElement | null {
    const c = lives.get(t.n);
    const size = c?.window ?? t.prompt?.window ?? 0;
    const parts = c?.parts?.length ? c.parts : c ? [] : (t.prompt?.parts ?? []);
    if (!size || (!parts.length && !c?.tokens)) return null;
    let b = bars.get(t.n);
    if (!b) {
      const bar = document.createElement("div");
      bar.className = "prompt-bar";
      const el = document.createElement("div");
      el.className = "prompt-line";
      el.setAttribute("role", "img");
      el.append(bar);
      bars.set(t.n, (b = { el, bar }));
    }
    const full = [...(t.n ? [`Topic ${t.n}`] : []), ...barLines(size, parts, c, t.prompt, usages.get(t.n))].join("; "); // its number first (SPEC §7.4)
    tip(b.el, barTip(t.n, size, parts, c, t.prompt, usages.get(t.n))); // drawn, wherever on the bar it's hovered or tapped
    b.el.setAttribute("aria-label", full);
    const segs = parts.length ? parts : [["request", c?.tokens ?? 0] as [string, number]];
    const kept = new Map([...b.bar.children].map((seg) => [seg.className, seg as HTMLElement]));
    let from = 0;
    place(
      b.bar,
      segs.map(([kind, n]) => {
        const seg = kept.get(`part ${kind}`) ?? Object.assign(document.createElement("span"), { className: `part ${kind}` });
        seg.style.transform = `translateX(${(100 * from) / size}%) scaleX(${n / size})`;
        from += n;
        return seg;
      }),
    );
    return b.el;
  }

  let liveReplies: { el: HTMLElement; topic: number } | null = null;
  function liven(el: HTMLElement | undefined, topic: number): void {
    if (liveReplies && liveReplies.el !== el) {
      for (const link of liveReplies.el.querySelectorAll(".reply-link")) for (const name of ["role", "tabindex", "aria-label"]) link.removeAttribute(name);
    }
    liveReplies = el && d.reply ? { el, topic } : null;
    for (const link of liveReplies?.el.querySelectorAll<HTMLElement>(".reply-link") ?? []) {
      link.setAttribute("role", "button");
      link.tabIndex = 0;
      link.setAttribute("aria-label", `Reply: ${link.textContent}`);
    }
  }
  function sendReply(e: Event): void {
    const link = (e.target as Element).closest?.(".reply-link[role=button]");
    if (!link || !liveReplies) return;
    e.preventDefault();
    d.reply?.(liveReplies.topic, link.textContent ?? "");
    liven(undefined, 0);
  }
  d.col.addEventListener("click", sendReply);
  d.col.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") sendReply(e);
  });

  function remover(n: number): HTMLElement {
    let el = removers.get(n);
    if (!el) {
      el = document.createElement("button");
      el.className = "cut remove";
      (el as HTMLButtonElement).type = "button";
      el.textContent = "Delete topic";
      tip(el, "Delete this topic, its messages and anything it checks on", { press: true });
      el.onclick = () => d.remove?.(n);
      removers.set(n, el);
    }
    return el;
  }

  function draw(): void {
    queued = false;
    // Sending a message goes to the end; what arrives moves the view only to keep it at the bottom (stick.ts).
    const sent = wantBottom;
    wantBottom = false;
    const all = [...items.values()];
    const states = new Map(all.filter((it) => it.t === "approval_state").map((it) => [String(it.id), String(it.state)]));
    const acts = actTexts(all);
    const notSent = new Set(all.filter((it) => it.t === "msg_state" && it.state === "not_sent" && typeof it.msg === "number").map((it) => it.msg as number));
    const every = topicsOf(all, synced, new Set(states.keys()), seenHere, syncedAt);
    listed = every;
    const unmarked = every.filter((t) => !t.marked);
    const newest = new Set(unmarked.slice(-MAX_LISTED));
    let hidden = matches ? 0 : unmarked.length - newest.size;
    const list = every.filter((x) => (matches ? matches.has(x.n) || x.n === open : showAll || x.marked || newest.has(x)));
    if (open !== null && !every.some((x) => x.n === open) && ![...pending.values()].some((p) => p.topic === open)) {
      open = null; // its history was cleared
      d.opened?.(null);
    }
    const want: Node[] = [];
    const shownGroups = groups(list);
    order = shownGroups.flatMap((g) => g.topics.map((x) => x.n)).filter((n) => n > 0);
    // One topic open: it alone, as a page (SPEC §7.4.6, §7.4.17); the list does not show.
    const page = open === null ? undefined : every.find((x) => x.n === open);
    const listTops = shownPage === false && !page ? new Map([...d.col.children].map((el) => [el, el.getBoundingClientRect().top])) : null;
    const pageBox = page && shownTopic === page.n ? boxes.get(page.n) : undefined;
    const boxHad = pageBox ? new Set(pageBox.children) : null;
    if (page) want.push(box(page, states, acts, notSent));
    else {
      let fromEnd = list.filter((t) => !t.marked).length;
      for (const g of shownGroups) {
        if (g.label) want.push(head(g.label));
        for (const topic of g.topics) {
          const el = line(topic);
          if (hidden && newest.has(topic)) {
            want.splice(g.label && want[want.length - 1] === heads.get(g.label) ? want.length - 1 : want.length, 0, showHidden(hidden));
            hidden = 0;
          }
          const fade = topic.marked ? 0 : Math.min(4, Math.max(0, Math.floor(--fromEnd / 5) - 1));
          if (fade && !(topic.needsInput || works(topic) || topic.unseen.length || d.behind?.(topic.n))) el.dataset.fade = String(fade);
          else delete el.dataset.fade;
          // A message sent in it and not delivered yet stays in sight under its line.
          want.push(el, ...[...pending.values()].filter((p) => p.topic === topic.n).map((p) => p.el));
        }
      }
      const fresh = [...pending.values()].filter((p) => !p.topic || !list.some((x) => x.n === p.topic));
      want.push(...fresh.map((p) => p.el));
      if (d.welcome && every.length === 0 && pending.size === 0) want.push(d.welcome);
    }
    place(d.col, want);
    d.page?.(page ? page.title : null, every.some((x) => x.n !== open && (x.needsInput || x.unseen.length > 0)) && !!page, page ? headMarker(page) : null);
    if (query) {
      const phrase = phraseOf(query);
      for (const title of d.col.querySelectorAll<HTMLElement>(".fold .title")) mark(title, phrase); // made anew each draw
      const box = open === null ? undefined : boxes.get(open);
      if (box?.isConnected) for (const el of box.querySelectorAll<HTMLElement>("[data-seq]")) markOnce(el, query);
    }
    d.drawn?.();
    if (open === null && d.composer.parentElement !== d.footer) d.footer.append(d.composer);
    d.footer.hidden = open !== null;
    // Bottom first (2026-11-30: "let's be bottom centric"): an opened topic shows its end, where its latest
    // message and the message box are.
    const opened = scrollTo === null ? undefined : boxes.get(scrollTo);
    scrollTo = null;
    const back = collapsed;
    collapsed = null;
    if (back && open === null) {
      if (back.pinned) toBottom();
      else {
        d.scroller.scrollTop = back.top; // the list where it was
        stick.moved();
      }
    } else if (opened && d.col.contains(opened)) {
      d.scroller.scrollTop = d.scroller.scrollHeight; // the page shows its end, however long the list was
      toBottom();
    }
    else if (sent) toBottom();
    else stick.check();
    if (shownPage !== null && (shownPage !== !!page || (page && shownTopic !== page.n))) settle(d.col, SLOW_MS, 8);
    else if (listTops) glideList(listTops);
    else if (page && pageBox && boxHad) arrive(page, pageBox, boxHad);
    shownPage = !!page;
    shownTopic = page?.n ?? null;
    shownTop = page ? page.items.reduce((top, it) => Math.max(top, it.seq), 0) : 0;
    d.news?.(list.some((x) => x.unseen.length > 0 && x.n !== open) || unseenEls().length > 0);
    seeSoon();
  }

  function onScreen(el: Element): boolean {
    const r = el.getBoundingClientRect();
    const view = d.scroller.getBoundingClientRect();
    return r.bottom > view.top && r.top < view.bottom && r.height > 0;
  }

  function glideList(tops: Map<Element, number>): void {
    for (const el of d.col.children) {
      if (!onScreen(el)) continue;
      const top = tops.get(el);
      if (top !== undefined) glide(el, top);
      else settle(el);
    }
  }

  function arrive(t: Topic, el: HTMLElement, had: Set<Element>): void {
    const isOld = (x: Element) => x instanceof HTMLElement && x.dataset.seq !== undefined && (Number(x.dataset.seq) <= shownTop || echoed.has(Number(x.dataset.seq)));
    const fresh = new Set([...el.children].filter((x) => !had.has(x) && x !== d.composer && !isOld(x)));
    for (const it of t.items) {
      const node = it.seq > shownTop && !echoed.has(it.seq) ? els.get(it.seq) : undefined;
      if (node?.isConnected && !node.hidden) fresh.add(node);
    }
    if (fresh.size <= MAX_ARRIVALS) for (const x of fresh) settle(x);
  }

  /** Draw on the next frame; `bottom`: then scroll to the end (a message sent from here). */
  function invalidate(bottom = false): void {
    wantBottom ||= bottom;
    if (queued) return;
    queued = true;
    frame(draw);
  }

  return {
    items,
    draw,
    invalidate,
    toBottom,
    atBottom,
    /** The topics' numbers in the order on screen (Alt+↑/↓). */
    order: () => order,
    /** Topic n's run, as the computer said it (SPEC §3.3); undefined: nothing runs there. */
    runOf: (n: number | null) => (n === null ? undefined : listed.find((x) => x.n === n)?.run),
    titleOf: (n: number) => listed.find((x) => x.n === n)?.title ?? "",
    /** The topic open now (where a message goes), or null: a message starts a new topic. */
    opened: () => open,
    expanded: () => openParts().length > 0,
    collapse: () => openParts().reverse().forEach((el) => el.click()),
    /** Open topic n (or collapse every topic, null). */
    open(n: number | null): void {
      setOpen(n);
    },
    /** The sync's list of topics, made at item `at`: their titles and states, whatever the device keeps (SPEC §4.1,
     * §6.6). */
    topics(list: TopicMeta[], at = 0): void {
      synced.clear(); // the whole list, as the computer has it now
      syncedAt = at;
      for (const m of list) if (typeof m.topic === "number") synced.set(m.topic, m);
      invalidate();
    },
    /** Items in (live, synced, older history, the cache). */
    add(list: Item[]): void {
      for (const it of list) {
        if (typeof it.seq !== "number" || items.has(it.seq)) continue;
        items.set(it.seq, it);
        if (it.t === "topic" && it.state === "deleted" && typeof it.topic === "number") {
          // The person deleted it, here or on another device: its items go (SPEC §4.1).
          for (const [seq, x] of items) {
            if (x.topic !== it.topic || x.t === "topic") continue;
            items.delete(seq);
            els.delete(seq);
            answered.delete(seq);
          }
          for (const m of [lines, boxes, strips, removers, behindLines, markers]) m.delete(it.topic);
          if (open === it.topic) {
            open = null;
            d.opened?.(null);
          }
        }
        if (it.t === "msg" && it.role === "me" && typeof it.cid === "string") {
          const p = pending.get(it.cid);
          if (p?.el.isConnected) echoed.add(it.seq);
          pending.delete(it.cid); // echoed back
          // A message sent with every topic collapsed started a topic: it's the open one now.
          if (p && !p.topic && typeof it.topic === "number") {
            open = it.topic;
            d.opened?.(open);
          }
        }
      }
      invalidate();
    },
    /** History before `start` is gone (its length, or Clear history): it goes from here too. */
    dropBefore(start: number): void {
      for (const seq of [...items.keys()]) {
        if (seq >= start) continue;
        items.delete(seq);
        els.delete(seq);
        answered.delete(seq);
      }
      invalidate();
    },
    /** A message sent from here, until the computer echoes it back; `topic`: where it was sent (0: a new one). */
    sending(cid: string, el: HTMLElement, topic = 0): void {
      pending.set(cid, { el, topic });
      showAll = false;
      invalidate(true);
    },
    waitingMessages(seqs: number[]): void {
      waitingSeqs = new Set(seqs);
      invalidate();
    },
    pendingEntries: () => [...pending.entries()].map(([cid, p]) => [cid, p.el] as [string, HTMLElement]),
    /** Make these items' elements again on the next draw (e.g. the accounts shown as labels changed). */
    remake(which: (it: Item) => boolean): void {
      for (const [seq, it] of items) if (which(it)) els.delete(seq);
      invalidate();
    },
    oldest: (n?: number) => Math.min(...[...items.values()].filter((it) => n === undefined || it.topic === n).map((it) => it.seq)),
    /** Topic n was seen up to seq, on another device or as the computer keeps it. */
    seen(n: number, seq: number): void {
      if (seq <= (seenHere.get(n) ?? 0)) return;
      seenHere.set(n, seq);
      invalidate();
    },
    /** Show only these topics, each with its count of matching items (SPEC §7.4.51-53); null: all. */
    filter(m: Map<number, number> | null, q = ""): void {
      matches = m;
      const was = query;
      query = m ? q.trim() : "";
      if (was && !query) for (const el of els.values()) unmark(el);
      invalidate();
    },
    /** The filter over what this device keeps, while the computer searches everything: topic → matching items. */
    localMatches(query: string): Map<number, number> {
      const re = phraseRe(phraseOf(query));
      const out = new Map<number, number>();
      if (!re) return out;
      const has = (text: string) => fold(text).search(re) >= 0;
      for (const it of items.values()) {
        if (typeof it.topic === "number" && it.topic > 0 && has(itemText(it))) out.set(it.topic, (out.get(it.topic) ?? 0) + 1);
      }
      for (const t of listed) if (!out.has(t.n) && has(t.title)) out.set(t.n, 0);
      return out;
    },
    /** A topic's latest model call (SPEC §7.4.40-42): its bar follows, mid-task too. */
    context(c: LiveContext): void {
      lives.set(c.topic, c);
      if (c.usage) usages.set(c.topic, c.usage);
      if (c.topic === open) invalidate();
    },
    usage(topic: number, u: TokenRow[]): void {
      usages.set(topic, u);
      if (topic === open) invalidate();
    },
    /** The person may be looking again (the window got the focus back): what's on screen is seen. */
    look: seeSoon,
  };
}
