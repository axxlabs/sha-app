// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// The two tips with numbers: the context bar's and the computer's state. Drawn,
// not listed: small bars and meters, quiet section labels, numbers in a right column, and one line of verdict where
// it helps choose a model or a context size. Their words in a list stay the elements' names (aria-label).
import type { AnswerUsage, HeatBar, LiveContext, ModelHeld, RemoteUse, Stats, Thermal, TokenRow } from "./client";
import { HISTORY_STEPS, type PromptMix, type StepPoint } from "./fold";
import { modelName, modelRows } from "./stats";

const n = (v: number) => v.toLocaleString();
/** The last call's share of its prompt found in the cache, in whole percent; null when unknown. */
const cacheHit = (c: { cached?: number; new?: number } | undefined) =>
  !c || c.cached === undefined || c.new === undefined || c.cached + c.new <= 0 ? null : Math.round((100 * c.cached) / (c.cached + c.new));
const gb = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));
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
  return el("div", `tip-row${small ? " side" : ""}`, name, el("span", "tip-v", value), ...(small ? [el("span", "tip-s", small)] : []));
}

/** A meter of `pct` percent, in the accent colour. */
function meter(pct: number): HTMLElement {
  const fill = el("i", "");
  fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  return el("span", "tip-meter", fill);
}

