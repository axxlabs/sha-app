// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import type { ModelChoice, ModelDownload, ModelListing, RemoteListing } from "./client";
import { h, line, row, say } from "./dom";

const GB = 1e9;

export function gb(n: number): string {
  const v = n / GB;
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} GB`;
}

const ramGb = (mib: number) => `${Number((mib / 1024).toFixed(2))} GB of RAM`;

const OUTDATED = "Update sha on the computer to download.";
export const OFFLINE = "Computer offline.";
const IDLE_WAITS = "Changes when sha is idle.";
const CACHE_STEP = 256;
const FIT: Record<string, [kind: string, text: string]> = { slow: ["", "May be slow on this computer."], wont_fit: ["warn", "Probably won't fit this computer."] };
export const MODEL_ERRORS = ["bad_model", "download_busy", "wont_fit", "no_space", "download_failed", "bad_file", "bad_cache", "bad_key", "bad_agent_model", "bad_remote_context", "bad_agent_steps"];
const LOCAL = "local";
const CONTEXT_HELP = "Larger: longer topics. Each step costs more.";
let remoteRange = "";
const toProvider = (agent: string, provider: string) => `Everything the ${agent} reads goes to ${provider}.`;

export function downloadError(code: string, d?: Pick<ModelDownload, "need" | "free">): string {
  if (code === "no_space") {
    return d?.need !== undefined && d?.free !== undefined ? `Not enough disk space: ${gb(d.need)} needed, ${gb(d.free)} free.` : "Not enough disk space.";
  }
  if (code === "download_busy") return "Another download is running.";
  if (code === "wont_fit") return "This computer can't run that model.";
  if (code === "bad_model") return "That model isn't on the computer yet.";
  if (code === "bad_cache") return "That size doesn't fit this computer's RAM.";
  if (code === "bad_key") return "That key wasn't taken.";
  if (code === "bad_agent_model") return "That model isn't available.";
  if (code === "bad_remote_context") return remoteRange || "Out of range.";
  if (code === "bad_agent_steps") return "Out of range.";
  return "Download failed. Try again.";
}

export interface ModelsView {
  el: HTMLElement;
  show(m: ModelListing): void;
  note(text: string): void;
  unknown(): boolean;
}

const small = (text: string, kind = "") => h("small", { class: kind }, text);
const action = (kind: string, text: string, act: () => void) => {
  const b = h("button", { class: kind, type: "button" }, text);
  b.onclick = act;
  return b;
};
const fill = (pick: HTMLSelectElement, values: number[], value: string, disabled: boolean) => {
  if (pick.dataset.values !== String(values)) {
    pick.dataset.values = String(values);
    pick.replaceChildren(...values.map((n) => h("option", { value: String(n) }, String(n))));
  }
  if (pick.value !== value) pick.value = value;
  if (pick.disabled !== disabled) pick.disabled = disabled;
};
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

export function modelsView(send: (m: Record<string, unknown>) => Promise<boolean>): ModelsView {
  const notes = new Map<string, string>();
  const told = new Map<string, string>();
  const lines = new Map<string, HTMLElement>();
  let target = "";
  let asked = false;
  let last: ModelListing | null = null;
  let drawnRemote = "";

  const said = (key: string) => (notes.has(key) ? [small(notes.get(key)!, "warn")] : []);
  const noteLine = (key: string) => {
    const el = line("warn");
    lines.set(key, el);
    return el;
  };
  const go = async (key: string, m: Record<string, unknown>) => {
    notes.clear();
    target = key;
    asked = ["model_download", "model_download_cancel", "model_set_cancel"].includes(m.t as string);
    if (!(await send(m))) {
      notes.set(key, OFFLINE);
      if (last) show(last);
    }
  };

  const rows = h("div", { class: "group", role: "radiogroup", "aria-label": "Model" });

  const inRam = h("input", { type: "checkbox", "aria-label": "Read images in RAM" }) as HTMLInputElement;
  const visionWaits = small(IDLE_WAITS, "wait");
  const vision = row("Read images in RAM", inRam, small("Frees VRAM for the model. Images read slower."), visionWaits, noteLine("vision"));
  inRam.onchange = () => {
    inRam.disabled = true;
    void go("vision", { t: "model_vision", vision: inRam.checked ? "ram" : "card" });
  };

  const cacheSlider = h("input", { type: "range", class: "hue", min: "0", step: String(CACHE_STEP), "aria-label": "Prompt cache" }) as HTMLInputElement;
  const cacheValue = h("span", { class: "value" });
  const cacheWaits = small(IDLE_WAITS, "wait");
  const cache = row(h("span", { class: "cache-head" }, "Prompt cache", cacheValue), cacheSlider, small("Larger: fewer long waits before a reply."), cacheWaits, noteLine("cache"));
  cache.classList.add("col-row");
  cacheSlider.oninput = () => {
    cacheValue.textContent = ramGb(Number(cacheSlider.value));
  };
  cacheSlider.onchange = () => {
    cacheSlider.disabled = true;
    void go("cache", { t: "model_cache", cache: Number(cacheSlider.value) });
  };

  const counts = h("select", { "aria-label": "Requests at once" }) as HTMLSelectElement;
  const slotsWaits = small(IDLE_WAITS, "wait");
  const slots = row("Requests at once", counts, small("Each takes VRAM for its own context."), slotsWaits, noteLine("slots"));
  const stepPick = h("select", { "aria-label": "Agent step limit" }) as HTMLSelectElement;
  const steps = row("Agent step limit", stepPick, small("More: longer tasks, longer waits."), noteLine("steps"));

  const remoteState = h("span", { class: "value" });
  const remoteRows = h("div", { class: "group" });
  const remote = h(
    "details",
    { class: "fold" },
    h("summary", {}, h("span", {}, "Remote models"), remoteState),
    remoteRows,
    h("p", { class: "fine foot" }, "An agent on a remote model sends everything it reads to the provider."),
  );
  const advanced = h("details", { class: "fold" }, h("summary", {}, h("span", {}, "Advanced")), vision, cache, slots, steps);
  const el = h("div", { class: "models" }, rows, remote, advanced);

  function modelRow(c: ModelChoice, m: ModelListing): HTMLElement {
    const d = m.download?.model === c.id ? m.download : undefined;
    const trying = m.load?.state === "loading" ? m.load.model : undefined;
    const offered = !c.ready && c.id !== m.current;
    const name = (id?: string) => m.choices.find((x) => x.id === id)?.name ?? id ?? "";
    const under: Node[] = [small(offered && c.size && c.note ? `${c.note.replace(/\.$/, "")}, ${gb(c.size)} of disk.` : c.note)];
    const fit = c.fit ? FIT[c.fit] : undefined;
    if (fit) under.push(small(fit[1], fit[0]));
    let control: Node | null = null;
    if (trying === c.id) {
      under.push(small("Trying…", "wait"));
      const cancel = action("cut", "Cancel", () => {
        cancel.disabled = true;
        void go(c.id, { t: "model_set_cancel" });
      });
      control = cancel;
    } else if (c.ready || c.id === m.current) {
      const radio = h("input", { type: "radio", name: "sha-model", "aria-label": c.name }) as HTMLInputElement;
      radio.checked = c.id === m.current;
      radio.disabled = !c.ready || trying !== undefined;
      radio.onchange = () => {
        for (const r of rows.querySelectorAll("input")) r.disabled = true;
        void go(c.id, { t: "model_set", model: c.id });
      };
      control = radio;
    } else if (d && d.state === "checking") under.push(small("Checking…", "wait"));
    else if (d && d.state !== "error") {
      const bar = h("progress", { max: String(d.total || 1), value: String(d.done), "aria-label": `${c.name} download` });
      const cancel = action("cut", "Cancel", () => {
        cancel.disabled = true;
        void go(c.id, { t: "model_download_cancel" });
      });
      under.push(h("span", { class: "under" }, bar, small(`${(d.done / GB).toFixed(1)} of ${gb(d.total)}`), cancel));
    } else if (c.size !== undefined) {
      const download = action("btn", "Download", () => {
        download.disabled = true;
        void go(c.id, { t: "model_download", model: c.id });
      });
      control = download;
    }
    const failed = m.load?.state === "failed" && m.load.model === c.id;
    const problem =
      notes.get(c.id) ??
      (failed ? `Couldn't load on this computer. ${m.load?.back ? `Back on ${name(m.load.back)}.` : "Choose another model."}` : d?.state === "error" ? downloadError(d.code ?? "", d) : offered && c.size === undefined ? OUTDATED : "");
    if (problem) under.push(small(problem, "warn"));
    const r = row(c.name, control, ...under);
    r.classList.add("model-row");
    return r;
  }

  function keyRow(id: string, name: string, set: boolean): HTMLElement {
    const label = `${name} key`;
    if (set) {
      const remove = action("cut", "Remove", () => {
        remove.disabled = true;
        void go(`key:${id}`, { t: "model_key", provider: id, key: "" });
      });
      const r = row(label, h("span", { class: "acts" }, action("cut", "Replace", () => r.replaceWith(keyRow(id, name, false))), remove), small("Set"), ...said(`key:${id}`));
      return r;
    }
    const entry = h("input", { type: "password", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": label }) as HTMLInputElement;
    const save = action("btn", "Save", () => {
      const key = entry.value.trim();
      entry.value = "";
      if (!key) return;
      save.disabled = true;
      void go(`key:${id}`, { t: "model_key", provider: id, key });
    });
    const r = row(label, h("span", { class: "model-progress" }, entry, save), ...said(`key:${id}`));
    r.classList.add("col-row", "model-key");
    return r;
  }

  function contextRow(c: NonNullable<RemoteListing["context"]>): HTMLElement {
    remoteRange = `Between ${c.min}k and ${c.max}k.`;
    const entry = h("input", { type: "number", inputmode: "numeric", min: String(c.min), max: String(c.max), step: "1", value: String(c.value), "aria-label": "Context size in k" }) as HTMLInputElement;
    const wrong = line("warn");
    const save = action("btn", "Save", () => {
      const k = Number(entry.value);
      say(wrong, Number.isInteger(k) && k >= c.min && k <= c.max ? "" : remoteRange);
      if (wrong.hidden && k !== c.value) {
        save.disabled = true;
        void go("context", { t: "model_remote_context", context: k });
      }
    });
    const r = row("Context size", h("span", { class: "model-progress" }, entry, h("span", {}, "k"), save), small(CONTEXT_HELP), wrong, ...said("context"));
    r.classList.add("col-row", "model-key");
    return r;
  }

  function agentRow(a: RemoteListing["agents"][number], choices: [id: string, label: string, provider: string][]): HTMLElement {
    const pick = h("select", { "aria-label": `${a.name} model` }) as HTMLSelectElement;
    for (const [id, label] of choices) pick.append(h("option", { value: id }, label));
    if (!choices.some(([id]) => id === a.model)) pick.append(h("option", { value: a.model }, a.model));
    pick.value = a.model;
    const toldLine = line("told");
    say(toldLine, told.get(a.id) ?? "");
    pick.onchange = () => {
      const provider = choices.find(([id]) => id === pick.value)?.[2];
      told.clear();
      if (a.model === LOCAL && provider) told.set(a.id, toProvider(a.name, provider));
      say(toldLine, told.get(a.id) ?? "");
      pick.disabled = true;
      void go(`agent:${a.id}`, { t: "model_agent", agent: a.id, model: pick.value });
    };
    return row(a.name, pick, toldLine, ...said(`agent:${a.id}`));
  }

  function showRemote(r: RemoteListing, again: boolean) {
    remoteState.textContent = r.agents.some((a) => a.model !== LOCAL) ? "On" : "Off";
    const sig = JSON.stringify([r, [...notes], [...told]]);
    if (sig === drawnRemote && !again) return;
    drawnRemote = sig;
    const choices: [string, string, string][] = [[LOCAL, "Local", ""], ...r.providers.flatMap((p) => p.models.map((x): [string, string, string] => [`${p.id}/${x.id}`, x.images ? x.name : `${x.name} (no images)`, p.name]))];
    remoteRows.replaceChildren(...r.providers.map((p) => keyRow(p.id, p.name, p.key)), ...r.agents.map((a) => agentRow(a, choices)), ...(r.context ? [contextRow(r.context)] : []));
  }

  function show(m: ModelListing) {
    const again = m === last;
    last = m;
    asked = false;
    const loading = m.load?.state === "loading";
    remote.hidden = !m.remote;
    if (m.remote) showRemote(m.remote, again);

    vision.hidden = !m.vision;
    if (m.vision) {
      inRam.checked = (m.vision.want ?? m.vision.value) === "ram";
      inRam.disabled = loading;
      visionWaits.hidden = m.vision.want === undefined || m.vision.want === m.vision.value;
    }
    cache.hidden = !m.cache;
    if (m.cache) {
      const chosen = m.cache.want ?? m.cache.value;
      cacheSlider.max = String(m.cache.max);
      cacheSlider.value = String(chosen);
      cacheSlider.disabled = loading;
      cacheValue.textContent = ramGb(chosen);
      cacheWaits.hidden = m.cache.want === undefined || m.cache.want === m.cache.value;
    }
    slots.hidden = !m.slots;
    if (m.slots) {
      fill(counts, range(1, m.slots.max), m.slots.want ?? m.slots.value, loading);
      slotsWaits.hidden = m.slots.want === undefined || m.slots.want === m.slots.value;
    }
    const s = m.remote?.steps;
    steps.hidden = !s;
    if (s) fill(stepPick, range(s.min, s.max), String(s.value), false);
    advanced.hidden = vision.hidden && cache.hidden && slots.hidden && steps.hidden;
    for (const [key, el] of lines) say(el, notes.get(key) ?? "");

    rows.replaceChildren(...m.choices.map((c) => modelRow(c, m)));
  }

  counts.onchange = () => {
    counts.disabled = true;
    void go("slots", { t: "model_slots", slots: counts.value });
  };
  stepPick.onchange = () => {
    stepPick.disabled = true;
    void go("steps", { t: "model_agent_steps", steps: Number(stepPick.value) });
  };

  return {
    el,
    show,
    note(text) {
      notes.set(target || last?.current || "", text);
      if (last) show(last);
    },
    unknown() {
      if (!asked) return false;
      asked = false;
      if (last) show({ ...last, choices: last.choices.map(({ size: _s, fits: _f, fit: _l, ...c }) => c), download: undefined });
      return true;
    },
  };
}
