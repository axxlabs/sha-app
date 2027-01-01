// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Each run's full record: what the model wrote, thought and called, live, with times.
import { type Client, type FullResultPart, type TraceEvent, traceTime } from "./client";
import { ICONS, arrange, h, icon, openSheet } from "./dom";

// The computer's checks on a draft answer (sha_local/checks.py CLAIM_CHECKS, and a check's report in agent.py).
const CHECKS: Record<string, string> = {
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

/** A for_each's items as the model gave them: a list, or an older call's lines. */
function itemsOf(a: Record<string, unknown>): string[] {
  const items = Array.isArray(a.items) ? a.items.map(String) : typeof a.items === "string" ? a.items.split("\n") : [];
  return items.map((x) => x.trim()).filter(Boolean);
}

const AGENTS: Record<string, { label: string; result: string }> = {
  web: { label: "Web", result: "Result from the web" },
  private: { label: "Private", result: "Result from your accounts" },
  private_read: { label: "Private reader", result: "Read from your accounts" },
  private_write: { label: "Private writer", result: "Done in your accounts" },
  delegate: { label: "Sub-task", result: "Result of the sub-task" },
};

/** A call, in words, where its arguments read badly as JSON: a for_each's instruction and
 * its items, one a line; an agent's mission, or its missions, one a line (an older call's: its mission and its
 * items). Null: its arguments as they are. */
export function callWords(name: string, raw: unknown): { label: string; text: string } | null {
  const a = argsOf(raw);
  if (!a) return null;
  if (name === "work") {
    const rows = itemsOf(a);
    const text = [String(a.do ?? "").trim(), rows.map((x, i) => `${i + 1}. ${x}`).join("\n")].filter(Boolean).join("\n\n");
    return { label: `${a.on === "web" ? "Online" : "Your accounts"}: ${plural(rows.length, "row")}`, text };
  }
  const agent = AGENTS[name];
  if (name !== "for_each" && !agent) return null;
  const missions = agent ? missionsOf(a) : [];
  const items = missions.length ? missions : itemsOf(a);
  const list = items.map((x, i) => `${i + 1}. ${x}`).join("\n");
  const first = missions.length ? "" : String((agent ? a.mission : a.instruction) ?? "").trim();
  const text = [first, list].filter(Boolean).join("\n\n");
  return { label: agent ? agent.label : `For each of ${plural(items.length, "item")}`, text };
}

function missionsOf(a: Record<string, unknown>): string[] {
  return Array.isArray(a.mission) ? a.mission.map((x) => String(x).trim()).filter(Boolean) : [];
}

/** A tool row's title, where the call's own row already says what it was given. Null: the
 * tool's name, and its arguments shown. */
function toolTitle(name: string, raw: unknown): string | null {
  const a = argsOf(raw);
  if (name === "for_each") return a ? `Results of ${plural(itemsOf(a).length, "item")}` : "Results of the items";
  if (name === "work") return a ? `Results of ${plural(itemsOf(a).length, "row")}` : "Results of the rows";
  if (!AGENTS[name]) return null;
  if (a && missionsOf(a).length) return `Results of ${plural(missionsOf(a).length, "mission")}`;
  return a && itemsOf(a).length ? `Results of ${plural(itemsOf(a).length, "item")}` : AGENTS[name].result;
}

type FullRef = { topic: number; id: string; chars: number };
type Download = { text: string } | { missing: true } | null;
type FullResults = { kept(ref: FullRef): string | undefined; download(ref: FullRef): Promise<Download> };

const FULL_RESULT_WAIT_MS = 30_000;

function fullRef(raw: unknown): FullRef | null {
  const f = raw as { topic?: unknown; id?: unknown; chars?: unknown } | undefined;
  if (!f || typeof f !== "object" || typeof f.topic !== "number" || typeof f.id !== "string" || typeof f.chars !== "number") return null;
  return { topic: f.topic, id: f.id, chars: f.chars };
}

/** What the tool gave, with its download when it was cut. */
function resultBlock(text: unknown, full: unknown, fulls: FullResults): HTMLElement | null {
  const ref = fullRef(full);
  const kept = ref ? fulls.kept(ref) : undefined;
  const d = block("Result", kept ?? text, false);
  if (!d || !ref || kept !== undefined) return d;
  const pre = d.querySelector("pre")!;
  const words = `Download content · ${ref.chars.toLocaleString()} characters`;
  const button = h("button", { class: "do", type: "button" }, words);
  const note = h("small", {});
  button.onclick = async () => {
    button.disabled = true;
    button.textContent = "Downloading…";
    note.textContent = "";
    const got = await fulls.download(ref);
    if (got && "text" in got) {
      pre.textContent = got.text;
      button.parentElement?.remove();
      return;
    }
    button.textContent = words;
    button.disabled = false;
    if (got) button.remove();
    note.textContent = got ? "No longer kept." : "Download failed.";
  };
  d.append(h("div", { class: "full-result" }, button, note));
  return d;
}

function modelMeta(e: TraceEvent): string {
  const t = (e.timings ?? {}) as Record<string, number>;
  return [
    seconds(e.ms),
    `${Number(e.prompt_tokens ?? 0).toLocaleString()} prompt tokens (${Number(e.cached_tokens ?? 0).toLocaleString()} cached)`,
    t.prompt_ms !== undefined ? `read ${Number(t.prompt_n ?? 0).toLocaleString()} in ${seconds(t.prompt_ms)}` : "",
    t.predicted_ms !== undefined ? `wrote ${Number(t.predicted_n ?? 0).toLocaleString()} in ${seconds(t.predicted_ms)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A reader call: its model, its piece of the result when there are several, and the lines the computer left out. */
function readerTitle(e: TraceEvent): string {
  const of = Number(e.of ?? 1);
  const left = Number(e.off_piece ?? 0);
  return ["Reader", String(e.model ?? ""), of > 1 ? `${Number(e.piece ?? 1)} of ${of}` : "", left ? `${plural(left, "line")} left out` : ""].filter(Boolean).join(" · ");
}

/** A reader call below its tool call: what the reader wrote from the result. */
function readerBlock(e: TraceEvent): HTMLElement {
  const label = [readerTitle(e), seconds(e.ms)].filter(Boolean).join(" · ");
  return block(label, e.text, false) ?? h("small", {}, `${label} · wrote nothing`);
}

/** One record, drawn: its time and what it was, then what it said. `readers`: the reader calls of a tool call. */
function traceRow(e: TraceEvent, fulls: FullResults, readers: TraceEvent[] = []): HTMLElement {
  const at = traceTime(e.ts);
  const time = Number.isNaN(at) ? e.ts : new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const parts: (HTMLElement | null)[] = [];
  let title = e.kind;
  let meta = "";
  if (e.kind === "model") {
    // `side`: a question of the computer's own at the end of the prompt (what to keep before a cut)
    title = `Model · ${String(e.model ?? "")}${e.side === "notes" ? " · asked what to keep" : ""}`;
    meta = modelMeta(e);
    parts.push(block("Thinking", e.reasoning, false), block("Wrote", e.text));
    for (const c of Array.isArray(e.calls) ? (e.calls as { name?: string; args?: string }[]) : []) {
      const words = callWords(String(c.name ?? ""), c.args);
      parts.push(words ? block(words.label, words.text) : block(`Called ${String(c.name ?? "")}`, c.args || "{}"));
    }
  } else if (e.kind === "reader") {
    title = readerTitle(e);
    meta = modelMeta(e);
    parts.push(block("Wrote", e.text, false));
  } else if (e.kind === "prompt") {
    // What the model was given at the request's start: each part labelled, all collapsed, so
    // what was in view and what was cut can be seen.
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
    // the one the call gave (a link's ref, a bare address of a page shown with its query). `evidence`: what the
    // tool compared when a check of its own failed. `read`: a reading tool's own result, which the reader's calls
    // turned into the report that the model got (`result`).
    title = `${e.error ? "\u2717 " : ""}${named ?? `Tool · ${String(e.name ?? "")}`}${e.error ? " · didn't work" : ""}`;
    const opened = typeof e.opened === "string" && e.opened ? block("Opened", e.opened) : null;
    const report = typeof e.read === "string";
    parts.push(named ? null : block("Arguments", e.args, false), opened, resultBlock(report ? e.read : e.result, e.full, fulls));
    parts.push(...readers.map(readerBlock), report ? block("Report", e.result, false) : null, block("Evidence", e.evidence));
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

type Sub = { n: number; of: number; item: string; word: string; name: string; sub: unknown };

/** A record of a sub-task: which item of a `for_each` or mission of a list (`word`), of how many;
 * or a web agent's or a wakeup's (`name`), with its first words as the item. `sub` in it: the sub-task below, at
 * any depth. */
function subOf(raw: unknown): Sub | null {
  const sub = raw as { n?: unknown; of?: unknown; item?: unknown; word?: unknown; name?: unknown; sub?: unknown } | undefined;
  if (!sub || typeof sub !== "object" || typeof sub.n !== "number") return null;
  const word = sub.word === "mission" ? "Mission" : sub.word === "row" ? "Row" : "Item";
  return { n: sub.n, of: typeof sub.of === "number" ? sub.of : 0, item: typeof sub.item === "string" ? sub.item : "", word, name: typeof sub.name === "string" ? sub.name : "", sub: sub.sub };
}

function itemOf(e: TraceEvent): Sub | null {
  return subOf(e.sub);
}

const SUB_TITLES: Record<string, string> = {
  delegate: "Sub-task",
  web: "Web",
  private: "Private",
  private_read: "Private reader",
  private_write: "Private writer",
  wakeup: "Wakeup",
};

export function recordBody(fulls: FullResults): { el: HTMLElement; show(events: TraceEvent[], loading?: boolean): void } {
  const el = h("div", { class: "trace" });
  const rows = new Map<string, HTMLElement>();
  const groups = new Map<string, HTMLElement>();
  const empty = h("p", { class: "fine" });
  const made = <T>(kept: Map<string, T>, counted: Map<string, number>, key: string, make: (id: string) => T): T => {
    const nth = counted.get(key) ?? 0;
    counted.set(key, nth + 1);
    const id = `${key}#${nth}`;
    let it = kept.get(id);
    if (!it) kept.set(id, (it = make(id)));
    return it;
  };
  return {
    el,
    show(events, loading = false) {
      const children = new Map<HTMLElement, HTMLElement[]>([[el, []]]);
      const own = new Map<HTMLElement, TraceEvent[]>();
      const counted = new Map<string, number>();
      const readers = new Map<unknown, TraceEvent[]>();
      for (const e of events) if (e.kind === "tool" && e.call) readers.set(e.call, []);
      for (const e of events) {
        const ofCall = e.kind === "reader" ? readers.get(e.call) : undefined;
        if (ofCall) {
          ofCall.push(e);
          continue;
        }
        let where: HTMLElement = el;
        for (let item = itemOf(e); item; item = subOf(item.sub)) {
          const list = children.get(where)!;
          const key = `${item.name}:${item.n}`;
          let group: HTMLElement | undefined;
          for (let i = list.length - 1; !group && list[i]?.classList.contains("trace-item"); i--) if (list[i].dataset.item === key) group = list[i];
          if (!group) {
            group = made(groups, counted, `${where.dataset.path ?? ""}/${key}`, (id) => h("details", { class: "trace-item", "data-item": key, "data-path": id }, h("summary", {})));
            list.push(group);
            children.set(group, []);
            own.set(group, []);
          }
          const records = own.get(group)!;
          if (!subOf(item.sub)) records.push(e);
          const title = [SUB_TITLES[item.name] ?? `${item.word} ${item.n}${item.of && item.word !== "Row" ? ` of ${item.of}` : ""}`, item.item, counts(records)].filter(Boolean).join(" · ");
          const summary = group.firstElementChild!;
          if (summary.textContent !== title) summary.textContent = title;
          where = group;
        }
        const below = (e.kind === "tool" && readers.get(e.call)) || [];
        children.get(where)!.push(made(rows, counted, JSON.stringify([e.ts, e.kind, e.name, e.text, e.call, e.piece]), () => traceRow(e, fulls, below)));
      }
      empty.textContent = loading ? "Loading…" : "Nothing kept for this run.";
      for (const [parent, list] of children) arrange(parent, parent === el ? (list.length ? list : [empty]) : [parent.firstElementChild!, ...list]);
    },
  };
}

/** Steps and calls: a step is one model call of the run, as the context bar counts it; the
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

const same = (a: TraceEvent, b: TraceEvent) => a.ts === b.ts && a.kind === b.kind && a.name === b.name && a.text === b.text && a.call === b.call && a.piece === b.piece;

/** A run's row: "Full record", then the run's own steps and calls (an item's are under its call). */
export function rowWords(c: Counts): string {
  return ["Full record", countWords(c)].filter(Boolean).join(" · ");
}

/** Each run's record: a row at the end of its action lines, and its full record in a sheet (a
 * pane on a wide screen). Its numbers: from the records that came live on this device, else the ones the computer
 * sent with the run's end (a reload, another device). Opened, the sheet asks the computer for the whole record so
 * far, then adds what comes. `beforeOpen`: the other panes close first. */
export function runRecords(client: Client, beforeOpen: () => void = () => {}) {
  type Run = { seq: number; events: TraceEvent[]; sent: Counts; rows: HTMLElement[] };
  const runs = new Map<string, Run>(); // by task
  const asked = new Map<number, (events: TraceEvent[]) => void>(); // trace requests, by the row's seq
  let sheet: { task: string; show(events: TraceEvent[], loading?: boolean): void; shut: () => void } | null = null;
  const fullTexts = new Map<string, string>();
  const downloads = new Map<string, Promise<Download>>();
  const partTakers = new Map<string, (part: FullResultPart) => void>();
  const fullKey = (topic: number, id: string) => `${topic}:${id}`;

  const downloadWhole = (ref: FullRef, key: string) =>
    new Promise<Download>((resolve) => {
      const texts: string[] = [];
      let asking = 0;
      let timer = 0;
      const end = (got: Download) => {
        window.clearTimeout(timer);
        partTakers.delete(key);
        resolve(got);
      };
      const ask = async (at: number) => {
        asking = at;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => end(null), FULL_RESULT_WAIT_MS);
        if (!(await client.send({ t: "full_result_request", topic: ref.topic, id: ref.id, at }))) end(null);
      };
      partTakers.set(key, (part) => {
        if (part.at !== asking) return;
        if (part.missing) return end({ missing: true });
        texts.push(part.text ?? "");
        if (part.next !== undefined && part.next > part.at) return void ask(part.next);
        const text = texts.join("");
        fullTexts.set(key, text);
        end({ text });
      });
      void ask(0);
    });

  const fulls: FullResults = {
    kept: (ref) => fullTexts.get(fullKey(ref.topic, ref.id)),
    download(ref) {
      const key = fullKey(ref.topic, ref.id);
      let running = downloads.get(key);
      if (!running) {
        running = downloadWhole(ref, key).finally(() => downloads.delete(key));
        downloads.set(key, running);
      }
      return running;
    },
  };

  const runOf = (task: string, seq = 0): Run => {
    let r = runs.get(task);
    if (!r) runs.set(task, (r = { seq, events: [], sent: { steps: 0, calls: 0 }, rows: [] }));
    if (!r.seq) r.seq = seq;
    return r;
  };
  const draw = (r: Run) => {
    const own = countOf(r.events.filter((e) => !itemOf(e)));
    const words = rowWords({ steps: Math.max(own.steps, r.sent.steps), calls: Math.max(own.calls, r.sent.calls) });
    for (const row of r.rows) {
      row.querySelector(".words")!.textContent = words;
      row.setAttribute("aria-label", words);
    }
  };
  function open(task: string): void {
    const r = runs.get(task);
    if (!r) return;
    sheet?.shut();
    beforeOpen();
    const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
    const body = recordBody(fulls);
    const content = h("div", { class: "sheet-in record" }, h("header", {}, h("h2", {}, "Full record"), close), body.el);
    const mine = {
      task,
      show: body.show,
      shut: openSheet("Full record", content, () => {
        if (sheet === mine) sheet = null;
      }).shut,
    };
    sheet = mine;
    close.onclick = mine.shut;
    body.show(r.events, client.computer);
    if (!client.computer) return;
    asked.set(r.seq, (whole) => {
      const later = r.events.filter((e) => !whole.some((w) => same(w, e)));
      r.events = [...whole, ...later];
      draw(r);
      if (sheet === mine) body.show(r.events);
    });
    void client.send({ t: "trace_request", seq: r.seq });
  }

  return {
    isOpen: () => sheet !== null,
    close(): void {
      sheet?.shut();
    },
    /** A record as it happens. */
    step(task: string, e: TraceEvent): void {
      const r = runOf(task);
      if (!r.events.some((x) => same(x, e))) r.events.push(e);
      draw(r);
      if (sheet?.task === task) sheet.show(r.events);
    },
    fullResult(part: FullResultPart): void {
      partTakers.get(fullKey(part.topic, part.id))?.(part);
    },
    trace(seq: number, events: TraceEvent[]): void {
      asked.get(seq)?.(events);
      asked.delete(seq);
    },
    /** A `steps` item: the run's row for its `group`-th group of action lines (the view puts one after each); the
     * one at its end only brings its numbers (null: nothing more to show). */
    row(seq: number, task: string, sent?: Counts, group = 0): HTMLElement | null {
      const r = runOf(task, seq);
      if (sent) {
        r.sent = sent;
        draw(r);
        return null;
      }
      while (r.rows.length <= group) {
        const row = h("button", { type: "button", class: "run-row" }, h("span", { class: "words" }), h("span", { class: "chev", "aria-hidden": "true" }, "\u203a"));
        row.onclick = () => open(task);
        r.rows.push(row);
      }
      draw(r);
      return r.rows[group]!;
    },
  };
}

// ---- settings
