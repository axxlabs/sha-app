// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Settings → Model (SPEC §3.2): a row per model, a download with its progress and Cancel, the computer's errors.
import { describe, expect, it } from "vitest";
import type { ModelListing } from "../src/client";
import { modelChoices } from "../src/client";
import { CONTEXT_HELP, CONTEXT_WAITS, OFFLINE, OUTDATED, downloadError, gb, modelsView } from "../src/models";

const listing = (extra: Partial<ModelListing> = {}): ModelListing => ({
  current: "q36",
  choices: [
    { id: "q38", name: "Qwen3.8-27B", note: "Needs 16 GB VRAM.", ready: false, size: 12_968_490_592, fits: true, fit: "wont_fit" },
    { id: "q36", name: "Qwen3.6-35B", note: "From 12 GB.", ready: true, size: 23_259_739_840, fits: true },
    { id: "q36s", name: "Qwen3.6-35B small", note: "From 8 GB.", ready: false, size: 14_110_439_104, fits: true, fit: "slow" },
  ],
  ...extra,
});

function setup(online = true, reply = true) {
  const sent: Record<string, unknown>[] = [];
  const v = modelsView(async (m) => {
    sent.push(m);
    return reply;
  }, online);
  document.body.replaceChildren(v.el);
  const row = (name: string) => [...v.el.querySelectorAll(".model-row")].find((r) => r.firstChild?.firstChild?.textContent === name) as HTMLElement;
  const note = () => (v.el.querySelector("p.fine:not([hidden])") as HTMLElement | null)?.textContent ?? "";
  return { v, sent, row, note };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("Settings → Model rows", () => {
  it("chooses the model in use and offers a download for every other, with how it suits the computer", async () => {
    const { v, sent, row } = setup();
    v.show(listing());
    expect((row("Qwen3.6-35B").querySelector("input") as HTMLInputElement).checked).toBe(true);
    expect(row("Qwen3.8-27B").querySelector("button")?.textContent).toBe("Download · 13 GB"); // a label, not a block
    expect(row("Qwen3.8-27B").querySelector("small.model-fit")?.textContent).toBe("Probably won't fit");
    expect(row("Qwen3.6-35B small").querySelector("small.model-fit")?.textContent).toBe("May be slow on this computer");
    expect(row("Qwen3.6-35B").querySelector("small.model-fit")).toBeNull();
    const download = row("Qwen3.6-35B small").querySelector("button") as HTMLButtonElement;
    expect(download.textContent).toBe("Download · 14 GB");
    download.click();
    await tick();
    expect(sent).toEqual([{ t: "model_download", model: "q36s" }]);
  });

  it("shows progress with Cancel, then Checking…, then the model ready to choose", async () => {
    const { v, sent, row } = setup();
    v.show(listing({ download: { model: "q36s", done: 3.1e9, total: 14.1e9, state: "downloading" } }));
    const r = row("Qwen3.6-35B small");
    expect((r.querySelector("progress") as HTMLProgressElement).value).toBe(3.1e9);
    expect(r.textContent).toContain("3.1 of 14 GB");
    (r.querySelector("button") as HTMLButtonElement).click();
    await tick();
    expect(sent).toEqual([{ t: "model_download_cancel" }]);
    v.show(listing({ download: { model: "q36s", done: 14.1e9, total: 14.1e9, state: "checking" } }));
    expect(row("Qwen3.6-35B small").textContent).toContain("Checking…");
    expect(row("Qwen3.6-35B small").querySelector("button")).toBeNull();
    const done = listing();
    done.choices[2].ready = true;
    v.show(done);
    const radio = row("Qwen3.6-35B small").querySelector("input") as HTMLInputElement;
    expect(radio.checked).toBe(false); // ready, not switched to
    radio.click();
    await tick();
    expect(sent.at(-1)).toEqual({ t: "model_set", model: "q36s" });
  });

  it("says Trying… with Cancel while a model is tried, and the model before when it couldn't load", async () => {
    const { v, sent, row, note } = setup();
    const ready = listing();
    ready.choices[2].ready = true;
    v.show({ ...ready, load: { model: "q36s", state: "loading" } });
    expect(note()).toBe("Trying Qwen3.6-35B small…");
    expect(row("Qwen3.6-35B small").textContent).toContain("Trying…");
    expect((row("Qwen3.6-35B").querySelector("input") as HTMLInputElement).disabled).toBe(true); // one at a time
    (row("Qwen3.6-35B small").querySelector("button") as HTMLButtonElement).click();
    await tick();
    expect(sent).toEqual([{ t: "model_set_cancel" }]);
    v.show({ ...ready, load: { model: "q36s", state: "failed", back: "q36" } });
    expect(note()).toBe("Qwen3.6-35B small couldn't load on this computer. Back on Qwen3.6-35B.");
    expect((row("Qwen3.6-35B").querySelector("input") as HTMLInputElement).checked).toBe(true);
    expect((row("Qwen3.6-35B small").querySelector("input") as HTMLInputElement).disabled).toBe(false); // try again
    v.show(ready);
    expect(note()).toBe("");
  });

  it("reads the computer's labels and trial, and an older computer's listing without them", () => {
    const raw = {
      current: "q36",
      choices: [{ id: "q38", name: "Q", note: "", ready: false, size: 1, fits: true, fit: "wont_fit" }, { id: "x", name: "X", note: "", ready: true, fit: "huge" }],
      load: { model: "q38", state: "failed", back: "q36" },
    };
    const m = modelChoices(raw);
    expect(m.choices[0].fit).toBe("wont_fit");
    expect(m.choices[1].fit).toBeUndefined();
    expect(m.load).toEqual({ model: "q38", state: "failed", back: "q36" });
    expect(modelChoices({ ...raw, load: { model: "q38", state: "odd" } }).load).toBeUndefined();
    const old = modelChoices({ current: "q36", choices: [{ id: "q38", name: "Q", note: "", ready: false, size: 1, fits: false }] });
    expect(old.load).toBeUndefined();
    expect(old.choices[0]).toEqual({ id: "q38", name: "Q", note: "", ready: false, size: 1, fits: false });
  });

  it("an older computer's wont_fit refusal is still said", () => {
    expect(downloadError("wont_fit")).toBe("This computer can't run that model.");
  });

  it("says what went wrong", async () => {
    const { v, note, row } = setup();
    v.show(listing({ download: { model: "q36s", done: 0, total: 14.1e9, state: "error", code: "no_space", need: 16.1e9, free: 9e9 } }));
    expect(note()).toBe("Not enough disk space: 16 GB needed, 9 GB free.");
    expect(row("Qwen3.6-35B small").querySelector("button")?.textContent).toBe("Download · 14 GB"); // try again
    v.show(listing({ download: { model: "q36s", done: 5e9, total: 14.1e9, state: "error", code: "download_failed" } }));
    expect(note()).toBe("Download failed. Try again.");
    v.note(downloadError("download_busy"));
    expect(note()).toBe("Another download is running.");
    expect(downloadError("bad_file")).toBe("Download failed. Try again.");
    expect(gb(899_283_680)).toBe("0.9 GB");
  });

  it("says when the computer is offline", async () => {
    const { v, note, row } = setup(true, false);
    v.show(listing());
    (row("Qwen3.6-35B small").querySelector("button") as HTMLButtonElement).click();
    await tick();
    expect(note()).toBe(OFFLINE);
    expect((row("Qwen3.6-35B small").querySelector("button") as HTMLButtonElement).disabled).toBe(false);
  });

  it("an older computer: no download button, and it says to update", async () => {
    const { v, note, row } = setup();
    v.show({ current: "q36", choices: [{ id: "q36", name: "Qwen3.6-35B", note: "", ready: true }, { id: "q36s", name: "Qwen3.6-35B small", note: "", ready: false }] });
    expect(row("Qwen3.6-35B small").querySelector("button")).toBeNull();
    expect(note()).toBe(OUTDATED);

    const fresh = setup();
    fresh.v.show(listing());
    expect(fresh.v.unknown()).toBe(false); // nothing asked: not about models
    (fresh.row("Qwen3.6-35B small").querySelector("button") as HTMLButtonElement).click();
    await tick();
    expect(fresh.v.unknown()).toBe(true); // it didn't know the message
    expect(fresh.note()).toBe(OUTDATED);
    expect(fresh.row("Qwen3.6-35B small").querySelector("button")).toBeNull();
  });

  describe("Context", () => {
    const ctx = (v: ReturnType<typeof setup>["v"]) => v.el.querySelector(".model-context") as HTMLElement;
    const choice = (v: ReturnType<typeof setup>["v"], name: string) =>
      [...ctx(v).querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
    const fine = (v: ReturnType<typeof setup>["v"]) => ctx(v).querySelector(":scope > small") as HTMLElement;

    it("is hidden when the model in use has no context option", () => {
      const { v } = setup();
      v.show(listing());
      expect(ctx(v).hidden).toBe(true);
    });

    it("shows the setting in effect and the real window", () => {
      const { v } = setup();
      v.show(listing({ context: { value: "64k", tokens: 65536 } }));
      expect(ctx(v).hidden).toBe(false);
      expect(ctx(v).querySelector('[role="radiogroup"]')?.getAttribute("aria-label")).toBe("Context");
      expect(choice(v, "64k").getAttribute("aria-checked")).toBe("true");
      expect(choice(v, "128k").getAttribute("aria-checked")).toBe("false");
      expect(fine(v).textContent).toBe("65,536 tokens");
      expect(ctx(v).querySelector("span small")?.textContent).toBe(CONTEXT_HELP);
      v.show(listing({ context: { value: "64k", tokens: 0 } })); // not known yet
      expect(fine(v).hidden).toBe(true);
    });

    it("says a change waits for sha to be idle", () => {
      const { v } = setup();
      v.show(listing({ context: { value: "64k", tokens: 65536, want: "128k" } }));
      expect(choice(v, "128k").getAttribute("aria-checked")).toBe("true");
      expect(fine(v).textContent).toBe(`65,536 tokens · ${CONTEXT_WAITS}`);
      expect(CONTEXT_WAITS).toBe("Changes when sha is idle.");
      v.show(listing({ context: { value: "128k", tokens: 131072, want: "128k" } }));
      expect(fine(v).textContent).toBe("131,072 tokens");
    });

    it("a tap sends the choice; offline it says so", async () => {
      const { v, sent } = setup();
      v.show(listing({ context: { value: "64k", tokens: 65536 } }));
      choice(v, "64k").click(); // already in effect
      choice(v, "128k").click();
      await tick();
      expect(sent).toEqual([{ t: "model_context", context: "128k" }]);
      expect(v.unknown()).toBe(false); // not a download

      const off = setup(true, false);
      off.v.show(listing({ context: { value: "64k", tokens: 65536 } }));
      choice(off.v, "128k").click();
      await tick();
      expect(off.note()).toBe(OFFLINE);
      expect(choice(off.v, "128k").disabled).toBe(false);
      expect(choice(off.v, "64k").getAttribute("aria-checked")).toBe("true");
    });

    it("is disabled while a model is tried", () => {
      const { v } = setup();
      v.show(listing({ context: { value: "64k", tokens: 65536 }, load: { model: "q36", state: "loading" } }));
      expect(choice(v, "64k").disabled).toBe(true);
      expect(choice(v, "128k").disabled).toBe(true);
    });

    it("reads the computer's context and drops a malformed one", () => {
      const base = { current: "q36", choices: [] };
      expect(modelChoices({ ...base, context: { value: "128k", tokens: 131072, want: "64k" } }).context).toEqual({ value: "128k", tokens: 131072, want: "64k" });
      expect(modelChoices({ ...base, context: { value: "64k" } }).context).toEqual({ value: "64k", tokens: 0 });
      expect(modelChoices({ ...base, context: { value: "32k", tokens: 1 } }).context).toBeUndefined();
      expect(modelChoices({ ...base, context: { value: "64k", tokens: 1, want: "odd" } }).context).toEqual({ value: "64k", tokens: 1 });
      expect(modelChoices(base).context).toBeUndefined();
    });
  });
});
