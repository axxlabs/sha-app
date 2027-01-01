// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import { Ratchet, type RatchetState, b64d, b64e, randomBytes } from "../crypto";
import { type Identity, Link, type Message } from "../link";
import { render } from "../markdown";
import { session } from "../session";
import { Store } from "../store";
import { type Mic, openMic } from "./mic";
import { Speaker } from "./speaker";

type State = "connecting" | "off" | "idle" | "listening" | "transcribing" | "waiting" | "speaking" | "card" | "error";
type Shows = "earlier" | "rows" | "card" | "topics";
type Words = [word: string, hint?: string];

const root = document.getElementById("voice") as HTMLElement;
const find = <T extends HTMLElement>(selector: string) => root.querySelector(selector) as T;
const el = (tag: string, cls: string, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const word = find(".state b");
const hint = find(".hint");
const you = find(".you");
const now = find(".now");
const said = find(".said");
const screen = find(".screen");
const what = find(".what");
const turn = find<HTMLButtonElement>(".turn");
const shown = find(".shown");
const cardBox = find(".cards");
const earlier = find(".earlier");
const past = find(".past");
const title = find<HTMLButtonElement>(".title");
const name = find(".name");
const topicList = find(".topics");
const menu = find(".menu");
const stop = find<HTMLButtonElement>(".stop");
const still = matchMedia("(prefers-reduced-motion: reduce)");

const WORDS: Record<State, Words> = {
  connecting: ["Connecting…"],
  off: ["The Audio Model is off.", "Turn it on in Settings."],
  idle: ["Tap to talk"],
  listening: ["Listening", "Tap to send"],
  transcribing: ["Sending"],
  waiting: ["Working", "Tap to talk"],
  speaking: ["Speaking", "Tap to interrupt"],
  card: ["Touch the card"],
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
  offline: ["Computer offline."],
};
const CHIMES = { listening: [660, 880], sent: [880, 660], card: [784, 784, 1047], error: [220, 196] };
const ALL = Number.MAX_SAFE_INTEGER;
const PAGE = 50;
const NEAR = 400;
const SEPARATORS = /^[\s—–:,;·|-]+|[\s—–:,;·|-]+$/g;

let state: State = "connecting";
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
function show(next: State, [text, more = ""]: Words = WORDS[next]): void {
  state = next;
  root.dataset.state = next;
  word.textContent = text;
  hint.textContent = more;
  stop.hidden = next !== "waiting" && next !== "card";
  if (!metering) meter();
}

const PACE = { least: 1, most: 5, step: 0.5, usual: 2 };
const KEPT = "sha-voice";
interface Kept {
  mode?: boolean;
  silence?: number;
}

function kept(): Kept {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Kept;
  } catch {
    return {};
  }
}
const keep = (change: Kept) => localStorage.setItem(KEPT, JSON.stringify({ ...kept(), ...change }));

function paceMenu(): () => number {
  const open = find<HTMLButtonElement>("header .more");
  const value = menu.querySelector("output") as HTMLOutputElement;
  const less = find<HTMLButtonElement>(".less");
  const more = find<HTMLButtonElement>(".pace .more");
  const saved = kept().silence;
  let silence = typeof saved === "number" && saved >= PACE.least && saved <= PACE.most ? saved : PACE.usual;
  const draw = () => {
    value.textContent = `${silence} s`;
    less.disabled = silence <= PACE.least;
    more.disabled = silence >= PACE.most;
  };
  const move = (by: number) => {
    silence = Math.min(PACE.most, Math.max(PACE.least, silence + by));
    keep({ silence });
    draw();
  };
  less.onclick = () => move(-PACE.step);
  more.onclick = () => move(PACE.step);
  open.onclick = () => {
    menu.hidden = !menu.hidden;
    open.setAttribute("aria-expanded", String(!menu.hidden));
  };
  draw();
  return () => silence;
}

function when(seconds: number): string {
  const then = new Date(seconds * 1000);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(then).setHours(0, 0, 0, 0)) / 86400000);
  if (!seconds) return "";
  if (days <= 0) return then.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  return then.toLocaleDateString([], days < 7 ? { weekday: "short" } : { day: "numeric", month: "short" });
}

function partsOf(text: string): { spoken: DocumentFragment; blocks: HTMLElement[] } {
  const spoken = Object.assign(document.createElement("template"), { innerHTML: render(text) }).content;
  const blocks = ([...spoken.children] as HTMLElement[]).filter((block) => block.matches("ul, ol, table"));
  for (const block of blocks) block.remove();
  return { spoken, blocks };
}

