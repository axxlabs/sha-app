// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
//
// The device side of the protocol: QR pairing, the authenticated connection to the gateway,
// the end-to-end ratchet with the computer, the outbox and sync. The gateway only ever sees ciphertext.

import * as c from "./crypto";
import { type Snapshot, type StepPoint, stepHistory, type TopicMeta } from "./fold";
import type { Item, Photo, Store } from "./store";
import { type Place, type Switches, places } from "./security";
import { type Mismatch, type VersionState, sendsInMode, servingState, wrongVersion } from "./version";
import { type Agent, type Part, type Texts, textsOf } from "./prompt";
import type { Entry } from "./memory";

// A release build is "release N"; anything built from main is "hot-staging", both with the commit.
declare const __RELEASE__: string;
export const APP_RELEASE: number | null = typeof __RELEASE__ === "string" && /^\d+$/.test(__RELEASE__) ? Number(__RELEASE__) : null;
export const APP_VERSION = APP_RELEASE === null ? "hot-staging" : `release ${APP_RELEASE}`;
/** A chat item (kept, synced, drawn), not a control frame: the computer marks them. */
export const isItem = (msg: { item?: unknown; seq?: unknown; [k: string]: unknown }): boolean => typeof msg.seq === "number" && msg.item === true;
declare const __BUILD__: string;
export const APP_BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "dev";
export const APP_NAMED = `${APP_VERSION} (${APP_BUILD})`;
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
  historyDays?: number | null; // how long the computer keeps this person's history (null: forever), as it last said
  notifications: boolean;
  theme: string; // the colour slider's position, as text; an old named colour moves to its nearest (themes.ts)
  appearance: "auto" | "light" | "dark";
  size?: "small" | "normal" | "large"; // text size; default large
  links?: "app" | "browser"; // where links in replies open in the installed app (links.ts); default "app"
  enterSends?: boolean; // Enter sends the message (Shift+Enter: a new line); default off: Enter is a new line
}

export const DEFAULT_SETTINGS: Settings = { notifications: false, theme: "42", appearance: "auto" };

/** Days of messages kept on the device: 5, or 1 when the person keeps only a day of history. */
export function cacheDays(settings: Settings): number {
  return settings.historyDays === 1 ? 1 : 5;
}

/** Drop cached items older than the device keeps, all alike: the computer's list of topics says what
 * they are now. Only a card still open stays, to be answered. */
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
  // wss:// only; plain ws:// just for a gateway on this same machine, in development.
  const url = new URL(data.gw);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local)) throw new Error("This pairing link doesn't use a secure connection.");
  return data;
}

/** What people compare with `sha status`: 16 base32 characters of the fingerprint, in groups of 4. */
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
const helloContext = "sha-gateway-hello-v1|";

/** What a gateway's `hello` said besides its key. */
export interface GatewayHello {
  vapid: string;
  features: string[];
}

export function helloOf(f: any): GatewayHello {
  return { vapid: typeof f.vapid === "string" ? f.vapid : "", features: Array.isArray(f.features) ? f.features.map(String) : [] };
}

/** The gateway proves it holds the pinned key by signing our nonce, and, when it signs that too, that the
 * `hello` we read is its own. */
export function gatewayProved(pin: string, nonce: string, ready: any, hello: GatewayHello): boolean {
  const key = c.b64d(pin, 32);
  const signed = (text: string, sig: unknown) => typeof sig === "string" && c.verify(key, enc.encode(text), c.b64d(sig));
  if (!signed(proofContext + nonce, ready.sig)) return false;
  return ready.hello_sig === undefined || signed(`${helloContext}${nonce}|${hello.vapid}|${hello.features.join(",")}`, ready.hello_sig);
}

function certBody(cert: Cert): Uint8Array {
  // Same bytes as certs.cert_body() in Python: sorted keys, compact JSON.
  const fields = { device: cert.device, expires: cert.expires, instance: cert.instance, issued: cert.issued, tag: cert.tag, v: cert.v };
  return enc.encode("sha-cert-v2|" + JSON.stringify(fields));
}

export function certValid(cert: Cert, pin: string, now = Math.floor(Date.now() / 1000)): boolean {
  return cert.v === 2 && cert.issued <= now + 300 && now < cert.expires && c.verify(c.b64d(pin, 32), certBody(cert), c.b64d(cert.sig));
}

