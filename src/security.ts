// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Security (SPEC §5.7): where sha's cards went (a site, a person, Google search, Drive…), one narrow row each, with
// how often it asked and the trust the person chose: a site Always Ask / Read Only / Write Privately / Post Publicly, a person Always Ask /
// Message (chats and email), anything else Always ask / Allow. The most trusted first, then the most asked. The person's own
// choice, so no card. A person on two channels (a WhatsApp chat, an address) is linked by the person, "Same person
// as…", and split again with Unlink.
import type { BrowserSite, Client } from "./client";
import { ICONS, arrange, ask, h, icon, openSheet, tell, tip } from "./dom";

export interface Place {
  dest: string;
  name: string; // "waitrose.com", "Natalia", "Google search"
  how: string; // "site", "whatsapp.com", "email", ""
  count: number;
  last: number; // epoch seconds
  level: string;
  levels: string[]; // the choices, lowest first
  person: boolean; // a chat or an address: can be linked to another as the same person
  members: { dest: string; name: string; how: string }[]; // a linked person's chats and addresses ([] when one)
}

export type Switches = Record<string, boolean>;

export interface SecurityUi {
  close(): void;
  show(items: Place[], switches?: Switches): void;
  showBrowser(list: BrowserSite[]): void;
  browserNote(text: string): void;
}

/** Whether a row matches what's typed in the filter: its name, how it's reached, its address, or a linked one's. */
export function matches(p: Place, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = [p.name, p.how, p.dest, ...p.members.flatMap((m) => [m.name, m.dest])].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

export const LEVEL_NAMES: Record<string, string> = {
  ask: "Always Ask",
  read: "Read Only",
  write: "Write Privately",
  post: "Post Publicly",
  message: "Message",
  allow: "Allow",
};

/** A column to sort by, and which way (SPEC §5.7): the computer's own order (most trusted, then most asked) until
 * the person picks one. */
export type SortKey = "name" | "count" | "trust";
export interface Sort {
  key: SortKey;
  down: boolean;
}

const rank = (p: Place) => Math.max(0, p.levels.indexOf(p.level));

/** The rows in the chosen order; ties keep the computer's order. */
export function sorted(items: Place[], sort: Sort | null): Place[] {
  if (!sort) return items;
  const by: Record<SortKey, (a: Place, b: Place) => number> = {
    name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    count: (a, b) => a.count - b.count,
    trust: (a, b) => rank(a) - rank(b),
  };
  const sign = sort.down ? -1 : 1;
  return items.map((p, i) => [p, i] as const).sort(([a, i], [b, j]) => sign * by[sort.key](a, b) || i - j).map(([p]) => p);
}

/** The computer's `security` list, keeping only well-formed entries. */
export function places(raw: unknown): Place[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e) => !!e && typeof e.dest === "string" && typeof e.name === "string" && typeof e.count === "number" && Array.isArray(e.levels))
    .map((e) => {
      const levels = (e.levels as unknown[]).filter((l): l is string => typeof l === "string");
      return {
        dest: e.dest,
        name: e.name,
        how: typeof e.how === "string" ? e.how : "",
        count: e.count,
        last: typeof e.last === "number" ? e.last : 0,
        level: typeof e.level === "string" && levels.includes(e.level) ? e.level : "ask",
        levels,
        person: e.person === true,
        members: Array.isArray(e.members)
          ? e.members.filter((m: unknown): m is { dest: string; name: string; how: string } => !!m && typeof (m as { dest?: unknown }).dest === "string" && typeof (m as { name?: unknown }).name === "string").map((m: { dest: string; name: string; how?: unknown }) => ({ dest: m.dest, name: m.name, how: typeof m.how === "string" ? m.how : "" }))
          : [],
      };
    });
}

type Section = "people" | "websites" | "actions";

export const sectionOf = (p: Place): Section => (p.person ? "people" : p.how ? "websites" : "actions");

