// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
//
// Storage on the device: IndexedDB, for this origin only. Everything sensitive (keys, ratchet
// state, the message cache, the outbox) is encrypted at rest with a non-extractable AES-256-GCM key that
// never leaves the browser's key store. The device is a cache, never the record: the computer keeps the
// transcript.

import type { Band } from "./hue";

const DB_NAME = "sha";
const DB_VERSION = 1;
const enc = new TextEncoder();
const dec = new TextDecoder();

/** A message waiting to be sent: its text and, optionally, a photo. Encrypted like the rest. */
export interface Photo {
  mime: string;
  b64: string;
}
export interface Queued {
  cid: string;
  text: string;
  ts: number;
  image?: Photo;
  topic?: number; // the topic it was typed in; none: it starts a new one
  reply?: true;
  typed?: true;
}

export interface Item {
  seq: number;
  ts: number;
  t: string;
  [k: string]: unknown;
}

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function storageKey(db: IDBDatabase): Promise<CryptoKey> {
  const kept = () => request(db.transaction("keys").objectStore("keys").get("storage")) as Promise<CryptoKey | undefined>;
  const found = await kept();
  if (found) return found;
  const fresh = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const tx = db.transaction("keys", "readwrite");
  tx.objectStore("keys").add(fresh, "storage");
  const added = await done(tx).then(
    () => true,
    () => false,
  );
  const key = added ? fresh : await kept();
  if (!key) throw new Error("No storage key");
  return key;
}

const SESSION_HOLDER = "session-holder";
const briefOf = (it: Item): Item => ({ seq: it.seq, ts: it.ts, t: it.t, topic: it.topic, id: it.id });

/** An item the chat shows, as sha_local/titles.py SHOWN: a message, a card, a run's row, a thing done. */
export const shown = (it: Item) => it.t === "msg" || it.t === "approval" || it.t === "steps" || it.t === "act" || it.t === "note";

export class Store {
  private briefs: Map<number, Item> | null = null;
  private session: string | null = null;

  private constructor(
    private db: IDBDatabase,
    private key: CryptoKey,
  ) {}

