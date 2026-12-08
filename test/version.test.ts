// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// The computer's release against the gateway's and the app's: version-mismatch mode and the older banner (SPEC §3.9, §7.4, §10.2).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Client, DEFAULT_SETTINGS } from "../src/client";
import * as c from "../src/crypto";
import { type Mismatch, type VersionState, type WrongVersion, appBehind, computerOutOfDate, sendsInMode, servingState, updateLine, versionPane, versionWords, wrongVersion } from "../src/version";

const at = () => "14:30";
const behind = (update: string, next = 0): { behind: "computer" } & WrongVersion => ({ behind: "computer", computer: 8, gateway: 9, update, next });

describe("wrong-version mode (SPEC §3.9)", () => {
  it("reads both releases and the update's state from the computer's error", () => {
    expect(wrongVersion({ t: "error", code: "wrong_version", computer: 8, gateway: 9, update: "retrying", next: 500 })).toEqual(behind("retrying", 500));
    expect(wrongVersion({ computer: 9, gateway: 8 })).toEqual({ behind: "gateway", computer: 9, gateway: 8, update: "", next: 0 });
    expect(wrongVersion({ computer: 8, gateway: 8 })).toBeNull(); // the same release isn't the mode
    expect(wrongVersion({ computer: "8", gateway: 9 })).toBeNull();
    expect(wrongVersion({})).toBeNull();
  });

  it("a computer behind: X, Y, that it needs updating, how its update stands and the command", () => {
    const words = versionWords(behind("waiting"), 9, at);
    expect(words.title).toBe("Computer needs an update");
    expect(words.lines).toEqual(["Computer on release 8; app and gateway on release 9. The computer needs updating to catch up.", "Release 9 is downloaded. It installs once the computer is idle."]);
    expect(words.command).toBe("sha update");
  });

  it("says each state of the automatic update in a line", () => {
    expect(updateLine(behind("off"), at)).toBe("Automatic updates are off.");
    expect(updateLine(behind("asked"), at)).toBe("It updates by itself within minutes.");
    expect(updateLine(behind("fetching"), at)).toBe("It is downloading release 9 now.");
    expect(updateLine(behind("installing"), at)).toBe("It is installing release 9 now.");
    expect(updateLine(behind("retrying", 500), at)).toBe("Release 9 isn't published yet. Next try at 14:30.");
    expect(updateLine(behind("failed"), at)).toBe("The automatic update failed.");
    expect(updateLine(behind("from_a_newer_computer"), at)).toBe(""); // a state this app doesn't know: no line
    expect(versionWords(behind("from_a_newer_computer"), 9, at).lines).toHaveLength(1);
  });

  it("names the app with the gateway only when they are on the same release", () => {
    expect(versionWords(behind("asked"), 8, at).lines[0]).toBe("Computer on release 8; gateway on release 9. The computer needs updating to catch up.");
    expect(versionWords(behind("asked"), null, at).lines[0]).toContain("; gateway on release 9."); // a hot-staging app
  });

  it("a computer ahead: the gateway is the one to update, and nothing to type on the computer", () => {
    const words = versionWords({ behind: "gateway", computer: 9, gateway: 8, update: "", next: 0 }, 8, at);
    expect(words.title).toBe("Gateway needs an update");
    expect(words.lines).toEqual(["Computer on release 9; app and gateway on release 8. The gateway needs updating to catch up.", "The official gateway updates itself within minutes. A self-hosted one is updated by its operator."]);
    expect(words.command).toBe("");
  });

  it("draws the screen, then nothing once the computer serves again", () => {
    const pane = versionPane(9);
    expect(pane.el.hidden).toBe(true);
    pane.show({ kind: "wrong", ...behind("off") });
    expect(pane.el.hidden).toBe(false);
    expect(pane.el.classList.contains("screen")).toBe(true);
    expect(pane.el.querySelector("h1")?.textContent).toBe("Computer needs an update");
    expect([...pane.el.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
      "Computer on release 8; app and gateway on release 9. The computer needs updating to catch up.",
      "Automatic updates are off.",
      "To update now, on the computer: sha update",
    ]);
    expect(pane.el.querySelector("code")?.textContent).toBe("sha update");
    pane.show({ kind: "wrong", behind: "gateway", computer: 9, gateway: 8, update: "", next: 0 });
    expect(pane.el.querySelector("code")).toBeNull();
    pane.show({ kind: "ok" });
    expect(pane.el.hidden).toBe(true);
    expect(pane.el.textContent).toBe("");
  });

  it("only the header and the screen show in the mode", () => {
    const css = readFileSync(join(process.cwd(), "src", "style.css"), "utf8");
    expect(css).toContain("#app.wrong-version > :not(header):not(.version) { display: none; }");
  });
});

