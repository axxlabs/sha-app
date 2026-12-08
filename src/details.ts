// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Each run's full record (SPEC §7.4.37-39): what the model wrote, thought and called, live, with times.
import { type Client, type TraceEvent, traceTime } from "./client";
import { ICONS, h, icon, openSheet } from "./dom";

// The computer's checks on a draft answer (sha_local/checks.py CLAIM_CHECKS, and a check's report in agent.py).
const CHECKS: Record<string, string> = {
  challenge: "it stopped at an \u201care you human?\u201d check without asking you to do it",
  sign_in_page: "it stopped at a sign-in page without signing in",
  report: "a background check ended without reporting what it found",
};

function seconds(ms: unknown): string {
  return typeof ms === "number" ? `${(ms / 1000).toFixed(1)} s` : "";
}

function block(label: string, text: unknown, open = true): HTMLElement | null {
  if (typeof text !== "string" || !text.trim()) return null;
  const d = h("details", {}, h("summary", {}, label), h("pre", { class: "report-draft" }, text));
  d.open = open;
  return d;
}

/** A call's arguments, parsed; null when they aren't a JSON object (cut short, or not JSON). */
function argsOf(raw: unknown): Record<string, unknown> | null {
  try {
    const a = JSON.parse(String(raw ?? ""));
    return a && typeof a === "object" && !Array.isArray(a) ? (a as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A for_each's items as the model gave them: a list, or lines. */
function itemsOf(a: Record<string, unknown>): string[] {
  const items = Array.isArray(a.items) ? a.items.map(String) : typeof a.items === "string" ? a.items.split("\n") : [];
  return items.map((x) => x.trim()).filter(Boolean);
}

/** A call, in words, where its arguments read badly as JSON (SPEC §7.4.37-39): a for_each's instruction and
 * its items, one a line; a delegate's instruction; a result read again by its handle. Null: its arguments as they
 * are. */
export function callWords(name: string, raw: unknown): { label: string; text: string } | null {
  const a = argsOf(raw);
  if (!a) return null;
  if (name === "for_each") {
    const items = itemsOf(a);
    const list = items.map((x, i) => `${i + 1}. ${x}`).join("\n");
    return { label: `For each of ${plural(items.length, "item")}`, text: [String(a.instruction ?? "").trim(), list].filter(Boolean).join("\n\n") };
  }
  if (name === "delegate") return { label: "Sub-task", text: String(a.instruction ?? "").trim() };
  if (name === "result_read") {
    const find = typeof a.find === "string" ? a.find.trim() : "";
    return { label: `Read result ${String(a.id ?? "").trim()} again`, text: find ? `Lines with \u201c${find}\u201d` : "All of it" };
  }
  return null;
}

/** A tool row's title, where the call's own row already says what it was given (SPEC §7.4.37-39). Null: the
 * tool's name, and its arguments shown. */
function toolTitle(name: string, raw: unknown): string | null {
  const a = argsOf(raw);
  if (name === "for_each") return a ? `Results of ${plural(itemsOf(a).length, "item")}` : "Results of the items";
  if (name === "delegate") return "Result of the sub-task";
  if (name === "result_read") {
    const id = a ? String(a.id ?? "").trim() : "";
    return id ? `Result ${id} read again` : "Result read again";
  }
  return null;
}

/** One record, drawn: its time and what it was, then what it said. */
function traceRow(e: TraceEvent): HTMLElement {
  const at = traceTime(e.ts);
  const time = Number.isNaN(at) ? e.ts : new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const parts: (HTMLElement | null)[] = [];
  let title = e.kind;
  let meta = "";
  if (e.kind === "model") {
    // `side`: a question of the computer's own at the end of the prompt (what to keep before a cut, SPEC §4)
    title = `Model · ${String(e.model ?? "")}${e.side === "notes" ? " · asked what to keep" : ""}`;
    const t = (e.timings ?? {}) as Record<string, number>;
    meta = [
      seconds(e.ms),
      `${Number(e.prompt_tokens ?? 0).toLocaleString()} prompt tokens (${Number(e.cached_tokens ?? 0).toLocaleString()} cached)`,
      t.prompt_ms !== undefined ? `read ${Number(t.prompt_n ?? 0).toLocaleString()} in ${seconds(t.prompt_ms)}` : "",
      t.predicted_ms !== undefined ? `wrote ${Number(t.predicted_n ?? 0).toLocaleString()} in ${seconds(t.predicted_ms)}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    parts.push(block("Thinking", e.reasoning, false), block("Wrote", e.text));
    for (const c of Array.isArray(e.calls) ? (e.calls as { name?: string; args?: string }[]) : []) {
      const words = callWords(String(c.name ?? ""), c.args);
      parts.push(words ? block(words.label, words.text) : block(`Called ${String(c.name ?? "")}`, c.args || "{}"));
    }
  } else if (e.kind === "prompt") {
    // What the model was given at the request's start (SPEC §7.4.37-39): each part labelled, all collapsed, so
    // what was in view, what was cut and what came from memory can be seen.
    const msgs = Array.isArray(e.messages) ? (e.messages as { label?: unknown; text?: unknown; chars?: unknown }[]) : [];
    const tools = Array.isArray(e.tools) ? (e.tools as unknown[]).map(String) : [];
    title = "Prompt";
    meta = [`~${Number(e.tokens ?? 0).toLocaleString()} tokens`, `${msgs.length} parts`, `${tools.length} tools`].join(" · ");
    for (const m of msgs) {
      const label = `${String(m.label ?? "")} · ${Number(m.chars ?? 0).toLocaleString()} characters`;
      parts.push(typeof m.text === "string" && m.text ? block(label, m.text, false) : h("small", { class: "prompt-part" }, label));
    }
    parts.push(block("Tools", tools.join(", "), false));
  } else if (e.kind === "tool") {
    const named = toolTitle(String(e.name ?? ""), e.args);
    // A failed call as the chat's line has it: ✗ and "didn't work". `opened`: the address opened, when it isn't
    // the one the call gave (a link's ref, a bare address of a page shown with its query).
    title = `${e.error ? "\u2717 " : ""}${named ?? `Tool · ${String(e.name ?? "")}`}${e.error ? " · didn't work" : ""}`;
    const opened = typeof e.opened === "string" && e.opened ? block("Opened", e.opened) : null;
    parts.push(named ? null : block("Arguments", e.args, false), opened, block("Result", e.result, false));
  } else if (e.kind === "cut") {
    // The prompt outgrew its budget (SPEC §4.2.7-10): older results became stubs, read again by their handles
    const handles = Array.isArray(e.results) ? (e.results as unknown[]).map(String) : [];
    title = "Prompt cut";
    meta = [
      handles.length ? `${handles.length} older result${handles.length === 1 ? "" : "s"} (${handles.join(", ")})` : "",
      e.turns ? "older messages of the topic" : "",
      typeof e.before === "number" && typeof e.after === "number" ? `~${e.before.toLocaleString()} → ~${e.after.toLocaleString()} tokens` : "",
      handles.length && typeof e.notes === "string" && !e.notes.trim() ? "no notes" : "", // cut anyway (SPEC §4.2)
    ]
      .filter(Boolean)
      .join(" · ");
    parts.push(block("Notes kept", e.notes));
  } else if (e.kind === "check") {
    title = "Check";
    meta = `Sent the draft back: ${CHECKS[String(e.name)] ?? String(e.name)}`;
  } else if (e.kind === "user") {
    title = "You said";
    parts.push(block("Message", e.text));
  } else if (e.kind === "item") {
    title = e.t === "approval" ? "Card shown" : "Sent to the chat";
    parts.push(block("Text", e.text, false));
  } else if (e.kind === "answer") {
    title = "Task finished";
  } else if (e.kind === "stopped") {
    title = "Stopped";
  }
  return h(
    "div",
    { class: e.kind === "tool" && e.error ? "trace-row failed" : "trace-row" },
    h("div", { class: "trace-head" }, h("time", {}, time), h("b", {}, title)),
    ...(meta ? [h("small", {}, meta)] : []),
    ...parts.filter((p): p is HTMLElement => p !== null),
  );
}

type Sub = { n: number; of: number; item: string; name: string; sub: unknown };

/** A record of a sub-task (SPEC §3.3.32-44): which item of a `for_each`, of how many; or a `delegate`'s or a
 * wakeup's (`name`), with its first words as the item. `sub` in it: the sub-task below, two deep at most. */
function subOf(raw: unknown): Sub | null {
  const sub = raw as { n?: unknown; of?: unknown; item?: unknown; name?: unknown; sub?: unknown } | undefined;
  if (!sub || typeof sub !== "object" || typeof sub.n !== "number") return null;
  return { n: sub.n, of: typeof sub.of === "number" ? sub.of : 0, item: typeof sub.item === "string" ? sub.item : "", name: typeof sub.name === "string" ? sub.name : "", sub: sub.sub };
}

function itemOf(e: TraceEvent): Sub | null {
  return subOf(e.sub);
}

const SUB_TITLES: Record<string, string> = { delegate: "Sub-task", wakeup: "Wakeup" };

/** The collapsed group of one sub-task in `where`: the last one if it's the same, else a new one. */
function groupIn(where: HTMLElement, item: Sub): HTMLDetailsElement & { events?: TraceEvent[] } {
  const key = `${item.name}:${item.n}`;
  const last = where.lastElementChild as HTMLElement | null;
  if (last?.classList.contains("trace-item") && last.dataset.item === key) return last as HTMLDetailsElement;
  const group = h("details", { class: "trace-item", "data-item": key }, h("summary", {})) as HTMLDetailsElement;
  where.append(group);
  return group;
}

/** Add a record to an open record. A sub-task's records go under it, one collapsed group each (an item of a
 * `for_each`, a `delegate`, a wakeup), where the call is: its steps nested, not mixed with the request's own; a
 * sub-task's own sub-tasks in groups inside its group (two levels). */
export function addRow(body: HTMLElement, e: TraceEvent): void {
  let where = body;
  for (let item = itemOf(e); item; item = subOf(item.sub)) {
    const group = groupIn(where, item);
    const list = (group.events ??= []); // its own records: a nested sub-task counts in its own group
    if (!subOf(item.sub)) list.push(e);
    const title = SUB_TITLES[item.name] ?? `Item ${item.n}${item.of ? ` of ${item.of}` : ""}`;
    group.querySelector("summary")!.textContent = [title, item.item, counts(list)].filter(Boolean).join(" · ");
    where = group;
  }
  where.append(traceRow(e));
}

/** Steps and calls (SPEC §1.1.14, §7.4.37): a step is one model call of the run, as the context bar counts it; the
 * computer's own questions (`side`) are not steps; each tool record is one call. */
export function countOf(events: TraceEvent[]): Counts {
  return { steps: events.filter((e) => e.kind === "model" && !e.side).length, calls: events.filter((e) => e.kind === "tool").length };
}

function counts(events: TraceEvent[]): string {
  return countWords(countOf(events));
}

export type Counts = { steps: number; calls: number };

function countWords(c: Counts): string {
  return [c.steps ? plural(c.steps, "step") : "", c.calls ? plural(c.calls, "call") : ""].filter(Boolean).join(" · ");
}

const same = (a: TraceEvent, b: TraceEvent) => a.ts === b.ts && a.kind === b.kind && a.name === b.name && a.text === b.text;

/** A run's row (SPEC §7.4.37): "Full record", then the run's own steps and calls (an item's are under its call). */
export function rowWords(c: Counts): string {
  return ["Full record", countWords(c)].filter(Boolean).join(" · ");
}

/** Each run's record (SPEC §7.4.37-39): a row at the end of its action lines, and its full record in a sheet (a
 * pane on a wide screen). Its numbers: from the records that came live on this device, else the ones the computer
 * sent with the run's end (a reload, another device). Opened, the sheet asks the computer for the whole record so
 * far, then adds what comes. `beforeOpen`: the other panes close first. */
export function runRecords(client: Client, beforeOpen: () => void = () => {}) {
  type Run = { seq: number; events: TraceEvent[]; sent: Counts; row?: HTMLElement; words?: HTMLElement };
  const runs = new Map<string, Run>(); // by task
  const asked = new Map<number, (events: TraceEvent[]) => void>(); // trace requests, by the row's seq
  let sheet: { task: string; body: HTMLElement; shut: () => void } | null = null;

  const runOf = (task: string, seq = 0): Run => {
    let r = runs.get(task);
    if (!r) runs.set(task, (r = { seq, events: [], sent: { steps: 0, calls: 0 } }));
    if (!r.seq) r.seq = seq;
    return r;
  };
  const draw = (r: Run) => {
    if (!r.row || !r.words) return;
    const own = countOf(r.events.filter((e) => !itemOf(e)));
    const words = rowWords({ steps: Math.max(own.steps, r.sent.steps), calls: Math.max(own.calls, r.sent.calls) });
    r.words.textContent = words;
    r.row.setAttribute("aria-label", words);
  };
  const shown = (body: HTMLElement, list: TraceEvent[]) => {
    body.replaceChildren(...(list.length ? [] : [h("p", { class: "fine" }, "Nothing kept for this run.")]));
    for (const e of list) addRow(body, e);
  };

  function open(task: string): void {
    const r = runs.get(task);
    if (!r) return;
    sheet?.shut();
    beforeOpen();
    const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
    const body = h("div", { class: "trace" });
    const content = h("div", { class: "sheet-in record" }, h("header", {}, h("h2", {}, "Full record"), close), body);
    const mine = {
      task,
      body,
      shut: openSheet("Full record", content, () => {
        if (sheet === mine) sheet = null;
      }).shut,
    };
    sheet = mine;
    close.onclick = mine.shut;
    shown(body, r.events);
    if (!client.computer) return;
    asked.set(r.seq, (whole) => {
      // The computer's record so far, then what came live since that it didn't have yet.
      const later = r.events.filter((e) => !whole.some((w) => same(w, e)));
      r.events = [...whole, ...later];
      draw(r);
      if (sheet === mine) shown(body, r.events);
    });
    void client.send({ t: "trace_request", seq: r.seq });
  }

  return {
    /** Whether a run's record is open: Escape and Back close it first, as a pane (SPEC §7.4.54). */
    isOpen: () => sheet !== null,
    close(): void {
      sheet?.shut();
    },
    /** A record as it happens. */
    step(task: string, e: TraceEvent): void {
      const r = runOf(task);
      if (!r.events.some((x) => same(x, e))) r.events.push(e);
      draw(r);
      if (sheet?.task === task) addRow(sheet.body, e);
    },
    trace(seq: number, events: TraceEvent[]): void {
      asked.get(seq)?.(events);
      asked.delete(seq);
    },
    /** A `steps` item: the run's row where it starts (the view puts it after the run's last action line); the
     * one at its end only brings its numbers (null: nothing more to show). */
    row(seq: number, task: string, sent?: Counts): HTMLElement | null {
      const r = runOf(task, seq);
      if (sent) {
        r.sent = sent;
        draw(r);
        return null;
      }
      if (r.row) return r.row; // drawn again
      r.words = h("span", { class: "words" });
      r.row = h("button", { type: "button", class: "run-row" }, r.words, h("span", { class: "chev", "aria-hidden": "true" }, "\u203a"));
      r.row.onclick = () => open(task);
      draw(r);
      return r.row;
    },
  };
}

// ---- settings
