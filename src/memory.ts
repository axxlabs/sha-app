// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Memory (SPEC §7.4): the knowledge database sha keeps about the person, newest first, to read only. sha adds and
// deletes entries itself; the computer sends the list again after each change, so the open pane follows.
import type { Client } from "./client";
import { ICONS, ask, h, icon, openSheet } from "./dom";

export interface Entry {
  id: number;
  value: string;
  tags?: string[]; // its search tags; none from an older computer
}

export interface MemoryUi {
  close(): void;
  show(entries: Entry[]): void;
  /** A computer from before the knowledge database answered `unknown_type`: nothing to show. */
  unknown(): boolean;
}

export function openMemory(client: Client, onClose: () => void): MemoryUi {
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
  const list = h("section", { class: "memory-list" }, h("p", { class: "fine" }, client.computer ? "Loading…" : "Your computer is offline."));
  // Clear: every entry, after one question; off until the computer sends entries (an older one never does).
  const clear = h("button", { class: "btn", type: "button", disabled: "" }, "Clear");
  clear.onclick = async () => {
    if (!(await ask("Delete everything sha remembers about you?", "Clear memory"))) return;
    clear.disabled = true;
    if (!(await client.send({ t: "knowledge_clear" }))) clear.disabled = false;
  };
  const content = h("div", { class: "sheet-in" }, h("header", {}, h("h2", {}, "Memory"), close), list, h("div", {}, clear));
  const { shut } = openSheet("Memory", content, onClose);
  close.onclick = shut;
  const show = (entries: Entry[]) => {
    clear.disabled = !entries.length;
    list.replaceChildren(
      ...(entries.length
        ? [...entries].sort((a, b) => b.id - a.id).map((e) => h("p", { class: "memory-entry" }, h("small", {}, String(e.id)), e.value, ...(e.tags?.length ? [h("small", { class: "memory-tags" }, e.tags.join(", "))] : [])))
        : [h("p", { class: "fine" }, "Nothing yet.")]),
    );
  };
  void client.send({ t: "knowledge_request" });
  return {
    close: shut,
    show,
    unknown() {
      show([]);
      return true;
    },
  };
}
