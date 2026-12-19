// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import type { ModelChoice, ModelDownload, ModelListing, RemoteListing } from "./client";
import { OFF_ON, action, arrange, h, line, row, say, words } from "./dom";

const GB = 1e9;

export function gb(n: number): string {
  const v = n / GB;
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} GB`;
}

const ramGb = (mib: number) => `${Number((mib / 1024).toFixed(2))} GB of RAM`;

export const OFFLINE = "Computer offline.";
export const OFFLINE_LATER = `${OFFLINE} Try again later.`;
const IDLE_WAITS = "Changes when sha is idle.";
const FIT: Record<string, [kind: string, text: string]> = { slow: ["", "May be slow on this computer."], wont_fit: ["bad", "Probably won't fit this computer."] };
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
  const told = new Map<string, string>();
  const lines = new Map<string, HTMLElement>();
  let target = "";
  let last: ModelListing | null = null;
  let drawnRemote = "";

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

  const rows = h("div", { role: "group", "aria-label": "Model" });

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
  const stepPick = h("select", { "aria-label": "Subagents step limit" }) as HTMLSelectElement;
  const steps = row("Subagents step limit", stepPick, small("More: longer tasks, longer waits."), noteLine("steps"));
  for (const [pick, key, frame] of [
    [cachePick, "cache", () => ({ t: "model_cache", cache: Number(cachePick.value) })],
    [counts, "slots", () => ({ t: "model_slots", slots: counts.value })],
    [stepPick, "steps", () => ({ t: "model_agent_steps", steps: Number(stepPick.value) })],
  ] as const)
    pick.onchange = () => {
      pick.disabled = true;
      void go(key, frame());
    };

  const fold = (label: string, value: HTMLElement, ...inside: Node[]) => {
    const d = h("details", { class: "fold" }, h("summary", {}, h("span", {}, label), value), h("div", { class: "in" }, ...inside)) as HTMLDetailsElement;
    d.open = opened.has(label);
    d.ontoggle = () => (d.open ? opened.add(label) : opened.delete(label));
    return d;
  };
  const remoteState = h("span", { class: "value" });
  const remoteRows = h("div", {});
  const contextRows = h("div", {});
  const remote = fold("Remote models", remoteState, remoteRows, contextRows, h("p", { class: "fine foot" }, "An agent on a remote model sends everything it reads to the provider."));
  const modelState = h("span", { class: "value", "aria-live": "polite" });
  const el = fold("Model", modelState, rows, vision, cache, slots, steps, remote, h("p", { class: "fine foot" }, "Shared by the household. The first reply after a change is slower."));
  let problemShown = "";

  function summarize(m: ModelListing) {
    const name = (id?: string) => m.choices.find((c) => c.id === id)?.name;
    const d = m.download;
    const waits = [m.vision, m.cache, m.slots].some((x) => x?.want !== undefined && x.want !== x.value);
    const first = (text: string) => text.split(". ")[0].replace(/\.$/, "");
    const problem = m.load?.state === "failed" ? "Couldn't load" : d?.state === "error" ? first(downloadError(d.code ?? "")) : !name(m.current) ? "None" : notes.size ? first([...notes.values()][0]) : "";
    const [kind, words, more] = problem
      ? ["bad", problem, ""]
      : m.load?.state === "loading"
        ? ["wait", `Trying ${name(m.load.model) ?? ""}…`, ""]
        : d?.state === "checking"
          ? ["wait", "Checking…", ""]
          : d
            ? ["wait", "Downloading", ` ${Math.floor((100 * d.done) / (d.total || 1))}%`]
            : waits
              ? ["wait", IDLE_WAITS.replace(/\.$/, ""), ""]
              : ["", name(m.current) ?? "", ""];
    modelState.className = `value ${kind}`;
    modelState.replaceChildren(words, ...(more ? [h("span", { "aria-hidden": "true" }, more)] : []));
    if (problem && problem !== problemShown) el.open = true;
    problemShown = problem;
  }

  type ModelRow = { el: HTMLElement; name: HTMLElement; lines: Record<"note" | "fit" | "wait" | "size" | "problem", HTMLElement>; kind: string; control: HTMLElement | null; bar: HTMLElement; done: HTMLElement };
  const modelRows = new Map<string, ModelRow>();

  function controlOf(kind: string, c: ModelChoice): HTMLElement | null {
    const labelled = (b: HTMLButtonElement) => (b.setAttribute("aria-label", `${b.textContent} ${c.name}`), b);
    const asks = (text: string, frame: Record<string, unknown>) => labelled(act(text, false, (b) => ((b.disabled = true), void go(c.id, frame))));
    if (kind === "cancel-load") return asks("Cancel", { t: "model_set_cancel" });
    if (kind === "in-use") return h("span", { class: "value inuse" }, "In use");
    if (kind === "cancel-download") return asks("Cancel", { t: "model_download_cancel" });
    if (kind === "download") return asks("Download", { t: "model_download", model: c.id });
    if (kind !== "use") return null;
    return labelled(
      act("Use", false, () => {
        for (const b of rows.querySelectorAll("button")) b.disabled = true;
        void go(c.id, { t: "model_set", model: c.id });
      }),
    );
  }

  function modelRow(c: ModelChoice, m: ModelListing): HTMLElement {
    let r = modelRows.get(c.id);
    if (!r) {
      const name = h("span", {});
      const lines = { note: line(), fit: line(), wait: line("wait"), size: line(), problem: line("bad") };
      const done = h("i", {});
      const bar = h("span", { class: "bar", role: "progressbar", "aria-valuemin": "0" }, done);
      const el = row(name, null, ...Object.values(lines));
      el.classList.add("model");
      modelRows.set(c.id, (r = { el, name, lines, kind: "", control: null, bar, done }));
    }
    const d = m.download?.model === c.id ? m.download : undefined;
    const trying = m.load?.state === "loading" ? m.load.model : undefined;
    const offered = !c.ready && c.id !== m.current;
    const nameOf = (id?: string) => m.choices.find((x) => x.id === id)?.name ?? id ?? "";
    const downloading = !!d && d.state !== "checking" && d.state !== "error";
    const kind = trying === c.id ? "cancel-load" : c.id === m.current ? "in-use" : c.ready ? "use" : d?.state === "checking" ? "" : downloading ? "cancel-download" : "download";
    if (kind !== r.kind) {
      r.control?.remove();
      r.control = controlOf(kind, c);
      if (r.control) r.el.firstElementChild!.after(r.control);
      r.kind = kind;
    }
    if (r.control instanceof HTMLButtonElement) r.control.disabled = kind === "use" && trying !== undefined;
    if (r.name.textContent !== c.name) r.name.textContent = c.name;
    const failed = m.load?.state === "failed" && m.load.model === c.id;
    const fit = FIT[c.fit];
    const said = {
      note: offered && c.size && c.note ? `${c.note.replace(/\.$/, "")}, ${gb(c.size)} of disk.` : c.note,
      fit: fit?.[1] ?? "",
      wait: trying === c.id ? "Trying…" : d?.state === "checking" ? "Checking…" : "",
      size: d && downloading ? `${(d.done / GB).toFixed(1)} of ${gb(d.total)}` : "",
      problem: notes.get(c.id) ?? (failed ? `Couldn't load on this computer. ${m.load?.back ? `Back on ${nameOf(m.load.back)}.` : "Choose another model."}` : d?.state === "error" ? downloadError(d.code ?? "", d) : ""),
    };
    r.lines.fit.className = fit?.[0] ?? "";
    for (const [key, text] of Object.entries(said) as [keyof typeof said, string][]) if (r.lines[key].textContent !== text || r.lines[key].hidden === !!text) say(r.lines[key], text);
    if (d && downloading) {
      r.done.style.width = `${Math.min(100, (100 * d.done) / (d.total || 1))}%`;
      r.bar.setAttribute("aria-label", `${c.name} download`);
      r.bar.setAttribute("aria-valuemax", String(d.total || 1));
      r.bar.setAttribute("aria-valuenow", String(d.done));
      if (!r.bar.isConnected) r.el.append(r.bar);
    } else r.bar.remove();
    return r.el;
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

  function contextRow(c: NonNullable<RemoteListing["context"]>): HTMLElement {
    remoteRange = `Between ${c.min}k and ${c.max}k.`;
    const entry = h("input", { type: "number", inputmode: "numeric", min: String(c.min), max: String(c.max), step: "1", value: String(c.value), "aria-label": "Context size in k" }) as HTMLInputElement;
    const wrong = line("bad");
    const save = act("Save", false, (b) => {
      const k = Number(entry.value);
      say(wrong, Number.isInteger(k) && k >= c.min && k <= c.max ? "" : remoteRange);
      if (wrong.hidden && k !== c.value) {
        b.disabled = true;
        void go("context", { t: "model_remote_context", context: k });
      }
    });
    const r = row("Context size", h("span", { class: "acts" }, entry, h("span", { class: "value" }, "k"), save), small(CONTEXT_HELP), wrong, ...said("context"));
    r.classList.add("key");
    return r;
  }

  function agentRow(a: RemoteListing["agents"][number], choices: [id: string, label: string, provider: string][]): HTMLElement {
    const pick = h("select", { "aria-label": `${a.name} model` }) as HTMLSelectElement;
    for (const [id, label] of choices) pick.append(h("option", { value: id }, label));
    if (!choices.some(([id]) => id === a.model)) pick.append(h("option", { value: a.model }, a.model));
    pick.value = a.model;
    const toldLine = line();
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
    remoteRows.replaceChildren(...r.providers.map((p) => keyRow(p.id, p.name, p.key)), ...r.agents.map((a) => agentRow(a, choices)));
    contextRows.replaceChildren(...(r.context ? [contextRow(r.context)] : []));
  }

  function show(m: ModelListing) {
    const again = m === last;
    last = m;
    const loading = m.load?.state === "loading";
    remote.hidden = !m.remote;
    if (m.remote) showRemote(m.remote, again);

    vision.hidden = !m.vision;
    if (m.vision) {
      inRam.set((m.vision.want ?? m.vision.value) === "ram" ? "on" : "off");
      inRam.enable(!loading);
      visionWaits.hidden = m.vision.want === undefined || m.vision.want === m.vision.value;
    }
    cache.hidden = !m.cache;
    if (m.cache) {
      const chosen = m.cache.want ?? m.cache.value;
      fill(cachePick, cacheChoices(m.cache.max, chosen), String(chosen), loading);
      cacheWaits.hidden = m.cache.want === undefined || m.cache.want === m.cache.value;
      say(cacheShort, m.cache.shortDays ? `Short of RAM on ${m.cache.shortDays} of the last 7 days. A smaller cache may help.` : "");
    }
    slots.hidden = !m.slots;
    if (m.slots) {
      fill(counts, range(1, m.slots.max), m.slots.want ?? m.slots.value, loading);
      slotsWaits.hidden = m.slots.want === undefined || m.slots.want === m.slots.value;
    }
    const s = m.remote?.steps;
    steps.hidden = !s;
    if (s) fill(stepPick, range(s.min, s.max), String(s.value), false);
    for (const [key, line] of lines) say(line, notes.get(key) ?? "");
    summarize(m);

    for (const id of modelRows.keys()) if (!m.choices.some((c) => c.id === id)) modelRows.delete(id);
    arrange(rows, m.choices.map((c) => modelRow(c, m)));
  }

  return {
    el,
    show,
    note(text) {
      notes.set(target || last?.current || "", text);
      if (last) show(last);
    },
  };
}
