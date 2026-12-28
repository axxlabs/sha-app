// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Prompt: the person's texts, kept on the computer, in a panel of its own. Personality and Writing style, at the top
// of each topic and each wakeup; Topics only and Wakeups only, at the top of their own.
import type { Client } from "./client";
import { ICONS, action, ask, h, icon, openSheet, row } from "./dom";
import { OFFLINE, OFFLINE_LATER } from "./models";

export interface PromptUi {
  close(): void;
  rules(texts: Texts): void; // the texts as the computer kept them
  prompt(agents: Agent[]): void; // what each agent's model receives, as the computer builds it
}

/** A part of the prompt as the model receives it, in order. */
export interface Part {
  label: string;
  text: string;
}

export interface Agent {
  id: string;
  name: string;
  parts: Part[];
}

/** The person's texts, by the key the computer keeps each under, in the pane's order: its title and where it goes.
 * One never saved holds the computer's default. */
const FIELDS = {
  personality: ["Personality", "In topics and wakeups."],
  style: ["Writing style", "In topics and wakeups."],
  text: ["Topics only", "In topics and their scheduled runs."],
  wakeups: ["Wakeups only", "In wakeups."],
} as const;
type Key = keyof typeof FIELDS;
const KEYS = Object.keys(FIELDS) as Key[];

export type Texts = Partial<Record<Key, string>>;

/** The person's texts from a `rules` frame, each only when it's text. */
export const textsOf = (msg: Record<string, unknown>): Texts => Object.fromEntries(KEYS.flatMap((k) => (typeof msg[k] === "string" ? [[k, msg[k]]] : [])));

/** Each text's limit: the computer refuses more. */
export const RULES_CHARS = 2000;

/** One of the person's texts: a title, where it goes, the field, its count and Save. Saved alone, with its own key,
 * so the others are never touched; the field waits for what the computer holds. `drop` forgets unsaved words, so
 * the next text from the computer shows. */
function textField(client: Client, key: Key) {
  const [title, where] = FIELDS[key];
  const field = h("textarea", { rows: "3", maxlength: String(RULES_CHARS), "aria-label": title, disabled: "" }) as HTMLTextAreaElement;
  const used = h("small", { class: "rules-count" });
  const state = h("small", { class: "rules-state", "aria-live": "polite" });
  const save = action("Save");
  save.disabled = true;
  let kept: string | null = null; // what the computer holds; null until it says
  let saving = false;
  const paint = (said = "") => {
    used.textContent = `${field.value.length.toLocaleString()} / ${RULES_CHARS.toLocaleString()}`;
    save.disabled = kept === null || field.value.trim() === kept;
    state.textContent = said || (kept !== null && field.value.trim() === kept && kept ? "Saved" : "");
    state.className = `rules-state${said.startsWith(OFFLINE) ? " bad" : ""}`;
  };
  field.oninput = () => paint();
  save.onclick = async () => {
    save.disabled = true;
    saving = true;
    if (!(await client.send({ t: "rules_set", [key]: field.value }))) {
      saving = false;
      paint(OFFLINE_LATER);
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
  const drop = () => {
    if (kept !== null) field.value = kept;
    paint();
  };
  paint(client.computer ? "" : OFFLINE);
  const section = h("section", { class: "rules" }, h("h4", {}, title), h("p", { class: "rules-where" }, where), field, h("div", { class: "rules-foot" }, used, state, save));
  return { section, show, drop };
}

export function openPrompt(client: Client, onClose: () => void): PromptUi {
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
  // What the model receives: shown once the computer sends it, asked again after each save.
  const view = h("pre", { class: "prompt-view" });
  const tabs = h("select", { "aria-label": "Agent" }) as HTMLSelectElement;
  const tabsRow = row("Agent", tabs);
  const sent = h("section", { hidden: "" }, h("h4", {}, "What sha sends"), tabsRow, view);
  let chosen = "";
  const fields = KEYS.map((key) => ({ key, ...textField(client, key) }));
  // Default: each text back to the computer's default, after one question.
  const restore = action("Default…");
  const restored = h("small", { class: "rules-state bad", hidden: "" }, OFFLINE_LATER);
  restore.onclick = async () => {
    if (!(await ask("Replace the four texts with the defaults?", "Default"))) return;
    for (const f of fields) f.drop();
    restored.hidden = await client.send({ t: "rules_set", ...Object.fromEntries(KEYS.map((k) => [k, null])) });
  };
  const content = h(
    "div",
    { class: "sheet-in" },
    h("header", {}, h("h2", {}, "Prompt"), close),
    ...fields.map((f) => f.section),
    row(restore, null, restored),
    sent,
  );
  const { shut } = openSheet("Prompt", content, onClose);
  close.onclick = shut;
  void client.send({ t: "rules_request" });

  return {
    close: shut,
    rules(texts) {
      for (const { key, show } of fields) {
        const text = texts[key];
        if (text !== undefined) show(text);
      }
      void client.send({ t: "prompt_request" });
    },
    prompt(agents) {
      const show = (agent: Agent) => {
        chosen = agent.id;
        tabs.value = chosen;
        view.replaceChildren(...agent.parts.flatMap((p, i) => [h("b", {}, `${i ? "\n\n" : ""}${p.label}\n`), p.text]));
      };
      const names = JSON.stringify(agents.map((a) => [a.id, a.name]));
      if (tabs.dataset.names !== names) {
        tabs.dataset.names = names;
        tabs.replaceChildren(...agents.map((agent) => h("option", { value: agent.id }, agent.name)));
      }
      tabs.onchange = () => show(agents.find((a) => a.id === tabs.value)!);
      tabsRow.hidden = agents.length < 2;
      sent.hidden = !agents.length;
      if (agents.length) show(agents.find((a) => a.id === chosen) ?? agents[0]);
    },
  };
}
