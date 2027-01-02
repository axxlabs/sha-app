// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// A card's fields: a label and its value each. A list (several entries, emails, files) is one line per item, cut
// to the width, its id before it; a tap on a line shows all of it. Its Security items (the row "Trust"): the places
// its action goes to, each with its level as Security's own choice and, while it asks, the level that clears the card;
// and the switches, a checkbox each. A change there is the Security pane's own message.
import { h, infoPopup, isImage, picture } from "./dom";
import { LEVEL_NAMES, type Place, SECURITY_NAMES, type Switches } from "./security";
import type { Item } from "./store";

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

function cardFields(fields: CardField[]): HTMLElement {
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

export interface Security {
  places: Place[];
  switches: Switches;
}

/** One Security item of a card: a place with the level that clears the card there, or a switch; `on`: the card's
 * answers while that switch is on. */
export interface Governing {
  dest?: string;
  need?: string;
  switch?: string;
  on?: { buttons: string[]; choices: string[] };
}

const texts = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);

function governing(raw: unknown): Governing[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((i) => !!i && (typeof i.dest === "string" || typeof i.switch === "string"))
    .map((i) => ({
      ...(typeof i.dest === "string" ? { dest: i.dest, need: typeof i.need === "string" ? i.need : "" } : { switch: i.switch }),
      ...(i.on ? { on: { buttons: texts(i.on.buttons), choices: texts(i.on.choices) } } : {}),
    }));
}

/** A card's answers: its own, or those of a switch item that is on. A card from before `choices` has two. */
function answers(buttons: unknown, choices: unknown, items: Governing[], security: Security | null): { buttons: string[]; choices: string[] } {
  const plain = items.find((i) => i.switch && i.on && security?.switches[i.switch] === true)?.on;
  return plain ?? { buttons: texts(buttons), choices: Array.isArray(choices) ? texts(choices) : ["approve", "decline"] };
}

/** The row "Trust": [] until Security is known, or when it has none of the card's places. */
function cardTrust(items: Governing[], security: Security | null, send: (msg: Record<string, unknown>) => Promise<boolean>): HTMLElement[] {
  if (!security) return [];
  const rows: HTMLElement[] = [];
  for (const item of items) {
    if (item.switch) {
      const box = h("input", { type: "checkbox" }) as HTMLInputElement;
      const on = security.switches[item.switch] === true;
      box.checked = on;
      box.onchange = async () => {
        box.disabled = true;
        if (await send({ t: `security_${item.switch}`, on: box.checked })) return;
        box.checked = on;
        box.disabled = false;
      };
      rows.push(h("label", { class: "switch" }, box, h("span", {}, SECURITY_NAMES[item.switch] ?? item.switch)));
      continue;
    }
    const place = security.places.find((p) => p.dest === item.dest || p.members.some((m) => m.dest === item.dest));
    if (!place) continue;
    const name = place.person && place.how !== "email" ? `${place.name} · ${place.how}` : place.name;
    const pick = h("select", { "aria-label": `Trust for ${place.name}` }) as HTMLSelectElement;
    for (const l of place.levels) pick.append(h("option", { value: l }, LEVEL_NAMES[l] ?? l));
    pick.value = place.level;
    pick.onchange = async () => {
      pick.disabled = true;
      if (await send({ t: "security_set", dest: item.dest, level: pick.value })) return;
      pick.value = place.level;
      pick.disabled = false;
    };
    const asks = place.levels.indexOf(place.level) < place.levels.indexOf(item.need ?? "");
    rows.push(h("div", { class: "place-row" }, h("span", {}, name), pick), ...(asks ? [h("small", { class: "need" }, `No card from ${LEVEL_NAMES[item.need!] ?? item.need}`)] : []));
  }
  return rows.length ? [h("dt", { class: "trust" }, "Trust"), h("dd", { class: `trust${items.filter((i) => i.dest).length > 4 ? " many" : ""}` }, ...rows)] : [];
}

/** A button's text as words: the last one goes to a second line when the pair is narrow (`.pair.two`). */
function words(text: string): HTMLElement[] {
  const cut = text.lastIndexOf(" ");
  return cut < 0 ? [h("span", {}, text)] : [h("span", {}, text.slice(0, cut)), h("span", { class: "last" }, text.slice(cut + 1))];
}

/** What a card needs of the app. `reply`: "" when the answer closed the card, else why not. */
export interface CardHost {
  security(): Security | null;
  send(msg: Record<string, unknown>): Promise<boolean>;
  reply(id: string, decision: string): Promise<string>;
  browse(): void; // the way to the browser: its panel on the chat page, its view on the voice page
}