const PAIR_ERRORS = new Map([
  ["taken", "The computer already has this device. Run `sha pair` again."],
  ["cert", "The gateway didn't certify this device. Run `sha pair` again."],
]);

/** Pair this device using a QR link. Resolves with the identity and the fresh ratchet. */
export function pair(data: PairData, deviceName: string): Promise<{ identity: Identity; ratchet: c.Ratchet }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(data.gw);
    let fin: ReturnType<typeof c.deviceFinish> | null = null;
    let keys: c.DeviceKeys | null = null;
    let proved = false;
    let hello: GatewayHello = { vapid: "", features: [] };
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
          hello = helloOf(f);
          ws.send(JSON.stringify({ t: "pair_hello", code: data.code, nonce }));
        } else if (f.t === "ready") {
          if (!gatewayProved(data.pin, nonce, f, hello)) return fail("The gateway couldn't prove it holds the key in the pairing link.");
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
          return fail(PAIR_ERRORS.get(f.body.code) ?? "The computer refused the pairing (wrong or tampered link).");
        }
      } catch (e) {
        fail(e instanceof c.CryptoError ? "The pairing didn't verify: the link may be wrong, or someone tampered with it." : String(e));
      }
    };
  });
}

/** A site the person's browser on the computer remembers (Security → Browser). */
export interface BrowserSite {
  site: string;
}

