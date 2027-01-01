// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import { Ratchet, type RatchetState, b64d, b64e, randomBytes } from "../crypto";
import { type Identity, Link, type Message } from "../link";
import { session } from "../session";
import { Store } from "../store";
import { type Mic, openMic } from "./mic";
import { Speaker } from "./speaker";

type State = "connecting" | "off" | "idle" | "listening" | "transcribing" | "waiting" | "speaking" | "error";

const root = document.getElementById("voice") as HTMLElement;
const find = <T extends HTMLElement>(selector: string) => root.querySelector(selector) as T;
const line = find(".state");
const said = find(".said");
const answer = find(".answer");

const HINTS: Record<State, string> = {
  connecting: "Connecting…",
  off: "The Audio Model is off. Turn it on in Settings.",
  idle: "Tap to talk",
  listening: "Listening… Tap to send",
  transcribing: "",
  waiting: "Working… Tap to talk",
  speaking: "Tap to interrupt",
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

let state: State = "connecting";
function show(next: State, text = HINTS[next]): void {
  state = next;
  root.dataset.state = next;
  line.textContent = text;
}

const PACE = { least: 1, most: 5, step: 0.5, usual: 2 };
const KEPT = "sha-voice";

function keptPace(): number {
  try {
    const silence = (JSON.parse(localStorage.getItem(KEPT) ?? "{}") as { silence?: unknown }).silence;
    return typeof silence === "number" && silence >= PACE.least && silence <= PACE.most ? silence : PACE.usual;
  } catch {
    return PACE.usual;
  }
}

function paceMenu(): () => number {
  const open = find<HTMLButtonElement>(".pace");
  const menu = find(".pace-menu");
  const value = menu.querySelector("output") as HTMLOutputElement;
  const less = find<HTMLButtonElement>(".less");
  const more = find<HTMLButtonElement>(".more");
  let silence = keptPace();
  const draw = () => {
    open.textContent = value.textContent = `${silence} s`;
    less.disabled = silence <= PACE.least;
    more.disabled = silence >= PACE.most;
  };
  const move = (by: number) => {
    silence = Math.min(PACE.most, Math.max(PACE.least, silence + by));
    localStorage.setItem(KEPT, JSON.stringify({ silence }));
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
  const kept = await store.get<RatchetState>("ratchet");
  if (!kept) return location.reload();

  const silence = paceMenu();
  const speaker = new Speaker();
  let ready = false;
  let topic: number | undefined;
  let utterance = "";
  let mic: Promise<Mic> | null = null;
  let spoken = 0;

  const rest = () => show(link.computer ? (ready ? "idle" : "off") : "connecting", link.computer ? undefined : link.connected ? ERRORS.offline : HINTS.connecting);

  async function closeMic(): Promise<void> {
    const open = mic;
    mic = null;
    await (await open?.catch(() => null))?.close();
  }

  async function listen(): Promise<void> {
    speaker.wake();
    speaker.stop();
    if (state === "speaking") void link.send({ t: "speak_stop" });
    const id = (utterance = b64e(randomBytes(9)).replace(/[+/=]/g, "x"));
    let n = 0;
    said.textContent = "";
    show("listening");
    if (!(await link.send({ t: "listen", id, silence: silence(), ...(topic ? { topic } : {}) }))) return show("error", ERRORS.offline);
    mic = openMic((pcm) => void (utterance === id && link.send({ t: "audio", id, n: n++, pcm: b64e(pcm) })));
    try {
      await mic;
    } catch {
      mic = null;
      utterance = "";
      void link.send({ t: "listen_cancel", id });
      show("error", ERRORS.microphone);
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
    if (msg.final !== true) return;
    utterance = "";
    void closeMic();
    if (typeof msg.seq !== "number") return show("error", ERRORS[String(msg.why)] ?? ERRORS.failed);
    if (typeof msg.topic === "number") topic = msg.topic;
    answer.textContent = "";
    show("waiting");
  }

  function speech(msg: Message): void {
    if (msg.seq !== spoken || state === "listening" || state === "transcribing") return;
    if (typeof msg.pcm === "string" && typeof msg.rate === "number") {
      if (state !== "speaking") show("speaking");
      speaker.play(msg.rate, b64d(msg.pcm));
    }
    if (msg.last !== true) return;
    if (msg.why === "no_voice") return show("idle", `No voice for ${new Intl.DisplayNames(["en"], { type: "language" }).of(String(msg.lang)) ?? msg.lang}. Tap to talk`);
    speaker.ended(() => state === "speaking" && rest());
    if (state !== "speaking") rest();
  }

  function item(msg: Message): void {
    if (msg.t !== "msg" || msg.role !== "sha" || msg.topic !== topic || typeof msg.text !== "string" || !msg.text.trim()) return;
    if (state === "listening" || state === "transcribing") return;
    answer.textContent = msg.text;
    spoken = msg.seq;
    rest();
    void link.send({ t: "speak", seq: msg.seq });
  }

  const link = new Link(store, identity, Ratchet.fromJSON(kept), {
    status: () => (state === "connecting" || !link.computer) && rest(),
    computer: async (online) => {
      if (!online) return;
      await link.send({ t: "stats_watch", on: true });
      await link.send({ t: "model_request" });
    },
    message: async (msg) => {
      if (msg.item === true && typeof msg.seq === "number") return item(msg);
      if (msg.t === "model") {
        const audio = (Array.isArray(msg.extra) ? msg.extra : []).find((e: { id?: unknown }) => e?.id === "audio");
        ready = audio?.state === "ready";
        if (state === "connecting" || state === "off" || (state === "idle" && !ready)) rest();
      } else if (msg.t === "heard") heard(msg);
      else if (msg.t === "speech") speech(msg);
      else if (msg.t === "error" && typeof msg.code === "string" && msg.code in ERRORS) {
        utterance = "";
        void closeMic();
        if (msg.code === "audio_off") ready = false;
        show(msg.code === "audio_off" ? "off" : "error", ERRORS[msg.code]);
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
    e.stopPropagation();
    void closeMic()
      .then(() => link.halt())
      .then(() => location.assign("/"));
  };
  root.onclick = (e) => {
    if ((e.target as Element).closest("header, .pace-menu")) return;
    find(".pace-menu").hidden = true;
    if (state === "listening") void send();
    else if (state === "idle" || state === "waiting" || state === "speaking" || (state === "error" && link.computer && ready)) void listen();
  };
  link.start();
}

void main();
