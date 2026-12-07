// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { describe, expect, it } from "vitest";
import type { Client, TraceEvent } from "../src/client";
import { stats } from "../src/client";
import { detailsLines, stepsSummary } from "../src/details";
import { loadLevel, statsChips, statsPanel, tempLevel } from "../src/stats";

const ev = (ts: string, kind: string, extra: Record<string, unknown> = {}) => ({ ts, kind, ...extra }) as TraceEvent;
const model = (ts: string, label = "") => ev(ts, "model", { model: "m", text: "", calls: label ? [{ name: "x", args: "{}", label }] : [] });
const tool = (ts: string, label: string) => ev(ts, "tool", { name: label.replace(" ", "_"), label, args: "{}", result: "ok" });

function fakeClient(online = true) {
  const sent: Record<string, unknown>[] = [];
  return { client: { computer: online, send: async (m: Record<string, unknown>) => (sent.push(m), true) } as unknown as Client, sent };
}

describe("Details line (SPEC §7.4)", () => {
  it("says what it used, its steps and its calls, in the person's words", () => {
    expect(stepsSummary([model("1", "web search"), tool("2", "web search"), model("3", "browser"), tool("4", "browser"), model("5")])).toBe("web search, browser · 3 steps · 2 calls");
    expect(stepsSummary([model("1")])).toBe("1 step");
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
    expect(events.filter((e) => e.kind === "tool").length).toBe(76);
    expect(events.filter((e) => e.side).length).toBe(3);
    expect(stepsSummary(events)).toBe("web search · 14 steps · 76 calls");
  });

  it("a failed call's row says so as the chat's line does, and names the address opened", () => {
    const { client } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(8, "t2");
    el.querySelector("button")!.click();
    d.trace(8, [ev("1", "tool", { name: "broken", args: "{}", result: "no", error: true }), ev("2", "tool", { name: "fetch_url", args: "{}", result: "ok", opened: "https://shop.example/order/7?wrint=1" })]);
    const rows = [...el.querySelectorAll(".trace-row")] as HTMLElement[];
    expect(rows[0].querySelector("b")?.textContent).toBe("\u2717 Tool · broken · didn't work");
    expect(rows[0].classList.contains("failed") && !rows[1].classList.contains("failed")).toBe(true);
    expect(rows[1].textContent).toContain("https://shop.example/order/7?wrint=1");
    expect(rows[0].textContent).not.toContain("Opened");
  });

  it("is live while the records come, and adds them as they happen when open", () => {
    const { client, sent } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(7, "t1");
    const toggle = el.querySelector("button")!;
    const body = el.querySelector(".steps-body") as HTMLElement;
    expect(body.hidden).toBe(true);
    d.step("t1", model("a", "browser"));
    expect(el.classList.contains("live")).toBe(true);
    expect(el.textContent).toContain("browser · 1 step");
    toggle.click();
    expect(body.hidden).toBe(false);
    expect(sent).toEqual([{ t: "trace_request", seq: 7 }]); // the whole record so far, from the computer
    d.trace(7, [ev("0", "user", { text: "hi" }), model("a", "browser")]);
    d.step("t1", tool("b", "browser"));
    expect(body.querySelectorAll(".trace-row").length).toBe(3); // the record so far, then what came live
    d.idle();
    expect(el.classList.contains("live")).toBe(false);
    toggle.click();
    expect(body.hidden).toBe(true);
  });

  it("shows the prompt the model was given, each part labelled and collapsed (SPEC §7.4)", () => {
    const { client } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(9, "t9");
    el.querySelector("button")!.click();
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
    const row = el.querySelector(".trace-row")!;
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

  it("closes open lines on screen for Escape and Back, before the topic (SPEC §7.4)", () => {
    const { client } = fakeClient();
    const d = detailsLines(client);
    const a = d.line(1, "a");
    const b = d.line(2, "b");
    document.body.append(a, b);
    expect(d.anyOpen()).toBe(false);
    expect(d.closeOpen()).toBe(false); // nothing open: Escape goes on to the topic
    a.querySelector("button")!.click();
    b.querySelector("button")!.click();
    expect(d.anyOpen()).toBe(true);
    expect(d.closeOpen()).toBe(true);
    expect([a, b].map((x) => (x.querySelector(".steps-body") as HTMLElement).hidden)).toEqual([true, true]);
    expect(d.anyOpen()).toBe(false);
    a.querySelector("button")!.click();
    a.remove(); // its topic collapsed: not on screen, so not Escape's to close
    expect(d.anyOpen()).toBe(false);
  });

  it("a background check's line says so, and opens like any other (SPEC §7.4)", () => {
    const { client, sent } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(12, "check-1", true);
    expect(el.querySelector("b")!.textContent).toBe("Check details");
    el.querySelector("button")!.click();
    expect(sent).toEqual([{ t: "trace_request", seq: 12 }]);
    expect(d.line(13, "req-1").querySelector("b")!.textContent).toBe("Details");
  });

  it("nests an item's steps under its for_each call, and counts the request's own (SPEC §7.4)", () => {
    const { client } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(5, "t5");
    const body = el.querySelector(".steps-body") as HTMLElement;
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
    expect(stepsSummary(events)).toBe("items, browser · 2 steps · 1 call"); // the tools the items used, the request's own counts
    el.querySelector("button")!.click();
    d.trace(5, events.slice(0, 4));
    for (const e of events.slice(4)) d.step("t5", e); // the rest as it happens
    expect([...body.children].map((x) => x.className)).toEqual(["trace-row", "trace-item", "trace-item", "trace-row", "trace-row"]);
    const [first, second] = [...body.querySelectorAll<HTMLDetailsElement>(".trace-item")];
    expect(first.querySelector("summary")!.textContent).toBe("Item 1 of 2 · order 11 · 2 steps · 1 call");
    expect(second.querySelector("summary")!.textContent).toBe("Item 2 of 2 · order 12 · 1 step");
    expect(first.open).toBe(false); // collapsed: the request's own steps read first
    expect(first.querySelectorAll(".trace-row").length).toBe(3);
  });

  it("a for_each and a result read again read as words: their call, then their result once (SPEC §7.4)", () => {
    const { client } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(6, "t6");
    const args = JSON.stringify({ items: ["https://shop.example/order/7?v=1", "order 12"], instruction: "Read the order. Reply: total." });
    const events = [
      ev("1", "model", { model: "m", text: "", calls: [{ name: "for_each", args, label: "each item in turn" }] }),
      ev("2", "tool", { name: "for_each", label: "each item in turn", args, result: "1. https://shop.example/order/7?v=1\n£7" }),
      ev("3", "model", { model: "m", text: "", calls: [{ name: "result_read", args: '{"id":"r1","find":"£"}', label: "earlier results" }] }),
      ev("4", "tool", { name: "result_read", label: "earlier results", args: '{"id":"r1","find":"£"}', result: "£7" }),
    ];
    el.querySelector("button")!.click();
    d.trace(6, events);
    const rows = [...el.querySelectorAll(".trace-row")];
    const summaries = (row: Element) => [...row.querySelectorAll("summary")].map((x) => x.textContent);
    expect(summaries(rows[0])).toEqual(["For each of 2 items"]);
    expect(rows[0].querySelector("pre")!.textContent).toBe("Read the order. Reply: total.\n\n1. https://shop.example/order/7?v=1\n2. order 12");
    expect(rows[1].querySelector("b")!.textContent).toBe("Results of 2 items");
    expect(summaries(rows[1])).toEqual(["Result"]); // what it was given is in the call's row
    expect(summaries(rows[2])).toEqual(["Read result r1 again"]);
    expect(rows[2].querySelector("pre")!.textContent).toBe("Lines with \u201c£\u201d");
    expect(rows[3].querySelector("b")!.textContent).toBe("Result r1 read again");
    expect(stepsSummary(events)).toBe("each item in turn, earlier results · 2 steps · 2 calls");
  });

  it("a delegate reads as a sub-task: its call in words, its steps nested under it, its result once (SPEC §7.4)", () => {
    const { client } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(7, "t7");
    const args = JSON.stringify({ instruction: "Compare the two kettles. Reply: the cheaper one." });
    const sub = { sub: { n: 1, of: 1, item: "Compare the two kettles. Reply: the cheaper one.", name: "delegate" } };
    const events = [
      ev("1", "model", { model: "m", text: "", calls: [{ name: "delegate", args, label: "sub-task" }] }),
      { ...model("2", "browser"), ...sub },
      { ...tool("3", "browser"), ...sub },
      ev("4", "tool", { name: "delegate", label: "sub-task", args, result: "The Brassmoor, £24" }),
    ];
    el.querySelector("button")!.click();
    d.trace(7, events);
    const body = el.querySelector(".steps-body") as HTMLElement;
    expect([...body.children].map((x) => x.className)).toEqual(["trace-row", "trace-item", "trace-row"]);
    expect(body.querySelector(".trace-item > summary")!.textContent).toBe("Sub-task · Compare the two kettles. Reply: the cheaper one. · 1 step · 1 call");
    const rows = [...body.querySelectorAll(":scope > .trace-row")];
    expect([...rows[0].querySelectorAll("summary")].map((x) => x.textContent)).toEqual(["Sub-task"]);
    expect(rows[0].querySelector("pre")!.textContent).toBe("Compare the two kettles. Reply: the cheaper one.");
    expect(rows[1].querySelector("b")!.textContent).toBe("Result of the sub-task");
    expect(stepsSummary(events)).toBe("sub-task, browser · 1 step · 1 call");
  });

  it("a scheduled run's wakeup and its for_each items nest two levels deep (SPEC §3.3.41)", () => {
    const { client } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(10, "t10", true);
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
    el.querySelector("button")!.click();
    d.trace(10, events);
    const body = el.querySelector(".steps-body") as HTMLElement;
    expect([...body.children].map((x) => x.className)).toEqual(["trace-item", "trace-row", "trace-row"]);
    const outer = body.querySelector(":scope > .trace-item") as HTMLDetailsElement;
    expect(outer.querySelector(":scope > summary")!.textContent).toBe("Wakeup · Holdings prices · 2 steps · 1 call");
    const inner = [...outer.querySelectorAll(":scope > .trace-item > summary")].map((x) => x.textContent);
    expect(inner).toEqual(["Item 1 of 2 · holding 1 · 2 steps · 1 call", "Item 2 of 2 · holding 2 · 1 step"]);
    expect(stepsSummary(events)).toBe("items, web search, check result · 1 step · 1 call"); // the scheduled run's own
  });

  it("says when the prompt was cut, what went and what was kept (SPEC §4)", () => {
    const { client } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(6, "t6");
    el.querySelector("button")!.click();
    d.trace(6, [ev("1", "model", { model: "m", side: "notes", text: "Order 11: £11.50" }), ev("2", "cut", { results: ["r1", "r2"], turns: true, notes: "Order 11: £11.50", before: 52000, after: 21000 })]);
    const [asked, cut] = [...el.querySelectorAll(".trace-row")];
    expect(asked.querySelector("b")!.textContent).toBe("Model · m · asked what to keep");
    expect(cut.querySelector("b")!.textContent).toBe("Prompt cut");
    expect(cut.querySelector("small")!.textContent).toBe("2 older results (r1, r2) · older messages of the topic · ~52,000 → ~21,000 tokens");
    expect(cut.querySelector("pre")!.textContent).toBe("Order 11: £11.50");
    const bare = d.line(9, "t9");
    bare.querySelector("button")!.click();
    d.trace(9, [ev("3", "cut", { results: ["r3"], turns: false, notes: "", before: 33000, after: 18000 })]);
    expect(bare.querySelector(".trace-row small")!.textContent).toBe("1 older result (r3) · ~33,000 → ~18,000 tokens · no notes");
  });

  it("an earlier request's line, opened later, shows what the computer kept", () => {
    const { client } = fakeClient();
    const d = detailsLines(client);
    const el = d.line(3, "old");
    el.querySelector("button")!.click();
    d.trace(3, [model("a", "web search"), tool("b", "web search")]);
    expect(el.querySelectorAll(".trace-row").length).toBe(2);
    expect(el.textContent).toContain("web search · 1 step · 1 call");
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

  it("colours by level", () => {
    expect([loadLevel(23), loadLevel(60), loadLevel(91)]).toEqual(["ok", "warn", "hot"]);
    expect([tempLevel(54), tempLevel(78), tempLevel(88)]).toEqual(["ok", "warn", "hot"]);
    const p = statsPanel();
    p.show(stats({ t: "stats", gpu: { load: 91, temp: 78, mem: 1, mem_total: 2 } }));
    expect(p.el.querySelector(".bar")?.className).toBe("bar hot");
    expect(p.el.querySelector(".temp")?.className).toBe("temp warn");
    expect(p.el.textContent).toBe("GPU78°");
    // one tip for the whole panel, every line in it
    expect(p.el.dataset.tip).toBe("GPU 91% · 78°C · VRAM 1.0 of 2.0 GB");
    expect(p.el.tabIndex).toBe(0);
    expect(p.el.querySelector("[data-tip]")).toBeNull();
  });

  it("updates its rows in place, the tip with them", () => {
    const p = statsPanel();
    p.show(stats({ t: "stats", cpu: { load: 10, temp: 50 }, gpu: { load: 20, temp: 60, mem: 1, mem_total: 2 } }));
    const [cpu, gpu] = [...p.el.children];
    p.show(stats({ t: "stats", cpu: { load: 90, temp: 88 }, gpu: { load: 30, temp: 61, mem: 1, mem_total: 2 } }));
    expect([...p.el.children]).toEqual([cpu, gpu]);
    expect(p.el.querySelector(".bar")?.className).toBe("bar hot");
    expect(p.el.querySelector<HTMLElement>(".bar i")?.style.width).toBe("90%");
    expect(p.el.dataset.tip).toBe("CPU 90% · 88°C\nGPU 30% · 61°C · VRAM 1.0 of 2.0 GB");
  });
});