/** A row with a meter under its numbers. */
function metered(label: string, value: string, small: string, pct: number): HTMLElement {
  const r = row(label, value, small);
  r.append(meter(pct));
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

const STEP_MAKERS: Record<string, string> = { assistant: "Assistant", scheduled: "Scheduled run", web: "Web agent", reader: "Reader", compression: "Compression" };

function stepChart(steps: [StepPoint, number][]): HTMLElement {
  const points = steps.map(([p]) => p);
  const x = (i: number) => (i * CHART_W) / (HISTORY_STEPS - 1);
  const y = (v: number) => CHART_H - (v * CHART_H) / 100;
  const chart = svg("svg", { viewBox: `0 -2 ${CHART_W} ${CHART_H + 4}`, class: "step-chart", "aria-hidden": "true" });
  for (const v of [0, 50, 100]) chart.append(svg("line", { x1: 0, x2: CHART_W, y1: y(v), y2: y(v), class: "grid" }));
  steps.forEach(([, run], i) => {
    if (i && run !== steps[i - 1][1]) chart.append(svg("line", { x1: x(i - 0.5), x2: x(i - 0.5), y1: y(0), y2: y(100), class: "run-start" }));
  });
  const at = (i: number, series: 0 | 1) => `${x(i).toFixed(1)} ${y(points[i][series]!).toFixed(1)}`;
  for (const [series, n] of [["fill", 0], ["hit", 1]] as const) {
    let d = "";
    points.forEach((p, i) => {
      if (p[n] !== null) d += i && points[i - 1][n] !== null ? `M${at(i - 1, n)}L${at(i, n)}` : `M${at(i, n)}`;
    });
    chart.append(svg("path", { d, class: series }));
    const end = points.length - 1;
    if (points[end][n] !== null) chart.append(svg("circle", { cx: x(end), cy: y(points[end][n]!), r: 2.5, class: series }));
  }
  const last = points[points.length - 1];
  const key = (series: string, name: string, v: number | null) => el("span", "", el("i", `tip-dot series ${series}`), `${name} ${v === null ? "–" : `${v}%`}`);
  const wrap = el("div", "step-chart-wrap");
  wrap.append(chart, el("span", "step-chart-y tip-s", "100%"), el("span", "step-chart-y0 tip-s", "0"));
  return el("div", "step-model", el("div", "tip-model", [STEP_MAKERS[last[4]], last[2] || "Unknown"].filter(Boolean).join(" · ")), wrap, el("div", "tip-legend", key("fill", "Context", last[0]), key("hit", "Cache hit", last[1])));
}

function stepCharts(points: StepPoint[]): HTMLElement {
  const charts = new Map<string, [StepPoint, number][]>();
  let run = 0;
  for (const p of points) {
    const chart = `${p[4]} ${p[2]}`;
    charts.set(chart, [...(charts.get(chart) ?? []), [p, (run += p[3] ? 1 : 0)]]);
  }
  const makers = Object.keys(STEP_MAKERS);
  const ordered = [...charts.values()].sort(([[a]], [[b]]) => makers.indexOf(a[4]) - makers.indexOf(b[4]) || a[2].localeCompare(b[2]));
  return section(`Last ${HISTORY_STEPS} steps`, ...ordered.map(stepChart));
}

const HEAT_LOW = 20;
const HEAT_HIGH = 100;
const HEAT_H = 40;

function heatChart(name: string, series: string, bars: HeatBar[], hour: number, now?: number): HTMLElement {
  const w = bars.length;
  const y = (v: number) => Math.round(((HEAT_HIGH - Math.max(HEAT_LOW, Math.min(HEAT_HIGH, v))) * HEAT_H) / (HEAT_HIGH - HEAT_LOW));
  const chart = svg("svg", { width: w, height: HEAT_H, viewBox: `0 0 ${w} ${HEAT_H}`, class: `heat-chart ${series}`, "shape-rendering": "crispEdges", "aria-hidden": "true" });
  for (const v of [HEAT_HIGH, (HEAT_LOW + HEAT_HIGH) / 2, HEAT_LOW]) chart.append(svg("rect", { x: 0, y: Math.min(y(v), HEAT_H - 1), width: w, height: 1, class: "grid" }));
  const day = (i: number) => new Date((hour - w + 1 + i) * 3_600_000).getDate();
  bars.forEach((_, i) => {
    if (i && day(i) !== day(i - 1)) chart.append(svg("line", { x1: i + 0.5, x2: i + 0.5, y1: 0, y2: HEAT_H, class: "day" }));
  });
  bars.forEach((b, i) => {
    if (!b) return;
    const top = Math.min(y(b[1]), HEAT_H - 1);
    chart.append(svg("rect", { x: i, y: top, width: 1, height: Math.max(1, y(b[0]) - top), class: "bar" }));
    if (b[2] !== null) chart.append(svg("rect", { x: i, y: Math.max(0, Math.min(y(b[2]) - 1, HEAT_H - 2)), width: 1, height: 2, class: "mean" }));
  });
  const low = Math.min(...bars.map((b) => (b ? b[0] : Infinity)));
  const high = Math.max(...bars.map((b) => (b ? b[1] : -Infinity)));
  const middle = now;
  const temps = el("span", `heat-temps ${series}`, ...[el("span", "edge", `${low}°C, `), ...(middle === undefined ? [] : [el("span", "", `${middle}°C, `)]), el("span", "edge", `${high}°C`)]);
  temps.setAttribute("role", "img");
  temps.setAttribute("aria-label", `low ${low}°C, ${middle === undefined ? "" : `now ${middle}°C, `}high ${high}°C`);
  const wrap = el("div", "heat-chart-wrap", chart, el("span", "heat-y tip-s", `${HEAT_HIGH}°C`), el("span", "heat-y0 tip-s", `${HEAT_LOW}°C`));
  return el("div", "heat-model", el("div", "tip-legend", el("span", "", el("i", `tip-dot series ${series}`), name, temps)), wrap);
}

function thermalSection(t: Thermal | null, s: Stats): HTMLElement | null {
  const parts = ([["CPU", "fill", t?.cpu, s.cpu?.temp], ["GPU", "hit", t?.gpu, s.gpu?.temp]] as [string, string, HeatBar[] | undefined, number | undefined][]).filter((p): p is [string, string, HeatBar[], number | undefined] => !!p[2]);
  if (!t || !parts.length) return null;
  const hours = parts[0][2].length;
  const time = el("div", "heat-time tip-s", el("span", "", `−${Math.round(hours / 24)} d`), el("span", "", "now"));
  time.style.width = `${hours}px`;
  return section("Temperature", ...parts.map(([name, series, bars, now]) => heatChart(name, series, bars, t.hour, now)), time);
}

export const FULL = "Full for this model. Compress it.";

export const PART_SHORT: Record<string, string> = {
  system: "System prompt",
  tools: "Tools",
  context: "Context",
  topic: "Messages",
  request: "Request",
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

const spentOf = (r: TokenRow) => TOKEN_KEYS.reduce((sum, k) => sum + (r[k] ?? 0), 0);

function tokenSection(label: string, rows: TokenRow[]): HTMLElement | null {
  if (!rows.length) return null;
  const head = el("div", "tip-tok tip-s", el("span", ""), el("span", "", "New"), el("span", "", "Cached"), el("span", "", "Out"));
  const lines = [...rows].sort((a, b) => spentOf(b) - spentOf(a)).map((r) => tokenLine(el("span", "tip-k", el("span", "tip-model", r.model || "Unknown")), r));
  const unknown = rows.some((r) => TOKEN_KEYS.some((k) => r[k] === undefined));
  return section(label, head, ...lines, tokenLine(el("span", "tip-k", "Total"), tokenTotal(rows), " tip-total"), unknown ? el("div", "tip-sub", "– not reported") : null);
}

const money = (v: number, currency: string) =>
  `about ${new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: v >= 1 ? 2 : v >= 0.01 ? 3 : 4 }).format(v)}`;

export function tookText(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  const m = Math.round(s / 60);
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

function spentSection(rows: TokenRow[]): HTMLElement | null {
  const priced = rows.filter((r): r is TokenRow & { cost: number; currency: string } => r.cost !== undefined && !!r.currency);
  if (!priced.length) return null;
  const oneCurrency = new Set(priced.map((r) => r.currency)).size === 1;
  return section(
    "Spent",
    ...priced.map((r) => row(el("span", "tip-model", r.model), money(r.cost, r.currency))),
    priced.length > 1 && oneCurrency ? el("div", "tip-row tip-total", el("span", "tip-k", "Total"), el("span", "tip-v", money(priced.reduce((sum, r) => sum + r.cost, 0), priced[0].currency))) : null,
    el("div", "tip-sub", "List price"),
  );
}

export function answerTip(u: AnswerUsage): HTMLElement {
  return el("div", "tip-rich", ...[u.took !== undefined || u.context ? section("", u.took !== undefined ? row("Took", tookText(u.took)) : null, u.context ? row("Context", n(u.context)) : null) : null, tokenSection("Tokens", u.models), spentSection(u.models)].filter((x): x is HTMLElement => !!x));
}

/** The context bar's tip: the topic, the window's fill as a stacked bar with each part, the cache as a meter, then
 * the run's numbers. `stored`: the topic's last call, when no call came since the computer started. */
export function barTip(topic: number, size: number, parts: [string, number][], c?: LiveContext, stored?: PromptMix, usage?: TokenRow[]): HTMLElement {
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
    (c ?? stored)?.full
      ? verdict(FULL, "hot")
      : used >= 0.85
      ? verdict("Nearly full: older steps get cut.", "hot")
      : used >= 0.6
        ? verdict(`${n(size - total)} tokens left.`, "warn")
        : verdict(`${n(size - total)} tokens left.`),
  );
  const call = c ?? stored;
  const hit = cacheHit(call);
  const run = c
    ? section(
        "Run",
        c.read !== undefined ? row("Reading", `${n(c.read)} tok/s`) : null,
        c.write !== undefined ? row("Writing", `${n(c.write)} tok/s`) : null,
        c.step !== undefined ? row("Step", c.steps ? `${c.step} of ${c.steps}` : String(c.step)) : null,
        c.sub ? row("Sub-task", c.sub.of === 1 ? "running" : `${c.sub.n} of ${c.sub.of}`) : null,
      )
    : null;
  const points = c?.history ?? stored?.history ?? [[Math.min(100, Math.round(used * 100)), hit, c?.model ?? "", false, "assistant"] as StepPoint];
  const spent = [tokenSection("Topic tokens", usage ?? []), spentSection(usage ?? [])].filter((x): x is HTMLElement => !!x);
  return el("div", "tip-rich", head, fill, stepCharts(points), ...(run && run.childElementCount > 1 ? [run] : []), ...spent);
}

/** The computer's state tip: online, the encryption, then its load, its memory as bars, and the model it holds,
 * with the fit line of the model server. */
export function statusTip(words: string, s: Stats | null, note: string, t: Thermal | null = null): HTMLElement {
  const providers = [...new Set((s?.remote ?? []).map((r) => r.provider))];
  const lines = ["End-to-end encrypted", ...(providers.length ? [`Remote: ${providers.join(", ")}`] : []), ...(note ? [note] : [])];
  const head = [el("div", "tip-title", words), ...lines.map((line) => el("div", "tip-sub", line))];
  if (!s) return el("div", "tip-rich", ...head);
  const load = section(
    "Load",
    s.cpu?.load !== undefined ? metered("CPU", `${s.cpu.load}%`, s.cpu.temp !== undefined ? `${s.cpu.temp}°C` : "", s.cpu.load) : null,
    s.gpu ? metered("GPU", `${s.gpu.load}%`, `${s.gpu.temp}°C`, s.gpu.load) : null,
  );
  const memory = section(
    "Memory",
    s.gpu ? metered("VRAM", `${gb(s.gpu.mem)} of ${gb(s.gpu.mem_total)} GB`, "", (100 * s.gpu.mem) / s.gpu.mem_total) : null,
    s.mem ? metered("RAM", `${gb(s.mem.used)} of ${gb(s.mem.total)} GB`, "", (100 * s.mem.used) / s.mem.total) : null,
  );
  const m = s.model;
  const model = m ? modelSection(m, s.gpu?.mem) : null;
  const remote = (s.remote ?? []).map(remoteSection);
  return el("div", "tip-rich", ...head, ...[load, thermalSection(t, s), memory, model, ...remote].filter((x): x is HTMLElement => !!x && x.childElementCount > 1));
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

function modelSection(m: ModelHeld, vram?: number): HTMLElement {
  return section(
    "Model",
    el("div", "tip-name", modelName(m)),
    ...modelRows(m, vram).map((r) => {
      const line = row(r.label, r.value);
      line.classList.toggle("lv-warn", !!r.warn);
      return line;
    }),
  );
}
