// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import { runLines, workingWords } from "../acts";
import { type BrowserPlace, type BrowserUi, browserFrame, browserState, openBrowser } from "../browser";
import { Ratchet, type RatchetState, b64d, b64e, randomBytes } from "../crypto";
import { type RunState, runOf } from "../fold";
import { type Identity, Link, type Message } from "../link";
import { render, voiceParts } from "../markdown";
import { type CardHost, type Security, approvalCardOf } from "../card";
import { LOST, NOT_SENT, REFUSED } from "../client";
import { type Closer, holdHistory, tipCloser } from "../dom";
import { fadeIn } from "../motion";
import { places } from "../security";
import { session } from "../session";
import { type Item, Store } from "../store";
import { type Mic, openMic } from "./mic";
import { Speaker } from "./speaker";

type State = "connecting" | "off" | "idle" | "listening" | "transcribing" | "waiting" | "speaking" | "card" | "browser" | "error";
type Words = [word: string, hint?: string];

const root = document.getElementById("voice") as HTMLElement;
const find = <T extends HTMLElement>(selector: string) => root.querySelector(selector) as T;
const el = (tag: string, cls: string, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const word = find(".state b");
const hint = find(".hint");
const you = find(".you");
const now = find(".now");
const said = find(".said");
const doing = find(".doing");
const screen = find(".screen");
const words = find(".words");
const shown = find(".shown");
const cardBox = find(".cards");
const menu = find(".menu");
const more = find<HTMLButtonElement>("header .more");
const browsing = find(".browsing");
const stop = find<HTMLButtonElement>(".stop");
const typing = find<HTMLFormElement>(".typing");
const field = find<HTMLInputElement>(".typing input");
const still = matchMedia("(prefers-reduced-motion: reduce)");

const WORDS: Record<State, Words> = {
  connecting: ["Connecting…"],
  off: ["The Audio Model is off.", "Turn it on in Settings."],
  idle: ["Tap to talk"],
  listening: ["Listening", "Tap to send"],
  transcribing: ["Sending"],
  waiting: ["Working"],
  speaking: ["Speaking", "Tap to interrupt"],
  card: ["Touch the card"],
  browser: ["You have the browser", "Tap Done"],
  error: [""],
};
const ERRORS: Record<string, Words> = {
  pin: ["The gateway's key changed.", "Open sha to see why."],
  other_tab: ["sha is open in another tab."],
  audio_off: WORDS.off,
  audio_busy: ["sha is listening on another device."],
  bad_audio: ["The sound didn't arrive whole.", "Tap to talk again."],
  empty: ["Nothing heard.", "Tap to talk"],
  failed: ["That didn't work.", "Tap to talk again."],
  microphone: ["The microphone is blocked for this page."],
  voice_topic: ["Typing needs a newer sha."],
  offline: ["Computer offline."],
  unread: ["Not read aloud.", "Tap to talk"],
};
const CHIMES = { listening: [660, 880], sent: [880, 660], card: [784, 784, 1047], error: [220, 196], shown: [1175] };
const ALL = Number.MAX_SAFE_INTEGER;
const NEWEST = 50;
const SIDE_MOST = 24;
const ROW_JOIN = " | ";
const ORDINAL = /^#?\d+[.)]?$/;
const BLANK = /^[\s—–-]*$/;
const HEARD_TAIL = 80;
const COVERED: Words = ["Touch the card", "Close the browser"];
const SETTLED: State[] = ["idle", "waiting", "card", "browser"];
const FEW_CHOICES = 3;
const SEPARATORS = /^[\s—–:,;·|-]+|[\s—–:,;·|-]+$/g;

let state: State = "connecting";
let working = () => false;
const loud: Partial<Record<State, () => number>> = {};
let level = 0;
let metering = false;
function meter(): void {
  const read = loud[state];
  metering = !!read && !still.matches;
  if (!read || !metering) {
    level = 0;
    root.style.removeProperty("--level");
    return;
  }
  level = Math.max(read(), level * 0.82);
  root.style.setProperty("--level", level.toFixed(3));
  requestAnimationFrame(meter);
}
function fit(): void {
  if (!words.clientHeight || root.classList.contains("lend")) return;
  words.classList.remove("tight", "cut");
  const most = Math.round(parseFloat(getComputedStyle(words).fontSize));
  const fits = (px: number) => {
    words.style.setProperty("--fit", String(px / most));
    return words.scrollHeight <= words.clientHeight && words.scrollWidth <= words.clientWidth;
  };
  const largest = () => {
    if (fits(most)) return most;
    let [under, over] = [1, most];
    while (over - under > 1) {
      const middle = (under + over) >> 1;
      if (fits(middle)) under = middle;
      else over = middle;
    }
    return under;
  };
  let size = largest();
  if (size < most && you.textContent) {
    words.classList.add("tight");
    size = largest();
  }
  words.classList.toggle("cut", !fits(size));
}
new ResizeObserver(fit).observe(words);
new MutationObserver(fit).observe(words, { childList: true, characterData: true, subtree: true });

function show(next: State, [text, more = ""]: Words = WORDS[next]): void {
  state = next;
  root.dataset.state = next;
  word.textContent = text;
  hint.textContent = more;
  stop.hidden = next !== "waiting" && !(next === "card" && working());
  room();
  if (!metering) meter();
}

const PACE = { least: 1, most: 5, step: 0.5, usual: 2 };
const KEPT = "sha-voice";
interface Kept {
  mode?: boolean;
  silence?: number;
  language?: string;
}

function kept(): Kept {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Kept;
  } catch {
    return {};
  }
}
const keep = (change: Kept) => localStorage.setItem(KEPT, JSON.stringify({ ...kept(), ...change }));

