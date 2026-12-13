// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// The two tips with numbers (SPEC §7.4.42-43, §7.4.129-135): the context bar's and the computer's state. Drawn,
// not listed: small bars and meters, quiet section labels, numbers in a right column, and one line of verdict where
// it helps choose a model or a context size. Their words in a list stay the elements' names (aria-label).
import type { LiveContext, ModelHeld, RemoteUse, Stats, TokenRow, Usage } from "./client";
import { HISTORY_STEPS, type PromptMix, type StepPoint } from "./fold";
import { layersOnCard, loadLevel } from "./stats";

const n = (v: number) => v.toLocaleString();
/** The last call's share of its prompt found in the cache, in whole percent; null when unknown. */
const cacheHit = (c: { cached?: number; new?: number } | undefined) =>
  !c || c.cached === undefined || c.new === undefined || c.cached + c.new <= 0 ? null : Math.round((100 * c.cached) / (c.cached + c.new));
const gb = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));
const mib = (v: number) => `${gb(v / 1024)} GB`;
const pctOf = (part: number, whole: number) => {
  const p = (100 * part) / whole;
  return p > 0 && p < 0.1 ? "<0.1%" : `${p && p < 1 ? p.toFixed(1) : p.toFixed(0)}%`;
};

function el(tag: string, cls: string, ...kids: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
}

/** A section: a quiet label, then its rows. */
function section(label: string, ...rows: (HTMLElement | null)[]): HTMLElement {
  return el("div", "tip-sec", ...(label ? [el("div", "tip-h", label)] : []), ...rows.filter((r): r is HTMLElement => !!r));
}

/** A row: a label on the left, numbers on the right (`small`: a second, quieter number). */
function row(label: string | Node, value: string, small = "", dot = ""): HTMLElement {
  const name = el("span", "tip-k", ...(dot ? [el("i", `tip-dot part ${dot}`)] : []), label);
  return el("div", "tip-row", name, el("span", "tip-v", value), el("span", "tip-s", small));
}

/** A meter of `pct` percent; `level` colours it (ok, warn, hot) or it takes the accent. */
function meter(pct: number, level = ""): HTMLElement {
  const fill = el("i", level ? `lv-${level}` : "");
  fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  return el("span", "tip-meter", fill);
}

/** A row with a meter under its numbers. */
function metered(label: string, value: string, small: string, pct: number, level = ""): HTMLElement {
  const r = row(label, value, small);
  r.append(meter(pct, level));
  return r;
}

/** One line that helps a choice. */
function verdict(text: string, level: "ok" | "warn" | "hot" = "ok"): HTMLElement {
  return el("div", `tip-verdict lv-${level}`, text);
}

const SVG = "http://www.w3.org/2000/svg";
const CHART_W = 272;
const CHART_H = 64;

