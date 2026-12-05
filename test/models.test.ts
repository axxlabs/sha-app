// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Settings → Model (SPEC §3.2): a row per model, a download with its progress and Cancel, the computer's errors.
import { describe, expect, it } from "vitest";
import type { ModelListing } from "../src/client";
import { OFFLINE, OUTDATED, downloadError, gb, modelsView } from "../src/models";

const listing = (extra: Partial<ModelListing> = {}): ModelListing => ({
  current: "q36",
  choices: [
    { id: "q38", name: "Qwen3.8-27B", note: "Needs 16 GB VRAM.", ready: false, size: 12_968_490_592, fits: false },
    { id: "q36", name: "Qwen3.6-35B", note: "From 12 GB.", ready: true, size: 23_259_739_840, fits: true },
    { id: "q36s", name: "Qwen3.6-35B small", note: "From 8 GB.", ready: false, size: 14_110_439_104, fits: true },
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
  it("chooses the model in use, offers a download, and none for one that won't fit", async () => {
    const { v, sent, row } = setup();
    v.show(listing());
    expect((row("Qwen3.6-35B").querySelector("input") as HTMLInputElement).checked).toBe(true);
    expect(row("Qwen3.8-27B").querySelector("button")).toBeNull();
    expect(row("Qwen3.8-27B").querySelector("small.dim")).not.toBeNull();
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
});