/** The local model that didn't load at start. */
export interface ModelLoad {
  model: string;
  state: "failed";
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

export interface RemoteProvider {
  id: string;
  name: string;
  key: boolean;
}

export interface RemoteListing {
  providers: RemoteProvider[];
  spend?: Spend;
}

export interface SpendPeriod {
  spent: number;
  cap?: number;
}

export interface Spend {
  currency: string;
  day: SpendPeriod;
  month: SpendPeriod;
}

function spendOf(raw: unknown): Spend | undefined {
  const s = (raw ?? null) as Record<string, unknown> | null;
  const period = (v: unknown): SpendPeriod | undefined => {
    const p = (v ?? null) as Record<string, unknown> | null;
    if (!p || !num(p.spent) || p.spent < 0) return undefined;
    return { spent: p.spent, ...(num(p.cap) && p.cap > 0 ? { cap: p.cap } : {}) };
  };
  const day = period(s?.day);
  const month = period(s?.month);
  return s && typeof s.currency === "string" && /^[A-Z]{3}$/.test(s.currency) && day && month ? { currency: s.currency, day, month } : undefined;
}

export interface ModelListing {
  remote?: RemoteListing;
  load?: ModelLoad;
  cache?: ModelCache;
  slots?: ModelSlots;
}

/** The computer's `model` message, keeping only well-formed entries. */
export function modelChoices(raw: unknown): ModelListing {
  const m = (raw ?? {}) as { load?: unknown; cache?: unknown; slots?: unknown; remote?: unknown };
  const out: ModelListing = {};
  const l = (m.load ?? null) as Record<string, unknown> | null;
  if (l && typeof l.model === "string" && l.state === "failed") out.load = { model: l.model, state: l.state };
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
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((a): a is string => typeof a === "string") : []);

function remoteListing(raw: unknown): RemoteListing | undefined {
  const r = (raw ?? null) as { providers?: unknown; spend?: unknown } | null;
  if (!r || !Array.isArray(r.providers)) return undefined;
  const spend = spendOf(r.spend);
  return {
    providers: list(r.providers)
      .filter((p) => word(p.id, 32) && word(p.name, 64))
      .map((p) => ({ id: p.id as string, name: p.name as string, key: p.key === true })),
    ...(spend ? { spend } : {}),
  };
}

/** One record of the task behind a message (⋯ → Show details): a model call, a tool, a check… */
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

/** The computer's live diagnostics: each part only when the computer could read it. */
export interface Stats {
  cpu?: { load?: number; temp?: number };
  mem?: { used: number; total: number };
  gpu?: { load: number; temp: number; mem: number; mem_total: number };
  model?: ModelHeld;
  remote?: RemoteUse[];
  spend?: Spend;
  busy?: true;
}

export interface RemoteUse {
  provider: string;
  model: string;
  window: number;
  agents: string[];
}

/** What the model server holds: its preset and how it was loaded. Sizes in MiB. */
export interface ModelHeld {
  id: string; // the preset
  name?: string;
  version?: number;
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
  if (word(m.name, 80)) out.name = m.name;
  if (Number.isInteger(m.version) && (m.version as number) > 0) out.version = m.version as number;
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
    .filter((x) => word(x.provider, 64) && word(x.model, 64) && count(x.window) && Array.isArray(x.agents))
    .map((x) => ({ provider: x.provider as string, model: x.model as string, window: x.window as number, agents: (x.agents as unknown[]).filter((a): a is string => word(a, 64)) }));
  if (remote.length) out.remote = remote;
  const spend = spendOf((raw as { spend?: unknown } | null)?.spend);
  if (spend) out.spend = spend;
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

/** A topic's latest model call, for its context bar: what the prompt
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
  full?: boolean; // its request was refused: the topic doesn't fit this model
}

export interface TokenRow {
  model: string;
  in?: number;
  cached?: number;
  out?: number;
  cost?: number;
  currency?: string;
}

export interface AnswerUsage {
  msg: number;
  took?: number;
  context?: number;
  models: TokenRow[];
}

const count = (v: unknown): v is number => num(v) && v >= 0;

function tokenRows(raw: unknown): TokenRow[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r.model === "string" && r.model.length <= 128)
    .map((r) => {
      const row: TokenRow = { model: r.model as string };
      for (const k of ["in", "cached", "out"] as const) if (count(r[k])) row[k] = r[k] as number;
      if (count(r.cost) && typeof r.currency === "string" && /^[A-Z]{3}$/.test(r.currency)) Object.assign(row, { cost: r.cost, currency: r.currency });
      return row;
    });
}

export function answerUsage(raw: unknown): AnswerUsage | null {
  const m = (raw ?? {}) as Record<string, unknown>;
  const models = tokenRows(m.models);
  if (!count(m.msg) || !models?.length) return null;
  return { msg: m.msg, models, ...(count(m.context) && m.context ? { context: m.context } : {}), ...(count(m.took) ? { took: m.took } : {}) };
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
  if (m.full === true) out.full = true;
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
  return { status: msg.status as BrowserState["status"], site, url, secure: msg.secure === true, back: msg.back === true, forward: msg.forward === true, control: msg.control === true, handover, tabs: whole(msg.tabs) ? msg.tabs : 0, incognito: msg.incognito === true, ...inView, ...(dialog ? { dialog } : {}), ...(msg.box === true ? { box: true } : {}) };
}

function browserFrame(msg: Record<string, unknown>): BrowserFrame | null {
  const { n, w, h, jpeg, tab } = msg;
  const sized = [n, w, h].every((v) => typeof v === "number" && Number.isInteger(v) && v > 0);
  const whole = typeof tab === "number" && Number.isInteger(tab) && tab >= 0;
  return sized && whole && typeof jpeg === "string" ? { n: n as number, w: w as number, h: h as number, jpeg, tab } : null;
}

const itemList = (v: unknown): Item[] => (Array.isArray(v) ? v.filter((it): it is Item => !!it && typeof it === "object" && typeof it.seq === "number" && it.seq > 0) : []);
const HTTPS = /^https:\/\//i;

export interface Device {
  id: string;
  name: string;
  created: number;
  last_seen: number;
  this: boolean;
}

const deviceList = (v: unknown): Device[] =>
  list(v)
    .filter((d) => word(d.id, 128) && typeof d.name === "string")
    .map((d) => ({ id: d.id as string, name: (d.name as string).slice(0, 80), created: count(d.created) ? d.created : 0, last_seen: count(d.last_seen) ? d.last_seen : 0, this: d.this === true }));

export interface ReportReply {
  t: "report_draft" | "report_sent";
  id: string;
  text?: string;
  ok?: boolean;
  code?: string;
}

function reportReply(msg: { t: string; [k: string]: unknown }): ReportReply | null {
  if ((msg.t !== "report_draft" && msg.t !== "report_sent") || !word(msg.id, 128)) return null;
  return { t: msg.t, id: msg.id, ...(typeof msg.text === "string" ? { text: msg.text } : {}), ...(typeof msg.ok === "boolean" ? { ok: msg.ok } : {}), ...(typeof msg.code === "string" ? { code: msg.code.slice(0, 64) } : {}) };
}

const seqList = (list: unknown): number[] => (Array.isArray(list) ? list.filter((n): n is number => Number.isInteger(n)) : []);

/** A pop-up from the computer: `by` did it, `name` is the device removed, `what` the Security changes. */
export interface DeviceAlert {
  id: string;
  kind: string;
  ts: number;
  by: string;
  name: string;
  what: [string, string][];
}

export interface Events {
  item(it: Item, live: boolean): void;
  status(s: { connected: boolean; computer: boolean }): void;
  history(items: Item[], topic?: number, more?: boolean): void;
  historyStart(start: number): void; // items before `start` were deleted on the computer
  historySettings(days: number | null): void;
  knowledge?(entries: Entry[]): void; // Memory: the knowledge database, on asking and after each change
  prompt?(agents: Agent[]): void; // the Prompt pane's view of what each agent's model receives
  rules?(texts: Texts): void; // the person's texts as the computer keeps them: on asking, and after a save on any of their devices
  search?(id: number, topics: { topic: number; count: number }[]): void; // the topic filter's answer
  security?(items: Place[], switches: Switches, blacklist: string[], lan?: string[]): void; // Security: where cards went, the most trusted then most asked first
  topics(list: TopicMeta[], at: number): void; // every topic's record, with each sync, made at item `at`
  reports?(on: boolean): void; // with each sync: whether the gateway takes problem reports (absent: no)
  version?(state: VersionState): void; // with each sync and `wrong_version`: version-mismatch mode or not
  waiting?(queued: number[]): void; // the user messages that wait for their topic's run
  devices(items: Device[]): void;
  browser(sites: BrowserSite[]): void;
  connections(accounts: { email: string; services: string[] }[]): void; // every connected account, what each was given
  connect?(r: { url?: string; email?: string; error?: string }): void; // Connect's sign-in link, the address connected, or why not
  model(m: ModelListing): void;
  trace(seq: number, events: TraceEvent[]): void;
  step(task: string, event: TraceEvent): void; // a request's record as it happens
  fullResult?(part: FullResultPart): void;
  stats(s: Stats): void; // the computer's live diagnostics
  thermal?(t: Thermal): void;
  context?(c: LiveContext): void; // a topic's latest model call, for its context bar
  contexts?(list: LiveContext[]): void; // a sync's: every live context bar the computer holds
  uncompressed?(topic: number, text: string, why: string): void; // a compress request that didn't compress
  usage?(topic: number, u: TokenRow[]): void;
  seen?(topic: number, seq: number): void; // a topic was seen up to seq on one of the person's devices
  browserState?(s: BrowserState): void; // the Browser panel's page and whether it takes input
  browserFrame?(f: BrowserFrame): void; // an image of it: acknowledged once drawn
  error(code: string): void;
  revoked(): void;
  removed(): void;
  alert?(a: DeviceAlert): void; // a pop-up, not a chat item: closing it sends `alert_seen`
  report(msg: ReportReply): void;
}

const PING_EVERY_MS = 25_000;
const PONG_WAIT_MS = 5_000;
const CONNECT_WAIT_MS = 15_000;
const MAX_PATIENCE = 16;
const REVOKE_WAIT_MS = 10_000;
export const MAX_TEXT = 20_000;
export const NOT_SENT = "Your computer is offline.";
export const REFUSED = "Your computer didn't accept that.";
export const LOST = "The connection dropped. Try again.";

/** The authenticated connection and the end-to-end session with the computer. */
export class Client {
  ws: WebSocket | null = null;
  connected = false;
  computer = false;
  vapid = "";
  private hello: GatewayHello = { vapid: "", features: [] };
  last = 0;
  private retry = 1000;
  private retryTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private silenceTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private patience = 1;
  private stopped = false;
  private helloSent = false;
  private nonce = "";
  private received: Promise<void> = Promise.resolve();
  private mismatch: Mismatch | null = null; // version-mismatch mode: only the handshake goes on
  private asked: ((why: string) => void)[] = [];
  private ratchetSaved: Promise<void> = Promise.resolve();
  private outboxSent: Set<string> | null = null;
  private outboxSending: Promise<void> = Promise.resolve();
  private revokeHeard: ((heard: boolean) => void) | null = null;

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