describe("a computer from before the mode (SPEC §10.2)", () => {
  it("keeps working, with a banner only when it's more than 3 releases behind a release app", () => {
    expect(computerOutOfDate(7, 4)).toBe(false);
    expect(computerOutOfDate(7, 3)).toBe(true);
    expect(computerOutOfDate(null, 1)).toBe(false); // a hot-staging app
    expect(computerOutOfDate(7, null)).toBe(false); // a hot-staging computer
    expect(servingState(9, 8)).toEqual({ kind: "ok" });
    expect(servingState(9, 5)).toEqual({ kind: "old" });
    const pane = versionPane(9);
    pane.show({ kind: "old" });
    expect(pane.el.hidden).toBe(false);
    expect(pane.el.classList.contains("banner")).toBe(true);
    expect(pane.el.textContent).toContain("out of date");
  });
});

describe("the client (SPEC §6.5)", () => {
  function rig() {
    const states: VersionState[] = [];
    const errors: string[] = [];
    const store = { put: async () => undefined, putItems: async () => undefined, dropBefore: async () => undefined, outbox: async () => [] };
    const ratchet = { decrypt: (b: Uint8Array) => b, toJSON: () => ({}) };
    const on = { version: (s: VersionState) => states.push(s), error: (code: string) => errors.push(code), topics: () => undefined, historyStart: () => undefined };
    const client = new Client(store as never, {} as never, ratchet as never, DEFAULT_SETTINGS, on as never, 9);
    const receive = (m: object) => (client as unknown as { receive(b: string): Promise<void> }).receive(c.b64e(new TextEncoder().encode(JSON.stringify(m))));
    return { states, errors, receive };
  }

  it("enters the mode on the computer's error and leaves it on the next sync", async () => {
    const { states, errors, receive } = rig();
    await receive({ t: "error", code: "wrong_version", computer: 8, gateway: 9, update: "asked" });
    expect(states).toEqual([{ kind: "wrong", behind: "computer", computer: 8, gateway: 9, update: "asked", next: 0 }]);
    expect(errors).toEqual([]);
    await receive({ t: "sync", items: [], last: 0, start: 0, topics: [], release: 9 });
    expect(states[1]).toEqual({ kind: "ok" });
  });

  it("an older computer never says the mode: its sync alone decides, and other errors stay errors", async () => {
    const { states, errors, receive } = rig();
    await receive({ t: "sync", items: [], last: 0, start: 0, topics: [] }); // no release: before it, or hot-staging
    await receive({ t: "error", code: "unknown_type" });
    await receive({ t: "error", code: "wrong_version" }); // without the releases it isn't the mode
    expect(states).toEqual([{ kind: "ok" }]);
    expect(errors).toEqual(["unknown_type", "wrong_version"]);
  });
});

