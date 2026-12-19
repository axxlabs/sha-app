// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
//
// The device side of the protocol (SPEC §6.3–§6.6): QR pairing, the authenticated connection to the gateway,
// the end-to-end ratchet with the computer, the outbox and sync. The gateway only ever sees ciphertext.

import * as c from "./crypto";
import { type Snapshot, type StepPoint, stepHistory, type TopicMeta } from "./fold";
import type { Item, Photo, Store } from "./store";
import { type Place, type Switches, places } from "./security";
import { type Mismatch, type VersionState, sendsInMode, servingState, wrongVersion } from "./version";
import type { Agent, Part, Texts } from "./prompt";
import type { Entry } from "./memory";

// SPEC §10.2: a release build is "release N"; anything built from main is "hot-staging", both with the commit.
declare const __RELEASE__: string;
export const APP_RELEASE: number | null = typeof __RELEASE__ === "string" && /^\d+$/.test(__RELEASE__) ? Number(__RELEASE__) : null;
export const APP_VERSION = APP_RELEASE === null ? "hot-staging" : `release ${APP_RELEASE}`;
/** A chat item (kept, synced, drawn), not a control frame: the computer marks them (SPEC §6.5). */
export const isItem = (msg: { item?: unknown; seq?: unknown; [k: string]: unknown }): boolean => typeof msg.seq === "number" && msg.item === true;
declare const __BUILD__: string;
const APP_BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "dev";
const enc = new TextEncoder();

export interface PairData {
  v: number;
  gw: string;
  pin: string;
  fp: string;
  code: string;
  psk: string;
  name: string;
  home: string;
}

export interface Cert {
  v: 2;
  device: string;
  instance: string;
  tag: string;
  issued: number;
  expires: number;
  sig: string;
}

export interface Identity {
  v: 1;
  gw: string;
  pin: string;
  home: string;
  name: string;
  deviceName: string;
  keys: Record<"ikPriv" | "ikPub" | "kemSeed" | "kemPub" | "sigPriv" | "sigPub", string>;
  pushKey: string;
  cert: Cert;
  fp?: string; // the computer's fingerprint (base64url SHA-256 of IKc ‖ KEMc), from the pairing link
}

export interface Settings {
  historyDays?: number | null; // how long the computer keeps this person's history (null: forever), as it last said (SPEC §3.8.10-15)
  notifications: boolean;
  theme: string; // the colour slider's position, as text; an old named colour moves to its nearest (themes.ts)
  appearance: "auto" | "light" | "dark";
  size?: "small" | "normal" | "large"; // text size; default large
  links?: "app" | "browser"; // where links in replies open in the installed app (links.ts); default "app"
  enterSends?: boolean; // Enter sends the message (Shift+Enter: a new line); default off: Enter is a new line
}

export const DEFAULT_SETTINGS: Settings = { notifications: false, theme: "42", appearance: "auto" };

/** Days of messages kept on the device: 5, or 1 when the person keeps only a day of history (SPEC §7.5). */
export function cacheDays(settings: Settings): number {
  return settings.historyDays === 1 ? 1 : 5;
}

/** Drop cached items older than the device keeps (SPEC §7.5), all alike: the computer's list of topics says what
 * they are now (SPEC §6.6). Only a card still open stays, to be answered. */
export async function pruneCache(store: Store, settings: Settings): Promise<void> {
  const snap = await store.get<Snapshot>("topics");
  const list = Array.isArray(snap?.list) ? snap.list : [];
  const open = new Set(list.map((m) => m.open_card).filter((id): id is string => typeof id === "string" && !!id));
  await store.prune(Math.floor(Date.now() / 1000) - cacheDays(settings) * 86400, (it: Item) => it.t === "approval" && open.has(String(it.id)));
}

export const HISTORY_CHOICES: [number | null, string][] = [
  [null, "Forever"],
  [365, "1 year"],
  [90, "3 months"],
  [30, "1 month"],
  [7, "1 week"],
  [1, "1 day"],
];

export function parsePairLink(hash: string): PairData {
  const m = /^#pair=([A-Za-z0-9_-]+)$/.exec(hash);
  if (!m) throw new Error("This isn't a pairing link.");
  const data = JSON.parse(new TextDecoder().decode(c.b64urlDecode(m[1]))) as PairData;
  if (data.v !== 1 || !data.code || !data.psk || !data.fp || !data.pin || typeof data.gw !== "string")
    throw new Error("This pairing link is incomplete.");
  // wss:// only; plain ws:// just for a gateway on this same machine, in development (SPEC §6.4).
  const url = new URL(data.gw);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local)) throw new Error("This pairing link doesn't use a secure connection.");
  return data;
}

/** What people compare with `sha status` (SPEC §6.4): 16 base32 characters of the fingerprint, in groups of 4. */
export function shortFingerprint(fpB64url: string): string {
  const bytes = c.b64urlDecode(fpB64url);
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5 && out.length < 16) {
      out += A[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    if (out.length >= 16) break;
  }
  return out.match(/.{4}/g)!.join(" ");
}

const proofContext = "sha-gateway-v1|";

/** The gateway proves it holds the pinned key by signing our nonce (SPEC §6.3). */
export function gatewayProved(pin: string, nonce: string, sig: unknown): boolean {
  return typeof sig === "string" && c.verify(c.b64d(pin, 32), enc.encode(proofContext + nonce), c.b64d(sig));
}

function certBody(cert: Cert): Uint8Array {
  // Same bytes as certs.cert_body() in Python: sorted keys, compact JSON.
  const fields = { device: cert.device, expires: cert.expires, instance: cert.instance, issued: cert.issued, tag: cert.tag, v: cert.v };
  return enc.encode("sha-cert-v2|" + JSON.stringify(fields));
}