  async halt(): Promise<void> {
    this.stop();
    await this.handled();
    await this.ratchetSaved;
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
    if (code === 4403 && !this.stopped) return this.revokeHeard ? void this.handled().then(() => this.revokeHeard?.(false)) : this.on.revoked();
    if (code === 4409) {
      this.stop();
      return this.on.error("other_tab");
    }
    if (!this.stopped) this.retryTimer = setTimeout(() => this.connect(), this.retry * (0.8 + Math.random() * 0.4));
    this.retry = Math.min(this.retry * 2, 60_000);
  }

  private expectFrame(ms: number): void {
    const ws = this.ws;
    this.silenceTimer ||= setTimeout(() => {
      this.patience = Math.min(this.patience * 2, MAX_PATIENCE);
      ws?.close();
      if (ws) this.closed(ws, 1006);
    }, ms * this.patience);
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
        this.hello = helloOf(f);
        this.nonce = c.b64e(c.randomBytes(32));
        const sig = c.sign(c.b64d(this.identity.keys.sigPriv, 32), enc.encode(`sha-device-v1|${f.nonce}|${this.dev}`));
        this.ws?.send(JSON.stringify({ t: "dev_auth", cert: this.identity.cert, sig: c.b64e(sig), nonce: this.nonce }));
        this.expectFrame(CONNECT_WAIT_MS);
        break;
      }
      case "ready":
        if (!gatewayProved(this.identity.pin, this.nonce, f, this.hello)) {
          // Something answers for the gateway's name without its key, or changed what it said: don't talk to it.
          this.stopped = true;
          this.ws?.close();
          return this.on.error("pin");
        }
        this.vapid = this.hello.vapid;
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
      await this.send({ t: "hello", name: this.identity.deviceName, version: APP_NAMED, ...(await this.pushField()) });
    }
    await this.send({ t: "sync_request", after: this.last, ...(this.last === 0 ? { days: cacheDays(this.settings) } : {}) });
  }

