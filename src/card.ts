// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// A card's fields: a label and its value each. A list (several entries, emails, files) is one line per item, cut
// to the width, its id before it; a tap on a line shows all of it.
import { h } from "./dom";

export interface CardField {
  label: string;
  value: string;
  kind?: string;
  items?: unknown;
}

interface Line {
  text: string;
  id?: string;
}

/** The lines of a list: its `items`, or the lines of the value of a card from before `items`. */
function linesOf(f: CardField): Line[] {
  if (Array.isArray(f.items)) return f.items.filter((i): i is Line => !!i && typeof i.text === "string").map((i) => ({ text: i.text, id: typeof i.id === "string" ? i.id : undefined }));
  return f.kind === "info" ? String(f.value).split("\n").filter((text) => text.trim()).map((text) => ({ text })) : [];
}

export function cardFields(fields: CardField[]): HTMLElement {
  const dl = h("dl", {});
  for (const f of fields) {
    const lines = linesOf(f);
    if (lines.length > 1) {
      const rows = lines.map(({ text, id }) => {
        const row = h("li", {}, ...(id ? [h("small", {}, id)] : []), h("span", {}, text));
        row.onclick = () => row.classList.toggle("whole");
        return row;
      });
      dl.append(h("dt", { class: "list" }, `${f.label} · ${lines.length}`), h("dd", { class: "list" }, h("ul", {}, ...rows)));
      continue;
    }
    const cls = f.kind === "longtext" ? "long" : f.kind === "bool" ? "tick" : "";
    dl.append(h("dt", cls === "tick" ? { class: "tick" } : {}, f.label));
    // A tick reads as ✓ or —.
    dl.append(h("dd", cls ? { class: cls } : {}, cls === "tick" ? (f.value === "true" ? "✓" : "—") : f.value));
  }
  return dl;
}
