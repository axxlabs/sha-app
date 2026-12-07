// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// @vitest-environment jsdom
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { THEMES, applyTheme, manifestUrl } from "../src/themes";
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

describe("web app manifest per colour and appearance (SPEC §7.4)", () => {
  beforeEach(() => {
    document.head.innerHTML = '<link rel="manifest" href="/manifest.webmanifest">';
    localStorage.clear();
    systemDark = false;
  });

  it("Dark gives the dark manifest and Light the light one, whatever the system says", () => {
    flip(false);
    applyTheme("saffron-hour", "dark");
    expect(href()).toBe(manifestUrl("saffron-hour", "dark", false));
    expect(href()).toContain("saffron-hour-dark");
    flip(true);
    applyTheme("saffron-hour", "light");
    expect(href()).toContain("saffron-hour-light");
  });

  it("Auto follows the system, also when it changes while the app is open", () => {
    applyTheme("sea-glass", "auto");
    expect(href()).toContain("sea-glass-light");
    flip(true);
    expect(href()).toContain("sea-glass-dark");
    flip(false);
    expect(href()).toContain("sea-glass-light");
  });

  it("changes on a switch of colour or appearance, and keeps the choice for the next load", () => {
    applyTheme("saffron-hour", "light");
    expect(href()).toContain("saffron-hour-light");
    applyTheme("midnight-ink", "light");
    expect(href()).toContain("midnight-ink-light");
    applyTheme("midnight-ink", "dark");
    expect(href()).toContain("midnight-ink-dark");
    expect(readLook()).toEqual({ theme: "midnight-ink", appearance: "dark" });
  });

  it("a choice on Dark stays dark when the system flips (only Auto follows it)", () => {
    applyTheme("fern-hollow", "dark");
    flip(false);
    expect(href()).toContain("fern-hollow-dark");
  });

  it("an unknown colour falls back to the default", () => {
    expect(manifestUrl("nope", "dark", false)).toContain("saffron-hour-dark");
  });
});

describe("the manifest files", () => {
  const files = readdirSync(join(import.meta.dirname, "../src/manifests"));
  const base = JSON.parse(readFileSync(join(import.meta.dirname, "../public/manifest.webmanifest"), "utf8"));
  const strip = (m: Record<string, unknown>) => ({ ...m, background_color: undefined, theme_color: undefined });

  it("one light and one dark for each colour, nothing else", () => {
    expect(files.sort()).toEqual(THEMES.flatMap((t) => [`${t.id}-dark.webmanifest`, `${t.id}-light.webmanifest`]).sort());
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

  it("each has its theme's own background for the bars, the same as the page and the theme-color meta", () => {
    for (const t of THEMES) {
      for (const mode of ["light", "dark"] as const) {
        const m = read(`${t.id}-${mode}.webmanifest`);
        expect(m.theme_color).toBe(t[mode]);
        expect(m.background_color).toBe(t[mode]);
      }
    }
    expect(base.theme_color).toBe(THEMES[0].light);
  });
});
