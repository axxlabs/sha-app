// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Security: where sha's cards went (a site, a person, Google search, Drive…), one narrow row each, with
// how often it asked and the trust the person chose: a site Always Ask / Read Only / Write Privately / Post Publicly, a person Always Ask /
// Message (chats and email), anything else Always ask / Allow. The most trusted first, then the most asked. The person's own
// choice, so no card. A person on two channels (a WhatsApp chat, an address) is linked by the person, "Same person
// as…", and split again with Unlink.
import type { BrowserSite, Client } from "./client";
import { ICONS, OFF_ON, type Words, action, arrange, ask, h, icon, line, openSheet, row, say, tell, tip, words } from "./dom";
import { OFFLINE, OFFLINE_LATER } from "./models";

/** The switches of Security, as the pane and a card word them. */
export const SECURITY_NAMES: Record<string, string> = {
  open_any: "Open websites to read without asking",
  message_on_approval: "Message people without asking after the first approval",
  schedule_without_card: "Create schedules without asking",
  blacklist: "Blacklist",
  lan: "Home network",
};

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

export const LAN_ERRORS: Record<string, string> = {
  lan_bad: "That isn't a home network address.",
  lan_refused: "sha never opens that address.",
  lan_unresolved: "sha can't find that name. Use the IP address.",
  lan_full: "The list is full.",
};

