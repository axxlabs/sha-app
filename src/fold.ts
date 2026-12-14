// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Topics (SPEC §4.1, §7.4): every chat item belongs to a numbered topic. The chat is the list of topics, oldest to
// newest by their last activity, in groups (Older, Last month, Last week, Yesterday, Today); the topics waiting on the person come
// last, under Needs input, right above the composer. One topic is open at a time; the rest are one line each.
import { formatDate } from "./markdown";
import type { Item } from "./store";

/** A topic as the computer describes it (`topic` items and the sync's list, SPEC §6.5). */
export interface TopicMeta {
  topic: number;
  title: string;
  state: string; // "" | waiting | done | failed; an older computer's "scheduled" is read as "" (scheduledNow says)
  last?: number;
  question?: string;
  schedule?: Schedule;
  prompt?: PromptMix; // what its latest request held, by part (SPEC §7.4.40-42)
  seen?: number; // the person saw it up to this item, on any of their devices (SPEC §4.1.25-28)
  news?: number; // its latest item new to the person: sha's message or card (SPEC §4.1.25-28)
  open_card?: string | null; // the card waiting on the person; the key is there only from a computer that owns it (SPEC §6.6)
  run?: RunState; // what runs in it now, as the computer says (SPEC §3.3 "Run state")
  marked?: boolean;
}

/** A topic's run (SPEC §3.3): who started it, what it waits for ("": it works; a card; the model, behind another
 * person's request), the sub-task it started. The computer is its only source: the app never works it out. */
export interface RunState {
  task: string;
  by: "user" | "schedule";
  since: number;
  waits: "" | "card" | "model";
  sub?: { name: string; of?: number };
}

/** A topic's `run`, keeping only a well-formed one. */
export function runOf(raw: unknown): RunState | undefined {
  const r = raw as Record<string, unknown> | undefined;
  if (!r || typeof r !== "object" || typeof r.task !== "string") return undefined;
  const waits = r.waits === "card" || r.waits === "model" ? r.waits : "";
  const sub = r.sub as { name?: unknown; of?: unknown } | undefined;
  return {
    task: r.task,
    by: r.by === "schedule" ? "schedule" : "user",
    since: typeof r.since === "number" ? r.since : 0,
    waits,
    ...(sub && typeof sub.name === "string" ? { sub: { name: sub.name, ...(typeof sub.of === "number" ? { of: sub.of } : {}) } } : {}),
  };
}

/** The sync's list of topics and the last item number it was made at (SPEC §6.6): the computer's record. */
export interface Snapshot {
  at: number;
  list: TopicMeta[];
}

/** The computer owns what the screen shows (SPEC §6.6): its topics carry `open_card`. A computer from before
 * doesn't, and the app folds its cache as it did then. */
export const owned = (m: TopicMeta | undefined): boolean => !!m && "open_card" in m;

/** What a topic's latest request held: each part's tokens, and the model's window (SPEC §7.4.40-42). */
export interface PromptMix {
  window: number;
  parts: [string, number][]; // system | tools | context | topic | notes | request
  cached?: number; // of its last call's prompt, found in the model server's cache (SPEC §7.4.128)
  new?: number; // read anew
  history?: StepPoint[];
}

export type StepPoint = [number, number | null, number?];
export const HISTORY_STEPS = 100;

export function stepHistory(raw: unknown): StepPoint[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const pct = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 100;
  return raw.filter((p): p is StepPoint => Array.isArray(p) && pct(p[0]) && (p[1] === null || pct(p[1]))).slice(-HISTORY_STEPS);
}

export interface Schedule {
  waiting_for: string;
  prompt: string;
  done_when: string;
  every: number; // seconds
  at?: string[]; // once "2026-12-24 09:00", daily "08:00", weekly "Mon 08:00", monthly "15 08:00"
  repeat?: "once" | "daily" | "weekly" | "monthly";
  next: number;
  checks: number;
  paused: boolean;
  starting?: boolean; // Run now pressed, waiting for the model to be free
}

export interface Topic {
  n: number;
  items: Item[]; // what the chat shows of it, oldest first
  title: string;
  state: string;
  question: string;
  schedule?: Schedule;
  prompt?: PromptMix; // what its latest request held, for the bar under the message box
  last: number; // when anything last happened in it: an item in it, or a change the computer told of (SPEC §7.4.10)
  needsInput: boolean; // it waits on the person: a card not answered yet
  run?: RunState; // what runs in it now (SPEC §3.3)
  unseen: number[]; // what it has that the person hasn't seen yet: sha's messages and cards, never ✓ lines
  marked: boolean;
}

