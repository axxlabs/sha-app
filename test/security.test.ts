// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { beforeAll, describe, expect, it } from "vitest";
import type { Client } from "../src/client";
import { openSecurity } from "../src/security";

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

describe("Security → Your browser (SPEC §7.4)", () => {
  it("is a closed fold in Security, with each site's Forget and one Clear", () => {
    const sent: Record<string, unknown>[] = [];
    const client = { computer: true, send: async (m: Record<string, unknown>) => (sent.push(m), true) } as unknown as Client;
    const ui = openSecurity(client, () => {});
    expect(sent.map((m) => m.t)).toEqual(["security_request", "browser_request"]);
    const fold = document.querySelector('dialog[aria-label="Security"] details.fold') as HTMLDetailsElement;
    expect(fold.querySelector("summary")!.textContent).toBe("Your browser");
    expect(fold.open).toBe(false);
    ui.showBrowser([{ site: "waitrose.com" }]);
    expect([...fold.querySelectorAll(".row")].map((r) => r.textContent)).toEqual(["waitrose.comForget", "Browser dataEvery site is forgotten, with its sign-in.Clear"]);
    expect(([...fold.querySelectorAll(".btn")].at(-1) as HTMLButtonElement).disabled).toBe(false);
    ui.close();
  });
});
