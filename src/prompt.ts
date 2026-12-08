// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Prompt (SPEC §3.5.19-33, §5.4, §7.4): what sha reads besides the chat, in a panel of its own. Your Prompt, at
// the top of each topic, and Wakeups, at the top of each wakeup, on the computer; the facts the person approved about themselves, and sha's
// memory of each topic, newest first, each with Forget.
import type { Client } from "./client";
import { ICONS, ask, h, icon, openSheet } from "./dom";
import { formatDate } from "./markdown";

export interface Fact {
  id: string;
  text: string;
}
export interface Topic {
  id: string;
  title: string;
  text: string;
  ts: number;
}
export interface PromptUi {
  close(): void;
  show(facts: Fact[], topics: Topic[], texts?: Texts): void;
  rules(texts: Texts): void; // the texts as the computer kept them
}

/** The person's texts, by the key the computer keeps each under: Your Prompt (`text`), Wakeups (`wakeups`). */
export interface Texts {
  text?: string;
  wakeups?: string;
}

/** Each text's limit: the computer refuses more (SPEC §3.5.20-21). */
export const RULES_CHARS = 2000;

/** One of the person's texts (SPEC §3.5.19-33): a title, the field, its count and Save. Saved alone, with its own
 * key, so the other is never touched; the field waits for what the computer holds. */
function textField(client: Client, title: string, key: keyof Texts) {
  const field = h("textarea", { rows: "6", maxlength: String(RULES_CHARS), "aria-label": title, disabled: "" }) as HTMLTextAreaElement;
  const used = h("small", { class: "rules-count" });
  const state = h("small", { class: "rules-state", "aria-live": "polite" });
  const save = h("button", { class: "btn", type: "button", disabled: "" }, "Save");
  let kept: string | null = null; // what the computer holds; null until it says
  let saving = false;
  const paint = (said = "") => {
    used.textContent = `${field.value.length.toLocaleString()} / ${RULES_CHARS.toLocaleString()}`;
    save.disabled = kept === null || field.value.trim() === kept;
    state.textContent = said || (kept !== null && field.value.trim() === kept && kept ? "Saved" : "");
  };
  field.oninput = () => paint();
  save.onclick = async () => {
    save.disabled = true;
    saving = true;
    if (!(await client.send({ t: "rules_set", [key]: field.value }))) {
      saving = false;
      paint("Your computer is offline: try again when it's back.");
    }
  };
  const show = (text: string) => {
    const editing = kept !== null && field.value.trim() !== kept; // unsaved words here stay
    kept = text;
    if (!editing || field.value.trim() === text) field.value = text;
    field.disabled = false;
    paint(saving ? "Saved" : "");
    saving = false;
  };
  paint(client.computer ? "" : "Your computer is offline.");
  const section = h("section", { class: "rules" }, h("h4", {}, title), field, h("div", { class: "rules-foot" }, used, state, save));
  return { section, show };
}

export function openPrompt(client: Client, onClose: () => void): PromptUi {
  const offline = () => h("p", { class: "fine" }, client.computer ? "Loading…" : "Your computer is offline.");
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
  const facts = h("div", { class: "facts" }, offline());
  const topics = h("div", { class: "topics" }, offline());
  const search = h("input", { type: "search", placeholder: "Search topics", "aria-label": "Search topics", autocapitalize: "off" }) as HTMLInputElement;
  const count = h("small", {});
  const yours = textField(client, "Your Prompt", "text");
  const wakeups = textField(client, "Wakeups", "wakeups");
  const content = h(
    "div",
    { class: "sheet-in memory" },
    h("header", {}, h("h2", {}, "Prompt"), close),
    yours.section,
    wakeups.section,
    h(
      "section",
      {},
      h("h4", {}, "About you"),
      h("p", { class: "fine" }, "What sha keeps between conversations, on your computer. To change something, tell sha in the chat."),
      facts,
    ),
    h("section", {}, h("div", { class: "topics-head" }, h("h4", {}, "Topics ", count), search), topics),
  );
  const { shut } = openSheet("Prompt", content, onClose);
  close.onclick = shut;
  const showTexts = (t: Texts) => {
    if (t.text !== undefined) yours.show(t.text);
    if (t.wakeups !== undefined) wakeups.show(t.wakeups); // a computer from before Wakeups never says: it waits
  };

  const forgetButton = (id: string, what: string) => {
    const b = h("button", { class: "forget", type: "button", "aria-label": `Forget ${what}` }, icon(ICONS.close));
    b.onclick = async () => {
      if (!(await ask(`Forget ${what}?`, "Forget"))) return;
      b.setAttribute("disabled", "");
      if (!(await client.send({ t: "memory_forget", id }))) b.removeAttribute("disabled");
    };
    return b;
  };

  let shown: Topic[] = [];
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const list = q ? shown.filter((t) => `${t.title}\n${t.text}`.toLowerCase().includes(q)) : shown;
    topics.replaceChildren(
      ...(list.length
        ? list.map((t) =>
            h(
              "article",
              { class: "topic" },
              h(
                "header",
                {},
                h("div", {}, h("b", {}, t.title || "Untitled"), h("time", {}, t.ts ? formatDate(new Date(t.ts * 1000)) : "Earlier")),
                forgetButton(t.id, `what sha remembers of “${t.title || "this topic"}”`),
              ),
              h("p", {}, t.text),
            ),
          )
        : [h("p", { class: "fine" }, q ? "No topic matches." : "Nothing yet. After each conversation, sha notes what matters here.")]),
    );
  };
  search.oninput = draw;
  void client.send({ t: "memories_request" });

  return {
    close: shut,
    rules: showTexts,
    show(list, entries, texts) {
      if (texts) showTexts(texts);
      facts.replaceChildren(
        ...(list.length
          ? list.map((m) => h("div", { class: "fact" }, h("span", {}, m.text), forgetButton(m.id, `“${m.text}”`)))
          : [h("p", { class: "fine" }, "Nothing yet. sha asks before it saves something about you.")]),
      );
      shown = entries;
      count.textContent = entries.length ? String(entries.length) : "";
      draw();
    },
  };
}
