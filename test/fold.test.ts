// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { describe, expect, it } from "vitest";
import { dayWords, groups, lastTime, topicsOf } from "../src/fold";
import type { Item } from "../src/store";

const T = new Date(2026, 10, 24, 9, 0).getTime() / 1000; // 24 Nov, 09:00 local
const min = 60;
let n = 0;
const me = (topic: number, ts: number, text = "hello there") => ({ seq: ++n, ts, t: "msg", role: "me", text, topic }) as Item;
const sha = (topic: number, ts: number, text = "ok") => ({ seq: ++n, ts, t: "msg", role: "sha", text, topic }) as Item;
const meta = (topic: number, extra: Record<string, unknown> = {}) => ({ seq: ++n, ts: T, t: "topic", topic, title: "", state: "", ...extra }) as Item;

describe("topics (SPEC §4.1)", () => {
  it("shows the note that older messages left sha's view in its topic, without making it new (SPEC §4.1)", () => {
    n = 0;
    const said = [me(1, T), sha(1, T + 1)];
    const note = { seq: ++n, ts: T + 5, t: "note", text: "Older messages here are out of sha's view now; it reads them again when it needs to.", topic: 1 } as Item;
    const items = [...said, note];
    const synced = new Map([[1, { topic: 1, title: "", state: "", seen: 2 }]]);
    const [topic] = topicsOf(items, synced, new Set());
    expect(topic.items.map((it) => it.t)).toEqual(["msg", "msg", "note"]);
    expect(topic.unseen).toEqual([]);
  });
  it("draws no topic for a chat item without a topic number: no \"Untitled\" (SPEC §7.4)", () => {
    n = 0;
    const loose = { seq: ++n, ts: T, t: "note", text: "A new device was paired." } as Item;
    const zero = { seq: ++n, ts: T, t: "msg", role: "sha", text: "hi", topic: 0 } as Item;
    const list = topicsOf([loose, zero, me(1, T + 1)], new Map(), new Set());
    expect(list.map((t) => t.n)).toEqual([1]);
  });

  it("is new for what sha said or asked after the person's mark, never for ✓ lines (SPEC §4.1 \"Seen\")", () => {
    n = 0;
    const act = (topic: number) => ({ seq: ++n, ts: T, t: "act", text: "Opened fedex.com", topic }) as Item;
    const card = (topic: number) => ({ seq: ++n, ts: T, t: "approval", id: "a1", title: "Open fedex.com?", topic }) as Item;
    const items = [me(1, T), sha(1, T + 1), act(1), me(2, T + 2), act(2), act(2), card(3)];
    const synced = new Map([[1, { topic: 1, title: "", state: "", seen: 1 }]]);
    const unseen = (seen = new Map<number, number>()) => Object.fromEntries(topicsOf(items, synced, new Set(), seen).map((t) => [t.n, t.unseen]));
    expect(unseen()).toEqual({ 1: [2], 2: [], 3: [7] });
    expect(unseen(new Map([[1, 2]]))).toEqual({ 1: [], 2: [], 3: [7] }); // seen here or on another device
  });

  it("keeps the furthest seen mark: a topic item's older mark doesn't bring old news back after a reload", () => {
    n = 0;
    const items = [me(1, T), meta(1, { seen: 0 }), sha(1, T + 1), sha(1, T + 2)];
    const synced = new Map([[1, { topic: 1, title: "", state: "", seen: 4 }]]); // read since, as the computer keeps it
    expect(topicsOf(items, synced, new Set())[0].unseen).toEqual([]);
    const later = [...items, meta(1, { seen: 3, title: "Parcel" }), sha(1, T + 3)];
    const [t] = topicsOf(later, synced, new Set());
    expect([t.title, t.unseen]).toEqual(["Parcel", [6]]);
  });

  it("orders topics by their last message, titled by the computer or by the first words", () => {
    n = 0;
    const items = [me(1, T, "where is my evri parcel"), sha(1, T + min), me(2, T + 10 * min, "weather in Lisbon?"), sha(2, T + 11 * min), meta(2, { title: "Lisbon weather" })];
    expect(topicsOf(items, new Map(), new Set()).map((t) => [t.n, t.title])).toEqual([
      [1, "where is my evri parcel"],
      [2, "Lisbon weather"],
    ]);
    // A new message in topic 1 moves it to the end.
    items.push(me(1, T + 30 * min, "and when?"));
    expect(topicsOf(items, new Map(), new Set()).map((t) => t.n)).toEqual([2, 1]);
  });

  it("takes the latest topic item, over the sync's list", () => {
    n = 0;
    const synced = new Map([[1, { topic: 1, title: "Old", state: "waiting" }]]);
    const items = [me(1, T), meta(1, { title: "Parcel", state: "done" })];
    const [t] = topicsOf(items, synced, new Set());
    expect([t.title, t.state]).toEqual(["Parcel", "done"]);
    expect(topicsOf([me(1, T)], synced, new Set())[0].state).toBe("waiting");
  });

  it("puts only the topics with a card not answered under Needs input, last; a question alone isn't", () => {
    n = 0;
    const card = { seq: 0, ts: T + 2 * min, t: "approval", id: "c1", topic: 2, title: "Book it?" } as Item;
    const items = [me(1, T), meta(1, { state: "waiting", question: "Which day?" }), me(2, T + min)];
    card.seq = ++n;
    items.push(card, me(3, T + 3 * min));
    const list = topicsOf(items, new Map(), new Set());
    const g = groups(list, () => "Today");
    expect(g.map((x) => [x.label, x.topics.map((t) => t.n)])).toEqual([
      ["Today", [1, 3]],
      ["Needs input", [2]],
    ]);
    expect(list.find((t) => t.n === 2)?.question).toBe("Book it?");
    // The card answered: topic 2 goes back to its day.
    const answered = topicsOf(items, new Map(), new Set(["c1"]));
    expect(groups(answered, () => "Today")[0].topics.map((t) => t.n)).toEqual([1, 2, 3]);
  });

  it("groups by the day of the last message", () => {
    n = 0;
    const day = 24 * 60 * min;
    const list = topicsOf([me(1, T - day), me(2, T - day + min), me(3, T)], new Map(), new Set());
    expect(groups(list, (ts) => (ts < T - 60 ? "Yesterday" : "Today")).map((g) => [g.label, g.topics.length])).toEqual([
      ["Yesterday", 2],
      ["Today", 1],
    ]);
  });
});