export interface SecurityUi {
  close(): void;
  show(items: Place[], switches?: Switches, blacklist?: string[], lan?: string[]): void;
  blacklistNote(text: string): void;
  lanNote(text: string): void;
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

/** A column to sort by, and which way: the computer's own order (most trusted, then most asked) until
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
  const waiting = h("p", { class: "fine" }, client.computer ? "Loading…" : OFFLINE);
  const heading = (title: string) => h("h4", {}, title, h("span", { class: "n" }));
  const sections: Record<Section, { heading: HTMLElement; list: HTMLElement; sort: Sort | null }> = {
    people: { heading: heading("People"), list: h("div", { class: "dests" }), sort: null },
    websites: { heading: heading("Websites"), list: h("div", { class: "dests" }), sort: null },
    actions: { heading: heading("Actions"), list: h("div", { class: "dests" }), sort: null },
  };
  const filterBox = h("input", { type: "search", class: "filter", placeholder: "Filter", "aria-label": "Filter Security", autocapitalize: "off", spellcheck: "false" }) as HTMLInputElement;
  const toggles: Record<string, Words> = {};
  const switchRow = (name: string, text: string, under: string) => {
    const toggle = (toggles[name] = words(text, OFF_ON, "", async (id) => {
      toggle.enable(false);
      if (!(await client.send({ t: `security_${name}`, on: id === "on" }))) {
        toggle.set(id === "on" ? "off" : "on");
        toggle.enable(true);
      }
    }));
    toggle.enable(false);
    return row(text, toggle, h("small", {}, under));
  };
  const sites = h("div", {}, h("p", { class: "fine" }, "Loading…"));
  const clearBrowser = action("Clear browser data…", true);
  clearBrowser.disabled = true;
  const siteNote = line("bad");
  const browser = h(
    "section",
    {},
    h("h4", {}, "Browser"),
    h("p", { class: "fine" }, "Sites stay signed in. Passwords are never kept."),
    sites,
    siteNote,
    row(clearBrowser, null, h("small", {}, "Every site is forgotten, with its sign-in.")),
  );
  let remembered: BrowserSite[] = [];
  const drawSites = () => {
    const words = filterBox.value.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = remembered.filter((s) => words.every((w) => s.site.toLowerCase().includes(w)));
    sites.replaceChildren(
      ...(shown.length
        ? shown.map((s) => {
            const forget = action("Forget", true);
            forget.onclick = async () => {
              if (!(await ask(`Forget ${s.site} and its sign-in?`, "Forget"))) return;
              forget.disabled = true;
              if (!(await client.send({ t: "browser_forget", site: s.site }))) forget.disabled = false;
            };
            return row(s.site, forget);
          })
        : [h("p", { class: "fine" }, remembered.length ? "Nothing matches." : "Nothing yet.")]),
    );
  };
  clearBrowser.onclick = async () => {
    if (!(await ask("Clear everything sha's browser remembers? Every site and its sign-in is forgotten.", "Clear browser data"))) return;
    clearBrowser.disabled = true;
    if (!(await client.send({ t: "browser_clear" }))) {
      clearBrowser.disabled = false;
      void tell(OFFLINE_LATER);
    }
  };
  const addressList = (title: string, about: string, label: string, frame: string, type: string) => {
    const head = heading(title);
    const rows = h("div", {});
    const box = h("input", { type, class: "filter", placeholder: "Add an address", "aria-label": label, autocomplete: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "done" }) as HTMLInputElement;
    const add = action("Add");
    const note = line("bad");
    let listed: string[] = [];
    const set = async (address: string, on: boolean) => say(note, (await client.send({ t: frame, address, on })) ? "" : OFFLINE);
    const addTyped = async () => {
      const address = box.value.trim();
      if (!address) return;
      await set(address, true);
      box.value = "";
    };
    add.onclick = () => void addTyped();
    box.onkeydown = (e) => e.key === "Enter" && void addTyped();
    const draw = () => {
      const words = filterBox.value.toLowerCase().split(/\s+/).filter(Boolean);
      const shown = listed.filter((a) => words.every((w) => a.toLowerCase().includes(w)));
      head.lastChild!.textContent = ` · ${listed.length}`;
      rows.replaceChildren(
        ...(shown.length
          ? shown.map((address) => {
              const remove = action("Remove", true);
              remove.setAttribute("aria-label", `Remove ${address}`);
              remove.onclick = () => void set(address, false);
              return row(address, remove);
            })
          : [h("p", { class: "fine" }, listed.length ? "Nothing matches." : "Nothing yet.")]),
      );
    };
    const show = (addresses: string[]) => {
      listed = addresses;
      draw();
    };
    return { section: h("section", {}, head, h("p", { class: "fine" }, about), row(box, add), note, rows), draw, show, say: (text: string) => say(note, text) };
  };
  const blacklist = addressList("Blacklist", "sha never opens these pages and sites.", "Address to blacklist", "security_blacklist", "url");
  const lan = addressList("Home network", "sha's browser opens only these addresses at home.", "Home network address", "security_lan", "text");
  const people = h("section", {}, sections.people.heading, switchRow("message_on_approval", "Message people without asking after the first approval", "Approving one message trusts that person."), sections.people.list);
  const actions = h("section", {}, sections.actions.heading, switchRow("schedule_without_card", "Create schedules without asking", "Their websites still ask when they run."), sections.actions.list);
  const websites = h("section", {}, sections.websites.heading, switchRow("open_any", "Open websites to read without asking", "Site home pages only. Typing, sending and searching still ask."), sections.websites.list, browser);
  let known = false;
  const loaded = [filterBox, people, actions, websites, blacklist.section, lan.section];
  for (const el of loaded) el.hidden = true;
  const content = h(
    "div",
    { class: "sheet-in security" },
    h("header", {}, h("h2", {}, "Security"), close),
    h("p", { class: "fine" }, "Where sha asked first, and how often. How far it may go there without asking."),
    waiting,
    ...loaded,
  );
  const narrow = () => {
    ui.show(last);
    drawSites();
    blacklist.draw();
    lan.draw();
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
  const linksOpen = new Set<string>();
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
    return h("div", { class: "dest heads" }, h("span", {}, head("name", "Name", true), head("count", "Asked", false)), head("trust", "Trust", false), h("span"));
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
    const dest = h(
      "div",
      { class: "dest" },
      tip(h("span", { class: "who" }, p.name, h("small", {}, [...(p.how && p.how !== "site" ? [p.how] : []), `${p.count}×`].join(" · "))), p.dest),
      pick,
    );
    if (!p.person) {
      dest.append(h("span"));
      return dest;
    }
    const more = h("button", { class: "link-btn", type: "button", "aria-label": `Link ${p.name}`, "aria-expanded": "false" }, icon(ICONS.more));
    dest.append(more);
    const note = line("bad");
    const panel = h("div", { class: "in" });
    const send = async (msg: Record<string, unknown>) => say(note, (await client.send(msg)) ? "" : OFFLINE);
    const others = last.filter((o) => o.person && o.dest !== p.dest);
    if (others.length) {
      const same = h("select", { "aria-label": `${p.name} is the same person as` }, h("option", { value: "" }, "Same person as…")) as HTMLSelectElement;
      for (const o of others) same.append(h("option", { value: o.dest }, o.how && o.how !== "site" ? `${o.name} · ${o.how}` : o.name));
      same.onchange = () => same.value && void send({ t: "security_link", dest: p.dest, to: same.value });
      panel.append(same);
    }
    for (const m of p.members) {
      const split = action("Unlink");
      split.setAttribute("aria-label", `Unlink ${m.name}`);
      split.onclick = () => void send({ t: "security_link", dest: m.dest, to: "" });
      panel.append(row(m.name, split, ...(m.how ? [h("small", {}, m.how)] : [])));
    }
    panel.append(note);
    const show = (open: boolean) => {
      panel.hidden = !open;
      more.setAttribute("aria-expanded", String(open));
      if (open) linksOpen.add(p.dest);
      else linksOpen.delete(p.dest);
    };
    show(linksOpen.has(p.dest));
    more.onclick = () => show(!linksOpen.has(p.dest));
    return h("div", {}, dest, panel);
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
      say(siteNote, text);
    },
    showBrowser(list) {
      clearBrowser.disabled = !list.length;
      remembered = list;
      drawSites();
    },
    blacklistNote: blacklist.say,
    lanNote: lan.say,
    show(items, switches, blacklisted, home) {
      if (blacklisted) blacklist.show(blacklisted);
      if (home) lan.show(home);
      known ||= !!home;
      waiting.hidden = true;
      for (const el of loaded) el.hidden = el === lan.section && !known;
      for (const [name, on] of Object.entries(switches ?? {})) {
        if (!toggles[name]) continue;
        toggles[name].set(on ? "on" : "off");
        toggles[name].enable(true);
      }
      last = items;
      const q = filterBox.value.trim();
      for (const [section, { heading, list, sort }] of Object.entries(sections) as [Section, (typeof sections)[Section]][]) {
        const mine = items.filter((p) => sectionOf(p) === section);
        const rows = sorted(q ? mine.filter((p) => matches(p, q)) : mine, sort);
        heading.lastChild!.textContent = ` · ${mine.length}`;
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
