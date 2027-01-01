// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import * as c from "./crypto";
import type { Store } from "./store";

const enc = new TextEncoder();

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

export type Message = { t: string; [k: string]: any };

export interface LinkEvents {
  status(s: { connected: boolean; computer: boolean }): void;
  computer(online: boolean): Promise<void>;
  message(msg: Message): Promise<void>;
  closed(): void;
  removed(): void;
  error(code: "pin" | "other_tab"): void;
}

const PING_EVERY_MS = 25_000;
const PONG_WAIT_MS = 5_000;
const CONNECT_WAIT_MS = 15_000;
const MAX_PATIENCE = 16;

export class Link {
  ws: WebSocket | null = null;
  connected = false;
  computer = false;
  vapid = "";
  patience = 1;
  stopped = false;
  private hello: GatewayHello = { vapid: "", features: [] };
  private retry = 1000;
  private retryTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private silenceTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private nonce = "";
  private received: Promise<void> = Promise.resolve();
  private ratchetSaved: Promise<void> = Promise.resolve();

  constructor(
    private store: Store,
    public identity: Identity,
    private ratchet: c.Ratchet,
    private on: LinkEvents,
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

  start(): void {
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
    this.on.closed();
    this.on.status({ connected: false, computer: false });
    if (code === 4403 && !this.stopped) return this.on.removed();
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
    await this.on.computer(online);
  }

  /** Encrypt and send one message; the ratchet is saved before the box leaves. */
  async send(message: object): Promise<boolean> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || !this.connected) return false;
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

  private async receive(box: string): Promise<void> {
    let msg: Message;
    try {
      msg = c.decryptJson(this.ratchet, box);
    } catch {
      return; // not from our computer, or tampered: drop it
    }
    if (!(await this.saveRatchet())) return;
    await this.on.message(msg);
  }
}