describe("a topic's last activity (SPEC §7.4.10)", () => {
  const day = 24 * 60 * min;
  const today = (ts: number) => (ts < T - 60 ? "Yesterday" : "Today");
  const order = (items: Item[], synced = new Map()) => groups(topicsOf(items, synced, new Set(["c1"])), today).map((g) => [g.label, g.topics.map((t) => t.n)]);

  it("moves a topic to today and to the end on anything in it: a card, its answer, a ✓ line, a run's row", () => {
    n = 0;
    const base = [me(1, T - day), sha(1, T - day + min), me(2, T - day + 2 * min)];
    expect(order(base)).toEqual([["Yesterday", [1, 2]]]);
    const card = { seq: ++n, ts: T, t: "approval", id: "c1", title: "Open fedex.com?", topic: 1 } as Item;
    const state = { seq: ++n, ts: T, t: "approval_state", id: "c1", state: "approved", topic: 1 } as Item;
    const act = { seq: ++n, ts: T, t: "act", text: "Opened fedex.com", topic: 1 } as Item;
    const steps = { seq: ++n, ts: T, t: "steps", task: "t1", check: true, topic: 1 } as Item;
    for (const it of [card, state, act, steps]) expect(order([...base, it])).toEqual([["Yesterday", [2]], ["Today", [1]]]);
    const [line] = topicsOf([...base, act], new Map(), new Set()).filter((t) => t.n === 1);
    expect(line.last).toBe(T); // the line's time too
  });

  it("moves a topic to today on the computer's last: a wakeup that started or reported", () => {
    n = 0;
    const base = [me(1, T - day), me(2, T - day + min)];
    const synced = new Map([
      [1, { topic: 1, title: "Parcel", state: "", last: T - day, seen: 0, news: 0, open_card: null }],
      [2, { topic: 2, title: "Lisbon", state: "", last: T - day + min, seen: 0, news: 0, open_card: null }],
    ]);
    expect(order(base, synced)).toEqual([["Yesterday", [1, 2]]]);
    const woke = meta(1, { title: "Parcel", last: T, seen: 0, news: 0, open_card: null, run: { task: "t1", by: "schedule", since: T, waits: "" } });
    expect(order([...base, woke], synced)).toEqual([["Yesterday", [2]], ["Today", [1]]]);
  });
});