function svg(tag: string, attrs: Record<string, string | number>): SVGElement {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function stepChart(points: StepPoint[]): HTMLElement {
  const x = (i: number) => (i * CHART_W) / (HISTORY_STEPS - 1);
  const y = (v: number) => CHART_H - (v * CHART_H) / 100;
  const chart = svg("svg", { viewBox: `0 -2 ${CHART_W} ${CHART_H + 4}`, class: "step-chart", "aria-hidden": "true" });
  for (const v of [0, 50, 100]) chart.append(svg("line", { x1: 0, x2: CHART_W, y1: y(v), y2: y(v), class: "grid" }));
  const at = (i: number, series: 0 | 1) => `${x(i).toFixed(1)} ${y(points[i][series]!).toFixed(1)}`;
  for (const [series, n] of [["fill", 0], ["hit", 1]] as const) {
    const d = ["", ""];
    points.forEach((p, i) => {
      if (p[n] !== null) d[p[2] ? 1 : 0] += i && points[i - 1][n] !== null ? `M${at(i - 1, n)}L${at(i, n)}` : `M${at(i, n)}`;
    });
    chart.append(svg("path", { d: d[0], class: series }), svg("path", { d: d[1], class: `${series} sub` }));
    const end = points.length - 1;
    if (points[end] && points[end][n] !== null) chart.append(svg("circle", { cx: x(end), cy: y(points[end][n]!), r: 2.5, class: `${series}${points[end][2] ? " sub" : ""}` }));
  }
  const last = points[points.length - 1];
  const key = (series: string, name: string, v: number | null | undefined) =>
    el("span", "", el("i", `tip-dot series ${series}`), `${name} ${v === null || v === undefined ? "–" : `${v}%`}`);
  const subTask = el("span", "", el("i", "tip-dot series fill sub"), el("i", "tip-dot series hit sub"), "Sub-task");
  const legend = el("div", "tip-legend", key("fill", "Context", last?.[0]), key("hit", "Cache hit", last?.[1]), ...(points.some((p) => p[2]) ? [subTask] : []));
  const wrap = el("div", "step-chart-wrap");
  wrap.append(chart, el("span", "step-chart-y tip-s", "100%"), el("span", "step-chart-y0 tip-s", "0"));
  return section(`Last ${HISTORY_STEPS} steps`, wrap, legend);
}

export const PART_SHORT: Record<string, string> = {
  system: "System prompt",
  tools: "Tools",
  context: "Context",
  topic: "Messages",
  request: "Request",
};

const AGENT_NAMES: Record<string, string> = {
  assistant: "Assistant",
  web: "Web agent",
  private_read: "Private reader",
  private_write: "Private writer",
  delegate: "Sub-task",
  item: "Items",
  wakeup: "Wakeup",
};
const TOKEN_KEYS = ["in", "cached", "out"] as const;
const compactNumber = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const tokens = (v: number | undefined) => (v === undefined ? "–" : compactNumber.format(v));

export function tokenTotal(rows: TokenRow[]): Partial<TokenRow> {
  const total: Partial<TokenRow> = {};
  for (const k of TOKEN_KEYS) if (rows.every((r) => r[k] !== undefined)) total[k] = rows.reduce((sum, r) => sum + r[k]!, 0);
  return total;
}

function tokenLine(label: Node | string, r: Partial<TokenRow>, cls = ""): HTMLElement {
  return el("div", `tip-tok${cls}`, label, ...TOKEN_KEYS.map((k) => el("span", "tip-v", tokens(r[k]))));
}

function tokenSection(label: string, rows: TokenRow[]): HTMLElement | null {
  if (!rows.length) return null;
  const head = el("div", "tip-tok tip-s", el("span", ""), el("span", "", "New"), el("span", "", "Cached"), el("span", "", "Out"));
  const lines = rows.map((r) => tokenLine(el("span", "tip-k tip-agent", AGENT_NAMES[r.agent] ?? r.agent, el("small", "", r.model)), r));
  const unknown = rows.some((r) => TOKEN_KEYS.some((k) => r[k] === undefined));
  return section(label, head, ...lines, tokenLine(el("span", "tip-k", "Total"), tokenTotal(rows), " tip-total"), unknown ? el("div", "tip-sub", "– not reported") : null);
}

/** The context bar's tip: the topic, the window's fill as a stacked bar with each part, the cache as a meter, then
 * the run's numbers. `stored`: the topic's last call, when no call came since the computer started. */
export function barTip(topic: number, size: number, parts: [string, number][], c?: LiveContext, stored?: PromptMix, usage?: Usage): HTMLElement {
  const total = parts.length ? parts.reduce((s, [, v]) => s + v, 0) : (c?.tokens ?? 0);
  const segs = parts.length ? parts : [["request", total] as [string, number]];
  const stack = el("span", "tip-stack", ...segs.map(([kind, v]) => {
    const seg = el("i", `part ${kind}`);
    seg.style.width = `${(100 * v) / size}%`;
    return seg;
  }));
  const used = total / size;
  const head = el("div", "tip-title", topic ? `Topic ${topic}` : "Context", el("span", "tip-s", c?.model ?? ""));
  const fill = section(
    "Context",
    row("Used", `${n(total)} of ${n(size)}`, pctOf(total, size)),
    stack,
    ...(parts.length ? parts.map(([kind, v]) => row(PART_SHORT[kind] ?? kind, n(v), pctOf(v, size), kind)) : []),
    used >= 0.85
      ? verdict("Nearly full: older steps get cut.", "hot")
      : used >= 0.6
        ? verdict(`${n(size - total)} tokens left.`, "warn")
        : verdict(`${n(size - total)} tokens left.`),
  );
  const call = c ?? stored;
  const hit = cacheHit(call);
  const cache = hit === null ? null : section("Last call", metered("Cache hit", `${hit}%`, "", hit), row("Cached / new", `${n(call!.cached!)} / ${n(call!.new!)}`));
  const run = c
    ? section(
        "Run",
        c.read !== undefined ? row("Reading", `${n(c.read)} tok/s`) : null,
        c.write !== undefined ? row("Writing", `${n(c.write)} tok/s`) : null,
        c.step !== undefined ? row("Step", c.steps ? `${c.step} of ${c.steps}` : String(c.step)) : null,
        c.sub ? row("Sub-task", c.sub.of === 1 ? "running" : `${c.sub.n} of ${c.sub.of}`) : null,
      )
    : null;
  const points = c?.history ?? stored?.history ?? [[Math.min(100, Math.round(used * 100)), hit] as StepPoint];
  const spent = [tokenSection("Request tokens", usage?.request ?? []), tokenSection("Topic tokens", usage?.all ?? [])].filter((x): x is HTMLElement => !!x);
  return el("div", "tip-rich", head, fill, ...(cache ? [cache] : []), stepChart(points), ...(run && run.childElementCount > 1 ? [run] : []), ...spent);
}

/** The computer's state tip: online, the encryption, then its load, its memory as bars, and the model it holds,
 * with one line on whether its context fits the card. */
export function statusTip(words: string, s: Stats | null, note: string): HTMLElement {
  const providers = [...new Set((s?.remote ?? []).map((r) => r.provider))];
  const secure = ["End-to-end encrypted", ...(providers.length ? [`Remote: ${providers.join(", ")}`] : [])].join(" · ");
  const head = [el("div", "tip-title", words, el("span", "tip-s", secure)), ...(note ? [el("div", "tip-sub", note)] : [])];
  if (!s) return el("div", "tip-rich", ...head);
  const load = section(
    "Load",
    s.cpu?.load !== undefined ? metered("CPU", `${s.cpu.load}%`, s.cpu.temp !== undefined ? `${s.cpu.temp}°C` : "", s.cpu.load, loadLevel(s.cpu.load)) : null,
    s.gpu ? metered("GPU", `${s.gpu.load}%`, `${s.gpu.temp}°C`, s.gpu.load, loadLevel(s.gpu.load)) : null,
  );
  const memory = section(
    "Memory",
    s.gpu ? metered("VRAM", `${gb(s.gpu.mem)} of ${gb(s.gpu.mem_total)} GB`, "", (100 * s.gpu.mem) / s.gpu.mem_total, loadLevel((100 * s.gpu.mem) / s.gpu.mem_total)) : null,
    s.mem ? metered("RAM", `${gb(s.mem.used)} of ${gb(s.mem.total)} GB`, "", (100 * s.mem.used) / s.mem.total, loadLevel((100 * s.mem.used) / s.mem.total)) : null,
  );
  const m = s.model;
  const model = m ? modelSection(m, s) : null;
  const remote = (s.remote ?? []).map(remoteSection);
  return el("div", "tip-rich", ...head, ...[load, memory, model, ...remote].filter((x): x is HTMLElement => !!x && x.childElementCount > 1));
}

function remoteSection(r: RemoteUse): HTMLElement {
  return section(
    "Remote model",
    el("div", "tip-name", `${r.provider} · ${r.model}`),
    row("Window", `${Math.round(r.window / 1024)}k`),
    row("Agents", r.agents.join(", ")),
    row("Tokens in", n(r.in)),
    row("Cached", n(r.cached)),
    row("Tokens out", n(r.out)),
  );
}

function modelSection(m: ModelHeld, s: Stats): HTMLElement {
  const card = m.device === "gpu";
  const kv = m.kv ? (m.kv[0] === m.kv[1] ? m.kv[0] : `K ${m.kv[0]}, V ${m.kv[1]}`) : "";
  return section(
    "Model",
    el("div", "tip-name", m.id),
    m.ctx ? row("Context", `${Math.round(m.ctx / 1024)}k`, [m.slots && m.slots > 1 ? `${m.slots} slots` : "", m.state !== "loaded" ? m.state : ""].filter(Boolean).join(" · ")) : null,
    m.name ? row("File", m.weights ? mib(m.weights) : "") : null,
    m.name ? el("div", "tip-sub", m.name) : null,
    row("Weights", card ? "card, rest in RAM" : "RAM", card && m.fit_target ? `${mib(m.fit_target)} free` : ""),
    m.layers ? row("Layers", layersOnCard(m.layers)) : null,
    kv ? row("KV cache", kv, card ? "" : "RAM") : null,
    m.cache_ram !== undefined ? row("Prompt cache", m.cache_ram ? `up to ${mib(m.cache_ram)}` : "off", "RAM") : null,
    m.vision !== undefined ? row("Vision", m.vision ? mib(m.vision) : "", card && !m.vision_ram ? "card" : "RAM") : null,
    fits(m, s),
  );
}

/** Whether the model and its context fit the card, from what's known: the card's free memory now, with the model
 * loaded. An estimate: the model server doesn't say how much went to RAM. */
function fits(m: ModelHeld, s: Stats): HTMLElement | null {
  const ctx = m.ctx ? `${Math.round(m.ctx / 1024)}k` : "This context";
  if (m.device !== "gpu") return verdict("No card: replies are slower.", "warn");
  if (!s.gpu || m.state !== "loaded") return null;
  const free = s.gpu.mem_total - s.gpu.mem;
  if (free >= 1) return verdict(`${ctx} fits on the card, ${gb(free)} GB free (estimate).`);
  return verdict(`${ctx} fills the card: part may run from RAM (estimate).`, "warn");
}
