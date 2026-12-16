// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited

const READABLE_EM = 10;
const measured = new WeakMap<HTMLTableElement, { font: string; needs: number }>();
const observer = new ResizeObserver((entries) =>
  fit(entries.filter((entry) => entry.contentRect.width > 0).flatMap((entry) => [...entry.target.querySelectorAll("table")])),
);

export function fitTables(el: HTMLElement): void {
  const tables = el.querySelectorAll("table");
  for (const table of tables) {
    const headings = [...(table.tHead?.rows[0]?.cells ?? [])].map((cell) => cell.textContent?.trim() ?? "");
    table.setAttribute("role", "table");
    for (const group of table.querySelectorAll("thead, tbody")) group.setAttribute("role", "rowgroup");
    for (const row of table.rows) {
      row.setAttribute("role", "row");
      for (const cell of row.cells) {
        cell.setAttribute("role", cell.tagName === "TH" ? "columnheader" : "cell");
        cell.dataset.label = headings[cell.cellIndex] ?? "";
      }
    }
  }
  if (tables.length) observer.observe(el);
}

const columnWidths = (table: HTMLTableElement) => [...(table.rows[0]?.cells ?? [])].map((cell) => cell.getBoundingClientRect().width);

function fit(tables: HTMLTableElement[]): void {
  const fonts = tables.map((table) => getComputedStyle(table).fontSize);
  const stale = tables.filter((table, i) => measured.get(table)?.font !== fonts[i]);
  for (const table of stale) {
    table.classList.remove("cards");
    table.style.width = "max-content";
    for (const cell of table.rows[0]?.cells ?? []) cell.style.minWidth = "";
  }
  const widest = stale.map(columnWidths);
  for (const table of stale) table.style.width = "min-content";
  const narrowest = stale.map(columnWidths);
  stale.forEach((table, i) => {
    table.style.width = "";
    const font = fonts[tables.indexOf(table)];
    const readable = READABLE_EM * parseFloat(font);
    const floors = narrowest[i].map((least, column) => Math.ceil(Math.max(least, Math.min(widest[i][column], readable))));
    [...(table.rows[0]?.cells ?? [])].forEach((cell, column) => (cell.style.minWidth = `${floors[column]}px`));
    measured.set(table, { font, needs: floors.reduce((sum, floor) => sum + floor, 0) });
  });
  const room = tables.map((table) => table.parentElement?.clientWidth ?? 0);
  tables.forEach((table, i) => table.classList.toggle("cards", (measured.get(table)?.needs ?? 0) > room[i]));
}