describe("group headings (SPEC §7.4.10)", () => {
  const day = 24 * 60 * min;
  it("says Today, Yesterday, then one group each for the last week, the last month and before", () => {
    expect(dayWords(T, T + 5 * 60 * min)).toBe("Today");
    expect(dayWords(T - 9 * 60 * min, T)).toBe("Today"); // midnight is today
    expect(dayWords(T - 9 * 60 * min - 1, T)).toBe("Yesterday"); // a second before midnight is another day
    expect(dayWords(T - 2 * day, T)).toBe("Last week");
    expect(dayWords(T - 6 * day, T)).toBe("Last week");
    expect(dayWords(T - 7 * day, T)).toBe("Last month");
    expect(dayWords(T - 29 * day, T)).toBe("Last month");
    expect(dayWords(T - 30 * day, T)).toBe("Older");
    expect(dayWords(T - 400 * day, T)).toBe("Older");
  });

  it("merges the days of a group into one, oldest to newest", () => {
    n = 0;
    const list = topicsOf([me(1, T - 40 * day), me(2, T - 20 * day), me(3, T - 10 * day), me(4, T - 5 * day), me(5, T - 3 * day), me(6, T)], new Map(), new Set());
    expect(groups(list, (ts) => dayWords(ts, T)).map((g) => [g.label, g.topics.map((t) => t.n)])).toEqual([
      ["Older", [1]],
      ["Last month", [2, 3]],
      ["Last week", [4, 5]],
      ["Today", [6]],
    ]);
  });

  it("puts the time on a line of today or yesterday; before, the date and the time, the year only when not this year", () => {
    const time = (ts: number) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    const date = (ts: number, o: Intl.DateTimeFormatOptions = {}) => new Date(ts * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", ...o });
    expect(lastTime(T, T)).toBe(time(T));
    expect(lastTime(T - day, T)).toBe(time(T - day));
    expect(lastTime(T - 2 * day, T)).toBe(`${date(T - 2 * day)} ${time(T - 2 * day)}`);
    expect(lastTime(T - 2 * day, T)).not.toMatch(/2026/);
    expect(lastTime(T - 400 * day, T)).toBe(`${date(T - 400 * day, { year: "numeric" })} ${time(T - 400 * day)}`);
    expect(lastTime(T - 400 * day, T)).toMatch(/2025/);
  });
});

describe("the idle line", () => {
  it("says how long checks wait, as the computer says", async () => {
    const { idleLine } = await import("../src/topics");
    expect(idleLine(300)).toBe("Checks run after 5 minutes with no one using sha.");
    expect(idleLine(60)).toBe("Checks run after a minute with no one using sha.");
  });
});

describe("a scheduled topic's next check, on its line", () => {
  it("is a time today, a weekday and time this week, a date and time later", async () => {
    const { nextTime } = await import("../src/fold");
    const now = new Date(2026, 10, 30, 23, 0).getTime() / 1000; // a Monday
    const at = (d: number, h: number) => new Date(2026, 10, d, h, 0).getTime() / 1000;
    const time = (ts: number) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    const today = at(30, 23) + 600;
    const tue = new Date(2026, 11, 1, 8, 0).getTime() / 1000;
    const later = new Date(2026, 11, 15, 8, 0).getTime() / 1000;
    expect(nextTime(today, now)).toBe(time(today)); // today: the time alone
    expect(nextTime(tue, now)).toBe(`Tue ${time(tue)}`);
    expect(nextTime(later, now)).toMatch(new RegExp(`15.* ${time(later)}$`));
  });
});

describe("the computer's record beats the cache (SPEC §6.6)", () => {
  const rec = (topic: number, extra: Record<string, unknown> = {}) => ({ topic, title: `T${topic}`, state: "", last: T, seen: 0, news: 0, open_card: null, ...extra });
  const card = (topic: number, id: string, ts = T) => ({ seq: ++n, ts, t: "approval", id, title: `Card ${id}?`, topic }) as Item;

  it("a cached card with no state isn't input needed when the record says no card is open", () => {
    n = 0;
    const items = [me(1, T), card(1, "old")];
    const synced = new Map([[1, rec(1, { seen: 2 })]]);
    const [t] = topicsOf(items, synced, new Set(), new Map(), 10);
    expect(t.needsInput).toBe(false);
    expect(t.question).toBe("");
  });

  it("input needed, and its question, come from the record's open card", () => {
    n = 0;
    const items = [me(1, T), card(1, "c1")];
    const [t] = topicsOf(items, new Map([[1, rec(1, { open_card: "c1" })]]), new Set(["c1"]), new Map(), 10);
    expect([t.needsInput, t.question]).toEqual([true, "Card c1?"]);
  });

  it("a topic in the list shows with its items pruned, with its title, order and news", () => {
    n = 5;
    const items = [me(2, T + 100)];
    const synced = new Map([
      [1, rec(1, { title: "Parcel", last: T + 500, news: 4, seen: 3 })],
      [2, rec(2, { title: "Lisbon", last: T + 50 })],
    ]);
    const list = topicsOf(items, synced, new Set(), new Map(), 10);
    expect(list.map((t) => [t.n, t.title, t.last])).toEqual([
      [2, "Lisbon", T + 100],
      [1, "Parcel", T + 500],
    ]);
    expect(list[1].items).toEqual([]);
    expect(list[1].unseen).toEqual([4]); // its news, though the cache no longer has it
  });

  it("a topic not in the list is gone, unless its items came after the list", () => {
    n = 0;
    const items = [me(1, T), me(2, T), me(3, T + 9)];
    const list = topicsOf(items, new Map([[1, rec(1)]]), new Set(), new Map(), 2);
    expect(list.map((t) => t.n)).toEqual([1, 3]);
  });

  it("a cached topic item from before the list never beats it; one after does", () => {
    n = 0;
    const items = [me(1, T), meta(1, { title: "Old", open_card: "c1" }), card(1, "c1")];
    const synced = new Map([[1, rec(1, { title: "New" })]]);
    let [t] = topicsOf(items, synced, new Set(), new Map(), 3);
    expect([t.title, t.needsInput]).toEqual(["New", false]);
    const later = [...items, meta(1, { title: "Later", open_card: "c1" })];
    [t] = topicsOf(later, synced, new Set(), new Map(), 3);
    expect([t.title, t.needsInput]).toEqual(["Later", true]);
  });

  it("a deleted topic is hidden", () => {
    n = 0;
    const items = [me(1, T), meta(1, { state: "deleted" })];
    expect(topicsOf(items, new Map([[1, rec(1)]]), new Set(), new Map(), 1)).toEqual([]);
  });

  it("from a computer before the record, folds the cache as before", () => {
    n = 0;
    const items = [me(1, T), card(1, "c1"), me(2, T), card(2, "c2")];
    const synced = new Map([
      [1, { topic: 1, title: "A", state: "" }],
      [2, { topic: 2, title: "B", state: "" }],
      [3, { topic: 3, title: "C", state: "" }], // no items: not shown, as before
    ]);
    const list = topicsOf(items, synced, new Set(["c2"]), new Map(), 4);
    expect(list.map((t) => [t.n, t.needsInput])).toEqual([
      [1, true],
      [2, false],
    ]);
  });
});