  static async open(onDeleted: () => void = () => {}): Promise<Store> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore("keys"); // the storage key (a non-extractable CryptoKey)
        d.createObjectStore("meta"); // encrypted records by name
        d.createObjectStore("items"); // encrypted cache items by seq
        d.createObjectStore("outbox"); // encrypted unsent messages by cid
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    db.onversionchange = () => {
      db.close();
      onDeleted();
    };
    return new Store(db, await storageKey(db));
  }

  private async seal(value: unknown): Promise<ArrayBuffer> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.key, enc.encode(JSON.stringify(value)));
    const out = new Uint8Array(12 + ct.byteLength);
    out.set(iv);
    out.set(new Uint8Array(ct), 12);
    return out.buffer;
  }

  private async open<T>(data: ArrayBuffer | undefined): Promise<T | undefined> {
    if (!data) return undefined;
    const bytes = new Uint8Array(data);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, this.key, bytes.slice(12));
    return JSON.parse(dec.decode(pt)) as T;
  }

  async get<T>(name: string): Promise<T | undefined> {
    return this.open<T>(await request(this.db.transaction("meta").objectStore("meta").get(name)));
  }

  async put(name: string, value: unknown): Promise<void> {
    const sealed = await this.seal(value);
    const tx = this.db.transaction("meta", "readwrite");
    tx.objectStore("meta").put(sealed, name);
    await done(tx);
  }

  async holdSession(): Promise<void> {
    this.session = crypto.randomUUID();
    const tx = this.db.transaction("meta", "readwrite");
    tx.objectStore("meta").put(this.session, SESSION_HOLDER);
    await done(tx);
  }

  async putHeld(name: string, value: unknown): Promise<boolean> {
    const sealed = await this.seal(value);
    const tx = this.db.transaction("meta", "readwrite");
    const meta = tx.objectStore("meta");
    const holder = meta.get(SESSION_HOLDER);
    let held = false;
    holder.onsuccess = () => {
      held = holder.result === this.session;
      if (held) meta.put(sealed, name);
    };
    await done(tx);
    return held;
  }

  async putItems(items: Item[]): Promise<void> {
    const sealed = await Promise.all(items.map((i) => this.seal(i)));
    const tx = this.db.transaction("items", "readwrite");
    items.forEach((it, i) => tx.objectStore("items").put(sealed[i], it.seq));
    await done(tx);
    for (const it of items) this.briefs?.set(it.seq, briefOf(it));
  }

  async items(): Promise<Item[]> {
    const all = (await request(this.db.transaction("items").objectStore("items").getAll())) as ArrayBuffer[];
    const out = ((await Promise.all(all.map((d) => this.open<Item>(d)))).filter(Boolean) as Item[]).sort((a, b) => a.seq - b.seq);
    this.briefs = new Map(out.map((it) => [it.seq, briefOf(it)]));
    return out;
  }

  holds(seq: number): boolean {
    return !!this.briefs?.has(seq);
  }

  private async drop(which: (it: Item) => boolean): Promise<void> {
    if (!this.briefs) await this.items();
    const gone = [...this.briefs!.values()].filter(which);
    const tx = this.db.transaction("items", "readwrite");
    for (const it of gone) tx.objectStore("items").delete(it.seq);
    await done(tx);
    for (const it of gone) this.briefs?.delete(it.seq);
  }

  prune(cutoff: number, keep: (it: Item) => boolean = () => false): Promise<void> {
    return this.drop((it) => it.ts < cutoff && !keep(it));
  }

  dropTopic(topic: number): Promise<void> {
    return this.drop((it) => it.topic === topic && it.t !== "topic");
  }

  async dropTopicless(): Promise<void> {
    if (await this.get<boolean>("topicless_dropped")) return;
    await this.drop((it) => shown(it) && !(typeof it.topic === "number" && it.topic > 0));
    await this.put("topicless_dropped", true);
  }

  async dropBefore(start: number): Promise<void> {
    const tx = this.db.transaction("items", "readwrite");
    tx.objectStore("items").delete(IDBKeyRange.upperBound(start, true));
    await done(tx);
    for (const seq of [...(this.briefs?.keys() ?? [])]) if (seq < start) this.briefs?.delete(seq);
  }

  async outbox(): Promise<Queued[]> {
    const all = (await request(this.db.transaction("outbox").objectStore("outbox").getAll())) as ArrayBuffer[];
    const out = await Promise.all(all.map((d) => this.open<Queued>(d)));
    return (out.filter(Boolean) as Queued[]).sort((a, b) => a.ts - b.ts);
  }

  async queue(entry: Queued): Promise<void> {
    const sealed = await this.seal(entry);
    const tx = this.db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").put(sealed, entry.cid);
    await done(tx);
  }

  async unqueueEchoed(items: Item[]): Promise<void> {
    const cids = items.filter((it) => it.t === "msg" && it.role === "me" && typeof it.cid === "string").map((it) => it.cid as string);
    if (!cids.length) return;
    const tx = this.db.transaction("outbox", "readwrite");
    for (const cid of cids) tx.objectStore("outbox").delete(cid);
    await done(tx);
  }

  async clearItems(): Promise<void> {
    const tx = this.db.transaction("items", "readwrite");
    tx.objectStore("items").clear();
    await done(tx);
    this.briefs?.clear();
  }

  async clearPairing(): Promise<void> {
    const tx = this.db.transaction(["meta", "items", "outbox"], "readwrite");
    for (const name of ["meta", "items", "outbox"]) tx.objectStore(name).clear();
    if (this.session) tx.objectStore("meta").put(this.session, SESSION_HOLDER);
    await done(tx);
    this.briefs?.clear();
  }

  /** Unpair: delete everything, including the storage key. */
  async wipe(): Promise<void> {
    this.db.close();
    forgetLook();
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.deleteDatabase(DB_NAME);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
    });
  }
}

// The look (colour, appearance and text size), also kept in plain localStorage: the one record read at once, before
// the page's first paint and before the browser reads its web app manifest, which an IndexedDB read can't be.
// It holds only these choices, nothing private; the settings record in IndexedDB stays the source.
const LOOK = "sha-look";
export interface Look {
  theme?: string;
  band?: Band;
  appearance?: "auto" | "light" | "dark";
  size?: "small" | "normal" | "large";
  vars?: Record<string, string>;
}

export function readLook(): Look {
  try {
    const v = JSON.parse(localStorage.getItem(LOOK) ?? "{}") as Look;
    return { theme: typeof v.theme === "string" ? v.theme : undefined, appearance: v.appearance, size: v.size };
  } catch {
    return {};
  }
}

export function saveLook(look: Look): void {
  try {
    localStorage.setItem(LOOK, JSON.stringify(look));
  } catch {
    // no storage (private mode): the look comes from IndexedDB a moment later
  }
}

function forgetLook(): void {
  try {
    localStorage.removeItem(LOOK);
  } catch {
    // nothing kept
  }
}
