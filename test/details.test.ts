// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Client, TraceEvent } from "../src/client";
import { stats } from "../src/client";
import { countOf, rowWords, runRecords } from "../src/details";
import { loadLevel, modelLines, statsChips, tempLevel } from "../src/stats";

const ev = (ts: string, kind: string, extra: Record<string, unknown> = {}) => ({ ts, kind, ...extra }) as TraceEvent;
const model = (ts: string, label = "") => ev(ts, "model", { model: "m", text: "", calls: label ? [{ name: "x", args: "{}", label }] : [] });
const tool = (ts: string, label: string) => ev(ts, "tool", { name: label.replace(" ", "_"), label, args: "{}", result: "ok" });

function fakeClient(online = true) {
  const sent: Record<string, unknown>[] = [];
  return { client: { computer: online, send: async (m: Record<string, unknown>) => (sent.push(m), true) } as unknown as Client, sent };
}

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  const d = HTMLDialogElement.prototype;
  d.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  d.show ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  d.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
beforeEach(() => document.body.replaceChildren());

/** The open record's sheet: its records. */
const sheet = () => document.querySelector<HTMLDialogElement>('dialog.sheet[aria-label="Full record"]');
const records = () => sheet()!.querySelector(".trace") as HTMLElement;

describe("A run's record (SPEC §7.4.37-39)", () => {
  it("its row says its steps and calls", () => {
    expect(rowWords(countOf([model("1", "web search"), tool("2", "web search"), model("3", "browser"), tool("4", "browser"), model("5")]))).toBe("Full record · 3 steps · 2 calls");
    expect(rowWords(countOf([model("1")]))).toBe("Full record · 1 step");
    expect(rowWords(countOf([]))).toBe("Full record");
  });

  it("counts steps as the context bar does: model calls, not the computer's own questions; tool records as calls (SPEC §7.4.37)", () => {
    // A run of 14 steps and 76 calls, with 3 notes questions before cuts and 3 cuts
    const events: TraceEvent[] = [ev("0", "user", { text: "check" })];
    let calls = 76;
    for (let i = 0; i < 14; i++) {
      const n = i === 13 ? 0 : i === 12 ? calls : Math.min(calls, i === 1 ? 14 : 5);
      events.push(model(`m${i}`, n ? "web search" : ""));
      for (let k = 0; k < n; k++) events.push(tool(`t${i}.${k}`, "web search"));
      calls -= n;
      if (i % 4 === 3 && i < 12) events.push(ev(`s${i}`, "model", { model: "m", side: "notes", text: "kept" }), ev(`c${i}`, "cut", { results: ["r1"] }));
    }
    expect(countOf(events)).toEqual({ steps: 14, calls: 76 });
  });

  it("after a reload, the row shows the numbers the computer sent with the run's end", () => {
    const { client } = fakeClient();
    const d = runRecords(client);
    const el = d.row(4, "done")!;
    expect(el.textContent).toBe("Full record\u203a"); // nothing known yet
    expect(d.row(9, "done", { steps: 5, calls: 12 })).toBeNull(); // the end's item: no second row
    expect(el.querySelector(".words")!.textContent).toBe("Full record · 5 steps · 12 calls");
    expect(el.getAttribute("aria-label")).toBe("Full record · 5 steps · 12 calls");
    expect(d.row(4, "done")).toBe(el); // drawn again: the same row
  });

  it("opens in a sheet that asks for the whole record, and closes for Escape and Back as a pane (SPEC §7.4.54)", () => {
    const { client, sent } = fakeClient();
    let others = 0;
    const d = runRecords(client, () => others++);
    const el = d.row(7, "t1")!;
    d.step("t1", model("a", "browser"));
    expect(el.textContent).toContain("Full record · 1 step");
    expect(d.isOpen()).toBe(false);
    el.click();
    expect(others).toBe(1); // the other panes closed first
    expect(d.isOpen()).toBe(true);
    expect(sheet()!.open).toBe(true);
    expect(sheet()!.querySelector("h2")!.textContent).toBe("Full record");
    expect(sent).toEqual([{ t: "trace_request", seq: 7 }]); // the whole record so far, from the computer
    d.trace(7, [ev("0", "user", { text: "hi" }), model("a", "browser")]);
    d.step("t1", tool("b", "browser"));
    expect(records().querySelectorAll(".trace-row").length).toBe(3); // the record so far, then what came live
    expect(el.textContent).toContain("Full record · 1 step · 1 call");
    d.close();
    expect(d.isOpen()).toBe(false);
    expect(sheet()).toBeNull();
  });

  it("a failed call's row says so as the chat's line does, and names the address opened", () => {
    const { client } = fakeClient();
    const d = runRecords(client);
    const el = d.row(8, "t2")!;
    el.click();
    d.trace(8, [ev("1", "tool", { name: "broken", args: "{}", result: "no", error: true }), ev("2", "tool", { name: "fetch_url", args: "{}", result: "ok", opened: "https://shop.example/order/7?wrint=1" })]);
    const rows = [...records().querySelectorAll(".trace-row")] as HTMLElement[];
    expect(rows[0].querySelector("b")?.textContent).toBe("\u2717 Tool · broken · didn't work");
    expect(rows[0].classList.contains("failed") && !rows[1].classList.contains("failed")).toBe(true);
    expect(rows[1].textContent).toContain("https://shop.example/order/7?wrint=1");
    expect(rows[0].textContent).not.toContain("Opened");
  });

  it("shows the prompt the model was given, each part labelled and collapsed (SPEC §7.4)", () => {
    const { client } = fakeClient();
    const d = runRecords(client);
    const el = d.row(9, "t9")!;
    el.click();
    const prompt = ev("0", "prompt", {
      tokens: 21000,
      tools: ["web_search", "topic_read"],
      messages: [
        { label: "System prompt (the same on every request)", chars: 9000, text: "" },
        { label: "Context: today, the person, what sha remembers", chars: 40, text: "<context>…" },
        { label: "Cut here", chars: 70, text: "[42 earlier messages of this topic aren't shown here; topic_read 7 reads them]" },
        { label: "sha's notes on this topic (memory)", chars: 30, text: "[sha's notes on this topic, covering what's cut above:\nhotel near Alfama]" },
        { label: "This message", chars: 14, text: "and the hotel?" },
      ],
    });
    d.trace(9, [prompt]);
    const row = records().querySelector(".trace-row")!;
    expect(row.textContent).toContain("Prompt");
    expect(row.textContent).toContain("~21,000 tokens · 5 parts · 2 tools");
    expect(row.querySelector(".prompt-part")!.textContent).toBe("System prompt (the same on every request) · 9,000 characters");
    const sections = [...row.querySelectorAll("details")];
    expect(sections.map((x) => x.querySelector("summary")!.textContent)).toEqual([
      "Context: today, the person, what sha remembers · 40 characters",
      "Cut here · 70 characters",
      "sha's notes on this topic (memory) · 30 characters",
      "This message · 14 characters",
      "Tools",
    ]);
    expect(sections.every((x) => !x.open)).toBe(true); // collapsed
  });

  it("nests an item's steps under its for_each call, and counts the request's own (SPEC §7.4)", () => {
    const { client } = fakeClient();
    const d = runRecords(client);
    const el = d.row(5, "t5")!;
    const sub = (n: number) => ({ sub: { n, of: 2, item: n === 1 ? "order 11" : "order 12" } });
    const events = [
      model("1", "items"),
      { ...model("2", "browser"), ...sub(1) },
      { ...tool("3", "browser"), ...sub(1) },
      { ...model("4"), ...sub(1) },
      { ...model("5"), ...sub(2) },
      tool("6", "items"),
      model("7"),
    ];
    el.click();
    d.trace(5, events.slice(0, 4));
    for (const e of events.slice(4)) d.step("t5", e); // the rest as it happens
    const body = records();
    expect(el.textContent).toContain("Full record · 2 steps · 1 call"); // the run's own: an item's are under its call
    expect([...body.children].map((x) => x.className)).toEqual(["trace-row", "trace-item", "trace-item", "trace-row", "trace-row"]);
    const [first, second] = [...body.querySelectorAll<HTMLDetailsElement>(".trace-item")];
    expect(first.querySelector("summary")!.textContent).toBe("Item 1 of 2 · order 11 · 2 steps · 1 call");
    expect(second.querySelector("summary")!.textContent).toBe("Item 2 of 2 · order 12 · 1 step");
    expect(first.open).toBe(false); // collapsed: the request's own steps read first
    expect(first.querySelectorAll(".trace-row").length).toBe(3);
  });

  it("a for_each and a result read again read as words: their call, then their result once (SPEC §7.4)", () => {
    const { client } = fakeClient();
    const d = runRecords(client);
    const el = d.row(6, "t6")!;
    const args = JSON.stringify({ items: ["https://shop.example/order/7?v=1", "order 12"], instruction: "Read the order. Reply: total." });
    const events = [
      ev("1", "model", { model: "m", text: "", calls: [{ name: "for_each", args, label: "each item in turn" }] }),
      ev("2", "tool", { name: "for_each", label: "each item in turn", args, result: "1. https://shop.example/order/7?v=1\n£7" }),
      ev("3", "model", { model: "m", text: "", calls: [{ name: "result_read", args: '{"id":"r1","find":"£"}', label: "earlier results" }] }),
      ev("4", "tool", { name: "result_read", label: "earlier results", args: '{"id":"r1","find":"£"}', result: "£7" }),
    ];
    el.click();
    d.trace(6, events);
    const rows = [...records().querySelectorAll(".trace-row")];
    const summaries = (row: Element) => [...row.querySelectorAll("summary")].map((x) => x.textContent);
    expect(summaries(rows[0])).toEqual(["For each of 2 items"]);
    expect(rows[0].querySelector("pre")!.textContent).toBe("Read the order. Reply: total.\n\n1. https://shop.example/order/7?v=1\n2. order 12");
    expect(rows[1].querySelector("b")!.textContent).toBe("Results of 2 items");
    expect(summaries(rows[1])).toEqual(["Result"]); // what it was given is in the call's row
    expect(summaries(rows[2])).toEqual(["Read result r1 again"]);
    expect(rows[2].querySelector("pre")!.textContent).toBe("Lines with \u201c£\u201d");
    expect(rows[3].querySelector("b")!.textContent).toBe("Result r1 read again");
    expect(el.textContent).toContain("Full record · 2 steps · 2 calls");
  });

  it("a delegate reads as a sub-task: its call in words, its steps nested under it, its result once (SPEC §7.4)", () => {
    const { client } = fakeClient();
    const d = runRecords(client);
    const el = d.row(7, "t7")!;
    const args = JSON.stringify({ instruction: "Compare the two kettles. Reply: the cheaper one." });
    const sub = { sub: { n: 1, of: 1, item: "Compare the two kettles. Reply: the cheaper one.", name: "delegate" } };
    const events = [
      ev("1", "model", { model: "m", text: "", calls: [{ name: "delegate", args, label: "sub-task" }] }),
      { ...model("2", "browser"), ...sub },
      { ...tool("3", "browser"), ...sub },
      ev("4", "tool", { name: "delegate", label: "sub-task", args, result: "The Brassmoor, £24" }),
    ];
    el.click();
    d.trace(7, events);
    const body = records();
    expect([...body.children].map((x) => x.className)).toEqual(["trace-row", "trace-item", "trace-row"]);
    expect(body.querySelector(".trace-item > summary")!.textContent).toBe("Sub-task · Compare the two kettles. Reply: the cheaper one. · 1 step · 1 call");
    const rows = [...body.querySelectorAll(":scope > .trace-row")];
    expect([...rows[0].querySelectorAll("summary")].map((x) => x.textContent)).toEqual(["Sub-task"]);
    expect(rows[0].querySelector("pre")!.textContent).toBe("Compare the two kettles. Reply: the cheaper one.");
    expect(rows[1].querySelector("b")!.textContent).toBe("Result of the sub-task");
    expect(el.textContent).toContain("Full record · 1 step · 1 call");
  });

  it("a scheduled run's wakeup and its for_each items nest two levels deep (SPEC §3.3.41)", () => {
    const { client } = fakeClient();
    const d = runRecords(client);
    const el = d.row(10, "t10")!;
    const wakeup = { n: 1, of: 1, item: "Holdings prices", name: "wakeup" };
    const item = (n: number) => ({ sub: { ...wakeup, sub: { n, of: 2, item: `holding ${n}` } } });
    const events = [
      { ...model("1", "items"), sub: wakeup },
      { ...model("2", "web search"), ...item(1) },
      { ...tool("3", "web search"), ...item(1) },
      { ...model("4"), ...item(1) },
      { ...model("5"), ...item(2) },
      { ...tool("6", "items"), sub: wakeup },
      { ...model("7"), sub: wakeup },
      model("8", "check result"),
      tool("9", "check result"),
    ];
    el.click();
    d.trace(10, events);
    const body = records();
    expect([...body.children].map((x) => x.className)).toEqual(["trace-item", "trace-row", "trace-row"]);
    const outer = body.querySelector(":scope > .trace-item") as HTMLDetailsElement;
    expect(outer.querySelector(":scope > summary")!.textContent).toBe("Wakeup · Holdings prices · 2 steps · 1 call");
    const inner = [...outer.querySelectorAll(":scope > .trace-item > summary")].map((x) => x.textContent);
    expect(inner).toEqual(["Item 1 of 2 · holding 1 · 2 steps · 1 call", "Item 2 of 2 · holding 2 · 1 step"]);
    expect(el.textContent).toContain("Full record · 1 step · 1 call"); // the scheduled run's own
  });

  it("says when the prompt was cut, what went and what was kept (SPEC §4)", () => {
    const { client } = fakeClient();
    const d = runRecords(client);
    const el = d.row(6, "t6")!;
    el.click();
    d.trace(6, [ev("1", "model", { model: "m", side: "notes", text: "Order 11: £11.50" }), ev("2", "cut", { results: ["r1", "r2"], turns: true, notes: "Order 11: £11.50", before: 52000, after: 21000 })]);
    const [asked, cut] = [...records().querySelectorAll(".trace-row")];
    expect(asked.querySelector("b")!.textContent).toBe("Model · m · asked what to keep");
    expect(cut.querySelector("b")!.textContent).toBe("Prompt cut");
    expect(cut.querySelector("small")!.textContent).toBe("2 older results (r1, r2) · older messages of the topic · ~52,000 → ~21,000 tokens");
    expect(cut.querySelector("pre")!.textContent).toBe("Order 11: £11.50");
    const bare = d.row(9, "t9")!;
    bare.click();
    d.trace(9, [ev("3", "cut", { results: ["r3"], turns: false, notes: "", before: 33000, after: 18000 })]);
    expect(records().querySelector(".trace-row small")!.textContent).toBe("1 older result (r3) · ~33,000 → ~18,000 tokens · no notes");
  });

  it("an earlier run's record, opened later, shows what the computer kept", () => {
    const { client } = fakeClient();
    const d = runRecords(client);
    const el = d.row(3, "old")!;
    el.click();
    d.trace(3, [model("a", "web search"), tool("b", "web search")]);
    expect(records().querySelectorAll(".trace-row").length).toBe(2);
    expect(el.textContent).toContain("Full record · 1 step · 1 call");
  });
});

