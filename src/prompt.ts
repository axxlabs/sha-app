// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Prompt: the person's texts, kept on the computer, in a panel of its own. Personality and Writing style, at the top
// of each topic and each wakeup; Topics only and Wakeups only, at the top of their own.
import type { Client } from "./client";
import { ICONS, action, h, icon, openSheet, row } from "./dom";
import { OFFLINE, OFFLINE_LATER } from "./models";

export interface PromptUi {
  close(): void;
  rules(texts: Texts): void; // the texts as the computer kept them
  prompt(agents: Agent[]): void; // what each agent's model receives, as the computer builds it
}

/** A part of the prompt as the model receives it, in order (SPEC §7.4). */
export interface Part {
  label: string;
  text: string;
}

export interface Agent {
  id: string;
  name: string;
  parts: Part[];
}

/** The person's texts, by the key the computer keeps each under, in the pane's order: its title, where it goes, and
 * the suggestion an empty field offers. */
const FIELDS = {
  personality: ["Personality", "In topics and wakeups.", "Be warm and a little funny."],
  style: ["Writing style", "In topics and wakeups.", "Keep answers short. Compare in tables. List steps."],
  text: ["Topics only", "In topics and their scheduled runs.", "Give choices to tap, not questions to type."],
  wakeups: ["Wakeups only", "In wakeups.", "Report only what changed, the most important first."],
} as const;
type Key = keyof typeof FIELDS;
const KEYS = Object.keys(FIELDS) as Key[];

export type Texts = Partial<Record<Key, string>>;

/** The person's texts from a `rules` frame, each only when it's text. */
export const textsOf = (msg: Record<string, unknown>): Texts => Object.fromEntries(KEYS.flatMap((k) => (typeof msg[k] === "string" ? [[k, msg[k]]] : [])));

/** Each text's limit: the computer refuses more (SPEC §3.5.20-21). */
export const RULES_CHARS = 2000;

/** One of the person's texts: a title, where it goes, the field, its count and Save. Saved alone, with its own key,
 * so the others are never touched; the field waits for what the computer holds. Empty, it shows its suggestion,
 * which Use suggestion writes in it: the person's to change and save. */
function textField(client: Client, key: Key) {
  const [title, where, suggestion] = FIELDS[key];
  const field = h("textarea", { rows: "3", maxlength: String(RULES_CHARS), "aria-label": title, placeholder: suggestion, disabled: "" }) as HTMLTextAreaElement;
  const used = h("small", { class: "rules-count" });
  const state = h("small", { class: "rules-state", "aria-live": "polite" });
  const save = action("Save");
  save.disabled = true;
  const suggest = action("Use suggestion");
  let kept: string | null = null; // what the computer holds; null until it says
  let saving = false;
  const paint = (said = "") => {
    used.textContent = `${field.value.length.toLocaleString()} / ${RULES_CHARS.toLocaleString()}`;
    save.disabled = kept === null || field.value.trim() === kept;
    suggest.hidden = kept === null || !!field.value;
    state.textContent = said || (kept !== null && field.value.trim() === kept && kept ? "Saved" : "");
    state.className = `rules-state${said.startsWith(OFFLINE) ? " bad" : ""}`;
  };
  field.oninput = () => paint();
  suggest.onclick = () => {
    field.value = suggestion;
    paint();
    field.focus();
  };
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
  paint(client.computer ? "" : OFFLINE);
  const section = h("section", { class: "rules" }, h("h4", {}, title), h("p", { class: "rules-where" }, where), field, h("div", { class: "rules-foot" }, used, state, suggest, save));
  return { section, show };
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
  const content = h(
    "div",
    { class: "sheet-in" },
    h("header", {}, h("h2", {}, "Prompt"), close),
    ...fields.map((f) => f.section),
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
