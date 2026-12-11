// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Settings → Model (SPEC §3.2): one row per model, with the one in use chosen, a download for one not on the
// computer, its progress, and Cancel. One choice and one download for the whole household. A model chosen is
// tried first ("Trying…", Cancel); one that doesn't load leaves the one before.
import type { ContextSize, ModelChoice, ModelDownload, ModelListing } from "./client";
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
export const CACHE_HELP = "More: fewer re-reads of long prompts. Less: more free RAM.";
const CACHE_STEP = 256;

export function contextTokens(n: number): string {
  return n > 0 ? `${n.toLocaleString("en-US")} tokens` : "";
}

/** How a model suits the computer: a label, never a block. */
export const FIT_LABELS: Record<string, string> = { slow: "May be slow on this computer", wont_fit: "Probably won't fit" };
/** The `error` codes about models that Settings → Model says something about. */
export const MODEL_ERRORS = ["bad_model", "download_busy", "wont_fit", "no_space", "download_failed", "bad_file", "bad_cache"];

/** What the app says for a download that failed or couldn't start. */
export function downloadError(code: string, d?: Pick<ModelDownload, "need" | "free">): string {
  if (code === "no_space") {
    return d?.need !== undefined && d?.free !== undefined ? `Not enough disk space: ${gb(d.need)} needed, ${gb(d.free)} free.` : "Not enough disk space.";
  }
  if (code === "download_busy") return "Another download is running.";
  if (code === "wont_fit") return "This computer can't run that model.";
  if (code === "bad_model") return "That model isn't on the computer yet.";
  if (code === "bad_cache") return "That size doesn't fit this computer.";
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
  const el = h("div", {}, rows, context, vision, cache, status);
  let asked = false; // a download message went out and no listing came back yet
  let last: ModelListing | null = null;
  const note = (text: string) => {
    status.textContent = text;
    status.hidden = !text;
  };
  const go = async (m: Record<string, unknown>) => {
    note("");
    asked = !["model_set", "model_context", "model_vision", "model_cache"].includes(m.t as string);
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

  function show(m: ModelListing) {
    last = m;
    asked = false;
    showContext(m);
    showVision(m);
    showCache(m);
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