function showMenu(shows: boolean): void {
  menu.hidden = !shows;
  more.setAttribute("aria-expanded", String(shows));
}

function paceMenu(): () => number {
  const value = menu.querySelector("output") as HTMLOutputElement;
  const less = find<HTMLButtonElement>(".less");
  const longer = find<HTMLButtonElement>(".pace .more");
  const saved = kept().silence;
  let silence = typeof saved === "number" && saved >= PACE.least && saved <= PACE.most ? saved : PACE.usual;
  const draw = () => {
    value.textContent = `${silence} s`;
    less.disabled = silence <= PACE.least;
    longer.disabled = silence >= PACE.most;
  };
  const move = (by: number) => {
    silence = Math.min(PACE.most, Math.max(PACE.least, silence + by));
    keep({ silence });
    draw();
  };
  less.onclick = () => move(-PACE.step);
  longer.onclick = () => move(PACE.step);
  more.onclick = () => showMenu(!!menu.hidden);
  draw();
  return () => silence;
}

const AUTO = "";
const NAMES = new Intl.DisplayNames(["en"], { type: "language" });
const named = (language: string) => NAMES.of(language) ?? language;

function languageMenu(): { offer: (hears: unknown) => void; locked: () => string | undefined } {
  const setting = find(".spoken");
  const pick = find<HTMLSelectElement>(".pick");
  let heard: string[] = [];
  const locked = () => heard.find((language) => language === kept().language);
  pick.onchange = () => keep({ language: pick.value });
  return {
    offer: (hears) => {
      heard = Array.isArray(hears) ? hears.filter((language) => typeof language === "string" && language) : [];
      setting.hidden = !heard.length;
      pick.replaceChildren(...[AUTO, ...heard].map((language) => new Option(language === AUTO ? "Auto" : named(language), language)));
      pick.value = locked() ?? AUTO;
    },
    locked,
  };
}

function pills(block: HTMLElement): HTMLElement {
  for (const choice of block.querySelectorAll(".reply-link")) {
    const pill = el("button", "pill", choice.textContent ?? "") as HTMLButtonElement;
    pill.type = "button";
    pill.dataset.say = pill.textContent ?? "";
    choice.replaceWith(pill);
  }
  return block;
}

function pillGroups(blocks: HTMLElement[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const block of blocks) {
    const found = [...block.querySelectorAll(".pill")];
    const alone = block.matches("p") && found.length && [...block.childNodes].every((node) => (node instanceof Element ? node.matches(".pill, br") : !(node.textContent ?? "").replace(SEPARATORS, "")));
    const group = alone ? (out.at(-1)?.matches(".choices") ? out.pop()! : el("div", "choices")) : block;
    if (alone) group.append(...found);
    if (alone) group.classList.toggle("many", group.childElementCount > FEW_CHOICES);
    out.push(group);
  }
  return out;
}

