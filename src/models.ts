// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import type { ExtraModel, ModelListing, RemoteListing, Spend } from "./client";
import { OFF_ON, type Words, action, h, line, row, say, words } from "./dom";

const ramGb = (mib: number) => `${Number((mib / 1024).toFixed(2))} GB of RAM`;

export const OFFLINE = "Computer offline.";
export const OFFLINE_LATER = `${OFFLINE} Try again later.`;
const IDLE_WAITS = "Changes when sha is idle.";
export const MODEL_ERRORS = ["bad_cache", "bad_key", "bad_slots", "bad_cap", "bad_extra"];
const MAIN = "Main Models";
const EXTRA = "Extra Models";
const EXTRA_WHY: Record<string, string> = {
  download_failed: "The download failed.",
  download_busy: "Another download is running.",
  no_space: "Not enough disk space on the computer.",
  bad_file: "The downloaded file was not the right one.",
  reader: "The main model didn't load with fewer requests at once.",
  start: "Its servers didn't start.",
  stop: "Its servers didn't stop.",
};
const diskGb = (bytes: number) => `${Number((bytes / 1e9).toFixed(1))} GB`;

function extraState(e: ExtraModel): [kind: string, text: string] {
  if (e.state === "failed") return ["bad", EXTRA_WHY[e.why ?? ""] ?? "That didn't work."];
  if (e.state === "downloading") return ["wait", e.total ? `Downloading… ${Math.floor((100 * (e.done ?? 0)) / e.total)}%` : "Downloading…"];
  if (e.state === "starting" || e.state === "stopping") return ["wait", e.want === undefined ? "Starting…" : IDLE_WAITS];
  return ["", ""];
}
const CAPS = { day: [1, 2, 3, 5, 10, 20, 50], month: [10, 20, 30, 50, 100, 200, 500] };
const CAP_LABELS = { day: "Daily cap", month: "Monthly cap" };

export const wholeMoney = (v: number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: Number.isInteger(v) ? 0 : 2 }).format(v);

export function capReached(s: Spend | undefined): string {
  if (s?.day.cap !== undefined && s.day.spent >= s.day.cap) return "Daily cap reached";
  if (s?.month.cap !== undefined && s.month.spent >= s.month.cap) return "Monthly cap reached";
  return "";
}

export function modelError(code: string): string {
  if (code === "bad_cache") return "That size doesn't fit this computer's RAM.";
  if (code === "bad_key") return "That key wasn't taken.";
  return "That setting wasn't taken.";
}

export interface ModelsView {
  el: HTMLElement;
  extra: HTMLElement;
  show(m: ModelListing): void;
  note(text: string): void;
}

const small = (text: string, kind = "") => h("small", { class: kind }, text);
const act = (text: string, removes: boolean, fn: (b: HTMLButtonElement) => void) => {
  const b = action(text, removes);
  b.onclick = () => fn(b);
  return b;
};
const fill = (pick: HTMLSelectElement, options: [value: string, label: string][], value: string, disabled: boolean) => {
  if (pick.dataset.options !== JSON.stringify(options)) {
    pick.dataset.options = JSON.stringify(options);
    pick.replaceChildren(...options.map(([v, label]) => h("option", { value: v }, label)));
  }
  if (pick.value !== value) pick.value = value;
  if (pick.disabled !== disabled) pick.disabled = disabled;
};
const cacheChoices = (max: number, chosen: number) =>
  [...new Set([...Array.from({ length: Math.floor(max / 1024) + 1 }, (_, n) => n * 1024), chosen])].sort((a, b) => a - b).map((mib): [string, string] => [String(mib), ramGb(mib)]);

const opened = new Set<string>();

