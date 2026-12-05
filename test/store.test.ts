// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, pruneCache } from "../src/client";
import { Store } from "../src/store";

describe("the device's cache (SPEC §7.5)", () => {
  it("drops chat items without a topic number once, keeping the rest", async () => {
    const store = await Store.open();
    await store.putItems([
      { seq: 1, ts: 1, t: "note", text: "A new device was paired." },
      { seq: 2, ts: 2, t: "msg", role: "me", text: "hi", topic: 1 },
      { seq: 3, ts: 3, t: "topic", topic: 1, title: "", state: "" },
      { seq: 4, ts: 4, t: "note", text: "in a topic", topic: 1 },
    ]);
    await store.dropTopicless();
    expect((await store.items()).map((it) => it.seq)).toEqual([2, 3, 4]);
    await store.putItems([{ seq: 5, ts: 5, t: "note", text: "later" }]);
    await store.dropTopicless(); // once: done already
    expect((await store.items()).map((it) => it.seq)).toEqual([2, 3, 4, 5]);
  });
});

describe("pruning the cache (SPEC §7.5, §6.6)", () => {
  const old = Math.floor(Date.now() / 1000) - 10 * 86400;
  const fresh = Math.floor(Date.now() / 1000);
  const fill = async () => {
    const store = await Store.open();
    await store.clearItems();
    await store.putItems([
      { seq: 1, ts: old, t: "approval", id: "done", topic: 1 },
      { seq: 2, ts: old, t: "approval", id: "open", topic: 1 },
      { seq: 3, ts: old, t: "topic", topic: 1, title: "", state: "" },
      { seq: 4, ts: old, t: "approval_state", id: "done", state: "approved" },
      { seq: 5, ts: fresh, t: "msg", role: "me", text: "hi", topic: 1 },
    ]);
    return store;
  };

  it("prunes every old item alike, keeping only a card the computer says is open", async () => {
    const store = await fill();
    await store.put("topics", { at: 5, list: [{ topic: 1, title: "", state: "", open_card: "open" }] });
    await pruneCache(store, DEFAULT_SETTINGS);
    expect((await store.items()).map((it) => it.seq)).toEqual([2, 5]);
  });

  it("from a computer before the record, keeps cards and topic items as before", async () => {
    const store = await fill();
    await store.put("topics", { at: 5, list: [{ topic: 1, title: "", state: "" }] });
    await pruneCache(store, DEFAULT_SETTINGS);
    expect((await store.items()).map((it) => it.seq)).toEqual([1, 2, 3, 5]);
  });
});