export function certValid(cert: Cert, pin: string, now = Math.floor(Date.now() / 1000)): boolean {
  return cert.v === 2 && now < cert.expires && c.verify(c.b64d(pin, 32), certBody(cert), c.b64d(cert.sig));
}

function defaultDeviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Linux";
  const browser = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${os} · ${browser}`;
}

/** Pair this device using a QR link (SPEC §6.4). Resolves with the identity and the fresh ratchet. */
export function pair(data: PairData, deviceName = defaultDeviceName()): Promise<{ identity: Identity; ratchet: c.Ratchet }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(data.gw);
    let fin: ReturnType<typeof c.deviceFinish> | null = null;
    let keys: c.DeviceKeys | null = null;
    let proved = false;
    const nonce = c.b64e(c.randomBytes(32));
    const fail = (msg: string) => {
      ws.close();
      reject(new Error(msg));
    };
    const timer = setTimeout(() => fail("The computer didn't answer. Is sha running there?"), 30_000);
    ws.onerror = () => fail("Couldn't reach the gateway.");
    ws.onmessage = (ev) => {
      let f: any;
      try {
        f = JSON.parse(ev.data as string);
      } catch {
        return fail("The gateway sent something unexpected.");
      }
      try {
        if (f.t === "hello") {
          if (f.gateway !== data.pin) return fail("The gateway's key doesn't match the pairing link.");
          ws.send(JSON.stringify({ t: "pair_hello", code: data.code, nonce }));
        } else if (f.t === "ready") {
          if (!gatewayProved(data.pin, nonce, f.sig)) return fail("The gateway couldn't prove it holds the key in the pairing link.");
          proved = true;
        } else if (f.t === "notice") {
          return fail(f.code === "pair_unknown" ? "This pairing link has expired or was already used. Run `sha pair` again." : "Pairing was refused.");
        } else if (f.t === "pair" && !proved) {
          return fail("The gateway didn't prove its key before pairing.");
        } else if (f.t === "pair" && f.body?.t === "bundle") {
          keys = c.generateDeviceKeys();
          fin = c.deviceFinish(f.body, c.b64urlDecode(data.fp), c.b64urlDecode(data.psk), keys);
          ws.send(JSON.stringify({ t: "pair", body: { t: "finish", ...fin.message } }));
        } else if (f.t === "pair" && f.body?.t === "ok" && fin && keys) {
          c.deviceCheckComputer(fin.pk, c.b64d(f.body.mac, 32));
          const cert = JSON.parse(f.body.cert) as Cert;
          if (cert.device !== c.b64e(keys.sigPub) || !certValid(cert, data.pin)) return fail("The certificate doesn't check out.");
          const ratchet = c.Ratchet.initDevice(fin.pk.sk, c.sessionAd(keys.ikPub, fin.ikc), fin.ekc, keys.kemSeed, fin.kemc);
          const identity: Identity = {
            v: 1,
            gw: data.gw,
            pin: data.pin,
            home: data.home,
            name: data.name,
            deviceName,
            keys: {
              ikPriv: c.b64e(keys.ikPriv), ikPub: c.b64e(keys.ikPub), kemSeed: c.b64e(keys.kemSeed),
              kemPub: c.b64e(keys.kemPub), sigPriv: c.b64e(keys.sigPriv), sigPub: c.b64e(keys.sigPub),
            },
            pushKey: c.b64e(fin.pk.pushKey),
            cert,
            fp: data.fp,
          };
          clearTimeout(timer);
          ws.close();
          resolve({ identity, ratchet });
        } else if (f.t === "pair" && f.body?.t === "error") {
          return fail("The computer refused the pairing (wrong or tampered link).");
        }
      } catch (e) {
        fail(e instanceof c.CryptoError ? "The pairing didn't verify: the link may be wrong, or someone tampered with it." : String(e));
      }
    };
  });
}

/** A site the person's browser on the computer remembers (SPEC §3.4, Security → Browser). */
export interface BrowserSite {
  site: string;
}

/** A model the computer can run (SPEC §3.2, Settings → Model): `size` of its files (0: the model server's own),
 * `fit` how it suits the machine, a label only. */
export interface ModelChoice {
  id: string;
  name: string;
  note: string;
  ready: boolean;
  size: number;
  fit: ModelFit;
}

export type ModelFit = "fits" | "slow" | "wont_fit";

/** A model being tried (SPEC §3.2.23-27), or the last one that couldn't load and the one it went back to. */
export interface ModelLoad {
  model: string;
  state: "loading" | "failed";
  back?: string;
}

/** The household's model download going on (SPEC §3.2): bytes done of total, and its state. */
export interface ModelDownload {
  model: string;
  done: number;
  total: number;
  state: "downloading" | "checking" | "error";
  code?: string;
  need?: number;
  free?: number;
}

export type VisionPlace = "card" | "ram";

export interface ModelVision {
  value: VisionPlace;
  want?: VisionPlace;
}

export interface ModelSlots {
  value: string;
  want?: string;
  max: number;
}

export interface ModelCache {
  value: number;
  max: number;
  want?: number;
  shortDays?: number;
}

export interface RemoteModel {
  id: string;
  name: string;
  images: boolean;
  window: number;
}

export interface RemoteProvider {
  id: string;
  name: string;
  key: boolean;
  models: RemoteModel[];
}

export interface AgentModel {
  id: string;
  name: string;
  model: string;
}

export interface RemoteListing {
  providers: RemoteProvider[];
  agents: AgentModel[];
  context?: { value: number; min: number; max: number };
  steps?: { value: number; min: number; max: number };
}

export interface ModelListing {
  remote?: RemoteListing;
  current: string;
  choices: ModelChoice[];
  download?: ModelDownload;
  load?: ModelLoad;
  vision?: ModelVision;
  cache?: ModelCache;
  slots?: ModelSlots;
}

const bytes = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

/** The computer's `model` message, keeping only well-formed entries. */
export function modelChoices(raw: unknown): ModelListing {
  const m = (raw ?? {}) as { current?: unknown; choices?: unknown; download?: unknown; load?: unknown; vision?: unknown; cache?: unknown; slots?: unknown; remote?: unknown };
  const choices = Array.isArray(m.choices)
    ? m.choices
        .filter((c): c is ModelChoice => !!c && typeof c.id === "string" && typeof c.name === "string" && c.id.length <= 64)
        .map((c): ModelChoice => ({ id: c.id, name: c.name, note: typeof c.note === "string" ? c.note : "", ready: c.ready === true, size: bytes(c.size) ?? 0, fit: c.fit === "slow" || c.fit === "wont_fit" ? c.fit : "fits" }))
    : [];
  const out: ModelListing = { current: typeof m.current === "string" ? m.current : "", choices };
  const l = (m.load ?? null) as Record<string, unknown> | null;
  if (l && typeof l.model === "string" && (l.state === "loading" || l.state === "failed")) {
    out.load = { model: l.model, state: l.state };
    if (typeof l.back === "string") out.load.back = l.back;
  }
  const d = (m.download ?? null) as Record<string, unknown> | null;
  if (d && typeof d.model === "string" && ["downloading", "checking", "error"].includes(d.state as string)) {
    out.download = { model: d.model, done: bytes(d.done) ?? 0, total: bytes(d.total) ?? 0, state: d.state as ModelDownload["state"] };
    if (typeof d.code === "string") out.download.code = d.code;
    if (bytes(d.need) !== undefined) out.download.need = bytes(d.need);
    if (bytes(d.free) !== undefined) out.download.free = bytes(d.free);
  }
  const place = (v: unknown): v is VisionPlace => v === "card" || v === "ram";
  const vision = (m.vision ?? null) as Record<string, unknown> | null;
  if (vision && place(vision.value)) {
    out.vision = { value: vision.value };
    if (place(vision.want)) out.vision.want = vision.want;
  }
  const slots = (m.slots ?? null) as Record<string, unknown> | null;
  const max = slots && Number.isInteger(slots.max) ? (slots.max as number) : 0;
  const count = (v: unknown): v is string => typeof v === "string" && /^[1-9][0-9]*$/.test(v) && Number(v) <= max;
  if (slots && count(slots.value)) {
    out.slots = { value: slots.value, max };
    if (count(slots.want)) out.slots.want = slots.want;
  }
  const mib = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
  const cache = (m.cache ?? null) as Record<string, unknown> | null;
  if (cache && mib(cache.value) && mib(cache.max)) {
    out.cache = { value: cache.value, max: cache.max };
    if (mib(cache.want)) out.cache.want = cache.want;
    if (mib(cache.short_days) && cache.short_days > 0) out.cache.shortDays = cache.short_days;
  }
  const remote = remoteListing(m.remote);
  if (remote) out.remote = remote;
  return out;
}

const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => !!x && typeof x === "object") : []);

function remoteListing(raw: unknown): RemoteListing | undefined {
  const r = (raw ?? null) as { providers?: unknown; agents?: unknown; context?: unknown; steps?: unknown } | null;
  if (!r || !Array.isArray(r.providers) || !Array.isArray(r.agents)) return undefined;
  const providers = list(r.providers)
    .filter((p) => word(p.id, 32) && word(p.name, 64))
    .map((p) => ({
      id: p.id as string,
      name: p.name as string,
      key: p.key === true,
      models: list(p.models)
        .filter((x) => word(x.id, 64) && word(x.name, 64))
        .map((x) => ({ id: x.id as string, name: x.name as string, images: x.images === true, window: count(x.window) ? x.window : 0 })),
    }));
  const agents = list(r.agents)
    .filter((a) => word(a.id, 32) && word(a.name, 64) && word(a.model, 100))
    .map((a) => ({ id: a.id as string, name: a.name as string, model: a.model as string }));
  const whole = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
  const range = (raw: unknown) => {
    const c = (raw ?? {}) as Record<string, unknown>;
    return whole(c.value) && whole(c.min) && whole(c.max) && c.min <= c.max ? { value: c.value, min: c.min, max: c.max } : undefined;
  };
  const context = range(r.context);
  const steps = range(r.steps);
  return { providers, agents, ...(context ? { context } : {}), ...(steps ? { steps } : {}) };
}

/** One record of the task behind a message (SPEC §3.8, ⋯ → Show details): a model call, a tool, a check… */
export interface TraceEvent {
  ts: string;
  kind: string;
  [k: string]: unknown;
}

/** The computer's `trace` events, keeping only well-formed ones. */
export function traceEvents(raw: unknown): TraceEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is TraceEvent => !!e && typeof e === "object" && typeof e.kind === "string" && typeof e.ts === "string");
}

export interface FullResultPart {
  topic: number;
  id: string;
  at: number;
  text?: string;
  next?: number;
  missing?: boolean;
}

export function fullResultPart(msg: { [k: string]: unknown }): FullResultPart | null {
  if (typeof msg.topic !== "number" || typeof msg.id !== "string" || typeof msg.at !== "number") return null;
  if (msg.missing === true) return { topic: msg.topic, id: msg.id, at: msg.at, missing: true };
  if (typeof msg.text !== "string") return null;
  return { topic: msg.topic, id: msg.id, at: msg.at, text: msg.text, ...(typeof msg.next === "number" ? { next: msg.next } : {}) };
}

/** The computer's live diagnostics (SPEC §7.4): each part only when the computer could read it. */
export interface Stats {
  cpu?: { load?: number; temp?: number };
  mem?: { used: number; total: number };
  gpu?: { load: number; temp: number; mem: number; mem_total: number };
  model?: ModelHeld;
  remote?: RemoteUse[];
  busy?: true;
}

export interface RemoteUse {
  provider: string;
  model: string;
  window: number;
  agents: string[];
  in: number;
  cached: number;
  out: number;
}

/** What the model server holds (SPEC §7.4.129-135): its preset and how it was loaded. Sizes in MiB. */
export interface ModelHeld {
  id: string; // the preset
  state: string; // loaded, loading, sleeping, unloaded
  device: "gpu" | "cpu";
  slots?: number;
  in_use?: { used: number; total: number };
  layers?: { ram: number; total: number };
  ngram?: number;
  context_mem?: Placement;
  weights_mem?: Placement;
  compute_mem?: Placement;
}

export interface Placement {
  card: number;
  ram: number;
}

const word = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

function modelHeld(raw: unknown): ModelHeld | undefined {
  const m = (raw ?? {}) as Record<string, unknown>;
  if (!word(m.id, 80) || typeof m.state !== "string" || (m.device !== "gpu" && m.device !== "cpu")) return undefined;
  const out: ModelHeld = { id: m.id, state: m.state.slice(0, 20), device: m.device };
  for (const k of ["slots", "ngram"] as const) {
    const v = m[k];
    if (num(v) && v >= 0) out[k] = v;
  }
  const u = (m.in_use ?? {}) as Record<string, unknown>;
  if (num(u.used) && num(u.total) && u.used >= 0 && u.used <= u.total) out.in_use = { used: u.used, total: u.total };
  const l = (m.layers ?? {}) as Record<string, unknown>;
  if (num(l.ram) && num(l.total) && l.ram >= 0 && l.ram <= l.total) out.layers = { ram: l.ram, total: l.total };
  for (const k of ["context_mem", "weights_mem", "compute_mem"] as const) {
    const p = (m[k] ?? {}) as Record<string, unknown>;
    if (num(p.card) && num(p.ram) && p.card >= 0 && p.ram >= 0) out[k] = { card: p.card, ram: p.ram };
  }
  return out;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The computer's `stats`, keeping only numbers (and the model's short words). */
export function stats(raw: unknown): Stats {
  const m = (raw ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const out: Stats = {};
  const cpu = m.cpu ?? {};
  if (num(cpu.load) || num(cpu.temp)) out.cpu = { ...(num(cpu.load) ? { load: cpu.load } : {}), ...(num(cpu.temp) ? { temp: cpu.temp } : {}) };
  const mem = m.mem ?? {};
  if (num(mem.used) && num(mem.total) && mem.total > 0) out.mem = { used: mem.used, total: mem.total };
  const gpu = m.gpu ?? {};
  if (num(gpu.load) && num(gpu.temp) && num(gpu.mem) && num(gpu.mem_total)) out.gpu = { load: gpu.load, temp: gpu.temp, mem: gpu.mem, mem_total: gpu.mem_total };
  const model = modelHeld(m.model);
  if (model) out.model = model;
  const remote = list((raw as { remote?: unknown } | null)?.remote)
    .filter((x) => word(x.provider, 64) && word(x.model, 64) && count(x.window) && count(x.in) && count(x.cached) && count(x.out) && Array.isArray(x.agents))
    .map((x) => ({ provider: x.provider as string, model: x.model as string, window: x.window as number, agents: (x.agents as unknown[]).filter((a): a is string => word(a, 64)), in: x.in as number, cached: x.cached as number, out: x.out as number }));
  if (remote.length) out.remote = remote;
  if ((raw as { busy?: unknown } | null)?.busy === true) out.busy = true;
  return out;
}

export type HeatBar = [number, number, number | null] | null;

export interface Thermal {
  hour: number;
  cpu?: HeatBar[];
  gpu?: HeatBar[];
}

export function thermal(raw: unknown): Thermal | null {
  const m = (raw ?? {}) as Record<string, unknown>;
  if (!num(m.hour)) return null;
  const bars = (v: unknown) => (Array.isArray(v) ? v.map((b): HeatBar => (Array.isArray(b) && b.length === 3 && num(b[0]) && num(b[1]) ? [b[0], b[1], num(b[2]) ? b[2] : null] : null)) : []);
  const out: Thermal = { hour: m.hour };
  for (const part of ["cpu", "gpu"] as const) if (bars(m[part]).some(Boolean)) out[part] = bars(m[part]);
  return out;
}

/** A topic's latest model call, for its context bar (SPEC §7.4.40-42, §6.5 `context`): what the prompt
 * held (by part) of the window, and how the call went. Only `topic`, `tokens` and `window` are sure to be there. */
export interface LiveContext {
  topic: number;
  tokens: number;
  window: number;
  parts?: [string, number][];
  cached?: number; // of the last call's prompt, found in the model server's cache
  new?: number; // read anew
  read?: number; // tokens a second, reading the prompt
  write?: number; // tokens a second, writing the reply
  step?: number;
  steps?: number; // the step limit
  sub?: { n: number; of: number }; // the sub-task running now: a for_each's item, or a web agent's (1 of 1)
  model?: string;
  history?: StepPoint[];
  usage?: TokenRow[];
}

export interface TokenRow {
  model: string;
  in?: number;
  cached?: number;
  out?: number;
}

const count = (v: unknown): v is number => num(v) && v >= 0;

function tokenRows(raw: unknown): TokenRow[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r.model === "string" && r.model.length <= 128)
    .map((r) => {
      const row: TokenRow = { model: r.model as string };
      for (const k of ["in", "cached", "out"] as const) if (count(r[k])) row[k] = r[k] as number;
      return row;
    });
}

/** The computer's `context`, keeping only well-formed fields. */
export function liveContext(raw: unknown): LiveContext | null {
  const m = (raw ?? {}) as Record<string, unknown>;
  if (!count(m.topic) || !m.topic || !count(m.tokens) || !count(m.window) || !m.window) return null;
  const out: LiveContext = { topic: m.topic, tokens: m.tokens, window: m.window };
  if (Array.isArray(m.parts)) out.parts = m.parts.filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === "string" && count(x[1]) && x[1] > 0);
  for (const k of ["cached", "new", "read", "write", "step", "steps"] as const) if (count(m[k])) out[k] = m[k] as number;
  const sub = m.sub as { n?: unknown; of?: unknown } | undefined;
  if (sub && count(sub.n) && count(sub.of) && sub.of > 0) out.sub = { n: sub.n, of: sub.of };
  if (typeof m.model === "string" && m.model.length <= 128) out.model = m.model;
  const history = stepHistory(m.history);
  if (history) out.history = history;
  const usage = tokenRows(m.usage);
  if (usage) out.usage = usage;
  return out;
}

/** A transcript time ("2026-11-23T08:41:02+0000") as epoch milliseconds, or NaN. */
export function traceTime(ts: string): number {
  return Date.parse(ts.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
}

/** The computer's `browser` list, keeping only well-formed entries. */
export function browserSites(raw: unknown): BrowserSite[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s): s is BrowserSite => !!s && typeof s.site === "string" && s.site.length <= 255)
    .map((s) => ({ site: s.site }));
}

/** The Browser panel's page (SPEC §6.5 "Browser frames"): never a chat item, never kept. */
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
  list?: BrowserTab[];
  tab?: number;
  dialog?: { kind: "alert" | "confirm" | "prompt" | "beforeunload"; text: string }; // the page's own dialog, open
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

function browserState(msg: Record<string, unknown>): BrowserState | null {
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
  return { status: msg.status as BrowserState["status"], site, url, secure: msg.secure === true, back: msg.back === true, forward: msg.forward === true, control: msg.control === true, handover, tabs: whole(msg.tabs) ? msg.tabs : 0, ...inView, ...(dialog ? { dialog } : {}) };
}

function browserFrame(msg: Record<string, unknown>): BrowserFrame | null {
  const { n, w, h, jpeg, tab } = msg;
  const sized = [n, w, h].every((v) => typeof v === "number" && Number.isInteger(v) && v > 0);
  const whole = typeof tab === "number" && Number.isInteger(tab) && tab >= 0;
  return sized && whole && typeof jpeg === "string" ? { n: n as number, w: w as number, h: h as number, jpeg, tab } : null;
}

/** The person's texts from a `rules` frame, each only when it's text. */
const texts = (msg: Record<string, unknown>): Texts => ({
  ...(typeof msg.text === "string" ? { text: msg.text } : {}),
  ...(typeof msg.wakeups === "string" ? { wakeups: msg.wakeups } : {}),
});

const seqList = (list: unknown): number[] => (Array.isArray(list) ? list.filter((n): n is number => Number.isInteger(n)) : []);

export interface Events {
  item(it: Item, live: boolean): void;
  status(s: { connected: boolean; computer: boolean }): void;
  history(items: Item[], topic?: number, more?: boolean): void;
  historyStart(start: number): void; // items before `start` were deleted on the computer
  historySettings(days: number | null): void;
  knowledge?(entries: Entry[]): void; // Memory: the knowledge database, on asking and after each change (SPEC §7.4)
  prompt?(agents: Agent[]): void; // the Prompt pane's view of what each agent's model receives (SPEC §7.4)
  rules?(texts: Texts): void; // Your Prompt and Wakeups as the computer keeps them: on asking, and after a save on any of their devices (SPEC §3.5.19-38)
  search?(id: number, topics: { topic: number; count: number }[]): void; // the topic filter's answer (SPEC §7.4)
  security?(items: Place[], switches: Switches): void; // Security: where cards went, the most trusted then most asked first (SPEC §5.7)
  topics(list: TopicMeta[], at: number): void; // every topic's record, with each sync, made at item `at` (SPEC §4.1, §6.6)
  reports?(on: boolean): void; // with each sync: whether the gateway takes problem reports (absent: no)
  version?(state: VersionState): void; // with each sync and `wrong_version`: version-mismatch mode or not (SPEC §3.9, §7.4, §10.2)
  waiting?(queued: number[]): void; // the user messages that wait for their topic's run (SPEC §6.5)
  devices(items: { id: string; name: string; created: number; last_seen: number; this: boolean }[]): void;
  browser(sites: BrowserSite[]): void;
  connections(accounts: { email: string; services: string[] }[]): void; // every connected account, what each was given (SPEC §3.4)
  connect?(r: { url?: string; email?: string; error?: string }): void; // Connect's sign-in link, the address connected, or why not (SPEC §3.4)
  model(m: ModelListing): void;
  trace(seq: number, events: TraceEvent[]): void;
  step(task: string, event: TraceEvent): void; // a request's record as it happens (SPEC §7.4.37-39)
  fullResult?(part: FullResultPart): void;
  stats(s: Stats): void; // the computer's live diagnostics (SPEC §7.4.43)
  thermal?(t: Thermal): void;
  context?(c: LiveContext): void; // a topic's latest model call, for its context bar (SPEC §7.4.40-42)
  usage?(topic: number, u: TokenRow[]): void;
  seen?(topic: number, seq: number): void; // a topic was seen up to seq on one of the person's devices (SPEC §4.1)
  idle?(seconds: number): void; // how long checks wait for no one using sha (SPEC §3.4), as the computer says
  browserState?(s: BrowserState): void; // the Browser panel's page and whether it takes input (SPEC §5.8)
  browserFrame?(f: BrowserFrame): void; // an image of it: acknowledged once drawn
  error(code: string): void;
  revoked(): void;
  alert?(a: { id: string; kind: string; ts: number }): void; // a pop-up, not a chat item: closing it sends `alert_seen` (SPEC §6.6)
  report(msg: { t: "report_draft" | "report_sent"; id: string; text?: string; ok?: boolean; code?: string }): void;
}

const PING_EVERY_MS = 25_000;
const PONG_WAIT_MS = 5_000;
const CONNECT_WAIT_MS = 15_000;
export const NOT_SENT = "Your computer is offline.";
export const REFUSED = "Your computer didn't accept that.";
export const LOST = "The connection dropped. Try again.";

/** The authenticated connection and the end-to-end session with the computer. */
export class Client {
  ws: WebSocket | null = null;
  connected = false;
  computer = false;
  vapid = "";
  last = 0;
  private retry = 1000;
  private retryTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private silenceTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private stopped = false;
  private helloSent = false;
  private nonce = "";
  private received: Promise<void> = Promise.resolve();
  private mismatch: Mismatch | null = null; // version-mismatch mode: only the handshake goes on (SPEC §7.4)
  private asked: ((why: string) => void)[] = [];
  private ratchetSaved: Promise<void> = Promise.resolve();
  private outboxSent: Set<string> | null = null;
  private outboxSending: Promise<void> = Promise.resolve();

  constructor(
    private store: Store,
    public identity: Identity,
    private ratchet: c.Ratchet,
    public settings: Settings,
    private on: Events,
    private release: number | null = APP_RELEASE, // this app's release, against the computer's (null: unnumbered)
  ) {}

  async handled(): Promise<void> {
    for (let at = this.received; ; at = this.received) {
      await at;
      if (at === this.received) return;
    }
  }

  get dev(): string {
    return this.identity.keys.sigPub;
  }

  async start(): Promise<void> {
    this.last = (await this.store.get<number>("last")) ?? 0;
    this.connect();
    addEventListener("online", () => this.wake());
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && this.wake());
    setInterval(() => this.ping(), PING_EVERY_MS);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.silenceTimer);
    this.ws?.close();
  }

  private connect(): void {
    if (this.stopped) return;
    const ws = new WebSocket(this.identity.gw);
    this.ws = ws;
    this.expectFrame(CONNECT_WAIT_MS);
    ws.onopen = () => (this.retry = 1000);
    ws.onclose = (ev) => this.closed(ws, ev.code);
    ws.onmessage = (ev) => {
      if (ws !== this.ws) return;
      clearTimeout(this.silenceTimer);
      this.silenceTimer = 0;
      void this.frame(ev.data as string);
    };
  }

  private closed(ws: WebSocket, code: number): void {
    if (ws !== this.ws) return;
    this.ws = null;
    clearTimeout(this.silenceTimer);
    this.silenceTimer = 0;
    this.connected = this.computer = false;
    this.helloSent = false;
    this.answer(LOST);
    this.on.status({ connected: false, computer: false });
    if (code === 4403) return this.on.revoked();
    if (code === 4409) return this.on.error("other_tab");
    if (!this.stopped) this.retryTimer = setTimeout(() => this.connect(), this.retry * (0.8 + Math.random() * 0.4));
    this.retry = Math.min(this.retry * 2, 60_000);
  }

  private expectFrame(ms: number): void {
    const ws = this.ws;
    this.silenceTimer ||= setTimeout(() => {
      ws?.close();
      if (ws) this.closed(ws, 1006);
    }, ms);
  }

  private ping(): void {
    if (!this.connected || this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: "ping" }));
    this.expectFrame(PONG_WAIT_MS);
  }

  private wake(): void {
    if (this.stopped) return;
    if (this.ws) return this.ping();
    clearTimeout(this.retryTimer);
    this.retry = 1000;
    this.connect();
  }

  private async frame(raw: string): Promise<void> {
    let f: any;
    try {
      f = JSON.parse(raw);
    } catch {
      return;
    }
    switch (f.t) {
      case "hello": {
        if (f.gateway !== this.identity.pin) {
          this.stopped = true;
          this.ws?.close();
          return this.on.error("pin");
        }
        this.vapid = f.vapid || "";
        this.nonce = c.b64e(c.randomBytes(32));
        const sig = c.sign(c.b64d(this.identity.keys.sigPriv, 32), enc.encode(`sha-device-v1|${f.nonce}|${this.dev}`));
        this.ws?.send(JSON.stringify({ t: "dev_auth", cert: this.identity.cert, sig: c.b64e(sig), nonce: this.nonce }));
        break;
      }
      case "ready":
        if (!gatewayProved(this.identity.pin, this.nonce, f.sig)) {
          // Something answers for the gateway's name without its key: don't talk to it (SPEC §6.3).
          this.stopped = true;
          this.ws?.close();
          return this.on.error("pin");
        }
        this.connected = true;
        await this.setComputer(!!f.online);
        break;
      case "computer":
        await this.setComputer(!!f.online);
        break;
      case "e2e":
        this.received = this.received.then(() => this.receive(f.box)).catch((e) => console.error(e));
        break;
      case "ping":
        this.ws?.send(JSON.stringify({ t: "pong" }));
        break;
    }
  }

  private async setComputer(online: boolean): Promise<void> {
    this.computer = online;
    this.on.status({ connected: this.connected, computer: online });
    if (!online) return this.answer(LOST);
    this.outboxSent = null;
    if (!this.helloSent) {
      this.helloSent = true;
      await this.send({ t: "hello", name: this.identity.deviceName, version: `${APP_VERSION} (${APP_BUILD})`, ...(await this.pushField()) });
    }
    await this.send({ t: "sync_request", after: this.last, ...(this.last === 0 ? { days: cacheDays(this.settings) } : {}) });
  }

  private sendOutbox(): Promise<void> {
    const sendUnsent = async () => {
      for (const { ts: _ts, ...m } of this.outboxSent ? await this.store.outbox() : []) {
        if (!this.outboxSent?.has(m.cid) && (await this.send({ t: "say", ...m }))) this.outboxSent?.add(m.cid);
      }
    };
    return (this.outboxSending = this.outboxSending.then(sendUnsent, sendUnsent));
  }

  private setMode(state: VersionState): void {
    this.mismatch = state.kind === "wrong" ? state : null;
    if (this.mismatch) this.outboxSent = null;
    this.on.version?.(state);
  }

  private async pushField(): Promise<{ push?: unknown }> {
    if (!this.settings.notifications || !("serviceWorker" in navigator)) return { push: null };
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    return sub ? { push: sub.toJSON() } : {};
  }

  /** Encrypt and send one message; the ratchet is saved before the box leaves (SPEC §6.8). */
  async send(message: object): Promise<boolean> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || !this.connected) return false;
    if (this.mismatch && !sendsInMode(this.mismatch, String((message as { t?: unknown }).t))) return false;
    const box = c.encryptJson(this.ratchet, message);
    await this.saveRatchet();
    ws.send(JSON.stringify({ t: "e2e", box }));
    return true;
  }

  private saveRatchet(): Promise<void> {
    const state = this.ratchet.toJSON();
    const write = () => this.store.put("ratchet", state);
    return (this.ratchetSaved = this.ratchetSaved.then(write, write));
  }

  async request(message: object): Promise<string> {
    if (!(await this.send(message))) return NOT_SENT;
    const answer = new Promise<string>((resolve) => this.asked.push(resolve));
    if (!(await this.send({ t: "sync_request", after: this.last }))) this.answer(LOST);
    return answer;
  }

  private answer(why: string): void {
    for (const resolve of this.asked.splice(0)) resolve(why);
  }

  private async receive(box: string): Promise<void> {
    let msg: { t: string; [k: string]: any };
    try {
      msg = c.decryptJson(this.ratchet, box);
    } catch {
      return; // not from our computer, or tampered: drop it
    }
    await this.saveRatchet();
    // This app behind the computer: nothing from it counts but the handshake's sync, and errors (SPEC §7.4).
    if (this.mismatch?.behind === "app" && msg.t !== "sync" && msg.t !== "error") return;
    // Anything the computer numbered for the chat is an item, whatever its type: kept and drawn the same way live
    // as from a sync, so a new kind of item can't be dropped on one path only (seen: titles, before).
    if (isItem(msg)) {
      const { item: _, ...it } = msg;
      await this.accept([it as unknown as Item], true);
      return;
    }
    switch (msg.t) {
      case "sync": {
        // The computer's release first: this app behind it takes nothing from the sync (SPEC §7.4).
        const computer = typeof msg.release === "number" && Number.isInteger(msg.release) ? msg.release : null;
        const state = servingState(this.release, computer);
        this.setMode(state);
        if (state.kind === "wrong") {
          this.answer(REFUSED);
          break;
        }
        if (typeof msg.start === "number") await this.dropBefore(msg.start);
        await this.accept((msg.items ?? []) as Item[], false);
        if (Array.isArray(msg.topics)) {
          // The computer's record of what the screen shows now: kept, so it holds before the next sync too (SPEC §6.6).
          const snap: Snapshot = { at: typeof msg.last === "number" ? msg.last : 0, list: msg.topics.filter((m: { topic?: unknown }) => typeof m?.topic === "number") };
          await this.store.put("topics", snap);
          this.on.topics(snap.list, snap.at);
        }
        this.on.waiting?.(seqList(msg.queued));
        // Each topic's latest model call: the context bar of a task that runs now (SPEC §7.4)
        for (const v of Array.isArray(msg.context) ? msg.context : []) {
          const ctx = liveContext(v);
          if (ctx) this.on.context?.(ctx);
        }
        for (const v of Array.isArray(msg.usage) ? msg.usage : []) {
          const u = tokenRows(v?.models);
          if (u && count(v.topic)) this.on.usage?.(v.topic, u);
        }
        this.on.reports?.(msg.reports === true); // Feedback in the menu (SPEC §7.7.11)
        // A new device's days come in pages (SPEC §6.6): ask for the one before the oldest item until the window is full.
        if (msg.more === true) {
          const seqs = ((msg.items ?? []) as Item[]).map((it) => it.seq).filter((s) => typeof s === "number");
          if (seqs.length) await this.send({ t: "sync_request", after: 0, days: cacheDays(this.settings), before: Math.min(...seqs) });
        }
        this.outboxSent ??= new Set();
        await this.sendOutbox();
        this.answer("");
        break;
      }
      case "waiting":
        this.on.waiting?.(seqList(msg.queued));
        break;
      case "history_start":
        if (typeof msg.start === "number") await this.dropBefore(msg.start);
        // Topics may have gone with it (Clear history): the next sync's list says which are left.
        await this.send({ t: "sync_request", after: this.last });
        break;
      case "history_settings": {
        const days = typeof msg.days === "number" ? msg.days : null;
        this.settings = { ...this.settings, historyDays: days };
        await this.store.put("settings", this.settings);
        await pruneCache(this.store, this.settings);
        this.on.historySettings(days);
        break;
      }
      case "history":
        this.on.history((msg.items ?? []) as Item[], count(msg.topic) ? msg.topic : undefined, msg.more === true);
        break;
      case "rules":
        this.on.rules?.(texts(msg));
        break;
      case "prompt":
        this.on.prompt?.(
          (Array.isArray(msg.agents) ? msg.agents : [])
            .filter((a: Agent) => typeof a?.id === "string" && typeof a?.name === "string" && Array.isArray(a?.parts))
            .map((a: Agent) => ({ ...a, parts: a.parts.filter((p: Part) => typeof p?.label === "string" && typeof p?.text === "string") })),
        );
        break;
      case "knowledge":
        this.on.knowledge?.(Array.isArray(msg.entries) ? msg.entries.filter((e: Entry) => typeof e?.id === "number" && typeof e?.value === "string") : []);
        break;
      case "search":
        if (typeof msg.id === "number" && Array.isArray(msg.topics)) {
          const found = (msg.topics as unknown[]).filter((x): x is { topic: number; count: number } => !!x && typeof (x as { topic?: unknown }).topic === "number" && typeof (x as { count?: unknown }).count === "number");
          this.on.search?.(msg.id, found);
        }
        break;
      case "security":
        this.on.security?.(places(msg.items), Object.fromEntries(Object.entries(msg).filter((e): e is [string, boolean] => typeof e[1] === "boolean")));
        break;
      case "devices":
        this.on.devices(msg.items ?? []);
        break;
      case "browser":
        this.on.browser(browserSites(msg.sites));
        break;
      case "connections":
        this.on.connections(
          list(msg.accounts)
            .filter((a) => typeof a.email === "string" && Array.isArray(a.services))
            .map((a) => ({ email: a.email as string, services: (a.services as unknown[]).filter((x): x is string => typeof x === "string") })),
        );
        break;
      case "connect": {
        const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
        this.on.connect?.({ url: str(msg.url), email: str(msg.email), error: str(msg.error) });
        break;
      }
      case "model":
        this.on.model(modelChoices(msg));
        break;
      case "seen":
        if (typeof msg.topic === "number" && typeof msg.seq === "number") this.on.seen?.(msg.topic, msg.seq);
        break;
      case "topic_idle":
        if (typeof msg.idle_after === "number" && msg.idle_after > 0) this.on.idle?.(msg.idle_after);
        break;
      case "trace":
        if (typeof msg.seq === "number") this.on.trace(msg.seq, traceEvents(msg.events));
        break;
      case "full_result": {
        const part = fullResultPart(msg);
        if (part) this.on.fullResult?.(part);
        break;
      }
      case "step": {
        const [event] = traceEvents([msg.event]);
        if (typeof msg.task === "string" && msg.task && event) this.on.step(msg.task, event);
        break;
      }
      case "stats":
        this.on.stats(stats(msg));
        break;
      case "thermal": {
        const t = thermal(msg);
        if (t) this.on.thermal?.(t);
        break;
      }
      case "browser_state": {
        const s = browserState(msg);
        if (s) this.on.browserState?.(s);
        break;
      }
      case "browser_frame": {
        const f = browserFrame(msg);
        if (f) this.on.browserFrame?.(f);
        break;
      }
      case "context": {
        const ctx = liveContext(msg);
        if (ctx) this.on.context?.(ctx);
        break;
      }
      case "cert":
        if (msg.cert && certValid(msg.cert, this.identity.pin) && msg.cert.device === this.dev) {
          this.identity = { ...this.identity, cert: msg.cert };
          await this.store.put("identity", this.identity);
        }
        break;
      case "report_draft":
      case "report_sent":
        this.on.report(msg as never);
        break;
      case "alert":
        if (typeof msg.id === "string" && msg.id && typeof msg.kind === "string") this.on.alert?.({ id: msg.id, kind: msg.kind, ts: typeof msg.ts === "number" ? msg.ts : 0 });
        break;
      case "error": {
        // Wrong-version mode (SPEC §3.9): the computer serves nothing and says both releases with every answer.
        const wrong = msg.code === "wrong_version" ? wrongVersion(msg) : null;
        if (wrong) this.setMode({ kind: "wrong", ...wrong });
        else this.on.error(String(msg.code));
        this.answer(REFUSED);
        break;
      }
    }
  }

  /** History before `start` is gone from the computer (its length, or Clear history): delete it here too. */
  private async dropBefore(start: number): Promise<void> {
    await this.store.dropBefore(start);
    this.on.historyStart(start);
  }

  private async accept(items: Item[], live: boolean): Promise<void> {
    const fresh = items.filter((it) => typeof it.seq === "number" && it.seq > 0);
    await this.store.putItems(fresh);
    for (const it of fresh) if (it.t === "topic" && it.state === "deleted" && typeof it.topic === "number") await this.store.dropTopic(it.topic);
    for (const it of fresh) {
      if (it.t === "msg" && it.role === "me" && typeof it.cid === "string") await this.store.unqueue(it.cid);
      if (it.seq > this.last) this.last = it.seq;
      this.on.item(it, live);
    }
    await this.store.put("last", this.last);
  }

  /** A message, in topic `topic` (the one open), or starting a new topic (0) (SPEC §4.1.23-24). */
  async say(text: string, image?: Photo, topic = 0, reply = false): Promise<string> {
    const cid = c.b64e(c.randomBytes(9)).replace(/[+/=]/g, "x");
    const said = { cid, text, ...(image ? { image } : {}), ...(topic ? { topic } : {}), ...(reply ? { reply: true as const } : {}) };
    await this.store.queue({ ...said, ts: Math.floor(Date.now() / 1000) });
    await this.sendOutbox();
    return cid;
  }
}
