// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { describe, expect, it } from "vitest";
import { Client, DEFAULT_SETTINGS, HISTORY_CHOICES, browserSites, isItem, cacheDays, gatewayProved, modelChoices, traceEvents, traceTime, parsePairLink, shortFingerprint } from "../src/client";
import { ed25519 } from "@noble/curves/ed25519.js";
import * as c from "../src/crypto";
import { places, sorted } from "../src/security";

const b64url = (b: Uint8Array) => c.b64e(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const link = (gw: string) =>
  "#pair=" + b64url(new TextEncoder().encode(JSON.stringify({ v: 1, gw, pin: "x", fp: "AAAA", code: "ABC-DEF", psk: "p", name: "N", home: "H" })));

describe("pairing links (SPEC §6.4)", () => {
  it("need wss, except for a gateway on this machine", () => {
    expect(parsePairLink(link("wss://gateway.example/v1/device")).gw).toContain("wss://");
    expect(parsePairLink(link("ws://127.0.0.1:8700/v1/device")).gw).toContain("127.0.0.1");
    expect(() => parsePairLink(link("ws://gateway.example/v1/device"))).toThrow(/secure/);
  });
  it("short fingerprints match the computer's (`sha status`)", () => {
    const fp = b64url(Uint8Array.from({ length: 32 }, (_, i) => i));
    expect(shortFingerprint(fp)).toBe("AAAQ EAYE AUDA OCAJ"); // same value as the Python test
  });
});

describe("Security → Your browser (SPEC §3.4, §7.4)", () => {
  it("shows only well-formed sites from the computer", () => {
    expect(browserSites([{ site: "waitrose.com" }, { site: "news.example" }, { site: 5 }, null, "x"])).toEqual([{ site: "waitrose.com" }, { site: "news.example" }]);
    expect(browserSites(undefined)).toEqual([]);
  });
});

describe("Security (SPEC §5.7)", () => {
  it("sorts by name, asked or trust, either way, ties in the computer's order", () => {
    const p = (name: string, count: number, level: string) => ({ dest: name, name, how: "", count, last: 0, level, levels: ["ask", "read", "write"], person: false, members: [] });
    const rows = [p("b.com", 5, "write"), p("A.com", 9, "ask"), p("c.com", 5, "read")];
    const names = (key: "name" | "count" | "trust", down: boolean) => sorted(rows, { key, down }).map((x) => x.name);
    expect(sorted(rows, null)).toBe(rows);
    expect(names("name", false)).toEqual(["A.com", "b.com", "c.com"]);
    expect(names("count", true)).toEqual(["A.com", "b.com", "c.com"]); // 9, then the two 5s as they came
    expect(names("count", false)).toEqual(["b.com", "c.com", "A.com"]);
    expect(names("trust", true)).toEqual(["b.com", "c.com", "A.com"]);
  });

  it("keeps only well-formed places, in the computer's order", () => {
    const raw = [
      { dest: "site:waitrose.com", name: "waitrose.com", how: "site", count: 9, last: 1, level: "write", levels: ["ask", "read", "write"] },
      { dest: "chat:whatsapp.com:Natalia", name: "Natalia", how: "whatsapp.com, email", count: 3, level: "bogus", levels: ["ask", "message"], person: true, members: [{ dest: "chat:whatsapp.com:Natalia", name: "Natalia", how: "whatsapp.com" }, { dest: "email:n@x.com", name: "n@x.com", how: "email" }, { dest: 5 }] },
      { dest: 5, name: "x", count: 1, levels: [] },
      null,
    ];
    expect(places(raw)).toEqual([
      { dest: "site:waitrose.com", name: "waitrose.com", how: "site", count: 9, last: 1, level: "write", levels: ["ask", "read", "write"], person: false, members: [] },
      { dest: "chat:whatsapp.com:Natalia", name: "Natalia", how: "whatsapp.com, email", count: 3, last: 0, level: "ask", levels: ["ask", "message"], person: true, members: [{ dest: "chat:whatsapp.com:Natalia", name: "Natalia", how: "whatsapp.com" }, { dest: "email:n@x.com", name: "n@x.com", how: "email" }] },
    ]);
    expect(places(undefined)).toEqual([]);
  });
});

describe("Settings → Model (SPEC §3.2)", () => {
  it("shows only well-formed models from the computer", () => {
    expect(
      modelChoices({ current: "qwen3.5-9b", choices: [{ id: "qwen3.5-9b", name: "Qwen3.5 9B", note: "Faster", ready: true }, { id: "x", name: 5 }, null, { id: "y", name: "Y", ready: "yes" }] }),
    ).toEqual({ current: "qwen3.5-9b", choices: [{ id: "qwen3.5-9b", name: "Qwen3.5 9B", note: "Faster", ready: true }, { id: "y", name: "Y", note: "", ready: false }] });
    expect(modelChoices(undefined)).toEqual({ current: "", choices: [] });
  });

  it("reads sizes, what fits and the download going on", () => {
    const m = modelChoices({
      current: "a",
      choices: [{ id: "a", name: "A", note: "", ready: true, size: 23e9, fits: true }, { id: "b", name: "B", note: "", ready: false, size: 13e9, fits: false }, { id: "c", name: "C", ready: false, size: -1 }],
      download: { model: "b", done: 3.1e9, total: 14e9, state: "downloading", extra: "x" },
    });
    expect(m.choices.map((c) => [c.size, c.fits])).toEqual([[23e9, true], [13e9, false], [undefined, undefined]]);
    expect(m.download).toEqual({ model: "b", done: 3.1e9, total: 14e9, state: "downloading" });
    expect(modelChoices({ current: "a", choices: [], download: { model: "b", state: "error", code: "no_space", need: 16e9, free: 9e9 } }).download).toEqual({ model: "b", done: 0, total: 0, state: "error", code: "no_space", need: 16e9, free: 9e9 });
    expect(modelChoices({ current: "a", choices: [], download: { model: "b", state: "paused" } }).download).toBeUndefined();
  });
});

describe("a message's details (SPEC §3.8)", () => {
  it("keeps well-formed records and reads the transcript's times", () => {
    expect(traceEvents([{ ts: "2026-11-23T08:41:02+0000", kind: "model", ms: 900 }, { kind: "tool" }, null, "x"])).toEqual([{ ts: "2026-11-23T08:41:02+0000", kind: "model", ms: 900 }]);
    expect(traceEvents(undefined)).toEqual([]);
    expect(traceTime("2026-11-23T08:41:02+0000")).toBe(Date.UTC(2026, 10, 23, 8, 41, 2));
    expect(traceTime("2026-11-23T08:41:02-0130")).toBe(Date.UTC(2026, 10, 23, 10, 11, 2));
  });
});

describe("the gateway's proof (SPEC §6.3)", () => {
  it("accepts only a signature by the pinned key over our nonce", () => {
    const priv = c.randomBytes(32);
    const pin = c.b64e(ed25519.getPublicKey(priv));
    const nonce = c.b64e(c.randomBytes(32));
    const sig = c.b64e(c.sign(priv, new TextEncoder().encode("sha-gateway-v1|" + nonce)));
    expect(gatewayProved(pin, nonce, sig)).toBe(true);
    expect(gatewayProved(pin, c.b64e(c.randomBytes(32)), sig)).toBe(false);
    expect(gatewayProved(pin, nonce, undefined)).toBe(false);
    const other = c.b64e(ed25519.getPublicKey(c.randomBytes(32)));
    expect(gatewayProved(other, nonce, sig)).toBe(false);
  });
});

describe("history (SPEC §3.8.10-15, §7.5)", () => {
  it("keeps 5 days on the device, or 1 when the person keeps a day", () => {
    expect(cacheDays({ ...DEFAULT_SETTINGS })).toBe(5);
    expect(cacheDays({ ...DEFAULT_SETTINGS, historyDays: null })).toBe(5);
    expect(cacheDays({ ...DEFAULT_SETTINGS, historyDays: 7 })).toBe(5);
    expect(cacheDays({ ...DEFAULT_SETTINGS, historyDays: 1 })).toBe(1);
  });
  it("offers exactly the lengths the computer accepts", () => {
    expect(HISTORY_CHOICES.map(([d]) => d)).toEqual([null, 365, 90, 30, 7, 1]);
  });
});

describe("chat items (SPEC §6.5)", () => {
  it("anything the computer marks as an item is kept, live too; control frames aren't", () => {
    expect(isItem({ t: "a_kind_added_later", seq: 9, item: true })).toBe(true); // no list to forget to update
    expect(isItem({ t: "approval", seq: 9 })).toBe(true); // a computer from before the mark
    expect(isItem({ t: "trace", seq: 9, events: [] })).toBe(false); // has a seq, but isn't an item
    expect(isItem({ t: "typing" })).toBe(false);
    expect(isItem({ t: "msg", item: true })).toBe(false); // an item has a number
  });
});

describe("pop-ups (SPEC §6.6)", () => {
  it("an alert goes to on.alert and isn't kept as an item", async () => {
    const kept: unknown[] = [];
    const alerts: unknown[] = [];
    const items: unknown[] = [];
    const store = { put: async () => undefined, putItems: async (x: unknown[]) => void kept.push(...x) };
    const ratchet = { decrypt: (b: Uint8Array) => b, toJSON: () => ({}) };
    const on = { alert: (a: unknown) => alerts.push(a), item: (it: unknown) => items.push(it) };
    const client = new Client(store as never, {} as never, ratchet as never, DEFAULT_SETTINGS, on as never, null);
    const box = (m: object) => c.b64e(new TextEncoder().encode(JSON.stringify(m)));
    await (client as unknown as { receive(b: string): Promise<void> }).receive(box({ t: "alert", id: "a1", kind: "device_paired", ts: 5 }));
    expect(alerts).toEqual([{ id: "a1", kind: "device_paired", ts: 5 }]);
    expect(kept).toEqual([]);
    expect(items).toEqual([]);
  });
});

describe("Security filter (SPEC §5.7)", () => {
  it("keeps the rows where every word typed is in the name, the channel or the address, linked ones included", async () => {
    const { matches } = await import("../src/security");
    const row = (name: string, dest: string, how = "site", members: { dest: string; name: string; how: string }[] = []) =>
      ({ dest, name, how, count: 1, last: 0, level: "ask", levels: ["ask"], person: false, members });
    expect(matches(row("web.whatsapp.com", "site:web.whatsapp.com"), "whatsapp")).toBe(true);
    expect(matches(row("Natalia", "chat:whatsapp.com:Natalia", "whatsapp.com"), "whats nat")).toBe(true);
    expect(matches(row("waitrose.com", "site:waitrose.com"), "whatsapp")).toBe(false);
    const linked = row("Sam", "email:sam@example.com", "email", [{ dest: "chat:whatsapp.com:Sam", name: "Sam", how: "whatsapp.com" }]);
    expect(matches(linked, "whatsapp")).toBe(true);
  });
});

describe("the sync's list of topics (SPEC §6.6)", () => {
  it("is kept with the item it was made at, and handed on whole", async () => {
    const put: Record<string, unknown> = {};
    const got: unknown[] = [];
    const store = { put: async (k: string, v: unknown) => void (put[k] = v), putItems: async () => undefined, dropBefore: async () => undefined };
    const ratchet = { decrypt: (b: Uint8Array) => b, toJSON: () => ({}) };
    const on = { item: () => undefined, topics: (list: unknown, at: unknown) => got.push([list, at]), historyStart: () => undefined };
    const client = new Client(store as never, {} as never, ratchet as never, DEFAULT_SETTINGS, on as never, null);
    const box = (m: object) => c.b64e(new TextEncoder().encode(JSON.stringify(m)));
    const list = [{ topic: 1, title: "A", state: "", last: 5, open_card: "c1" }];
    await (client as unknown as { receive(b: string): Promise<void> }).receive(box({ t: "sync", items: [], last: 42, start: 1, topics: [...list, { title: "no number" }] }));
    expect(put.topics).toEqual({ at: 42, list });
    expect(got).toEqual([[list, 42]]);
  });
});

describe("the context bar, live (SPEC §7.4 \"The prompt bar\", §6.5 `context`)", () => {
  const harness = () => {
    const got: unknown[] = [];
    const store = { put: async () => undefined, putItems: async () => undefined, dropBefore: async () => undefined };
    const ratchet = { decrypt: (b: Uint8Array) => b, toJSON: () => ({}) };
    const on = { item: () => undefined, topics: () => undefined, historyStart: () => undefined, context: (x: unknown) => got.push(x) };
    const client = new Client(store as never, {} as never, ratchet as never, DEFAULT_SETTINGS, on as never, null);
    const box = (m: object) => c.b64e(new TextEncoder().encode(JSON.stringify(m)));
    const receive = (m: object) => (client as unknown as { receive(b: string): Promise<void> }).receive(box(m));
    return { got, receive };
  };

  it("hands on each mid-task value, dropping what's malformed and what it doesn't know", async () => {
    const { got, receive } = harness();
    const value = { topic: 3, tokens: 1200, window: 32768, parts: [["system", 700], ["request", 500], ["bad"]], cached: 1000, new: 200, read: 875, write: 32, step: 2, steps: 40, cuts: 0, kept: 1, sub: { n: 1, of: 4 }, model: "m" };
    await receive({ t: "context", ...value, later: "a newer computer's field" });
    await receive({ t: "context", topic: 3, tokens: "lots", window: 32768 });
    expect(got).toEqual([{ ...value, parts: [["system", 700], ["request", 500]] }]);
  });

  it("takes each topic's latest from the sync, for an app that reconnects mid-task", async () => {
    const { got, receive } = harness();
    await receive({ t: "sync", items: [], last: 1, start: 1, topics: [], context: [{ topic: 2, tokens: 10, window: 100 }, { topic: 0 }] });
    expect(got).toEqual([{ topic: 2, tokens: 10, window: 100 }]);
  });

  it("a sync from a computer before it has none, and nothing breaks", async () => {
    const { got, receive } = harness();
    await receive({ t: "sync", items: [], last: 1, start: 1, topics: [] });
    expect(got).toEqual([]);
  });
});

describe("Feedback in the menu (SPEC §7.7.11)", () => {
  const harness = () => {
    const got: boolean[] = [];
    const store = { put: async () => undefined, putItems: async () => undefined, dropBefore: async () => undefined };
    const ratchet = { decrypt: (b: Uint8Array) => b, toJSON: () => ({}) };
    const on = { item: () => undefined, topics: () => undefined, historyStart: () => undefined, reports: (x: boolean) => got.push(x) };
    const client = new Client(store as never, {} as never, ratchet as never, DEFAULT_SETTINGS, on as never, null);
    const box = (m: object) => c.b64e(new TextEncoder().encode(JSON.stringify(m)));
    const receive = (m: object) => (client as unknown as { receive(b: string): Promise<void> }).receive(box(m));
    return { got, receive };
  };

  it("is on only when the sync says the gateway takes reports; off when it says nothing (an older computer or gateway)", async () => {
    const { got, receive } = harness();
    await receive({ t: "sync", items: [], last: 1, start: 1, topics: [], reports: true });
    await receive({ t: "sync", items: [], last: 1, start: 1, topics: [] });
    await receive({ t: "sync", items: [], last: 1, start: 1, topics: [], reports: "yes" });
    expect(got).toEqual([true, false, false]);
  });
});

describe("Your Prompt and Wakeups (SPEC §3.5.19-33, §6.5 `memories`, `rules`)", () => {
  it("hands on the rules with the memories and after each save, and drops what isn't text", async () => {
    const got: unknown[] = [];
    const store = { put: async () => undefined, putItems: async () => undefined, dropBefore: async () => undefined };
    const ratchet = { decrypt: (b: Uint8Array) => b, toJSON: () => ({}) };
    const on = { memories: (_: unknown, __: unknown, rules: unknown) => got.push(["memories", rules]), rules: (t: unknown) => got.push(["rules", t]) };
    const client = new Client(store as never, {} as never, ratchet as never, DEFAULT_SETTINGS, on as never, null);
    const receive = (m: object) => (client as unknown as { receive(b: string): Promise<void> }).receive(c.b64e(new TextEncoder().encode(JSON.stringify(m))));
    await receive({ t: "memories", items: [], topics: [], rules: "Ask first.", wakeups: "Never ask." });
    await receive({ t: "memories", items: [], topics: [], rules: "Ask first." }); // a computer from before Wakeups
    await receive({ t: "memories", items: [], topics: [] }); // an older one
    await receive({ t: "rules", text: "Ask first, always.", wakeups: "" });
    await receive({ t: "rules", text: 5, wakeups: 6 });
    expect(got).toEqual([
      ["memories", { text: "Ask first.", wakeups: "Never ask." }],
      ["memories", { text: "Ask first." }],
      ["memories", {}],
      ["rules", { text: "Ask first, always.", wakeups: "" }],
    ]);
  });
});