/** An item the chat shows, as sha_local/titles.py SHOWN: a message, a card, a run's row, a thing done. */
export const shown = (it: Item) => it.t === "msg" || it.t === "approval" || it.t === "steps" || it.t === "act" || it.t === "note";

/** What makes a topic new for the person (SPEC §4.1.25-28): sha's messages with words and its cards; never the ✓
 * lines of what it did, nor a run's row, nor what the person wrote. */
export const isNews = (it: Item) =>
  it.t === "approval" || (it.t === "msg" && it.role === "sha" && !!(String(it.text ?? "").trim() || it.image));

/** The first words of the person's first message: the title when the computer didn't give one. */
function firstWords(items: Item[]): string {
  const mine = items.find((it) => it.t === "msg" && it.role === "me" && String(it.text ?? "").trim());
  const words = String(mine?.text ?? "").trim().split(/\s+/);
  if (!words[0]) return "Untitled";
  return words.length > 7 ? `${words.slice(0, 7).join(" ").replace(/[,.;:!?]+$/, "")}…` : words.join(" ");
}

/** What's known of each topic: the sync's list, made at item `at`, then the `topic` items that came after it (the
 * latest wins). A cached `topic` item from before the list never beats it (SPEC §6.6). Except `seen`: it only moves
 * on, and a `topic` item carries the mark as it was when it was sent (the computer sends none when a mark moves), so
 * the furthest of all wins; else every reload brought old news back as dots (2026-11-30). */
export function metaOf(all: Item[], synced: Map<number, TopicMeta>, at = 0): Map<number, TopicMeta> {
  const out = new Map(synced);
  for (const it of [...all].sort((a, b) => a.seq - b.seq)) {
    if (it.t !== "topic" || typeof it.topic !== "number" || it.seq <= at) continue;
    const seen = Math.max(Number(out.get(it.topic)?.seen ?? 0), Number(it.seen ?? 0));
    out.set(it.topic, { ...(it as unknown as TopicMeta), seen });
  }
  return out;
}

/** A topic's `prompt`, keeping only well-formed parts. */
export function promptMix(raw: unknown): PromptMix | undefined {
  const p = raw as { window?: unknown; parts?: unknown; cached?: unknown; new?: unknown; history?: unknown } | undefined;
  if (!p || typeof p.window !== "number" || p.window <= 0 || !Array.isArray(p.parts)) return undefined;
  const parts = p.parts.filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number" && x[1] > 0);
  const count = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  const history = stepHistory(p.history);
  return { window: p.window, parts, ...(count(p.cached) && count(p.new) ? { cached: p.cached, new: p.new } : {}), ...(history ? { history } : {}) };
}

/** The topics, oldest to newest by when anything last happened in them. `resolved`: the approval ids that have a state; `at`: the
 * item the sync's list was made at.
 *
 * From a computer that owns them (SPEC §6.6), whether a topic is there, its card waiting, its title, state, order and
 * news come from its record; the cached items only draw its history, and may have been pruned. From one before, they
 * are folded from the cache as they were then. */