function rowsOf(blocks: HTMLElement[]): HTMLElement[] {
  let n = 0;
  return blocks.map((block) => {
    const items = [...(block instanceof HTMLTableElement ? block.tBodies[0]?.rows ?? [] : block.children)] as HTMLElement[];
    if (!items.some((item) => item.querySelector(".reply-link"))) return block;
    const rows = el("ol", "rows");
    for (const item of items) {
      const choice = item.querySelector(".reply-link");
      const others = item instanceof HTMLTableRowElement ? [...item.cells].filter((cell) => !cell.contains(choice)).map((cell) => cell.textContent ?? "") : [];
      const side = others.pop() ?? "";
      if (!(item instanceof HTMLTableRowElement)) {
        choice?.remove();
        others.push((item.textContent ?? "").replace(SEPARATORS, ""));
      }
      const row = el(choice ? "button" : "div", "row") as HTMLButtonElement;
      if (choice) row.type = "button";
      if (choice) row.dataset.say = choice.textContent ?? "";
      const text = el("span", "text", choice?.textContent ?? others.shift() ?? "");
      text.append(el("small", "", others.filter(Boolean).join(" · ")));
      row.append(el("span", "n", choice ? String(++n) : ""), text, el("span", "side", side));
      rows.appendChild(el("li", "")).append(row);
    }
    return rows;
  });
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
  const ratchet = await store.get<RatchetState>("ratchet");
  if (!ratchet) return location.reload();
  keep({ mode: true });
  stayAwake();

  const silence = paceMenu();
  const speaker = new Speaker();
  loud.speaking = () => speaker.level();
  let ready = false;
  let topic = 0;
  let voiceTopic = 0;
  let topics: { topic: number; title: string; last: number }[] = [];
  let oldest = ALL;
  let older = false;
  let asked = false;
  let utterance = "";
  let mic: Promise<Mic> | null = null;
  let spoken = 0;
  let lookingBack = false;
  let listing = false;
  const messages = new Map<number, { mine: boolean; text: string }>();
  const cards = new Map<string, HTMLElement>();
  const answered = new Set<string>();

  const rest = () => {
    if (!link.computer) return show("connecting", link.connected ? ERRORS.offline : WORDS.connecting);
    show(cards.size ? "card" : ready ? "idle" : "off");
  };
  const fail = (words: Words) => {
    speaker.chime(CHIMES.error);
    show("error", words);
  };
  const toEnd = () => (earlier.scrollTop = earlier.scrollHeight);
  const away = () => earlier.scrollHeight - earlier.scrollTop - earlier.clientHeight > earlier.clientHeight / 2;

  function lay(): void {
    const shows: Shows = listing ? "topics" : lookingBack ? "earlier" : cards.size ? "card" : shown.childElementCount ? "rows" : "earlier";
    const back = shows === "earlier" && (lookingBack || away());
    screen.dataset.shows = shows;
    root.classList.toggle("alone", shows === "earlier" && !past.querySelector(":scope > :not(.present)"));
    what.textContent = { topics: "Topics", earlier: "Earlier", card: "", rows: shown.querySelector("button") ? "Tap one" : "" }[shows];
    turn.textContent = back ? "Back to now ↓" : shows === "rows" || shows === "card" ? "Earlier ↑" : "";
    turn.hidden = !turn.textContent;
    title.setAttribute("aria-expanded", String(listing));
    if (shows === "earlier" && !back) toEnd();
    if (shows === "earlier") older_();
  }

  function present(): void {
    const last = Math.max(0, ...messages.keys());
    const answer = messages.get(last);
    const question = Math.max(0, ...[...messages.keys()].filter((seq) => seq < last && messages.get(seq)!.mine));
    const { spoken, blocks } = partsOf(answer && !answer.mine ? answer.text : "");
    for (const node of past.querySelectorAll(".present")) node.classList.remove("present");
    for (const seq of answer?.mine ? [last] : [last, question]) past.querySelector(`[data-seq="${seq}"]`)?.classList.add("present");
    you.textContent = answer?.mine ? "" : (messages.get(question)?.text ?? "");
    now.classList.toggle("mine", answer?.mine === true);
    const length = (answer?.mine ? answer.text : (spoken.textContent ?? "")).length;
    now.classList.toggle("long", length > 140);
    now.classList.toggle("longer", length > 320);
    if (answer?.mine) now.textContent = answer.text;
    else now.replaceChildren(spoken);
    shown.replaceChildren(...rowsOf(blocks));
    lay();
  }

  function card(it: Message): HTMLElement {
    const box = el("section", "card");
    const fields = el("dl", "");
    for (const f of Array.isArray(it.fields) ? it.fields : []) fields.append(el("dt", "", String(f?.label ?? "")), el("dd", "", String(f?.value ?? "")));
    const answers = el("div", "answers");
    const choices: string[] = Array.isArray(it.choices) ? it.choices : ["approve", "decline"];
    (Array.isArray(it.buttons) ? it.buttons : ["Approve", "Decline"]).forEach((text: unknown, i: number) => {
      const answer = el("button", i ? "" : "first", String(text)) as HTMLButtonElement;
      answer.type = "button";
      answer.onclick = () => {
        for (const b of answers.querySelectorAll("button")) b.disabled = true;
        void link.send({ t: "approval_reply", id: it.id, decision: choices[i] });
      };
      answers.append(answer);
    });
    box.append(el("h2", "", String(it.title ?? "")), ...(it.why ? [el("p", "why", String(it.why))] : []), fields, answers);
    return box;
  }

  function place(box: HTMLElement, seq: number, node: HTMLElement): void {
    node.dataset.seq = String(seq);
    box.insertBefore(node, ([...box.children] as HTMLElement[]).find((other) => Number(other.dataset.seq) > seq) ?? null);
  }

  function add(it: Message, live: boolean): void {
    if (it.topic !== topic || typeof it.seq !== "number") return;
    if (it.t === "approval_state") {
      answered.add(String(it.id));
      cards.get(String(it.id))?.remove();
      if (cards.delete(String(it.id)) && live && state === "card") show("waiting");
      if (live) lay();
      return;
    }
    if (messages.has(it.seq) || cards.has(String(it.id)) || (it.t === "approval" && answered.has(String(it.id)))) return;
    if (it.t === "approval") {
      const node = card(it);
      cards.set(String(it.id), node);
      place(cardBox, it.seq, node);
      if (live && state !== "listening" && state !== "transcribing") {
        speaker.stop();
        speaker.chime(CHIMES.card);
        show("card");
      }
    } else if (it.t === "msg" && typeof it.text === "string" && it.text.trim()) {
      const node = el("div", it.role === "me" ? "me" : "sha");
      if (it.role === "me") node.textContent = it.text;
      else node.innerHTML = render(it.text);
      messages.set(it.seq, { mine: it.role === "me", text: it.text });
      place(past, it.seq, node);
      if (it.role === "me" && it.voice === true) said.textContent = "";
      if (live && it.role === "sha" && state !== "listening" && state !== "transcribing" && !cards.size) {
        spoken = it.seq;
        void link.send({ t: "speak", seq: it.seq });
        rest();
      }
    } else return;
    if (!live) return;
    lookingBack = false;
    present();
  }

  function history(msg: Message): void {
    if (msg.topic !== topic || !Array.isArray(msg.items)) return;
    const first = oldest === ALL;
    const height = earlier.scrollHeight;
    for (const it of msg.items) {
      add(it, false);
      if (typeof it.seq === "number") oldest = Math.min(oldest, it.seq);
    }
    older = msg.more === true;
    asked = false;
    present();
    if (first) toEnd();
    else earlier.scrollTop += earlier.scrollHeight - height;
    if (first && state === "idle" && cards.size) rest();
  }

  function older_(): void {
    if (!older || asked || earlier.scrollTop > NEAR) return;
    asked = true;
    void link.send({ t: "history_request", topic, before: oldest, limit: PAGE });
  }

  function open(n: number): void {
    topic = n;
    oldest = ALL;
    older = asked = lookingBack = false;
    messages.clear();
    cards.clear();
    answered.clear();
    past.replaceChildren();
    cardBox.replaceChildren();
    said.textContent = "";
    name.textContent = topics.find((t) => t.topic === n)?.title || "Voice";
    if (n === voiceTopic) name.append(el("small", "", " (alpha)"));
    present();
    void link.send({ t: "history_request", topic: n, before: ALL, limit: PAGE });
  }

  function listTopics(): void {
    topicList.replaceChildren(
      ...[...topics]
        .sort((a, b) => b.last - a.last)
        .map((t) => {
          const row = el("button", t.topic === topic ? "here" : "") as HTMLButtonElement;
          row.type = "button";
          row.setAttribute("role", "option");
          row.setAttribute("aria-selected", String(t.topic === topic));
          row.append(el("i", ""), el("span", "", t.title || "No title"), el("time", "", when(t.last)));
          row.onclick = () => {
            listing = false;
            if (t.topic !== topic) open(t.topic);
            else lay();
          };
          return row;
        }),
    );
  }

  async function closeMic(): Promise<void> {
    const opened = mic;
    mic = null;
    delete loud.listening;
    await (await opened?.catch(() => null))?.close();
  }

  function quiet(): void {
    speaker.wake();
    speaker.stop();
    if (state === "speaking") void link.send({ t: "speak_stop" });
  }

  async function listen(): Promise<void> {
    quiet();
    const id = (utterance = b64e(randomBytes(9)).replace(/[+/=]/g, "x"));
    let n = 0;
    said.textContent = "";
    lookingBack = false;
    show("listening");
    lay();
    if (!(await link.send({ t: "listen", id, silence: silence(), topic }))) return fail(ERRORS.offline);
    speaker.chime(CHIMES.listening);
    const opening = (mic = openMic((pcm) => void (utterance === id && link.send({ t: "audio", id, n: n++, pcm: b64e(pcm) }))));
    try {
      const opened = await opening;
      if (mic === opening) loud.listening = opened.level;
      if (!metering) meter();
    } catch {
      mic = null;
      utterance = "";
      void link.send({ t: "listen_cancel", id });
      fail(ERRORS.microphone);
    }
  }

  async function send(): Promise<void> {
    const id = utterance;
    show("transcribing");
    await closeMic();
    void link.send({ t: "listen_end", id });
  }

  async function pick(text: string): Promise<void> {
    for (const row of shown.querySelectorAll("button")) row.disabled = true;
    quiet();
    if (utterance) void link.send({ t: "listen_cancel", id: utterance });
    utterance = said.textContent = "";
    void closeMic();
    if (!(await link.send({ t: "say", cid: b64e(randomBytes(9)).replace(/[+/=]/g, "x"), text, topic, reply: true }))) return fail(ERRORS.offline);
    speaker.chime(CHIMES.sent);
    show("waiting");
  }

  function heard(msg: Message): void {
    if (msg.id !== utterance) return;
    if (typeof msg.text === "string" && msg.text) said.textContent = msg.text;
    if (msg.final !== true) return;
    utterance = "";
    void closeMic();
    if (typeof msg.seq !== "number") {
      said.textContent = "";
      return fail(ERRORS[String(msg.why)] ?? ERRORS.failed);
    }
    if (messages.has(msg.seq)) said.textContent = "";
    speaker.chime(CHIMES.sent);
    show(cards.size ? "card" : "waiting");
  }

  function speech(msg: Message): void {
    if (msg.seq !== spoken || state === "listening" || state === "transcribing" || state === "card") return;
    if (typeof msg.pcm === "string" && typeof msg.rate === "number") {
      if (state !== "speaking") show("speaking");
      speaker.play(msg.rate, b64d(msg.pcm));
    }
    if (msg.last !== true) return;
    if (msg.why === "no_voice") speaker.chime(CHIMES.error);
    if (msg.why === "no_voice") return show("idle", [`No voice for ${new Intl.DisplayNames(["en"], { type: "language" }).of(String(msg.lang)) ?? msg.lang}.`, "Tap to talk"]);
    speaker.ended(() => state === "speaking" && rest());
    if (state !== "speaking") rest();
  }

  const link = new Link(store, identity, Ratchet.fromJSON(ratchet), {
    status: () => (state === "connecting" || !link.computer) && rest(),
    computer: async (online) => {
      if (!online) return;
      await link.send({ t: "stats_watch", on: true });
      await link.send({ t: "voice_request" });
    },
    message: async (msg) => {
      if (msg.item === true && typeof msg.seq === "number") return add(msg, true);
      if (msg.t === "voice") {
        ready = msg.ready === true;
        if (Array.isArray(msg.topics)) topics = msg.topics.filter((t: { topic?: unknown }) => typeof t?.topic === "number");
        if (typeof msg.topic === "number") voiceTopic = msg.topic;
        if (!topic && voiceTopic) open(voiceTopic);
        if (listing) listTopics();
        if (state === "connecting" || state === "off" || (state === "idle" && !ready)) rest();
      } else if (msg.t === "history") history(msg);
      else if (msg.t === "heard") heard(msg);
      else if (msg.t === "speech") speech(msg);
      else if (msg.t === "error" && typeof msg.code === "string" && msg.code in ERRORS) {
        utterance = said.textContent = "";
        void closeMic();
        if (msg.code === "audio_off") ready = false;
        if (msg.code === "audio_off") show("off");
        else fail(ERRORS[msg.code]);
      }
    },
    closed: () => {
      utterance = "";
      void closeMic();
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
  title.onclick = () => {
    listing = !listing;
    if (listing) {
      void link.send({ t: "voice_request" });
      listTopics();
    }
    lay();
  };
  stop.onclick = () => void link.send({ t: "stop", topic });
  turn.onclick = () => {
    lookingBack = screen.dataset.shows !== "earlier";
    lay();
    toEnd();
  };
  earlier.onscroll = () => {
    older_();
    if (turn.hidden === away()) lay();
  };
  shown.onclick = (e) => {
    const row = (e.target as Element).closest<HTMLButtonElement>("button[data-say]");
    if (row) void pick(row.dataset.say ?? "");
  };
  find(".voice").onclick = (e) => {
    if ((e.target as Element).closest("header, .menu, .stop")) return;
    menu.hidden = true;
    listing = false;
    lay();
    if (state === "listening") void send();
    else if (state === "idle" || state === "waiting" || state === "speaking" || state === "card" || (state === "error" && link.computer && ready)) void listen();
  };
  link.start();
}

void main();
