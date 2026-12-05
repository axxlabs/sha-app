// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Settings → Connections → Connect (SPEC §3.4 "Connecting"): the link from the computer, the pasted address back.
import { describe, expect, it } from "vitest";
import { connectView } from "../src/connect";

function rig(online = true) {
  const sent: Record<string, unknown>[] = [];
  const view = connectView(async (m) => {
    sent.push(m as Record<string, unknown>);
    return online;
  }, "Ana");
  document.body.replaceChildren(view.el);
  const button = (text: string) => [...view.el.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement;
  const status = () => (view.el.querySelector('[role="status"]') as HTMLElement).textContent;
  const visible = (el: Element | null) => !!el && !el.closest("[hidden]");
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { view, sent, button, status, visible, flush };
}

describe("Connect", () => {
  it("asks for the ticked services, opens the link and sends the pasted address back", async () => {
    const { view, sent, button, status, visible, flush } = rig();
    const boxes = [...view.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => [b.value, b.checked])).toEqual([["gmail", true], ["calendar", true], ["drive", true]]);
    boxes[1].checked = false;
    button("Connect").click();
    await flush();
    expect(sent).toEqual([{ t: "connect_start", services: ["gmail", "drive"] }]);
    expect(button("Connect").disabled).toBe(true);
    view.onReply({ url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" });
    const open = view.el.querySelector("a") as HTMLAnchorElement;
    expect(visible(open) && open.href).toBe("https://accounts.google.com/o/oauth2/v2/auth?x=1");
    expect(open.target).toBe("_blank");
    expect(visible(button("Connect"))).toBe(false);
    const paste = view.el.querySelector('input[type="url"]') as HTMLInputElement;
    paste.value = "  http://127.0.0.1:5000/?state=s&code=c  ";
    button("Finish").click();
    await flush();
    expect(sent[1]).toEqual({ t: "connect_finish", redirect: "http://127.0.0.1:5000/?state=s&code=c" });
    expect(status()).toBe("Connecting…");
    view.onReply({ email: "ana@example.com" });
    expect(status()).toBe("Connected ana@example.com.");
    expect(visible(button("Connect")) && !button("Connect").disabled).toBe(true);
  });

  it("says what went wrong, and keeps the paste step only for a wrong address", async () => {
    const { view, button, status, visible, flush } = rig();
    button("Connect").click();
    await flush();
    view.onReply({ error: "no_client" });
    expect(status()).toContain("`sha mail setup`");
    expect(visible(button("Connect"))).toBe(true);
    view.onReply({ url: "https://accounts.google.com/o/oauth2/v2/auth" });
    view.onReply({ error: "state" });
    expect(status()).toContain("another sign-in");
    expect(visible(button("Finish"))).toBe(true);
    view.onReply({ error: "expired" });
    expect(status()).toContain("expired");
    expect(visible(button("Connect")) && visible(button("Finish"))).toBe(false);
    view.onReply({ error: "something_new" });
    expect(status()).toContain("try again");
  });

  it("needs a service ticked and the computer online", async () => {
    const off = rig(false);
    off.button("Connect").click();
    await off.flush();
    expect(off.status()).toContain("offline");
    expect(off.button("Connect").disabled).toBe(false);
    const on = rig();
    for (const b of on.view.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) b.checked = false;
    on.button("Connect").click();
    await on.flush();
    expect(on.sent).toEqual([]);
    expect(on.status()).toBe("Tick at least one.");
  });

  it("tells an older computer's unknown message apart, only while waiting for it", async () => {
    const { view, button, status, flush } = rig();
    expect(view.onUnknown()).toBe(false); // not ours: nothing was asked
    button("Connect").click();
    await flush();
    expect(view.onUnknown()).toBe(true);
    expect(status()).toContain("`sha mail connect Ana`");
    expect(button("Connect").disabled).toBe(false);
    expect(view.onUnknown()).toBe(false);
  });
});
