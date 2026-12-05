// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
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