describe("Live diagnostics (SPEC §7.4)", () => {
  it("one small chip per part, with the numbers in full in a tip", () => {
    const s = stats({ t: "stats", cpu: { load: 23, temp: 54 }, mem: { used: 31.4, total: 125.7 }, gpu: { load: 91, temp: 78, mem: 14.1, mem_total: 15.9 } });
    expect(statsChips(s)).toEqual([
      { label: "CPU", load: 23, temp: 54, full: "CPU 23% · 54°C" },
      { label: "RAM", load: 25, full: "RAM 31.4 of 126 GB" },
      { label: "GPU", load: 91, temp: 78, full: "GPU 91% · 78°C · VRAM 14.1 of 15.9 GB" },
    ]);
    expect(statsChips(stats({ t: "stats", cpu: { load: "x" }, gpu: { load: 1 } }))).toEqual([]); // not numbers: left out
  });

  it("what the model server holds, one line each (SPEC §7.4.129-135)", () => {
    const model = { id: "bonsai-2.5-27b-ptq1", state: "loaded", device: "gpu", name: "Ternary-Bonsai-2.5-27B-PTQ1_0", ctx: 65536, slots: 1, cache_ram: 16384, fit_target: 3072, kv: ["q8_0", "q8_0"], weights: 21811, vision: 858 };
    const s = stats({ t: "stats", model });
    expect(s.model).toEqual(model);
    expect(modelLines(s.model!)).toEqual([
      "Model bonsai-2.5-27b-ptq1 · 64k context",
      "File Ternary-Bonsai-2.5-27B-PTQ1_0 · 21.3 GB",
      "Weights: card, rest in RAM (fit) · 3.0 GB kept free",
      "KV cache q8_0",
      "Prompt cache up to 16.0 GB · RAM",
      "Vision 0.8 GB · card",
    ]);
    // On the CPU, still loading, K and V apart, no sizes: all in RAM, and what isn't known is left out.
    const cpu = stats({ t: "stats", model: { id: "big-128k", state: "loading", device: "cpu", ctx: 131072, kv: ["q8_0", "q4_0"], vision: 0 } }).model!;
    expect(modelLines(cpu)).toEqual(["Model big-128k · 128k context · loading", "Weights: RAM (no card)", "KV cache K q8_0, V q4_0 · RAM", "Vision · RAM"]);
    // An older computer sends no model; a malformed one is left out.
    expect(stats({ t: "stats" }).model).toBeUndefined();
    expect(stats({ t: "stats", model: { id: "x", state: "loaded", device: "tpu" } }).model).toBeUndefined();
    expect(stats({ t: "stats", model: { id: "x", state: "loaded", device: "gpu", ctx: "64k", kv: ["q8_0"] } }).model).toEqual({ id: "x", state: "loaded", device: "gpu" });
  });

  it("colours by level", () => {
    expect([loadLevel(23), loadLevel(60), loadLevel(91)]).toEqual(["ok", "warn", "hot"]);
    expect([tempLevel(54), tempLevel(78), tempLevel(88)]).toEqual(["ok", "warn", "hot"]);
  });
});
