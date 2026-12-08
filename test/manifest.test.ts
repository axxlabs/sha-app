// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// @vitest-environment jsdom
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BACKGROUND, applyTheme, manifestUrl } from "../src/themes";
import { readLook } from "../src/store";

// The system's dark or light, as matchMedia reports it; flip() changes it and tells the listeners, as a phone does.
let systemDark = false;
const listeners: (() => void)[] = [];
window.matchMedia = ((q: string) => ({
  get matches() {
    return q.includes("dark") ? systemDark : false;
  },
  media: q,
  addEventListener: (_: string, f: () => void) => listeners.push(f),
  removeEventListener() {},
})) as unknown as typeof matchMedia;
const flip = (dark: boolean) => {
  systemDark = dark;
  for (const f of listeners) f();
};

const href = () => document.querySelector('link[rel="manifest"]')?.getAttribute("href");
const read = (f: string) => JSON.parse(readFileSync(join(import.meta.dirname, "../src/manifests", f), "utf8"));

describe("web app manifest per appearance (SPEC §7.4)", () => {
  beforeEach(() => {
    document.head.innerHTML = '<link rel="manifest" href="/manifest.webmanifest">';
    localStorage.clear();
    systemDark = false;
  });

  it("Dark gives the dark manifest and Light the light one, whatever the system says", () => {
    flip(false);
    applyTheme("42", "dark");
    expect(href()).toBe(manifestUrl("dark", false));
    expect(href()).toContain("dark");
    flip(true);
    applyTheme("42", "light");
    expect(href()).toContain("light");
  });

  it("Auto follows the system, also when it changes while the app is open", () => {
    applyTheme("53", "auto");
    expect(href()).toContain("light");
    flip(true);
    expect(href()).toContain("dark");
    flip(false);
    expect(href()).toContain("light");
  });

  it("keeps the choice for the next load; an old named colour is kept as its slider stop", () => {
    applyTheme("midnight-ink", "dark", "normal");
    expect(href()).toContain("dark");
    expect(readLook()).toEqual({ theme: "61", appearance: "dark", size: "normal" });
    expect(document.documentElement.dataset.size).toBe("normal");
    expect(document.documentElement.style.getPropertyValue("--l-accent")).toMatch(/^#[0-9A-F]{6}$/);
    expect(document.documentElement.style.getPropertyValue("--d-soft")).toMatch(/^#[0-9A-F]{6}$/);
    applyTheme("61", "dark");
    expect(document.documentElement.dataset.size).toBeUndefined(); // Large: the default
  });

  it("a choice on Dark stays dark when the system flips (only Auto follows it)", () => {
    applyTheme("49", "dark");
    flip(false);
    expect(href()).toContain("dark");
  });
});

describe("the manifest files", () => {
  const files = readdirSync(join(import.meta.dirname, "../src/manifests"));
  const base = JSON.parse(readFileSync(join(import.meta.dirname, "../public/manifest.webmanifest"), "utf8"));
  const strip = (m: Record<string, unknown>) => ({ ...m, background_color: undefined, theme_color: undefined });

  it("one light and one dark, nothing else", () => {
    expect(files.sort()).toEqual(["dark.webmanifest", "light.webmanifest"]);
  });

  it("each is valid JSON, the same as the default but for its colours, and with the same id and start_url", () => {
    expect(base.id).toBe("/");
    expect(base.start_url).toBe("/");
    for (const f of files) {
      const m = read(f);
      expect(strip(m)).toEqual(strip(base));
      expect(m.id).toBe(base.id);
      expect(m.start_url).toBe(base.start_url);
    }
  });

  it("each has the page's background for the bars, the same as the theme-color meta", () => {
    for (const mode of ["light", "dark"] as const) {
      const m = read(`${mode}.webmanifest`);
      expect(m.theme_color).toBe(BACKGROUND[mode]);
      expect(m.background_color).toBe(BACKGROUND[mode]);
    }
    expect(base.theme_color).toBe(BACKGROUND.light);
  });
});