function sizeChoices(): void {
  const found = [...shown.querySelectorAll<HTMLElement>(".pill")];
  shown.style.removeProperty("--pill");
  if (found.length) shown.style.setProperty("--pill", `${Math.ceil(Math.max(...found.map((pill) => pill.getBoundingClientRect().width)))}px`);
}
new ResizeObserver(sizeChoices).observe(screen);

function room(): void {
  if (state === "listening" || state === "transcribing") return fit();
  const sets = [...shown.querySelectorAll<HTMLElement>(".rows")];
  const lay = (form: "" | "lend" | "full", tight: boolean) => {
    root.classList.toggle("full", form === "full");
    root.classList.toggle("lend", form === "lend");
    if (form === "lend") words.classList.remove("tight", "cut");
    if (form === "lend") words.style.setProperty("--fit", "1");
    for (const set of sets) set.classList.toggle("tight", tight);
    const touched = [cardBox, shown].find((box) => box.clientHeight);
    return (!touched || touched.scrollHeight <= touched.clientHeight) && (form !== "lend" || words.scrollHeight <= words.clientHeight);
  };
  void (lay("", false) || lay("lend", false) || lay("", true) || lay("lend", true) || lay("full", false) || lay("full", true));
  fit();
}
new ResizeObserver(room).observe(root);

function compressChoice(): HTMLElement {
  const group = el("div", "choices");
  group.append(Object.assign(el("button", "pill compress", "Compress"), { type: "button" }));
  return group;
}

function textPart(shown: string): HTMLElement[] {
  let n = 0;
  const blocks = [...Object.assign(document.createElement("template"), { innerHTML: render(shown) }).content.children] as HTMLElement[];
  return pillGroups(blocks.map((block) => rowsOf(block, () => ++n)));
}

function rowsOf(block: HTMLElement, next: () => number): HTMLElement {
  const table = block instanceof HTMLTableElement;
  const items = [...(table ? block.tBodies[0]?.rows ?? [] : block.matches("ul, ol") ? block.children : [])] as HTMLElement[];
  const links = items.map((item) => item.querySelectorAll(".reply-link").length);
  if (links.some((count) => count > 1) || !(table || links.some(Boolean))) return pills(block);
  const cellsOf = (item: HTMLElement) => (item instanceof HTMLTableRowElement ? [...item.cells] : []);
  const numbered = items.length > 0 && items.every((item) => ORDINAL.test((cellsOf(item)[0]?.textContent ?? "").trim()));
  const rows = el("ol", "rows");
  for (const item of items) {
    const choice = item.querySelector(".reply-link");
    const link = choice?.textContent ?? "";
    const written = cellsOf(item).map((cell) => (cell.contains(choice) ? link : (cell.textContent ?? "")).trim());
    if (!table) choice?.remove();
    const rest = table ? cellsOf(item).flatMap((cell, at) => (cell.contains(choice) || BLANK.test(written[at]) ? [] : [written[at]])) : [(item.textContent ?? "").replace(SEPARATORS, "")].filter(Boolean);
    const number = numbered ? (rest.shift() ?? "").replace(/\D/g, "") : "";
    const text = link || (table ? (rest.shift() ?? "") : "");
    const say = link || written.filter(Boolean).join(ROW_JOIN);
    if (!text && !rest.length) continue;
    const side = rest.length > 1 && rest.at(-1)!.length <= SIDE_MOST ? rest.pop()! : "";
    const row = el(say ? "button" : "div", "row") as HTMLButtonElement;
    if (say) row.type = "button";
    if (say) row.dataset.say = say;
    row.append(el("span", "n", number || (say ? String(next()) : "")), el("span", "text", text || (rest.shift() ?? "")), el("span", "desc", rest.join(" · ")), el("span", "side", side));
    rows.appendChild(el("li", "")).append(row);
  }
  return rows;
}

function stayAwake(): void {
  const hold = () => document.visibilityState === "visible" && void navigator.wakeLock?.request("screen").catch(() => null);
  document.addEventListener("visibilitychange", hold);
  hold();
}