export function openSecurity(client: Client, onClose: () => void): SecurityUi {
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
  const waiting = () => h("p", { class: "fine" }, client.computer ? "Loading…" : "Your computer is offline.");
  const sections: Record<Section, { title: string; heading: HTMLElement; list: HTMLElement; sort: Sort | null }> = {
    people: { title: "People", heading: h("h4", {}, "People"), list: h("div", { class: "places" }, waiting()), sort: null },
    websites: { title: "Websites", heading: h("h4", {}, "Websites"), list: h("div", { class: "places" }, waiting()), sort: null },
    actions: { title: "Actions", heading: h("h4", {}, "Actions"), list: h("div", { class: "places" }, waiting()), sort: null },
  };
  const filterBox = h("input", { type: "search", class: "filter", placeholder: "Filter", "aria-label": "Filter Security", autocapitalize: "off", spellcheck: "false" }) as HTMLInputElement;
  const toggles: Record<string, HTMLInputElement> = {};
  const switchRow = (name: string, text: string, under: string) => {
    const box = (toggles[name] = h("input", { type: "checkbox", disabled: "" }) as HTMLInputElement);
    box.onchange = async () => {
      const want = box.checked;
      box.disabled = true;
      if (!(await client.send({ t: `security_${name}`, on: want }))) {
        box.checked = !want;
        box.disabled = false;
      }
    };
    return h("label", { class: "row switch-row" }, box, h("span", {}, text, h("small", {}, under)));
  };
  const sites = h("div", {}, waiting());
  const clearBrowser = h("button", { class: "btn", type: "button", disabled: "" }, "Clear");
  const siteNote = h("p", { class: "fine", hidden: "" });
  const browser = h(
    "section",
    {},
    h("h4", {}, "Your browser"),
    h("p", { class: "fine" }, "sha's browser remembers sites like your own browser does, so you stay signed in. Your passwords are never kept."),
    sites,
    siteNote,
    h("div", { class: "row" }, h("span", {}, "Browser data", h("small", {}, "Every site is forgotten, with its sign-in.")), clearBrowser),
  );
  let remembered: BrowserSite[] = [];
  const drawSites = () => {
    const words = filterBox.value.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = remembered.filter((s) => words.every((w) => s.site.toLowerCase().includes(w)));
    sites.replaceChildren(
      ...(shown.length
        ? shown.map((s) => {
            const forget = h("button", { class: "btn", type: "button" }, "Forget");
            forget.onclick = async () => {
              if (!(await ask(`Forget ${s.site}? You'll be signed out there.`, "Forget"))) return;
              forget.setAttribute("disabled", "");
              if (!(await client.send({ t: "browser_forget", site: s.site }))) forget.removeAttribute("disabled");
            };
            return h("div", { class: "row" }, h("span", {}, s.site), forget);
          })
        : [h("p", { class: "fine" }, remembered.length ? "Nothing matches." : "Nothing yet.")]),
    );
  };
  clearBrowser.onclick = async () => {
    if (!(await ask("Clear everything sha's browser remembers? Every site is forgotten: you'll be signed out everywhere.", "Clear browser data"))) return;
    clearBrowser.disabled = true;
    if (!(await client.send({ t: "browser_clear" }))) {
      clearBrowser.disabled = false;
      void tell("Your computer is offline: try again when it's back.");
    }
  };
  const content = h(
    "div",
    { class: "sheet-in security" },
    h("header", {}, h("h2", {}, "Security"), close),
    h("p", { class: "fine" }, "Where sha asked first, and how often. How far it may go there without asking."),
    filterBox,
    h("section", {}, sections.people.heading, switchRow("message_on_approval", "Message people without asking after the first approval", "Approving one message trusts that person."), sections.people.list),
    h("section", {}, sections.actions.heading, switchRow("schedule_without_card", "Create schedules without asking", "Their websites still ask when they run."), sections.actions.list),
    h(
      "section",
      {},
      sections.websites.heading,
      switchRow("open_any", "Open websites to read without asking", "Typing, sending and searching still ask."),
      sections.websites.list,
      browser,
    ),
  );
  const narrow = () => {
    ui.show(last);
    drawSites();
  };
  const clearFilter = () => {
    filterBox.value = "";
    narrow();
  };
  const { shut } = openSheet("Security", content, onClose, [() => !!filterBox.value, clearFilter]);
  filterBox.oninput = narrow;
  close.onclick = shut;
  void client.send({ t: "security_request" });
  void client.send({ t: "browser_request" });

  let last: Place[] = [];
  let ui: SecurityUi;
  const heads = (section: Section) => {
    const sort = sections[section].sort;
    const head = (key: SortKey, label: string, first: boolean) => {
      const on = sort?.key === key;
      const b = h("button", { type: "button", class: `sort${on ? " on" : ""}`, "aria-pressed": String(on) }, label, on ? (sort!.down ? " ↓" : " ↑") : "");
      b.onclick = () => {
        sections[section].sort = on ? { key, down: !sort!.down } : { key, down: !first };
        ui.show(last);
      };
      return b;
    };
    return h("div", { class: "place heads" }, head("name", "Name", true), head("count", "Asked", false), head("trust", "Trust", false), h("span"));
  };

  const placeRow = (p: Place) => {
    const pick = h("select", { "aria-label": `Trust for ${p.name}` }) as HTMLSelectElement;
    for (const l of p.levels) pick.append(h("option", { value: l }, LEVEL_NAMES[l] ?? l));
    pick.value = p.level;
    if (p.level !== "ask") pick.classList.add("on");
    pick.onchange = async () => {
      pick.disabled = true;
      if (!(await client.send({ t: "security_set", dest: p.dest, level: pick.value }))) {
        pick.value = p.level;
        pick.disabled = false;
      }
    };
    const row = h(
      "div",
      { class: "place" },
      tip(h("span", { class: "who" }, p.name, p.how && p.how !== "site" ? h("small", {}, p.how) : ""), p.dest),
      h("small", { class: "asked" }, `${p.count}×`),
      pick,
    );
    if (!p.person) {
      row.append(h("span"));
      return row;
    }
    const more = h("button", { class: "link-btn", type: "button", "aria-label": `Link ${p.name}`, "aria-expanded": "false" }, icon(ICONS.more));
    row.append(more);
    const panel = h("div", { class: "place-links", hidden: "" });
    const send = async (msg: Record<string, unknown>) => {
      if (!(await client.send(msg))) panel.append(h("p", { class: "fine" }, "Your computer is offline."));
    };
    const others = last.filter((o) => o.person && o.dest !== p.dest);
    if (others.length) {
      const same = h("select", { "aria-label": `${p.name} is the same person as` }, h("option", { value: "" }, "Same person as…")) as HTMLSelectElement;
      for (const o of others) same.append(h("option", { value: o.dest }, o.how && o.how !== "site" ? `${o.name} · ${o.how}` : o.name));
      same.onchange = () => same.value && void send({ t: "security_link", dest: p.dest, to: same.value });
      panel.append(same);
    }
    for (const m of p.members) {
      const split = h("button", { class: "btn", type: "button" }, "Unlink");
      split.onclick = () => void send({ t: "security_link", dest: m.dest, to: "" });
      panel.append(h("div", { class: "member" }, h("span", {}, m.name, m.how ? h("small", {}, m.how) : ""), split));
    }
    more.onclick = () => {
      panel.hidden = !panel.hidden;
      more.setAttribute("aria-expanded", String(!panel.hidden));
    };
    return h("div", {}, row, panel);
  };

  const keptRows = new Map<string, { sig: string; el: HTMLElement }>();
  const keptRow = (p: Place) => {
    const others = p.person ? last.filter((o) => o.person && o.dest !== p.dest).map((o) => [o.dest, o.name, o.how]) : [];
    const sig = JSON.stringify([p, others]);
    const kept = keptRows.get(p.dest);
    if (kept?.sig === sig) return kept.el;
    const el = placeRow(p);
    keptRows.set(p.dest, { sig, el });
    return el;
  };

  ui = {
    close: shut,
    browserNote(text) {
      siteNote.textContent = text;
      siteNote.hidden = !text;
    },
    showBrowser(list) {
      clearBrowser.disabled = !list.length;
      remembered = list;
      drawSites();
    },
    show(items, switches) {
      for (const [name, on] of Object.entries(switches ?? {})) {
        if (!toggles[name]) continue;
        toggles[name].checked = on;
        toggles[name].disabled = false;
      }
      last = items;
      const q = filterBox.value.trim();
      for (const [section, { title, heading, list, sort }] of Object.entries(sections) as [Section, (typeof sections)[Section]][]) {
        const mine = items.filter((p) => sectionOf(p) === section);
        const rows = sorted(q ? mine.filter((p) => matches(p, q)) : mine, sort);
        heading.textContent = `${title} · ${mine.length}`;
        arrange(
          list,
          mine.length ? [heads(section), ...rows.map(keptRow), ...(rows.length ? [] : [h("p", { class: "fine" }, "Nothing matches.")])] : [h("p", { class: "fine" }, "Nothing yet.")],
        );
      }
      for (const dest of keptRows.keys()) if (!items.some((p) => p.dest === dest)) keptRows.delete(dest);
    },
  };
  return ui;
}
