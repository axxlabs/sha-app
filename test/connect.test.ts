// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Settings → Connections → Add (SPEC §3.4 "Connecting"): the link from the computer, the pasted address back.
import { beforeAll, describe, expect, it } from "vitest";
import { connectView } from "../src/connect";

beforeAll(() => {
  // jsdom has neither; openSheet needs both (a narrow screen: the modal sheet).
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  const d = HTMLDialogElement.prototype;
  d.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  d.show ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  d.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});

function rig(online = true) {
  const sent: Record<string, unknown>[] = [];
  const view = connectView(async (m) => {
    sent.push(m as Record<string, unknown>);
    return online;
  }, "Ana");
  document.body.replaceChildren(view.el);
  const sheet = () => document.querySelector<HTMLDialogElement>('dialog.sheet[aria-label="Add Google account"]');
  const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement;
  const chips = () => [...document.querySelectorAll<HTMLButtonElement>(".chips button")];
  const steps = () => [...document.querySelectorAll(".steps li")];
  const said = (el: Element) => el.querySelector<HTMLElement>('[role="status"]:not([hidden])')?.textContent ?? "";
  const row = () => said(view.el); // under the Google account row
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const add = async () => {
    button("Add").click();
    await flush();
  };
  return { view, sent, sheet, button, chips, steps, said, row, flush, add };
}

describe("Connections → Add", () => {
  it("is one row, Google account with Add; empty, it says Not connected", () => {
    const { view } = rig();
    expect(view.el.querySelector(".row")!.textContent).toBe("Google accountGmail, Calendar, DriveAdd");
    view.connected(false);
    expect(view.el.querySelector(".row small")!.textContent).toBe("Not connected");
    expect(document.querySelector("[title]")).toBe(null);
  });

  it("asks for the services on, opens the link and sends the pasted address back; connected, the sheet closes", async () => {
    const { view, sent, sheet, button, chips, steps, said, flush, add } = rig();
    await add();
    expect(sheet()!.open).toBe(true);
    expect(sheet()!.querySelector("h2")!.textContent).toBe("Add Google account");
    expect(chips().map((c) => [c.textContent, c.getAttribute("aria-pressed")])).toEqual([["Gmail", "true"], ["Calendar", "true"], ["Drive", "true"]]);
    expect(steps().map((s) => s.querySelector("p")!.textContent)).toEqual(["Sign in, tick what sha may use.", "Last page won't load. Paste its address:"]);
    expect(sent).toEqual([{ t: "connect_start", services: ["gmail", "calendar", "drive"] }]);
    expect(said(steps()[0])).toBe("Asking your computer…");
    chips()[1].click(); // Calendar off: a sign-in for the rest
    await flush();
    expect(chips()[1].getAttribute("aria-pressed")).toBe("false");
    expect(sent[1]).toEqual({ t: "connect_start", services: ["gmail", "drive"] });
    const open = steps()[0].querySelector("a") as HTMLAnchorElement;
    expect(open.hasAttribute("href")).toBe(false); // not until the link comes
    view.onReply({ url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" });
    expect(open.href).toBe("https://accounts.google.com/o/oauth2/v2/auth?x=1");
    expect(open.target).toBe("_blank");
    expect(said(steps()[0])).toBe("");
    const paste = steps()[1].querySelector('input[type="url"]') as HTMLInputElement;
    paste.value = "  http://127.0.0.1:5000/?state=s&code=c  ";
    button("Finish").click();
    await flush();
    expect(sent[2]).toEqual({ t: "connect_finish", redirect: "http://127.0.0.1:5000/?state=s&code=c" });
    expect(said(steps()[1])).toBe("Connecting…");
    expect(button("Finish").disabled).toBe(true);
    view.onReply({ email: "ana@example.com" });
    expect(sheet()).toBe(null);
  });

  it("puts each error under its step, and one that ends the sign-in under the row", async () => {
    const { view, sheet, button, steps, said, row, add } = rig();
    await add();
    view.onReply({ error: "no_client" });
    expect(sheet()).toBe(null);
    expect(row()).toContain("`sha mail setup`");
    await add();
    expect(row()).toBe("");
    view.onReply({ url: "https://accounts.google.com/o/oauth2/v2/auth" });
    const paste = steps()[1].querySelector("input") as HTMLInputElement;
    button("Finish").click();
    expect(said(steps()[1])).toBe("Paste the address first.");
    paste.value = "http://127.0.0.1:5000/?state=x";
    button("Finish").click();
    view.onReply({ error: "state" });
    expect(said(steps()[1])).toContain("another sign-in"); // the sign-in still waits for the right one
    expect(button("Finish").disabled).toBe(false);
    view.onReply({ error: "expired" });
    expect(sheet()).toBe(null);
    expect(row()).toBe("That sign-in expired. Tap Add to start again.");
    await add();
    view.onReply({ error: "something_new" });
    expect(row()).toBe("That didn't work. Tap Add to try again.");
  });

  it("needs a service on and the computer online", async () => {
    const off = rig(false);
    await off.add();
    expect(off.said(off.steps()[0])).toContain("offline");
    (off.steps()[0].querySelector("a") as HTMLAnchorElement).click(); // no link: a tap asks again
    await off.flush();
    expect(off.sent).toHaveLength(2);
    const on = rig();
    await on.add();
    for (const c of on.chips()) c.click();
    await on.flush();
    expect(on.sent).toHaveLength(3); // the first and the two still on
    expect(on.said(on.steps()[0])).toBe("Tick at least one.");
  });

  it("closing the sheet cancels; a reply after it changes nothing", async () => {
    const { view, sheet, button, row, add } = rig();
    await add();
    button("Cancel").click();
    expect(sheet()).toBe(null);
    view.onReply({ url: "https://accounts.google.com/o/oauth2/v2/auth" });
    view.onReply({ error: "expired" });
    expect(sheet()).toBe(null);
    expect(row()).toBe("");
    await add();
    sheet()!.dispatchEvent(new Event("cancel", { cancelable: true })); // Escape
    expect(sheet()).toBe(null);
    await add();
    view.close(); // Settings closed
    expect(sheet()).toBe(null);
  });

  it("tells an older computer's unknown message apart, only while waiting for it", async () => {
    const { view, sheet, row, add } = rig();
    expect(view.onUnknown()).toBe(false); // not ours: nothing was asked
    await add();
    expect(view.onUnknown()).toBe(true);
    expect(sheet()).toBe(null);
    expect(row()).toContain("`sha mail connect Ana`");
    expect(view.onUnknown()).toBe(false);
  });
});