export function modelsView(send: (m: Record<string, unknown>) => Promise<boolean>): ModelsView {
  const notes = new Map<string, string>();
  const lines = new Map<string, HTMLElement>();
  let target = "";
  let last: ModelListing | null = null;
  let drawnKeys = "";

  const said = (key: string) => (notes.has(key) ? [small(notes.get(key)!, "bad")] : []);
  const noteLine = (key: string) => {
    const el = line("bad");
    lines.set(key, el);
    return el;
  };
  const go = async (key: string, m: Record<string, unknown>) => {
    notes.clear();
    target = key;
    if (!(await send(m))) {
      notes.set(key, OFFLINE);
      if (last) show(last);
    }
  };

  const cachePick = h("select", { "aria-label": "Prompt cache" }) as HTMLSelectElement;
  const cacheWaits = small(IDLE_WAITS, "wait");
  const cacheShort = line("bad");
  const cache = row("Prompt cache", cachePick, small("Larger: fewer long waits before a reply. Too large: the model stops."), cacheShort, cacheWaits, noteLine("cache"));
  const counts = h("input", { type: "number", inputmode: "numeric", enterkeyhint: "done", min: "1", step: "1", "aria-label": "Requests at once" }) as HTMLInputElement;
  const slotsWaits = small(IDLE_WAITS, "wait");
  const slotsMost = small("");
  const slots = row("Requests at once", counts, slotsMost, slotsWaits, noteLine("slots"));
  slots.classList.add("key");
  cachePick.onchange = () => {
    cachePick.disabled = true;
    void go("cache", { t: "model_cache", cache: Number(cachePick.value) });
  };
  counts.onchange = () => {
    const m = last?.slots;
    if (!m) return;
    const chosen = m.want ?? m.value;
    const typed = counts.value === "" ? chosen : String(Math.min(Math.max(Math.round(Number(counts.value)), 1), m.max));
    counts.value = typed;
    if (typed === chosen) return;
    counts.disabled = true;
    void go("slots", { t: "model_slots", slots: typed });
  };

  const capPicks = (["day", "month"] as const).map((period) => {
    const pick = h("select", { "aria-label": CAP_LABELS[period] }) as HTMLSelectElement;
    pick.onchange = () => {
      pick.disabled = true;
      void go(`cap:${period}`, { t: "model_spend_cap", period, cap: pick.value === "off" ? null : Number(pick.value) });
    };
    return { period, pick, row: row(CAP_LABELS[period], pick, noteLine(`cap:${period}`)) };
  });
  const keyRows = h("div", {});
  const modelState = h("span", { class: "value", "aria-live": "polite" });
  const el = h(
    "details",
    { class: "fold" },
    h("summary", {}, h("span", {}, MAIN), modelState),
    h("div", { class: "in" }, keyRows, ...capPicks.map((c) => c.row), cache, slots, h("p", { class: "fine foot" }, "Shared by the household. The first reply after a change is slower.")),
  ) as HTMLDetailsElement;
  el.open = opened.has(MAIN);
  el.ontoggle = () => (el.open ? opened.add(MAIN) : opened.delete(MAIN));
  const extraRows = new Map<string, { pick: Words; about: HTMLElement; state: HTMLElement }>();
  const extraList = h("div", {});
  const extraSummary = h("span", { class: "value", "aria-live": "polite" });
  const extra = h(
    "details",
    { class: "fold", hidden: "" },
    h("summary", {}, h("span", {}, EXTRA), extraSummary),
    h("div", { class: "in" }, extraList, h("p", { class: "fine foot" }, "Shared by the household. Each takes memory of the graphics card.")),
  ) as HTMLDetailsElement;
  extra.open = opened.has(EXTRA);
  extra.ontoggle = () => (extra.open ? opened.add(EXTRA) : opened.delete(EXTRA));

  function showExtra(list: ExtraModel[] | undefined) {
    extra.hidden = !list?.length;
    for (const e of list ?? []) {
      let drawn = extraRows.get(e.id);
      if (!drawn) {
        const key = `extra:${e.id}`;
        const pick = words(e.name, OFF_ON, "", (id) => void go(key, { t: "model_extra", id: e.id, on: id === "on" }));
        drawn = { pick, about: small(""), state: small("") };
        extraRows.set(e.id, drawn);
        extraList.append(row(e.name, pick, drawn.about, drawn.state, noteLine(key)));
      }
      const [kind, text] = extraState(e);
      drawn.pick.set((e.want ?? e.on) ? "on" : "off");
      drawn.about.textContent = `${e.on ? "" : `${diskGb(e.size)} to download. `}Up to ${e.slots} requests at once while on.`;
      drawn.state.className = kind;
      drawn.state.textContent = text;
      drawn.state.hidden = !text;
    }
    const [kind, text] = (list ?? []).map(extraState).find(([, t]) => t) ?? ["", ""];
    extraSummary.className = `value ${kind}`;
    extraSummary.textContent = text.replace(/\.$/, "");
  }
  let problemShown = "";

  function summarize(m: ModelListing) {
    const waits = [m.cache, m.slots].some((x) => x?.want !== undefined && x.want !== x.value);
    const first = (text: string) => text.split(". ")[0].replace(/\.$/, "");
    const keyless = m.remote?.providers.find((p) => !p.key);
    const main = [...notes].filter(([key]) => !key.startsWith("extra:")).map(([, text]) => text);
    const problem = keyless ? `${keyless.name} key missing` : capReached(m.remote?.spend) || (m.load?.state === "failed" ? "Couldn't load" : main.length ? first(main[0]) : "");
    const [kind, text] = problem ? ["bad", problem] : waits ? ["wait", IDLE_WAITS.replace(/\.$/, "")] : ["", ""];
    modelState.className = `value ${kind}`;
    modelState.textContent = text;
    if (problem && problem !== problemShown) el.open = true;
    problemShown = problem;
  }

  function keyRow(id: string, name: string, set: boolean): HTMLElement {
    const label = `${name} key`;
    if (set) {
      const r = row(
        label,
        h("span", { class: "acts" }, act("Replace", false, () => r.replaceWith(keyRow(id, name, false))), act("Remove", true, (b) => ((b.disabled = true), void go(`key:${id}`, { t: "model_key", provider: id, key: "" })))),
        small("Set"),
        ...said(`key:${id}`),
      );
      return r;
    }
    const entry = h("input", { type: "password", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": label }) as HTMLInputElement;
    const save = act("Save", false, (b) => {
      const key = entry.value.trim();
      entry.value = "";
      if (!key) return;
      b.disabled = true;
      void go(`key:${id}`, { t: "model_key", provider: id, key });
    });
    const r = row(label, h("span", { class: "acts" }, entry, save), ...said(`key:${id}`));
    r.classList.add("key");
    return r;
  }

  function showKeys(r: RemoteListing, again: boolean) {
    const sig = JSON.stringify([r.providers, [...notes]]);
    if (sig === drawnKeys && !again) return;
    drawnKeys = sig;
    keyRows.replaceChildren(...r.providers.map((p) => keyRow(p.id, p.name, p.key)));
  }

  function show(m: ModelListing) {
    const again = m === last;
    last = m;
    keyRows.hidden = !m.remote;
    if (m.remote) showKeys(m.remote, again);
    const spend = m.remote?.spend;
    for (const { period, pick, row } of capPicks) {
      row.hidden = !spend;
      if (!spend) continue;
      const cap = spend[period].cap;
      const amounts = [...new Set([...CAPS[period], ...(cap === undefined ? [] : [cap])])].sort((a, b) => a - b);
      fill(pick, [["off", "Off"], ...amounts.map((v): [string, string] => [String(v), wholeMoney(v, spend.currency)])], cap === undefined ? "off" : String(cap), false);
    }

    cache.hidden = !m.cache;
    if (m.cache) {
      const chosen = m.cache.want ?? m.cache.value;
      fill(cachePick, cacheChoices(m.cache.max, chosen), String(chosen), false);
      cacheWaits.hidden = m.cache.want === undefined || m.cache.want === m.cache.value;
      say(cacheShort, m.cache.shortDays ? `Short of RAM on ${m.cache.shortDays} of the last 7 days. A smaller cache may help.` : "");
    }
    slots.hidden = !m.slots;
    if (m.slots) {
      counts.max = String(m.slots.max);
      slotsMost.textContent = `Up to ${m.slots.max}. Each takes VRAM for its own context.`;
      if (counts.disabled || document.activeElement !== counts) counts.value = m.slots.want ?? m.slots.value;
      counts.disabled = false;
      slotsWaits.hidden = m.slots.want === undefined || m.slots.want === m.slots.value;
    }
    showExtra(m.extra);
    for (const [key, line] of lines) say(line, notes.get(key) ?? "");
    summarize(m);
  }

  return {
    el,
    extra,
    show,
    note(text) {
      notes.set(target || "", text);
      if (last) show(last);
    },
  };
}
