// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Settings → Model (SPEC §3.2): one row per model, with the one in use chosen, a download for one not on the
// computer, its progress, and Cancel. One choice and one download for the whole household. A model chosen is
// tried first ("Trying…", Cancel); one that doesn't load leaves the one before.
import type { ContextSize, ModelChoice, ModelDownload, ModelListing, RemoteListing, SlotCount } from "./client";
import { h } from "./dom";

const GB = 1e9;

/** "14 GB"; under 10 GB with one decimal ("0.9 GB"). */
export function gb(n: number): string {
  const v = n / GB;
  return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} GB`;
}

export const OUTDATED = "Update sha on the computer to download.";
export const OFFLINE = "Computer offline.";
export const CONTEXT_WAITS = "Changes when sha is idle.";
export const CONTEXT_HELP =
  "Pick 128k if it fits on the card. If it doesn't, parts of the model move to RAM and replies get slow; then go back to 64k. A context too small for the task shows as the model going in circles, and as context compressions in the topic.";
const CONTEXT_SIZES: ContextSize[] = ["64k", "128k"];
export const VISION_HELP = "More of the card for the model and its context. Reading images gets slower.";
export const SLOTS_HELP = "Requests the local model serves at once. Each slot holds its own context: more slots need more memory.";
const SLOT_COUNTS: SlotCount[] = ["1", "2", "3", "4"];
export const CACHE_HELP = "More: fewer re-reads of long prompts. Less: more free RAM.";
const CACHE_STEP = 256;

export function contextTokens(n: number): string {
  return n > 0 ? `${n.toLocaleString("en-US")} tokens` : "";
}

/** How a model suits the computer: a label, never a block. */
export const FIT_LABELS: Record<string, string> = { slow: "May be slow on this computer", wont_fit: "Probably won't fit" };
/** The `error` codes about models that Settings → Model says something about. */
export const MODEL_ERRORS = ["bad_model", "download_busy", "wont_fit", "no_space", "download_failed", "bad_file", "bad_cache", "bad_key", "bad_agent_model", "bad_remote_context", "bad_agent_steps"];
export const LOCAL = "local";
export const REMOTE_CONTEXT_HELP = "Bigger: longer topics, each step costs more.";
const between = (min: number, max: number) => `Between ${min}k and ${max}k.`;
let remoteRange = "";
export const toProvider = (agent: string, provider: string) => `Everything the ${agent} reads goes to ${provider}.`;

/** What the app says for a download that failed or couldn't start. */
export function downloadError(code: string, d?: Pick<ModelDownload, "need" | "free">): string {
  if (code === "no_space") {
    return d?.need !== undefined && d?.free !== undefined ? `Not enough disk space: ${gb(d.need)} needed, ${gb(d.free)} free.` : "Not enough disk space.";
  }
  if (code === "download_busy") return "Another download is running.";
  if (code === "wont_fit") return "This computer can't run that model.";
  if (code === "bad_model") return "That model isn't on the computer yet.";
  if (code === "bad_cache") return "That size doesn't fit this computer.";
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
  /** The computer didn't know a download message: true when one was just sent. */
  unknown(): boolean;
}

export function modelsView(send: (m: Record<string, unknown>) => Promise<boolean>, online: boolean): ModelsView {
  const rows = h("div", { class: "model-rows", role: "radiogroup", "aria-label": "Model" });
  rows.append(h("p", { class: "fine" }, online ? "Loading…" : "Your computer is offline."));
  const status = h("p", { class: "fine", hidden: "" });
  const sizes = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Context" });
  const contextFine = h("small", {});
  const context = h("div", { class: "row col-row model-context", hidden: "" }, h("span", {}, "Context", h("small", {}, CONTEXT_HELP)), sizes, contextFine);
  const inRam = h("input", { type: "checkbox", "aria-label": "Image model in RAM" }) as HTMLInputElement;
  const visionFine = h("small", {}, CONTEXT_WAITS);
  const vision = h("label", { class: "row", hidden: "" }, h("span", {}, "Image model in RAM", h("small", {}, VISION_HELP), visionFine), inRam);
  inRam.onchange = () => {
    inRam.disabled = true;
    void go({ t: "model_vision", vision: inRam.checked ? "ram" : "card" });
  };
  const cacheSlider = h("input", { type: "range", class: "hue", min: "0", step: String(CACHE_STEP), "aria-label": "Prompt cache" }) as HTMLInputElement;
  const cacheValue = h("span", {});
  const cacheFine = h("small", {}, CONTEXT_WAITS);
  const cache = h("div", { class: "row col-row", hidden: "" }, h("span", {}, h("span", { class: "cache-head" }, "Prompt cache", cacheValue), h("small", {}, CACHE_HELP), cacheFine), cacheSlider);
  cacheSlider.oninput = () => {
    cacheValue.textContent = `${cacheSlider.value} MiB`;
  };
  cacheSlider.onchange = () => {
    cacheSlider.disabled = true;
    void go({ t: "model_cache", cache: Number(cacheSlider.value) });
  };
  const counts = h("div", { class: "segmented four", role: "radiogroup", "aria-label": "Parallel slots" });
  const slotsFine = h("small", {}, CONTEXT_WAITS);
  const slots = h("div", { class: "row col-row", hidden: "" }, h("span", {}, "Parallel slots", h("small", {}, SLOTS_HELP), slotsFine), counts);
  const local = h("div", {}, rows, context, vision, cache, slots);
  const remote = h("div", { hidden: "" });
  const agents = h("div", {});
  const told = h("p", { class: "fine", hidden: "" });
  let tab: "local" | "remote" = "local";
  const tabs = h("div", { class: "segmented two", role: "radiogroup", "aria-label": "Models", hidden: "" });
  const drawTabs = () => {
    tabs.replaceChildren(
      ...(["local", "remote"] as const).map((id) => {
        const b = h("button", { type: "button", role: "radio", "aria-checked": String(id === tab) }, id === "local" ? "Local" : "Remote");
        b.onclick = () => {
          tab = id;
          drawTabs();
        };
        return b;
      }),
    );
    local.hidden = tab !== "local";
    remote.hidden = tab !== "remote";
  };
  drawTabs();
  const el = h("div", {}, tabs, local, remote, agents, told, status);
  let asked = false; // a download message went out and no listing came back yet
  let last: ModelListing | null = null;
  const note = (text: string) => {
    status.textContent = text;
    status.hidden = !text;
  };
  const go = async (m: Record<string, unknown>) => {
    note("");
    asked = !["model_set", "model_context", "model_vision", "model_slots", "model_cache", "model_key", "model_agent", "model_remote_context", "model_agent_steps"].includes(m.t as string);
    if (!(await send(m))) {
      if (last) show(last); // the buttons back
      note(OFFLINE);
    }
  };

  function control(c: ModelChoice, m: ModelListing): HTMLElement {
    const d = m.download?.model === c.id ? m.download : undefined;
    const trying = m.load?.state === "loading" ? m.load.model : undefined;
    if (trying === c.id) {
      const cancel = h("button", { class: "btn", type: "button" }, "Cancel");
      cancel.onclick = () => {
        cancel.disabled = true;
        void go({ t: "model_set_cancel" });
      };
      return h("span", { class: "model-progress" }, h("small", {}, "Trying…"), cancel);
    }
    if (c.ready || c.id === m.current) {
      const radio = h("input", { type: "radio", name: "sha-model", "aria-label": c.name }) as HTMLInputElement;
      radio.checked = c.id === m.current;
      radio.disabled = !c.ready || trying !== undefined;
      radio.onchange = () => {
        for (const r of rows.querySelectorAll("input")) r.disabled = true;
        void go({ t: "model_set", model: c.id });
      };
      return radio;
    }
    if (d && d.state !== "error") {
      if (d.state === "checking") return h("span", { class: "model-progress" }, h("small", {}, "Checking…"));
      const bar = h("progress", { max: String(d.total || 1), value: String(d.done), "aria-label": `${c.name} download` });
      const cancel = h("button", { class: "btn", type: "button" }, "Cancel");
      cancel.onclick = () => {
        cancel.disabled = true;
        void go({ t: "model_download_cancel" });
      };
      return h("span", { class: "model-progress" }, h("span", {}, bar, h("small", {}, `${(d.done / GB).toFixed(1)} of ${gb(d.total)}`)), cancel);
    }
    if (c.size === undefined) return h("span");
    const btn = h("button", { class: "btn", type: "button" }, `Download · ${gb(c.size)}`);
    btn.onclick = () => {
      btn.disabled = true;
      void go({ t: "model_download", model: c.id });
    };
    return btn;
  }

  function showContext(m: ModelListing) {
    const x = m.context;
    context.hidden = !x;
    if (!x) return;
    const chosen = x.want ?? x.value;
    sizes.replaceChildren(
      ...CONTEXT_SIZES.map((id) => {
        const b = h("button", { type: "button", role: "radio", "aria-checked": String(id === chosen) }, id) as HTMLButtonElement;
        b.disabled = m.load?.state === "loading";
        b.onclick = () => {
          if (id === chosen) return;
          for (const o of sizes.querySelectorAll("button")) o.disabled = true;
          void go({ t: "model_context", context: id });
        };
        return b;
      }),
    );
    const waits = x.want !== undefined && x.want !== x.value;
    contextFine.textContent = [contextTokens(x.tokens), waits ? CONTEXT_WAITS : ""].filter(Boolean).join(" · ");
    contextFine.hidden = !contextFine.textContent;
  }

  function showVision(m: ModelListing) {
    const x = m.vision;
    vision.hidden = !x;
    if (!x) return;
    inRam.checked = (x.want ?? x.value) === "ram";
    inRam.disabled = m.load?.state === "loading";
    visionFine.hidden = x.want === undefined || x.want === x.value;
  }

  function showSlots(m: ModelListing) {
    const x = m.slots;
    slots.hidden = !x;
    if (!x) return;
    const chosen = x.want ?? x.value;
    counts.replaceChildren(
      ...SLOT_COUNTS.map((id) => {
        const b = h("button", { type: "button", role: "radio", "aria-checked": String(id === chosen) }, id) as HTMLButtonElement;
        b.disabled = m.load?.state === "loading";
        b.onclick = () => {
          if (id === chosen) return;
          for (const o of counts.querySelectorAll("button")) o.disabled = true;
          void go({ t: "model_slots", slots: id });
        };
        return b;
      }),
    );
    slotsFine.hidden = x.want === undefined || x.want === x.value;
  }

  function showCache(m: ModelListing) {
    const x = m.cache;
    cache.hidden = !x;
    if (!x) return;
    const chosen = x.want ?? x.value;
    cacheSlider.max = String(x.max);
    cacheSlider.value = String(chosen);
    cacheSlider.disabled = m.load?.state === "loading";
    cacheValue.textContent = `${chosen} MiB`;
    cacheFine.hidden = x.want === undefined || x.want === x.value;
  }

  function keyRow(id: string, name: string, set: boolean): HTMLElement {
    const label = `${name} API key`;
    if (set) {
      const replace = h("button", { class: "btn", type: "button" }, "Replace");
      const remove = h("button", { class: "btn", type: "button" }, "Remove");
      const row = h("div", { class: "row" }, h("span", {}, label, h("small", {}, "Key set")), h("span", { class: "model-progress" }, replace, remove));
      replace.onclick = () => row.replaceWith(keyRow(id, name, false));
      remove.onclick = () => {
        remove.disabled = true;
        void go({ t: "model_key", provider: id, key: "" });
      };
      return row;
    }
    const entry = h("input", { type: "password", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": label }) as HTMLInputElement;
    const save = h("button", { class: "btn", type: "button" }, "Save");
    save.onclick = () => {
      const key = entry.value.trim();
      entry.value = "";
      if (!key) return;
      save.disabled = true;
      void go({ t: "model_key", provider: id, key });
    };
    return h("div", { class: "row col-row model-key" }, h("span", {}, label), h("span", { class: "model-progress" }, entry, save));
  }

  function contextRow(c: NonNullable<RemoteListing["context"]>): HTMLElement {
    remoteRange = between(c.min, c.max);
    const entry = h("input", { type: "number", inputmode: "numeric", min: String(c.min), max: String(c.max), step: "1", value: String(c.value), "aria-label": "Remote context in k" }) as HTMLInputElement;
    const save = h("button", { class: "btn", type: "button" }, "Save");
    const fine = h("small", {}, REMOTE_CONTEXT_HELP);
    save.onclick = () => {
      const k = Number(entry.value);
      if (!Number.isInteger(k) || k < c.min || k > c.max) {
        fine.textContent = remoteRange;
        return;
      }
      fine.textContent = REMOTE_CONTEXT_HELP;
      if (k === c.value) return;
      save.disabled = true;
      void go({ t: "model_remote_context", context: k });
    };
    return h("div", { class: "row col-row model-key" }, h("span", {}, "Context", fine), h("span", { class: "model-progress" }, entry, h("span", {}, "k"), save));
  }

  let drawnRemote = "";
  function showRemote(r: RemoteListing, again: boolean) {
    const sig = JSON.stringify(r);
    if (sig === drawnRemote && !again) return;
    drawnRemote = sig;
    tabs.hidden = false;
    remote.replaceChildren(
      ...r.providers.flatMap((p) => [
        keyRow(p.id, p.name, p.key),
        ...p.models.map((x) => {
          const about = [x.window ? `${x.window >= 2 ** 20 ? `${Math.round(x.window / 2 ** 20)}M` : `${Math.round(x.window / 1024)}k`} context` : "", x.images ? "" : "No images"].filter(Boolean).join(" · ");
          return h("div", { class: "row model-row" }, h("span", {}, x.name, ...(about ? [h("small", {}, about)] : [])));
        }),
      ]),
      ...(r.context ? [contextRow(r.context)] : []),
    );
    const choices: [string, string, string][] = [[LOCAL, "Local", ""], ...r.providers.flatMap((p) => p.models.map((x): [string, string, string] => [`${p.id}/${x.id}`, x.name, p.name]))];
    agents.replaceChildren(
      h("p", { class: "fine" }, "Model of each agent"),
      ...r.agents.map((a) => {
        const pick = h("select", { "aria-label": `${a.name} model` }) as HTMLSelectElement;
        for (const [id, label] of choices) pick.append(h("option", { value: id }, label));
        if (!choices.some(([id]) => id === a.model)) pick.append(h("option", { value: a.model }, a.model));
        pick.value = a.model;
        pick.onchange = () => {
          const provider = choices.find(([id]) => id === pick.value)?.[2];
          told.textContent = a.model === LOCAL && provider ? toProvider(a.name, provider) : "";
          told.hidden = !told.textContent;
          pick.disabled = true;
          void go({ t: "model_agent", agent: a.id, model: pick.value });
        };
        return h("div", { class: "row" }, h("span", {}, a.name), pick);
      }),
      ...(r.steps ? [stepsRow(r.steps)] : []),
    );
  }

  function stepsRow(s: NonNullable<RemoteListing["steps"]>): HTMLElement {
    const pick = h("select", { "aria-label": "Agent steps" }) as HTMLSelectElement;
    for (let n = s.min; n <= s.max; n++) pick.append(h("option", { value: String(n) }, String(n)));
    pick.value = String(s.value);
    pick.onchange = () => {
      pick.disabled = true;
      void go({ t: "model_agent_steps", steps: Number(pick.value) });
    };
    return h("div", { class: "row" }, h("span", {}, "Agent steps", h("small", {}, `Steps a web or private agent takes before it stops. ${s.min} to ${s.max}.`)), pick);
  }

  function show(m: ModelListing) {
    if (m.remote) showRemote(m.remote, m === last);
    last = m;
    asked = false;
    showContext(m);
    showVision(m);
    showCache(m);
    showSlots(m);
    rows.replaceChildren(
      ...m.choices.map((c) => {
        const label = c.fit ? FIT_LABELS[c.fit] : undefined;
        const about = [h("small", {}, c.note), ...(label ? [h("small", { class: "model-fit" }, label)] : [])];
        return h("div", { class: "row model-row" }, h("span", {}, c.name, ...about), control(c, m));
      }),
    );
    const d = m.download;
    const name = (id?: string) => m.choices.find((c) => c.id === id)?.name ?? id ?? "";
    if (m.load?.state === "loading") note(`Trying ${name(m.load.model)}…`);
    else if (m.load?.state === "failed") note(`${name(m.load.model)} couldn't load on this computer. Back on ${name(m.load.back)}.`);
    else if (d?.state === "error") note(downloadError(d.code ?? "", d));
    else if (m.choices.some((c) => !c.ready && c.id !== m.current && c.size === undefined)) note(OUTDATED);
    else note("");
  }

  return {
    el,
    show,
    note(text) {
      if (last) show(last); // undo a choice the computer refused
      note(text);
    },
    unknown() {
      if (!asked) return false;
      asked = false;
      if (last) show({ ...last, choices: last.choices.map(({ size: _s, fits: _f, fit: _l, ...c }) => c), download: undefined });
      note(OUTDATED);
      return true;
    },
  };
}