describe("this app behind the computer: version-mismatch mode (SPEC §7.4)", () => {
  function rig(app: number | null) {
    const states: VersionState[] = [];
    const items: number[] = [];
    const sent: string[] = [];
    const store = { put: async () => undefined, putItems: async () => undefined, dropBefore: async () => undefined, outbox: async () => [{ text: "hi", cid: "c1" }], unqueue: async () => undefined };
    const ratchet = { decrypt: (b: Uint8Array) => b, toJSON: () => ({}) };
    const on = { version: (s: VersionState) => states.push(s), item: (it: { seq: number }) => items.push(it.seq), error: () => undefined, topics: () => undefined, historyStart: () => undefined, alert: () => items.push(-1) };
    const client = new Client(store as never, {} as never, ratchet as never, DEFAULT_SETTINGS, on as never, app);
    const ws = { readyState: 1, send: () => undefined };
    Object.assign(client, { ws, connected: true });
    // what leaves: each frame's type, before the encryption
    vi.spyOn(c, "encryptJson").mockImplementation((_r, m) => {
      sent.push(String((m as { t: string }).t));
      return "box";
    });
    const receive = (m: object) => (client as unknown as { receive(b: string): Promise<void> }).receive(c.b64e(new TextEncoder().encode(JSON.stringify(m))));
    return { client, states, items, sent, receive, app };
  }
  const sync = (release: number | undefined, seq = 5) => ({ t: "sync", items: [{ t: "msg", item: 1, role: "sha", text: "x", seq }], last: seq, start: 0, topics: [], ...(release === undefined ? {} : { release }) });

  it("only an app on an older release than the computer is behind", () => {
    expect(appBehind(9, 10)).toBe(true);
    expect(appBehind(9, 9)).toBe(false);
    expect(appBehind(10, 9)).toBe(false);
    expect(appBehind(null, 10)).toBe(false); // a hot-staging or dev app
    expect(appBehind(9, null)).toBe(false); // a hot-staging computer, or one that doesn't say
    expect(servingState(9, 10)).toEqual({ kind: "wrong", behind: "app", app: 9, computer: 10 });
    expect(servingState(9, 9)).toEqual({ kind: "ok" });
    expect(servingState(null, 10)).toEqual({ kind: "ok" });
  });

  it("in the mode only the handshake leaves; in the computer's own mode its devices frames too", () => {
    const app: Mismatch = { behind: "app", app: 9, computer: 10 };
    expect(["hello", "sync_request", "say", "devices_request", "revoke_device", "approve"].filter((t) => sendsInMode(app, t))).toEqual(["hello", "sync_request"]);
    expect(["hello", "sync_request", "say", "devices_request", "revoke_device"].filter((t) => sendsInMode(behind("off"), t))).toEqual(["hello", "sync_request", "devices_request", "revoke_device"]);
  });

  it("the same screen: why, and Reload, with nothing else", () => {
    let reloads = 0;
    const pane = versionPane(9, () => reloads++);
    pane.show({ kind: "wrong", behind: "app", app: 9, computer: 10 });
    expect(pane.el.hidden).toBe(false);
    expect(pane.el.classList.contains("screen")).toBe(true);
    expect(pane.el.querySelector("h1")?.textContent).toBe("App needs an update");
    expect([...pane.el.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["Computer on release 10; app on release 9."]);
    expect(pane.el.querySelector("code")).toBeNull();
    const button = pane.el.querySelector("button")!;
    expect(button.textContent).toBe("Reload");
    button.click();
    expect(reloads).toBe(1);
    pane.show({ kind: "wrong", ...behind("off") }); // the computer behind: no Reload
    expect(pane.el.querySelector("button")).toBeNull();
    pane.show({ kind: "ok" });
    expect(pane.el.hidden).toBe(true);
  });

  it("a sync from a newer computer: the mode, and nothing of the sync or after it is taken; nothing but the handshake is sent", async () => {
    const { client, states, items, sent, receive } = rig(9);
    vi.stubGlobal("WebSocket", { OPEN: 1 });
    await receive(sync(10));
    expect(states.at(-1)).toMatchObject({ kind: "wrong", behind: "app" });
    await receive({ t: "msg", item: 1, role: "sha", text: "live", seq: 6 });
    await receive({ t: "alert", id: "a", kind: "device_paired" });
    expect(items).toEqual([]);
    expect(client.last).toBe(0);
    expect(await client.send({ t: "say", text: "hi" })).toBe(false);
    expect(await client.send({ t: "approve", id: "x" })).toBe(false);
    expect(await client.send({ t: "sync_request", after: 0 })).toBe(true);
    expect(await client.send({ t: "hello", name: "d" })).toBe(true);
    expect(sent).toEqual(["sync_request", "hello"]);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("the handshake goes on, and a sync on the same release ends the mode and sends what waits", async () => {
    const { client, states, items, sent, receive } = rig(9);
    vi.stubGlobal("WebSocket", { OPEN: 1 });
    await receive(sync(10));
    await receive(sync(9, 7)); // e.g. the computer went back to this app's release
    expect(states.at(-1)).toEqual({ kind: "ok" });
    expect(items).toEqual([7]);
    expect(client.last).toBe(7);
    expect(sent).toEqual(["say"]); // the outbox
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("an unnumbered app or computer never enters it", async () => {
    const { states, receive } = rig(9);
    await receive(sync(undefined));
    expect(states).toEqual([{ kind: "ok" }]);
  });

  it("the computer's own mode stays apart from the sync's release", async () => {
    const { states, receive } = rig(9);
    await receive({ t: "error", code: "wrong_version", computer: 10, gateway: 9 });
    expect(states).toEqual([{ kind: "wrong", behind: "gateway", computer: 10, gateway: 9, update: "", next: 0 }]);
  });

  it("no pop-up and no other trigger: no polling of the live build, no banner of its own", () => {
    const main = readFileSync(join(process.cwd(), "src", "main.ts"), "utf8");
    const css = readFileSync(join(process.cwd(), "src", "style.css"), "utf8");
    expect(main).not.toContain("release.txt");
    expect(main).not.toContain("checkVersion");
    expect(main).not.toContain("reloadPrompt");
    expect(main).not.toContain("new-version");
    expect(css).not.toContain("new-version");
    expect(css).toContain("#app.app-behind > .top > :not(.mark):not(.right), #app.app-behind > .top .right > :not(.status) { display: none; }");
  });
});
