// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "../src/client";
import { RULES_CHARS, openPrompt } from "../src/prompt";
import { topMenu } from "../src/dom";

beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  const d = HTMLDialogElement.prototype;
  d.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  d.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});

const RULE = "As an assistant, you should show me each draft and ask before sending it.";

function open(online = true) {
  const sent: Record<string, unknown>[] = [];
  const client = { computer: true, send: async (m: Record<string, unknown>) => (sent.push(m), online) } as unknown as Client;
  const ui = openPrompt(client, () => {});
  const pane = document.querySelector('dialog[aria-label="Prompt"]') as HTMLDialogElement;
  const field = pane.querySelector("textarea") as HTMLTextAreaElement;
  const save = pane.querySelector(".rules-foot .btn") as HTMLButtonElement;
  const state = pane.querySelector(".rules-state") as HTMLElement;
  const used = pane.querySelector(".rules-count") as HTMLElement;
  return { sent, ui, pane, field, save, state, used };
}

const type = (field: HTMLTextAreaElement, text: string) => {
  field.value = text;
  field.dispatchEvent(new Event("input"));
};

describe("Prompt → Your Prompt and Wakeups (SPEC §3.5.19-33, §7.4)", () => {
  afterEach(() => document.body.replaceChildren());

  it("is the Prompt pane of the menu, its rules first, then what sha remembers", () => {
    expect(topMenu().items.map((i) => i.textContent)).toEqual(["Filter", "Security", "Prompt", "Feedback", "Settings"]);
    const { pane, ui } = open();
    expect(pane.querySelector("h2")!.textContent).toBe("Prompt");
    expect([...pane.querySelectorAll("h4")].map((x) => x.firstChild!.textContent)).toEqual(["Your Prompt", "Wakeups", "About you", "Topics "]);
    const sections = [...pane.querySelectorAll(".rules")];
    for (const sec of sections) expect([...sec.children].map((c) => c.tagName)).toEqual(["H4", "TEXTAREA", "DIV"]); // a title, the field, its foot: no hint
    expect(sections.map((sec) => sec.querySelector("textarea")!.getAttribute("aria-label"))).toEqual(["Your Prompt", "Wakeups"]);
    ui.close();
  });

  it("loads what the computer keeps, and waits for it", () => {
    const { sent, ui, field, save, used } = open();
    expect(sent).toEqual([{ t: "memories_request" }]);
    expect(field.disabled).toBe(true);
    expect(save.disabled).toBe(true);
    expect(field.maxLength).toBe(RULES_CHARS);
    ui.show([], [], { text: RULE, wakeups: "" });
    expect(field.disabled).toBe(false);
    expect(field.value).toBe(RULE);
    expect(used.textContent).toBe(`${RULE.length} / 2,000`);
    expect(save.disabled).toBe(true); // nothing changed
    ui.close();
  });

  it("saves with Save and says Saved when the computer has it", async () => {
    const { sent, ui, field, save, state } = open();
    ui.show([], [], { text: "", wakeups: "" });
    type(field, RULE);
    expect(save.disabled).toBe(false);
    expect(state.textContent).toBe("");
    save.click();
    await Promise.resolve();
    expect(sent.at(-1)).toEqual({ t: "rules_set", text: RULE });
    expect(save.disabled).toBe(true);
    ui.rules({ text: RULE, wakeups: "" }); // the computer's `rules` frame
    expect(state.textContent).toBe("Saved");
    expect(save.disabled).toBe(true);
    type(field, RULE + " Always.");
    expect(state.textContent).toBe("");
    expect(save.disabled).toBe(false);
    ui.close();
  });

  it("keeps unsaved words when another device saves, and says when the computer is offline", async () => {
    const { ui, field, save, state } = open(false);
    ui.show([], [], { text: "Old rule.", wakeups: "" });
    type(field, "Being written here.");
    ui.rules({ text: "Saved elsewhere.", wakeups: "" });
    expect(field.value).toBe("Being written here.");
    save.click();
    await Promise.resolve();
    expect(state.textContent).toBe("Your computer is offline: try again when it's back.");
    ui.close();
  });

  it("saves Wakeups alone, and each field waits for its own text", async () => {
    const { sent, ui, pane, field } = open();
    const wake = pane.querySelectorAll(".rules textarea")[1] as HTMLTextAreaElement;
    const wakeSave = pane.querySelectorAll(".rules-foot .btn")[1] as HTMLButtonElement;
    ui.show([], [], { text: RULE }); // a computer from before Wakeups
    expect(field.disabled).toBe(false);
    expect(wake.disabled).toBe(true);
    ui.rules({ text: RULE, wakeups: "" });
    type(wake, "On a check, never ask.");
    wakeSave.click();
    await Promise.resolve();
    expect(sent.at(-1)).toEqual({ t: "rules_set", wakeups: "On a check, never ask." }); // Your Prompt not sent
    ui.rules({ text: RULE, wakeups: "On a check, never ask." });
    expect(field.value).toBe(RULE);
    expect((pane.querySelectorAll(".rules-state")[1] as HTMLElement).textContent).toBe("Saved");
    ui.close();
  });
});