/** A card, and `draw`: its row "Trust" and its answers again, as Security is now. `governed`: it has Security items. */
export function approvalCardOf(it: Item, host: CardHost): { card: HTMLElement; draw: () => void; governed: boolean } {
  const id = String(it.id);
  const dl = cardFields((it.fields as CardField[]) ?? []);
  const stateEl = h("div", { class: "state" });
  const actions = h("div", { class: "actions" });
  // The computer sends each card's icon; a card from an older computer has none.
  const icon = typeof it.icon === "string" && it.icon.length <= 8 ? it.icon : "✋";
  // No frame: a line above and a line below. Its question as a small heading, "Why sha asks" beside it: the reason as
  // the computer's code decided it, in the button's tip.
  const head = h("div", { class: "card-head" }, h("h3", {}, `${icon} ${String(it.title)}`));
  const card = h("article", { class: `card card-${String(it.kind ?? "action")}`, "data-card": id }, head);
  const why = typeof it.why === "string" ? it.why.trim() : "";
  if (why) head.append(infoPopup(why, "Why sha asks"));
  const image = it.image as { mime?: string; b64?: string } | undefined;
  const photo = it.kind === "action" || it.kind === "browser" || it.kind === "handover" || !isImage(image) ? null : picture(image, "Photo");
  const browserLink = (text: string) => Object.assign(h("button", { class: "link", type: "button" }, text), { onclick: () => host.browse() });
  card.append(...(photo ? [photo] : []), dl, actions, stateEl);
  let sending = false;
  const waits = (on: boolean, text: string) => {
    sending = on;
    for (const b of actions.querySelectorAll("button")) b.disabled = on;
    stateEl.textContent = text;
  };
  const button = (cls: string, text: string, decision: string, paired = false) => {
    const b = h("button", { type: "button", ...(cls ? { class: cls } : {}) }, ...(paired ? words(text) : [text]));
    b.onclick = async () => {
      waits(true, "Sending…");
      const refused = await host.reply(id, decision);
      if (refused) waits(false, refused);
    };
    return b;
  };
  const items = governing(it.security);
  const pair = h("div", { class: "pair" });
  // A long text breaks before its last word, in both buttons or in neither.
  new ResizeObserver(() => {
    pair.classList.remove("two");
    pair.classList.toggle("two", [...pair.querySelectorAll<HTMLElement>(".last")].some((w) => w.offsetTop > (w.previousElementSibling as HTMLElement).offsetTop));
  }).observe(pair);
  const draw = () => {
    for (const el of dl.querySelectorAll(".trust")) el.remove();
    dl.append(...cardTrust(items, host.security(), host.send));
    const { buttons, choices } = answers(it.buttons, it.choices, items, host.security());
    const text = (choice: string) => buttons[choices.indexOf(choice)] ?? choice;
    // A hand-over: the page is in the Browser panel. Its first button opens the panel and sends nothing, Done there
    // approves it, its last declines.
    if (it.kind === "handover") actions.replaceChildren(browserLink(text("approve")), button("", text("decline"), "decline"));
    else if (!choices.includes("approve")) actions.replaceChildren(...choices.map((choice) => button("", text(choice), choice)));
    else {
      const always = choices.includes("always") && typeof it.always === "string";
      const once = button("primary", text("approve"), "approve", always);
      if (always) pair.replaceChildren(once, button("outline", text("always"), "always", true));
      actions.replaceChildren(...(always ? [pair, h("p", { class: "covers" }, String(it.always))] : [once]), button("", text("decline"), "decline"), ...(it.kind === "browser" ? [browserLink("Open browser")] : []));
    }
    if (sending) for (const b of actions.querySelectorAll("button")) b.disabled = true;
  };
  draw();
  return { card, draw, governed: items.length > 0 };
}

const STATES: Record<string, string> = {
  approved: "✓ Approved",
  approved_always: "✓ Approved always in this topic",
  covered: "✓ Allowed without asking",
  declined: "Declined",
  cancelled: "Cancelled",
  expired: "Expired",
  stopped: "Stopped",
  blacklisted_page: "Page blacklisted",
  blacklisted_site: "Site blacklisted",
  ignored: "Nothing done",
  attack: "Attack: sha never gets it",
  not_attack: "Not an attack: sha reads it next time",
};

/** A card's answer, on the card: its buttons off, its Security items gone (they were for the open card). Returns where
 * the state is said. */
export function closeCard(card: HTMLElement, state: string): Element | null {
  for (const el of card.querySelectorAll(".trust")) el.remove();
  for (const b of card.querySelectorAll("button")) b.setAttribute("disabled", "");
  const el = card.querySelector(".state");
  if (el) el.textContent = STATES[state] ?? state;
  return el;
}