async function main(): Promise<void> {
  const store = await Store.open(() => location.reload());
  const tabs = session((useHere) => {
    show("error", ["sha is open in another tab.", "Tap to use it here"]);
    root.onclick = () => {
      root.onclick = null;
      useHere();
    };
  });
  const identity = await store.get<Identity>("identity");
  if (!identity || !(await store.get<RatchetState>("ratchet"))) return show("error", ["This browser isn't paired."]);
  window.addEventListener("pageshow", (e) => e.persisted && location.reload());
  await tabs.lock(store);
  show("connecting");
  const ratchet = await store.get<RatchetState>("ratchet");
  if (!ratchet) return location.reload();
  keep({ mode: true });
  stayAwake();

  const silence = paceMenu();
  const language = languageMenu();
  const speaker = new Speaker();
  loud.speaking = () => speaker.level();
  let ready = false;
  let topic = 0;
  let utterance = "";
  let mic: Promise<Mic> | null = null;
  let spoken = 0;
  const unread: number[] = [];
  let asked = false;
  let askedOver = "";
  let run: RunState | undefined;
  let runAt = 0;
  let full = false;
  const lines = new Map<number, Item>();
  const changes = new Map<number, Item>();
  const messages = new Map<number, { mine: boolean; say: string; shown: string }>();
  const cards = new Map<string, HTMLElement>();
  const draws = new Map<string, () => void>();
  const acked: ((why: string) => void)[] = [];
  let security: Security | null = null;
  let last = 0;
  const answered = new Set<string>();
  let browserUi: BrowserUi | null = null;
  let inBrowser: Closer = [() => false, () => {}];
  let held = "";
  let resumes = false;
  const touched = (): State | "" => (browserUi && held ? "browser" : cards.size ? "card" : "");

  working = () => asked || !!run;
  const resting = (): State => (!link.computer ? "connecting" : touched() || (!ready ? "off" : spoken || working() ? "waiting" : "idle"));
  const rest = () => {
    const next = resting();
    show(next, next === "connecting" && link.connected ? ERRORS.offline : next === "card" && browserUi ? COVERED : undefined);
  };
  const settle = () => (SETTLED.includes(state) || (state === "error" && resting() !== "idle")) && rest();
  const tell = (words: Words, calm: State = "error") => {
    const next = resting();
    if (next === "idle") return show(calm, words);
    rest();
    if (next === "waiting" || next === "card" || next === "browser") hint.textContent = words[0];
  };

  const place: BrowserPlace = (_label, content, onClose, inner) => {
    inBrowser = inner;
    browsing.replaceChildren(content);
    browsing.hidden = false;
    root.classList.add("browses");
    return {
      shut: () => {
        if (browsing.hidden) return;
        browsing.hidden = true;
        browsing.replaceChildren();
        root.classList.remove("browses");
        onClose();
      },
    };
  };
  function browse(handover = ""): void {
    showMenu(false);
    typing.hidden = true;
    resumes = false;
    if (browserUi) return;
    held = handover;
    browserUi = openBrowser(link, place, () => {
      browserUi = null;
      held = "";
      settle();
    }, () => "");
    settle();
  }
  function browsed(msg: Message): void {
    const page = browserState(msg);
    if (!page || !browserUi) return;
    const ended = held && !page.handover && !cards.has(held);
    held = page.handover;
    browserUi.state(page);
    if (ended) browserUi.shut();
    else settle();
  }
  const hush = () => {
    spoken = unread.length = 0;
  };
  const fail = (words: Words) => {
    asked = false;
    speaker.chime(CHIMES.error);
    tell(words);
  };

  function lay(): void {
    const shows = cards.size ? "card" : shown.childElementCount ? "rows" : "";
    screen.dataset.shows = shows;
    root.classList.toggle("alone", !shows);
    sizeChoices();
    room();
  }

  function present(): void {
    const last = Math.max(0, ...[...messages.keys()].filter((seq) => !unread.length || seq < unread[0]));
    const answer = messages.get(last);
    const question = Math.max(0, ...[...messages.keys()].filter((seq) => seq < last && messages.get(seq)!.mine));
    for (const seq of messages.keys()) if (seq < question) messages.delete(seq);
    you.textContent = answer?.mine ? "" : (messages.get(question)?.say ?? "");
    now.classList.toggle("mine", answer?.mine === true);
    if (answer?.mine) now.textContent = answer.say;
    else now.innerHTML = render(answer?.say ?? "");
    shown.replaceChildren(...textPart(answer?.mine ? "" : (answer?.shown ?? "")), ...(full && !run ? [compressChoice()] : []));
    shown.scrollTop = 0;
    lay();
  }

  function does(): void {
    const words = workingWords(run?.waits ?? "", runLines([...lines.values()], [...changes.values()]).doing?.text ?? "");
    const hid = doing.hidden;
    doing.hidden = !run || run.waits === "card";
    if (hid !== doing.hidden) room();
    if (doing.textContent === words) return;
    doing.textContent = words;
    fadeIn(doing);
  }

  const hostOf = (it: Message): CardHost => ({
    security: () => security,
    send: (msg) => link.send(msg),
    async reply(id, decision) {
      if (!(await link.send({ t: "approval_reply", id, decision }))) return NOT_SENT;
      const synced = new Promise<string>((done) => acked.push(done));
      if (!(await link.send({ t: "sync_request", after: last }))) return LOST;
      return (await synced) || (cards.has(id) ? REFUSED : "");
    },
    browse: () => browse(it.kind === "handover" ? String(it.id) : ""),
  });
  const ack = (why: string) => {
    for (const done of acked.splice(0)) done(why);
  };

  function read(seq: number): void {
    const say = messages.get(seq)?.say;
    spoken = say ? seq : 0;
    speaker.wake();
    if (say) void link.send({ t: "speak", seq, language: language.locked() });
    else speaker.chime(CHIMES.shown);
    if (say) rest();
    else readNext();
  }

  function readNext(): void {
    const next = unread.shift();
    spoken = 0;
    if (next === undefined) return rest();
    read(next);
    present();
  }

  function add(it: Message, live: boolean): void {
    if (it.topic !== topic || typeof it.seq !== "number") return;
    if (it.t === "topic") {
      if (it.seq < runAt) return;
      runAt = it.seq;
      const offered = full && !run;
      run = runOf(it.run);
      full = (it.prompt as { full?: unknown } | undefined)?.full === true;
      if (run && run.task !== askedOver) asked = false;
      if (!run) for (const kept of [lines, changes]) kept.clear();
      if (live && offered !== (full && !run)) present();
      if (live) does();
      if (live) settle();
      return;
    }
    if (it.t === "act" || it.t === "act_state") {
      if (!live && runAt && !run) return;
      (it.t === "act" ? lines : changes).set(it.seq, it as Item);
      if (live) does();
      return;
    }
    if (it.t === "approval_state") {
      answered.add(String(it.id));
      cards.get(String(it.id))?.remove();
      const closed = cards.delete(String(it.id));
      draws.delete(String(it.id));
      if (closed && held === String(it.id)) browserUi?.shut();
      if (closed && live) settle();
      if (live && !cards.size && resumes) browse();
      if (live) lay();
      return;
    }
    if (messages.has(it.seq) || cards.has(String(it.id)) || (it.t === "approval" && answered.has(String(it.id)))) return;
    if (it.t === "approval") {
      const { card: node, draw, governed } = approvalCardOf(it as Item, hostOf(it));
      if (governed && !draws.size && !security) void link.send({ t: "security_request" });
      if (governed) draws.set(String(it.id), draw);
      cards.set(String(it.id), node);
      node.dataset.seq = String(it.seq);
      cardBox.insertBefore(node, ([...cardBox.children] as HTMLElement[]).find((other) => Number(other.dataset.seq) > it.seq) ?? null);
      if (live && state !== "listening" && state !== "transcribing") {
        hush();
        speaker.stop();
        speaker.chime(CHIMES.card);
        const covers = !!browserUi && it.kind !== "handover";
        if (covers) browserUi?.shut();
        resumes = covers;
        rest();
      }
    } else if (it.t === "msg" && typeof it.text === "string" && it.text.trim()) {
      const parts = voiceParts(it);
      messages.set(it.seq, { mine: it.role === "me", ...parts });
      if (it.role === "me" && it.voice === true) said.textContent = "";
      if (it.role === "sha") asked = false;
      if (it.role === "me") hush();
      else if (live && state !== "listening" && state !== "transcribing" && !cards.size) {
        if (spoken) unread.push(it.seq);
        else read(it.seq);
      }
    } else return;
    if (live) present();
  }

  function history(msg: Message): void {
    if (msg.topic !== topic || !Array.isArray(msg.items)) return;
    for (const it of msg.items) add(it, false);
    last = Math.max(last, ...msg.items.map((it) => Number(it.seq) || 0));
    const oldest = Math.min(...msg.items.map((it) => it.seq));
    if (!runAt && msg.more === true && oldest > 1) return void link.send({ t: "history_request", topic, before: oldest, limit: NEWEST });
    present();
    does();
    settle();
  }

  function open(n: number): void {
    topic = n;
    void link.send({ t: "history_request", topic: n, before: ALL, limit: NEWEST });
  }

  async function closeMic(): Promise<void> {
    const opened = mic;
    mic = null;
    delete loud.listening;
    await (await opened?.catch(() => null))?.close();
  }

  function quiet(): void {
    const reading = spoken;
    hush();
    speaker.wake();
    speaker.stop();
    if (reading) void link.send({ t: "speak_stop" });
  }

  async function listen(): Promise<void> {
    quiet();
    const id = (utterance = b64e(randomBytes(9)).replace(/[+/=]/g, "x"));
    let n = 0;
    said.textContent = "";
    show("listening");
    const opening = (mic = openMic((pcm) => void (utterance === id && link.send({ t: "audio", id, n: n++, pcm: b64e(pcm) }))));
    const opened = await opening.catch(() => null);
    if (utterance !== id) return;
    if (!opened || !(await link.send({ t: "listen", id, silence: silence(), language: language.locked() }))) {
      drop();
      return fail(opened ? ERRORS.offline : ERRORS.microphone);
    }
    speaker.chime(CHIMES.listening);
    if (mic === opening) loud.listening = opened.level;
    if (!metering) meter();
  }

  async function send(): Promise<void> {
    const id = utterance;
    show("transcribing");
    await closeMic();
    void link.send({ t: "listen_end", id });
  }

  function drop(): void {
    if (utterance) void link.send({ t: "listen_cancel", id: utterance });
    utterance = said.textContent = "";
    void closeMic();
  }

  const post = (text: string, how: { reply: true } | { typed: true }) => ask({ t: "say", cid: b64e(randomBytes(9)).replace(/[+/=]/g, "x"), text, topic, ...how });

  async function ask(request: object): Promise<boolean> {
    for (const row of shown.querySelectorAll("button")) row.disabled = true;
    quiet();
    drop();
    const sent = await link.send(request);
    if (!sent) fail(ERRORS.offline);
    else speaker.chime(CHIMES.sent);
    asked = sent;
    askedOver = run?.task ?? "";
    if (sent) show("waiting");
    return sent;
  }

  function heard(msg: Message): void {
    if (msg.id !== utterance) return;
    if (typeof msg.text === "string" && msg.text) said.textContent = msg.text;
    if (state === "listening" && (browserUi || root.classList.contains("full")) && said.textContent) hint.textContent = said.textContent.slice(-HEARD_TAIL);
    if (msg.final !== true) return;
    utterance = "";
    void closeMic();
    if (typeof msg.seq !== "number") {
      said.textContent = "";
      return fail(ERRORS[String(msg.why)] ?? ERRORS.failed);
    }
    if (messages.has(msg.seq)) said.textContent = "";
    speaker.chime(CHIMES.sent);
    asked = true;
    askedOver = run?.task ?? "";
    rest();
  }

  function speech(msg: Message): void {
    if (msg.seq !== spoken || state === "listening" || state === "transcribing" || state === "card" || state === "browser") return;
    if (typeof msg.pcm === "string" && typeof msg.rate === "number") {
      if (state !== "speaking") show("speaking");
      speaker.play(msg.rate, b64d(msg.pcm));
    }
    if (msg.last !== true) return;
    if (msg.why) speaker.chime(CHIMES.error);
    else if (msg.n === 0) speaker.chime(CHIMES.shown);
    if (msg.why && !unread.length) {
      hush();
      return tell(msg.why === "no_voice" ? [`No voice for ${named(String(msg.lang))}.`, "Tap to talk"] : ERRORS.unread, "idle");
    }
    speaker.ended(() => state === "speaking" && readNext());
    if (state !== "speaking") readNext();
  }

  const link = new Link(store, identity, Ratchet.fromJSON(ratchet), {
    status: () => {
      browserUi?.online(link.computer);
      if (state === "connecting" || !link.computer) rest();
    },
    computer: async (online) => {
      if (!online) return;
      await link.send({ t: "stats_watch", on: true });
      await link.send({ t: "voice_request" });
    },
    message: async (msg) => {
      if (msg.item === true && typeof msg.seq === "number") {
        last = Math.max(last, msg.seq);
        return add(msg, true);
      }
      if (msg.t === "sync") {
        for (const it of Array.isArray(msg.items) ? msg.items : []) add(it, true);
        return ack("");
      }
      if (msg.t === "security") {
        security = { places: places(msg.items), switches: Object.fromEntries(Object.entries(msg).filter((e): e is [string, boolean] => typeof e[1] === "boolean")) };
        for (const draw of draws.values()) draw();
        return lay();
      }
      if (msg.t === "voice") {
        ready = msg.ready === true;
        if ("hears" in msg) language.offer(msg.hears);
        if (typeof msg.topic === "number") open(msg.topic);
        if (state === "connecting" || state === "off" || (state === "idle" && !ready)) rest();
      } else if (msg.t === "history") history(msg);
      else if (msg.t === "browser_state") browsed(msg);
      else if (msg.t === "browser_frame") {
        const image = browserFrame(msg);
        if (image) void browserUi?.frame(image);
      }
      else if (msg.t === "compress_failed" && msg.topic === topic) {
        if (typeof msg.why === "string" && msg.why) fail([msg.why]);
        asked = false;
        settle();
      } else if (msg.t === "heard") heard(msg);
      else if (msg.t === "speech") speech(msg);
      else if (msg.t === "error" && typeof msg.code === "string" && msg.code in ERRORS) {
        utterance = said.textContent = "";
        void closeMic();
        hush();
        asked = false;
        if (msg.code === "audio_off") ready = false;
        if (msg.code === "audio_off") show("off");
        else fail(ERRORS[msg.code]);
      }
    },
    closed: () => {
      ack(LOST);
      utterance = "";
      void closeMic();
      hush();
      asked = false;
      speaker.stop();
    },
    removed: () => show("error", ["This device was removed."]),
    error: (code) => show("error", ERRORS[code]),
  });
  tabs.handOff = () => link.halt();
  find<HTMLAnchorElement>(".close").onclick = (e) => {
    e.preventDefault();
    keep({ mode: false });
    void closeMic()
      .then(() => link.halt())
      .then(() => location.assign("/"));
  };
  stop.onclick = () => {
    if (working()) void link.send({ t: "stop", topic });
    if (!spoken) return;
    quiet();
    rest();
  };
  shown.onclick = (e) => {
    const row = (e.target as Element).closest<HTMLButtonElement>("button[data-say], .compress");
    if (row?.matches(".compress")) void ask({ t: "topic_compress", topic, text: "" });
    else if (row) void post(row.dataset.say ?? "", { reply: true });
  };
  find<HTMLButtonElement>(".type").onclick = () => {
    showMenu(false);
    typing.hidden = false;
    field.focus();
  };
  find<HTMLButtonElement>(".browse").onclick = () => browse();
  find<HTMLButtonElement>(".shut").onclick = () => (typing.hidden = true);
  field.onkeydown = (e) => {
    if (e.key === "Escape") typing.hidden = true;
  };
  field.onfocus = () => {
    if (state !== "listening") return;
    drop();
    rest();
  };
  typing.onsubmit = async (e) => {
    e.preventDefault();
    const text = field.value.trim();
    if (text && topic && (await post(text, { typed: true }))) field.value = "";
  };
  find(".voice").onclick = (e) => {
    if ((e.target as Element).closest("header, .foot > *, a")) return;
    field.blur();
    if (state === "listening") void send();
    else if (state === "off") void link.send({ t: "voice_request" });
    else if (state === "idle" || state === "speaking" || (state === "card" && !working()) || (state === "error" && link.computer && ready)) void listen();
  };
  const closers: Closer[] = [tipCloser, [() => !menu.hidden, () => showMenu(false)], [() => inBrowser[0](), () => inBrowser[1]()], [() => !!browserUi, () => browserUi?.shut()]];
  root.addEventListener(
    "click",
    (e) => {
      if (menu.hidden || (e.target as Element).closest(".menu, header .more")) return;
      e.stopPropagation();
      e.preventDefault();
      showMenu(false);
    },
    true,
  );
  document.addEventListener("keydown", (e) => {
    const open = e.key === "Escape" && !e.defaultPrevented && !e.isComposing && closers.find(([isOpen]) => isOpen());
    if (!open) return;
    e.preventDefault();
    open[1]();
  });
  holdHistory(closers);
  link.start();
}

void main();
