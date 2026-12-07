// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// The keys, in the empty margin of a wide window (SPEC §7.4.95): a small keyboard glyph until the pointer or the
// focus comes to it; then the list, with the fade of what opens (motion.ts). It stays 10 s after the pointer or the
// focus goes, so it can be read again; a return in that time keeps it open. A tap toggles it.
import { ICONS, h, icon } from "./dom";

export const KEYS_STAY_MS = 10_000;

export function keysHint(rows: [string, string][]): HTMLElement {
  const list = h("div", { class: "keys-list", id: "keys-list", hidden: "" }, ...rows.map(([k, what]) => h("div", {}, h("kbd", {}, k), h("span", {}, what))));
  const button = h("button", { class: "keys-btn", type: "button", "aria-label": "Keyboard shortcuts", "aria-expanded": "false", "aria-controls": "keys-list" }, icon(ICONS.keys));
  const box = h("aside", { class: "keys-hint" }, list, button);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let touch = false;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const show = (on: boolean) => {
    stop();
    if (list.hidden === !on) return;
    list.hidden = !on;
    button.setAttribute("aria-expanded", String(on));
  };
  const later = () => {
    stop();
    if (!list.hidden) timer = setTimeout(() => show(false), KEYS_STAY_MS);
  };
  box.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "mouse" || e.pointerType === "pen") show(true);
  });
  box.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse" || e.pointerType === "pen") later();
  });
  button.addEventListener("pointerdown", (e) => {
    touch = e.pointerType === "touch";
  });
  // A tap toggles; a click with the mouse finds it open already, and keeps it so.
  button.addEventListener("click", () => {
    if (touch) show(!!list.hidden);
    else show(true);
    touch = false;
  });
  box.addEventListener("focusin", () => {
    if (!touch) show(true); // a tap focuses too: its click decides
  });
  box.addEventListener("focusout", (e) => {
    if (!box.contains(e.relatedTarget as Node | null)) later();
  });
  return box;
}
