// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import type { ModelListing, RemoteListing } from "./client";
import { OFF_ON, action, h, line, row, say, words } from "./dom";

const ramGb = (mib: number) => `${Number((mib / 1024).toFixed(2))} GB of RAM`;

export const OFFLINE = "Computer offline.";
export const OFFLINE_LATER = `${OFFLINE} Try again later.`;
const IDLE_WAITS = "Changes when sha is idle.";
export const MODEL_ERRORS = ["bad_cache", "bad_key", "bad_vision", "bad_slots", "bad_thinking"];

export function modelError(code: string): string {
  if (code === "bad_cache") return "That size doesn't fit this computer's RAM.";
  if (code === "bad_key") return "That key wasn't taken.";
  return "That setting wasn't taken.";
}

export interface ModelsView {
  el: HTMLElement;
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
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => String(from + i)).map((n): [string, string] => [n, n]);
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

  const inRam = words("Read images in RAM", OFF_ON, "off", (id) => {
    inRam.enable(false);
    void go("vision", { t: "model_vision", vision: id === "on" ? "ram" : "card" });
  });
  const visionWaits = small(IDLE_WAITS, "wait");
  const vision = row("Read images in RAM", inRam, small("Frees VRAM for the model. Images read slower."), visionWaits, noteLine("vision"));

  const cachePick = h("select", { "aria-label": "Prompt cache" }) as HTMLSelectElement;
  const cacheWaits = small(IDLE_WAITS, "wait");
  const cacheShort = line("bad");
  const cache = row("Prompt cache", cachePick, small("Larger: fewer long waits before a reply. Too large: the model stops."), cacheShort, cacheWaits, noteLine("cache"));
  const counts = h("select", { "aria-label": "Requests at once" }) as HTMLSelectElement;
  const slotsWaits = small(IDLE_WAITS, "wait");
  const slots = row("Requests at once", counts, small("Each takes VRAM for its own context."), slotsWaits, noteLine("slots"));
  const thinks = words("Reader thinking", OFF_ON, "on", (id) => {
    thinks.enable(false);
    void go("thinking", { t: "model_thinking", thinking: id });
  });
  const thinking = row("Reader thinking", thinks, small("Off: reports come faster and may be less exact."), noteLine("thinking"));
  for (const [pick, key, frame] of [
    [cachePick, "cache", () => ({ t: "model_cache", cache: Number(cachePick.value) })],
    [counts, "slots", () => ({ t: "model_slots", slots: counts.value })],
  ] as const)
    pick.onchange = () => {
      pick.disabled = true;
      void go(key, frame());
    };

  const keyRows = h("div", {});
  const modelState = h("span", { class: "value", "aria-live": "polite" });
  const el = h(
    "details",
    { class: "fold" },
    h("summary", {}, h("span", {}, "Model"), modelState),
    h("div", { class: "in" }, keyRows, vision, cache, slots, thinking, h("p", { class: "fine foot" }, "Shared by the household. The first reply after a change is slower.")),
  ) as HTMLDetailsElement;
  el.open = opened.has("Model");
  el.ontoggle = () => (el.open ? opened.add("Model") : opened.delete("Model"));
  let problemShown = "";

  function summarize(m: ModelListing) {
    const waits = [m.vision, m.cache, m.slots].some((x) => x?.want !== undefined && x.want !== x.value);
    const first = (text: string) => text.split(". ")[0].replace(/\.$/, "");
    const keyless = m.remote?.providers.find((p) => !p.key);
    const problem = keyless ? `${keyless.name} key missing` : m.load?.state === "failed" ? "Couldn't load" : notes.size ? first([...notes.values()][0]) : "";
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

    vision.hidden = !m.vision;
    if (m.vision) {
      inRam.set((m.vision.want ?? m.vision.value) === "ram" ? "on" : "off");
      inRam.enable(true);
      visionWaits.hidden = m.vision.want === undefined || m.vision.want === m.vision.value;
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
      fill(counts, range(1, m.slots.max), m.slots.want ?? m.slots.value, false);
      slotsWaits.hidden = m.slots.want === undefined || m.slots.want === m.slots.value;
    }
    thinking.hidden = !m.thinking;
    if (m.thinking) {
      thinks.set(m.thinking);
      thinks.enable(true);
    }
    for (const [key, line] of lines) say(line, notes.get(key) ?? "");
    summarize(m);
  }

  return {
    el,
    show,
    note(text) {
      notes.set(target || "", text);
      if (last) show(last);
    },
  };
}