export function topicsOf(all: Item[], synced: Map<number, TopicMeta>, resolved: Set<string>, seen = new Map<number, number>(), at = 0): Topic[] {
  const meta = metaOf(all, synced, at);
  const by = new Map<number, Item[]>();
  // When anything last happened in each topic, from the cache: any item in it (a message, a card or its answer, a
  // run's row, a ✓ line), whether it's drawn or not.
  const happened = new Map<number, number>();
  for (const it of all) {
    if (it.t === "topic" || typeof it.topic !== "number" || it.topic <= 0) continue;
    happened.set(it.topic, Math.max(happened.get(it.topic) ?? 0, Number(it.ts) || 0));
  }
  for (const it of [...all].sort((a, b) => a.seq - b.seq)) {
    // A chat item without a topic number isn't drawn (SPEC §7.4): no "Untitled" topic of its own.
    if (!shown(it) || typeof it.topic !== "number" || it.topic <= 0) continue;
    const n = it.topic;
    by.set(n, [...(by.get(n) ?? []), it]);
  }
  const listed = [...synced.values()].some(owned);
  // Every topic the computer has, its items cached or not (SPEC §6.6).
  for (const [n, m] of meta) if (owned(m) && n > 0 && !by.has(n)) by.set(n, []);
  const out: Topic[] = [];
  for (const [n, items] of by) {
    const m = meta.get(n);
    if (m?.state === "deleted") continue; // the person deleted it (its items go too, SPEC §4.1)
    // Not in the computer's list though its items came before the list was made: it's gone there.
    if (listed && !m && items.every((it) => it.seq <= at)) continue;
    const own = owned(m);
    const lastSeen = happened.get(n) ?? 0;
    const last = own ? Math.max(Number(m?.last ?? 0), lastSeen) : lastSeen;
    // Only an open card is input needed: a question in an answer is just the answer's end (SPEC §7.4).
    const open = own
      ? items.find((it) => it.t === "approval" && !!m?.open_card && String(it.id) === m.open_card)
      : items.find((it) => it.t === "approval" && !resolved.has(String(it.id)));
    // Seen: the furthest mark, from the computer's list, the topic's latest item or this device's own report.
    const upTo = Math.max(m?.seen ?? 0, seen.get(n) ?? 0);
    const unseen = n ? items.filter((it) => isNews(it) && it.seq > upTo).map((it) => it.seq) : [];
    // News the cache no longer holds still counts (its items were pruned).
    const news = own ? Number(m?.news ?? 0) : 0;
    if (news > upTo && !unseen.includes(news) && !items.some((it) => it.seq === news)) unseen.push(news);
    out.push({
      n,
      items,
      title: m?.title || firstWords(items),
      state: m?.state ?? "",
      question: open ? String(open.title ?? "") : "",
      schedule: m?.schedule,
      prompt: promptMix(m?.prompt),
      last,
      needsInput: own ? !!m?.open_card : !!open,
      run: runOf(m?.run),
      unseen,
      marked: m?.marked === true,
    });
  }
  return out.sort((a, b) => a.last - b.last || a.n - b.n);
}

/** The groups the chat shows, in order: the topics of each heading (by when anything last happened in them), then Needs
 * input. */
export function groups(list: Topic[], day: (ts: number) => string): { label: string; topics: Topic[] }[] {
  const out: { label: string; topics: Topic[] }[] = [];
  for (const t of list.filter((t) => !t.needsInput)) {
    const label = day(t.last);
    if (out[out.length - 1]?.label === label) out[out.length - 1].topics.push(t);
    else out.push({ label, topics: [t] });
  }
  const waiting = list.filter((t) => t.needsInput);
  if (waiting.length) out.push({ label: "Needs input", topics: waiting });
  return out;
}

/** A topic line's time: HH:MM of when anything last happened in it. */
export function lineTime(ts: number): string {
  return new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** When a topic checks next, on its line: the time today; the weekday and time within the week ("Thu 08:00");
 * further off, the date and time (2026-11-30: a weekly or monthly check showed a bare time, as if today). */
/** It wakes on its own: a schedule, not paused, with its next time (SPEC §4.1). Not a state: a topic can wait on the
 * person and keep checking. */
export function scheduledNow(t: { schedule?: Schedule }): boolean {
  return !!t.schedule && !t.schedule.paused && typeof t.schedule.next === "number" && t.schedule.next > 0;
}

export function nextTime(ts: number, now: number = Date.now() / 1000): string {
  const d = new Date(ts * 1000);
  const n = new Date(now * 1000);
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(d) - midnight(n)) / 86_400_000);
  const time = lineTime(ts);
  if (days <= 0) return time;
  if (days < 7) return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return `${formatDate(d, n)} ${time}`;
}

/** Whole days from `ts` to `now`, by local midnights. */
function daysAgo(ts: number, now: number): number {
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  return Math.round((midnight(new Date(now * 1000)) - midnight(new Date(ts * 1000))) / 86_400_000);
}

/** A group's heading in the chat (SPEC §7.4.10): "Today", "Yesterday", then one group each for the rest of the last
 * 7 days ("Last week"), the last 30 days ("Last month") and before ("Older"). */
export function dayWords(ts: number, now: number): string {
  const days = daysAgo(ts, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Last week";
  if (days < 30) return "Last month";
  return "Older";
}

/** A topic line's time (SPEC §7.4.12): the time today and yesterday; before, the short date and the time ("3 Dec
 * 14:05"), with the year only when not this year. */
export function lastTime(ts: number, now: number): string {
  if (daysAgo(ts, now) <= 1) return lineTime(ts);
  const d = new Date(ts * 1000);
  const year = d.getFullYear() !== new Date(now * 1000).getFullYear() ? { year: "numeric" as const } : {};
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...year })} ${lineTime(ts)}`;
}
