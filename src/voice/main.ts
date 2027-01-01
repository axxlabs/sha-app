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

const root = document.getElementById("voice") as HTMLElement;
const find = <T extends HTMLElement>(selector: string) => root.querySelector(selector) as T;
const el = (tag: string, cls: string, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const line = find(".state");
const said = find(".said");
const past = find(".past");
const talk = find(".talk");
const title = find<HTMLButtonElement>(".title");
const topicList = find(".topics");
const stop = find<HTMLButtonElement>(".stop");

const HINTS: Record<State, string> = {
  connecting: "Connecting…",
  off: "The Audio Model is off. Turn it on in Settings.",
  idle: "Tap to talk",
  listening: "Listening… Tap to send",
  transcribing: "",
  waiting: "Working… Tap to talk",
  speaking: "Tap to interrupt",
  card: "Answer the card",
  error: "",
};
const ERRORS: Record<string, string> = {
  pin: "The gateway's key changed. Open sha to see why.",
  other_tab: "sha is open in another tab.",
  audio_off: HINTS.off,
  audio_busy: "sha is listening on another device.",
  bad_audio: "The sound didn't arrive whole. Tap to talk again.",
  empty: "Nothing heard. Tap to talk",
  failed: "That didn't work. Tap to talk again.",
  microphone: "The microphone is blocked for this page.",
  offline: "Computer offline.",
};
const CHIMES = { listening: [660, 880], sent: [880, 660], card: [784, 784, 1047], error: [220, 196] };
const ALL = Number.MAX_SAFE_INTEGER;
const PAGE = 50;

let state: State = "connecting";
function show(next: State, text = HINTS[next]): void {
  state = next;
  root.dataset.state = next;
  line.textContent = text;
  stop.hidden = next !== "waiting" && next !== "card";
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
  const open = find<HTMLButtonElement>(".pace");
  const menu = find(".pace-menu");
  const value = menu.querySelector("output") as HTMLOutputElement;
  const less = find<HTMLButtonElement>(".less");
  const more = find<HTMLButtonElement>(".more");
  const saved = kept().silence;
  let silence = typeof saved === "number" && saved >= PACE.least && saved <= PACE.most ? saved : PACE.usual;
  const draw = () => {
    open.textContent = value.textContent = `${silence} s`;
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

function stayAwake(): void {
  const hold = () => document.visibilityState === "visible" && void navigator.wakeLock?.request("screen").catch(() => null);
  document.addEventListener("visibilitychange", hold);
  hold();
}

async function main(): Promise<void> {
  const store = await Store.open(() => location.reload());
  const tabs = session((useHere) => {
    show("error", "sha is open in another tab. Tap to use it here.");
    root.onclick = () => {
      root.onclick = null;
      useHere();
    };
  });
  const identity = await store.get<Identity>("identity");
  if (!identity || !(await store.get<RatchetState>("ratchet"))) return show("error", "This browser isn't paired.");
  window.addEventListener("pageshow", (e) => e.persisted && location.reload());
  await tabs.lock(store);
  const ratchet = await store.get<RatchetState>("ratchet");
  if (!ratchet) return location.reload();
  keep({ mode: true });
  stayAwake();

  const silence = paceMenu();
  const speaker = new Speaker();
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
  const drawn = new Map<number, HTMLElement>();
  const cards = new Map<string, HTMLElement>();
  const answered = new Set<string>();

  const rest = () => {
    if (!link.computer) return show("connecting", link.connected ? ERRORS.offline : HINTS.connecting);
    show(cards.size ? "card" : ready ? "idle" : "off");
  };
  const fail = (text: string) => {
    speaker.chime(CHIMES.error);
    show("error", text);
  };
  const toEnd = () => (talk.scrollTop = talk.scrollHeight);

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

  function place(seq: number, node: HTMLElement): void {
    drawn.set(seq, node);
    const after = [...drawn.keys()].filter((s) => s > seq).sort((a, b) => a - b)[0];
    past.insertBefore(node, after === undefined ? null : drawn.get(after)!);
  }

  function add(it: Message, live: boolean): void {
    if (it.topic !== topic || typeof it.seq !== "number") return;
    if (it.t === "approval_state") {
      answered.add(String(it.id));
      cards.get(String(it.id))?.remove();
      if (cards.delete(String(it.id)) && live && state === "card") show("waiting");
      return;
    }
    if (drawn.has(it.seq) || (it.t === "approval" && answered.has(String(it.id)))) return;
    if (it.t === "approval") {
      const node = card(it);
      cards.set(String(it.id), node);
      place(it.seq, node);
      if (live && state !== "listening" && state !== "transcribing") {
        speaker.stop();
        speaker.chime(CHIMES.card);
        show("card");
      }
    } else if (it.t === "msg" && typeof it.text === "string" && it.text.trim()) {
      const node = el("div", it.role === "me" ? "me" : "sha");
      if (it.role === "me") node.textContent = it.text;
      else node.innerHTML = render(it.text);
      place(it.seq, node);
      if (it.role === "me" && it.voice === true) said.textContent = "";
      if (live && it.role === "sha" && state !== "listening" && state !== "transcribing" && !cards.size) {
        spoken = it.seq;
        void link.send({ t: "speak", seq: it.seq });
        rest();
      }
    } else return;
    if (live) toEnd();
  }

  function history(msg: Message): void {
    if (msg.topic !== topic || !Array.isArray(msg.items)) return;
    const first = oldest === ALL;
    const height = talk.scrollHeight;
    for (const it of msg.items) {
      add(it, false);
      if (typeof it.seq === "number") oldest = Math.min(oldest, it.seq);
    }
    older = msg.more === true;
    asked = false;
    if (first) toEnd();
    else talk.scrollTop += talk.scrollHeight - height;
    if (first && state === "idle" && cards.size) rest();
  }

  function older_(): void {
    if (!older || asked || talk.scrollTop > 400) return;
    asked = true;
    void link.send({ t: "history_request", topic, before: oldest, limit: PAGE });
  }

  function open(n: number): void {
    topic = n;
    oldest = ALL;
    older = asked = false;
    drawn.clear();
    cards.clear();
    answered.clear();
    past.replaceChildren();
    said.textContent = "";
    title.textContent = topics.find((t) => t.topic === n)?.title || "Voice";
    if (n === voiceTopic) title.append(el("small", "", " (alpha)"));
    void link.send({ t: "history_request", topic: n, before: ALL, limit: PAGE });
  }

  function listTopics(): void {
    topicList.replaceChildren(
      ...[...topics]
        .sort((a, b) => b.last - a.last)
        .map((t) => {
          const row = el("button", t.topic === topic ? "here" : "", t.title || "No title") as HTMLButtonElement;
          row.type = "button";
          row.setAttribute("role", "option");
          row.onclick = () => {
            topicList.hidden = true;
            if (t.topic !== topic) open(t.topic);
          };
          return row;
        }),
    );
  }

  async function closeMic(): Promise<void> {
    const opened = mic;
    mic = null;
    await (await opened?.catch(() => null))?.close();
  }

  async function listen(): Promise<void> {
    speaker.wake();
    speaker.stop();
    if (state === "speaking") void link.send({ t: "speak_stop" });
    const id = (utterance = b64e(randomBytes(9)).replace(/[+/=]/g, "x"));
    let n = 0;
    said.textContent = "";
    show("listening");
    toEnd();
    if (!(await link.send({ t: "listen", id, silence: silence(), topic }))) return fail(ERRORS.offline);
    speaker.chime(CHIMES.listening);
    mic = openMic((pcm) => void (utterance === id && link.send({ t: "audio", id, n: n++, pcm: b64e(pcm) })));
    try {
      await mic;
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

  function heard(msg: Message): void {
    if (msg.id !== utterance) return;
    if (typeof msg.text === "string" && msg.text) said.textContent = msg.text;
    toEnd();
    if (msg.final !== true) return;
    utterance = "";
    void closeMic();
    if (typeof msg.seq !== "number") return fail(ERRORS[String(msg.why)] ?? ERRORS.failed);
    said.textContent = "";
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
    if (msg.why === "no_voice") return show("idle", `No voice for ${new Intl.DisplayNames(["en"], { type: "language" }).of(String(msg.lang)) ?? msg.lang}. Tap to talk`);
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
        if (state === "connecting" || state === "off" || (state === "idle" && !ready)) rest();
      } else if (msg.t === "history") history(msg);
      else if (msg.t === "heard") heard(msg);
      else if (msg.t === "speech") speech(msg);
      else if (msg.t === "error" && typeof msg.code === "string" && msg.code in ERRORS) {
        utterance = "";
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
    removed: () => show("error", "This device was removed."),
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
    if (topicList.hidden) {
      void link.send({ t: "voice_request" });
      listTopics();
    }
    topicList.hidden = !topicList.hidden;
    title.setAttribute("aria-expanded", String(!topicList.hidden));
  };
  stop.onclick = () => void link.send({ t: "stop", topic });
  talk.onscroll = older_;
  root.onclick = (e) => {
    if ((e.target as Element).closest("header, footer button, .pace-menu, .topics, .card")) return;
    find(".pace-menu").hidden = topicList.hidden = true;
    if (state === "listening") void send();
    else if (state === "idle" || state === "waiting" || state === "speaking" || state === "card" || (state === "error" && link.computer && ready)) void listen();
  };
  link.start();
}

void main();