  private sendOutbox(): Promise<void> {
    const sendUnsent = async () => {
      for (const { ts: _ts, ...m } of this.outboxSent ? await this.store.outbox() : []) {
        if (!this.outboxSent?.has(m.cid) && (await this.send({ t: "say", ...m, text: m.text.slice(0, MAX_TEXT) }))) this.outboxSent?.add(m.cid);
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

  /** Encrypt and send one message; the ratchet is saved before the box leaves. */
  async send(message: object): Promise<boolean> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || !this.connected) return false;
    if (this.mismatch && !sendsInMode(this.mismatch, String((message as { t?: unknown }).t))) return false;
    let box: string;
    try {
      box = c.encryptJson(this.ratchet, message);
    } catch {
      return false;
    }
    if (!(await this.saveRatchet())) return false;
    ws.send(JSON.stringify({ t: "e2e", box }));
    return true;
  }

  async revokeThisDevice(waitMs = REVOKE_WAIT_MS): Promise<boolean> {
    if (!this.computer) return false;
    let hear: (heard: boolean) => void = () => {};
    const heard = new Promise<boolean>((resolve) => (hear = resolve));
    this.revokeHeard = hear;
    setTimeout(() => hear(false), waitMs);
    if (!(await this.send({ t: "revoke_device", device: this.dev }))) hear(false);
    const confirmed = await heard;
    this.revokeHeard = null;
    return confirmed;
  }

  private async saveRatchet(): Promise<boolean> {
    const state = this.ratchet.toJSON();
    let held = false;
    const write = async () => void (held = await this.store.putHeld("ratchet", state));
    await (this.ratchetSaved = this.ratchetSaved.then(write, write));
    if (!held && !this.stopped) {
      this.stop();
      this.on.error("other_tab");
    }
    return held;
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
    if (!(await this.saveRatchet())) return;
    // This app behind the computer: nothing from it counts but the handshake's sync, and errors.
    if (this.mismatch?.behind === "app" && msg.t !== "sync" && msg.t !== "error" && msg.t !== "revoked") return;
    // Anything the computer numbered for the chat is an item, whatever its type: kept and drawn the same way live
    // as from a sync, so a new kind of item can't be dropped on one path only (seen: titles, before).
    if (isItem(msg)) {
      const { item: _, ...it } = msg;
      await this.accept([it as unknown as Item], true);
      return;
    }
    switch (msg.t) {
      case "revoked":
        this.stop();
        if (this.revokeHeard) this.revokeHeard(true);
        else this.on.removed();
        break;
      case "sync": {
        this.patience = 1;
        // The computer's release first: this app behind it takes nothing from the sync.
        const computer = typeof msg.release === "number" && Number.isInteger(msg.release) ? msg.release : null;
        const state = servingState(this.release, computer);
        this.setMode(state);
        if (state.kind === "wrong") {
          this.answer(REFUSED);
          break;
        }
        if (typeof msg.start === "number") await this.dropBefore(msg.start);
        await this.accept(itemList(msg.items), false);
        if (Array.isArray(msg.topics)) {
          // The computer's record of what the screen shows now: kept, so it holds before the next sync too.
          const snap: Snapshot = { at: typeof msg.last === "number" ? msg.last : 0, list: msg.topics.filter((m: { topic?: unknown }) => typeof m?.topic === "number") };
          await this.store.put("topics", snap);
          this.on.topics(snap.list, snap.at);
        }
        this.on.waiting?.(seqList(msg.queued));
        // Every live context bar the computer holds: a topic it doesn't list shows what's kept with it
        this.on.contexts?.((Array.isArray(msg.context) ? msg.context : []).map(liveContext).filter((c: LiveContext | null): c is LiveContext => !!c));
        for (const v of Array.isArray(msg.usage) ? msg.usage : []) {
          const u = tokenRows(v?.models);
          if (u && count(v.topic)) this.on.usage?.(v.topic, u);
        }
        this.on.reports?.(msg.reports === true); // Feedback in the menu
        // A new device's days come in pages: ask for the one before the oldest item until the window is full.
        if (msg.more === true) {
          const seqs = itemList(msg.items).map((it) => it.seq);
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
        await this.store.unqueueEchoed(itemList(msg.items));
        this.on.history(itemList(msg.items), count(msg.topic) ? msg.topic : undefined, msg.more === true);
        break;
      case "rules":
        this.on.rules?.(textsOf(msg));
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
        this.on.security?.(places(msg.items), Object.fromEntries(Object.entries(msg).filter((e): e is [string, boolean] => typeof e[1] === "boolean")), strings(msg.blacklist), Array.isArray(msg.lan) ? strings(msg.lan) : undefined);
        break;
      case "devices":
        this.on.devices(deviceList(msg.items));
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
        this.on.connect?.({ url: typeof msg.url === "string" && HTTPS.test(msg.url) ? msg.url : undefined, email: str(msg.email), error: str(msg.error) });
        break;
      }
      case "model":
        this.on.model(modelChoices(msg));
        break;
      case "seen":
        if (typeof msg.topic === "number" && typeof msg.seq === "number") this.on.seen?.(msg.topic, msg.seq);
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
      case "compress_failed":
        if (typeof msg.topic === "number") this.on.uncompressed?.(msg.topic, typeof msg.text === "string" ? msg.text : "", typeof msg.why === "string" ? msg.why : "");
        break;
      case "cert":
        if (msg.cert && certValid(msg.cert, this.identity.pin) && msg.cert.device === this.dev) {
          this.identity = { ...this.identity, cert: msg.cert };
          await this.store.put("identity", this.identity);
        }
        break;
      case "report_draft":
      case "report_sent":
      {
        const reply = reportReply(msg);
        if (reply) this.on.report(reply);
        break;
      }
      case "alert":
        if (typeof msg.id === "string" && msg.id && typeof msg.kind === "string") {
          const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : "");
          const what = Array.isArray(msg.what) ? msg.what.filter(Array.isArray).slice(-10).map((c): [string, string] => [text(c[0]), text(c[1])]) : [];
          this.on.alert?.({ id: msg.id, kind: msg.kind, ts: typeof msg.ts === "number" ? msg.ts : 0, by: text(msg.by), name: text(msg.name), what });
        }
        break;
      case "error": {
        // Wrong-version mode: the computer serves nothing and says both releases with every answer.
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
    const fresh = itemList(items);
    await this.store.putItems(fresh);
    for (const it of fresh) if (it.t === "topic" && it.state === "deleted" && typeof it.topic === "number") await this.store.dropTopic(it.topic);
    await this.store.unqueueEchoed(fresh);
    for (const it of fresh) {
      if (it.seq > this.last) this.last = it.seq;
      this.on.item(it, live);
    }
    await this.store.put("last", this.last);
  }

  /** A message, in topic `topic` (the one open), or starting a new topic (0). */
  async say(text: string, image?: Photo, topic = 0, reply = false): Promise<string> {
    const cid = c.b64e(c.randomBytes(9)).replace(/[+/=]/g, "x");
    const said = { cid, text, ...(image ? { image } : {}), ...(topic ? { topic } : {}), ...(reply ? { reply: true as const } : {}) };
    await this.store.queue({ ...said, ts: Math.floor(Date.now() / 1000) });
    await this.sendOutbox();
    return cid;
  }
}
