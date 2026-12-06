// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// The computer's release against the gateway's and the app's: wrong-version mode and the older banner (SPEC §3.9, §10.2).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Client, DEFAULT_SETTINGS } from "../src/client";
import * as c from "../src/crypto";
import { RELOAD, type VersionState, type WrongVersion, appBehind, computerOutOfDate, reloadPrompt, servingState, updateLine, versionPane, versionWords, wrongVersion } from "../src/version";

const at = () => "14:30";
const behind = (update: string, next = 0): WrongVersion => ({ computer: 8, gateway: 9, update, next });

describe("wrong-version mode (SPEC §3.9)", () => {
  it("reads both releases and the update's state from the computer's error", () => {
    expect(wrongVersion({ t: "error", code: "wrong_version", computer: 8, gateway: 9, update: "retrying", next: 500 })).toEqual(behind("retrying", 500));
    expect(wrongVersion({ computer: 9, gateway: 8 })).toEqual({ computer: 9, gateway: 8, update: "", next: 0 });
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
    const words = versionWords({ computer: 9, gateway: 8, update: "", next: 0 }, 8, at);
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
    pane.show({ kind: "wrong", computer: 9, gateway: 8, update: "", next: 0 });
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
    const store = { put: async () => undefined, putItems: async () => undefined, dropBefore: async () => undefined };
    const ratchet = { decrypt: (b: Uint8Array) => b, toJSON: () => ({}) };
    const on = { version: (s: VersionState) => states.push(s), error: (code: string) => errors.push(code), typing: () => undefined, topics: () => undefined, historyStart: () => undefined };
    const client = new Client(store as never, {} as never, ratchet as never, DEFAULT_SETTINGS, on as never);
    const receive = (m: object) => (client as unknown as { receive(b: string): Promise<void> }).receive(c.b64e(new TextEncoder().encode(JSON.stringify(m))));
    return { states, errors, receive };
  }

  it("enters the mode on the computer's error and leaves it on the next sync", async () => {
    const { states, errors, receive } = rig();
    await receive({ t: "error", code: "wrong_version", computer: 8, gateway: 9, update: "asked" });
    expect(states).toEqual([{ kind: "wrong", computer: 8, gateway: 9, update: "asked", next: 0 }]);
    expect(errors).toEqual([]);
    await receive({ t: "sync", items: [], last: 0, start: 0, working: false, topics: [], release: 9 });
    expect(states[1]).toEqual({ kind: "ok" });
  });

  it("an older computer never says the mode: its sync alone decides, and other errors stay errors", async () => {
    const { states, errors, receive } = rig();
    await receive({ t: "sync", items: [], last: 0, start: 0, working: false, topics: [] }); // no release: before it, or hot-staging
    await receive({ t: "error", code: "unknown_type" });
    await receive({ t: "error", code: "wrong_version" }); // without the releases it isn't the mode
    expect(states).toEqual([{ kind: "ok" }]);
    expect(errors).toEqual(["unknown_type", "wrong_version"]);
  });
});

describe("this app behind the computer: a pop-up to reload", () => {
  function rigPrompt(app: number | null) {
    const asked: string[] = [];
    let answer = true;
    let reloads = 0;
    const ask = async (text: string, ok: string, danger: boolean, no: string) => {
      asked.push(`${text}|${ok}|${danger}|${no}`);
      return answer;
    };
    const prompt = reloadPrompt(app, ask, () => reloads++);
    return { asked, prompt, reloads: () => reloads, say: (a: boolean) => (answer = a) };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("only an app on an older release than the computer is behind", () => {
    expect(appBehind(9, 10)).toBe(true);
    expect(appBehind(9, 9)).toBe(false);
    expect(appBehind(10, 9)).toBe(false);
    expect(appBehind(null, 10)).toBe(false); // a hot-staging or dev app
    expect(appBehind(9, null)).toBe(false); // a hot-staging computer, or one that doesn't say
  });

  it("app behind: the pop-up, and Reload reloads", async () => {
    const r = rigPrompt(9);
    r.prompt(10);
    await tick();
    expect(r.asked).toEqual([`${RELOAD}|Reload|false|Later`]);
    expect(r.reloads()).toBe(1);
  });

  it("equal or ahead: none", () => {
    const r = rigPrompt(9);
    r.prompt(9);
    r.prompt(8);
    expect(r.asked).toEqual([]);
  });

  it("unnumbered on either side, or a computer that doesn't say: none", () => {
    const hot = rigPrompt(null);
    hot.prompt(10);
    const older = rigPrompt(9);
    older.prompt(null);
    expect(hot.asked).toEqual([]);
    expect(older.asked).toEqual([]);
  });

  it("Later: not again for that release, again for a newer one", async () => {
    const r = rigPrompt(9);
    r.say(false);
    r.prompt(10);
    await tick();
    r.prompt(10);
    r.prompt(11);
    await tick();
    expect(r.asked).toHaveLength(2);
    expect(r.reloads()).toBe(0);
  });

  it("the client hands on the computer's release from each sync; none from an older computer", async () => {
    const got: (number | null)[] = [];
    const store = { put: async () => undefined, putItems: async () => undefined, dropBefore: async () => undefined };
    const ratchet = { decrypt: (b: Uint8Array) => b, toJSON: () => ({}) };
    const on = { release: (n: number | null) => got.push(n), version: () => undefined, error: () => undefined, typing: () => undefined, topics: () => undefined, historyStart: () => undefined };
    const client = new Client(store as never, {} as never, ratchet as never, DEFAULT_SETTINGS, on as never);
    const receive = (m: object) => (client as unknown as { receive(b: string): Promise<void> }).receive(c.b64e(new TextEncoder().encode(JSON.stringify(m))));
    const sync = { t: "sync", items: [], last: 0, start: 0, working: false, topics: [] };
    await receive({ ...sync, release: 10 });
    await receive(sync);
    await receive({ ...sync, release: "10" });
    await receive({ t: "error", code: "wrong_version", computer: 10, gateway: 9 }); // wrong-version mode stays apart
    expect(got).toEqual([10, null, null]);
  });

  it("no other trigger: no polling of the live build, no banner of its own", () => {
    const main = readFileSync(join(process.cwd(), "src", "main.ts"), "utf8");
    const css = readFileSync(join(process.cwd(), "src", "style.css"), "utf8");
    expect(main).not.toContain("release.txt");
    expect(main).not.toContain("checkVersion");
    expect(main).not.toContain("new-version");
    expect(css).not.toContain("new-version");
  });
});
