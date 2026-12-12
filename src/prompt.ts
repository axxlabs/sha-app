// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Prompt (SPEC §3.5.19-38, §7.4.152-157): the person's two texts, kept on the computer, in a panel of its own. Your
// Prompt, at the top of each topic; Wakeups, at the top of each wakeup.
import type { Client } from "./client";
import { ICONS, h, icon, openSheet } from "./dom";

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

/** The person's texts, by the key the computer keeps each under: Your Prompt (`text`), Wakeups (`wakeups`). */
export interface Texts {
  text?: string;
  wakeups?: string;
}

/** Each text's limit: the computer refuses more (SPEC §3.5.20-21). */
export const RULES_CHARS = 2000;

/** One of the person's texts (SPEC §3.5.19-38): a title, the field, its count and Save. Saved alone, with its own
 * key, so the others are never touched; the field waits for what the computer holds. */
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
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
  // What the model receives: shown once the computer sends it (an older one never does), asked again after each save.
  const view = h("pre", { class: "prompt-view" });
  const tabs = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Agent" });
  const sent = h("section", { hidden: "" }, h("h4", {}, "What sha sends"), tabs, view);
  let chosen = "";
  const fields = { text: textField(client, "Your Prompt", "text"), wakeups: textField(client, "Wakeups", "wakeups") };
  const content = h(
    "div",
    { class: "sheet-in prompt-pane" },
    h("header", {}, h("h2", {}, "Prompt"), close),
    fields.text.section,
    fields.wakeups.section,
    sent,
  );
  const { shut } = openSheet("Prompt", content, onClose);
  close.onclick = shut;
  void client.send({ t: "rules_request" });

  return {
    close: shut,
    rules(texts) {
      for (const key of ["text", "wakeups"] as const) {
        const text = texts[key];
        if (text !== undefined) fields[key].show(text);
      }
      void client.send({ t: "prompt_request" });
    },
    prompt(agents) {
      const show = (agent: Agent) => {
        chosen = agent.id;
        for (const b of tabs.children) b.setAttribute("aria-checked", String(b.getAttribute("data-id") === chosen));
        view.replaceChildren(...agent.parts.flatMap((p, i) => [h("b", {}, `${i ? "\n\n" : ""}${p.label}\n`), p.text]));
      };
      tabs.replaceChildren(
        ...agents.map((agent) => {
          const b = h("button", { type: "button", role: "radio", "data-id": agent.id }, agent.name);
          b.onclick = () => show(agent);
          return b;
        }),
      );
      tabs.hidden = agents.length < 2;
      sent.hidden = !agents.length;
      if (agents.length) show(agents.find((a) => a.id === chosen) ?? agents[0]);
    },
  };
}
