// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Each request's Details line (SPEC §7.4.37-39): what the model wrote, thought and called, live, with times.
import { type Client, type TraceEvent, traceTime } from "./client";
import { h } from "./dom";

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

/** Add a record to an open Details line. A sub-task's records go under it, one collapsed group each (an item of a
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
function counts(events: TraceEvent[]): string {
  const steps = events.filter((e) => e.kind === "model" && !e.side).length;
  const calls = events.filter((e) => e.kind === "tool").length;
  return [steps ? plural(steps, "step") : "", calls ? plural(calls, "call") : ""].filter(Boolean).join(" · ");
}

const same = (a: TraceEvent, b: TraceEvent) => a.ts === b.ts && a.kind === b.kind && a.name === b.name && a.text === b.text;

/** What a Details line says while closed: the tools it used, in the person's words, then its steps and calls. */
export function stepsSummary(events: TraceEvent[]): string {
  const labels: string[] = [];
  for (const e of events) {
    const names = e.kind === "tool" ? [e.label] : e.kind === "model" && Array.isArray(e.calls) ? (e.calls as { label?: unknown }[]).map((c) => c.label) : [];
    for (const l of names) if (typeof l === "string" && l && !labels.includes(l)) labels.push(l);
  }
  const own = events.filter((e) => !itemOf(e)); // the request's own: an item's are under its call
  return [labels.join(", "), counts(own)].filter(Boolean).join(" · ");
}

/** Each request's Details line (SPEC §7.4.37-39): one small expandable line where its work starts. Closed,
 * it says what the model is doing; open, its records, live as they happen. Opened, the line asks the computer
 * for the whole record so far (a reload or another device saw only part of it live), then adds what comes. */
export function detailsLines(client: Client) {
  const live = new Map<string, TraceEvent[]>(); // by task: the records that came live on this device
  const lines = new Map<string, { add(e: TraceEvent): void; idle(): void }>(); // drawn lines, by task
  const asked = new Map<number, (events: TraceEvent[]) => void>(); // trace requests, by the line's seq
  let working = ""; // the task whose records are coming now
  const opened = new Map<HTMLElement, () => void>(); // open lines, each with what closes it (Escape and Back)
  const showing = () => [...opened].filter(([el]) => el.isConnected); // on screen: in the open topic

  return {
    /** Whether a Details line is open on screen: Escape and Back close it before the topic (SPEC §7.4). */
    anyOpen(): boolean {
      return showing().length > 0;
    },
    /** Close every Details line open on screen; false if there was none. */
    closeOpen(): boolean {
      const open = showing();
      for (const [, close] of open) close();
      return open.length > 0;
    },
    /** A record as it happens. */
    step(task: string, e: TraceEvent): void {
      const list = live.get(task) ?? [];
      list.push(e);
      live.set(task, list);
      const was = working;
      working = task;
      if (was && was !== task) lines.get(was)?.idle();
      lines.get(task)?.add(e);
    },
    /** sha stopped working: no line is live any more. */
    idle(): void {
      const was = working;
      working = "";
      if (was) lines.get(was)?.idle();
    },
    trace(seq: number, events: TraceEvent[]): void {
      asked.get(seq)?.(events);
      asked.delete(seq);
    },
    line(seq: number, task: string, check = false): HTMLElement {
      let events: TraceEvent[] = [...(live.get(task) ?? [])];
      const summary = h("span", { class: "steps-sum" });
      const toggle = h("button", { type: "button", class: "steps-toggle", "aria-expanded": "false" }, h("span", { class: "chev", "aria-hidden": "true" }, "›"), h("b", {}, check ? "Check details" : "Details"), summary);
      const body = h("div", { class: "steps-body trace", hidden: "" });
      const el = h("div", { class: "steps" }, toggle, body);
      const draw = () => {
        summary.textContent = stepsSummary(events);
        el.classList.toggle("live", working === task);
      };
      const open = () => !body.hidden;
      const shown = (list: TraceEvent[]) => {
        body.replaceChildren(...(list.length ? [] : [h("p", { class: "fine" }, "No details were kept for this request.")]));
        for (const e of list) addRow(body, e);
      };
      const close = () => {
        body.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
        opened.delete(el);
      };
      toggle.onclick = () => {
        body.hidden = open();
        toggle.setAttribute("aria-expanded", String(open()));
        if (!open()) {
          opened.delete(el);
          return;
        }
        opened.set(el, close);
        shown(events);
        if (!client.computer) return;
        asked.set(seq, (whole) => {
          // The computer's record so far, then what came live since that it didn't have yet.
          const later = events.filter((e) => !whole.some((w) => same(w, e)));
          events = [...whole, ...later];
          draw();
          if (open()) shown(events);
        });
        void client.send({ t: "trace_request", seq });
      };
      lines.set(task, {
        add(e) {
          if (!events.some((x) => same(x, e))) events.push(e);
          draw();
          if (open()) addRow(body, e);
        },
        idle: draw,
      });
      draw();
      return el;
    },
  };
}

// ---- settings
