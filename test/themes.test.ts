// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/client";
import { INK, MUTED, STOPS, contrast, luminance, palette, stopOf, track } from "../src/hue";
import { DEFAULT_THEME, stopFor } from "../src/themes";

describe("the colour slider (SPEC §7.4)", () => {
  const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");

  it("goes grey, then the hues as pastels, then the hues saturated", () => {
    expect(stopOf(0).band).toBe("grey");
    expect(stopOf(1)).toEqual({ band: "pastel", hue: 20 });
    expect(stopOf(36).band).toBe("pastel");
    expect(stopOf(37)).toEqual({ band: "vivid", hue: 20 });
    expect(stopOf(STOPS - 1).band).toBe("vivid");
    expect(palette(0, "light").accent).toMatch(/^#([0-9A-F]{2})\1\1$/); // grey: no hue
  });

  it("every stop, light and dark, reads at WCAG AA: text on the balloon, the tints, the accent and its own text", () => {
    for (const mode of ["light", "dark"] as const) {
      const bg = mode === "light" ? "#FFFFFF" : "#1C1C1E";
      for (let p = 0; p < STOPS; p++) {
        const q = palette(p, mode);
        const at = `${mode} ${p}`;
        expect(contrast(q.accent, q.onAccent), at).toBeGreaterThanOrEqual(4.5); // a filled button
        for (const surface of [q.soft, q.fill, q.accentSoft]) {
          expect(contrast(INK[mode], surface), at).toBeGreaterThanOrEqual(4.5); // a balloon, a button, a tip
        }
        expect(contrast(MUTED[mode], q.soft), at).toBeGreaterThanOrEqual(4.5); // quiet text in a tip
        expect(contrast(q.line, bg), at).toBeLessThan(2); // a hairline stays a hairline
      }
    }
  });

  it("in dark, the track is each stop's dark accent, and none of them is near white", () => {
    const dark = track("dark");
    for (let p = 0; p < STOPS; p++) {
      expect(dark).toContain(palette(p, "dark").accent);
      expect(luminance(palette(p, "dark").accent), `stop ${p}`).toBeLessThan(0.5); // white is 1
    }
    expect(track("light")).toContain(palette(1, "light").accent);
    expect(css).toMatch(/input\.hue::-webkit-slider-runnable-track \{[^}]*background: var\(--track/);
    expect(css).toMatch(/input\.hue::-moz-range-track \{[^}]*background: var\(--track/);
  });

  it("an old named colour moves to the nearest stop; the default is the old default's", () => {
    expect(stopFor("saffron-hour")).toBe(Number(DEFAULT_THEME));
    expect(DEFAULT_SETTINGS.theme).toBe(DEFAULT_THEME);
    expect(stopOf(stopFor("sea-glass"))).toEqual({ band: "vivid", hue: 180 });
    expect(stopOf(stopFor("midnight-ink"))).toEqual({ band: "vivid", hue: 260 });
    expect(stopOf(stopFor("terracotta-sun")).hue).toBe(40);
    expect(stopFor("17")).toBe(17);
    expect(stopFor("999")).toBe(STOPS - 1);
    expect(stopFor(undefined)).toBe(Number(DEFAULT_THEME));
    expect(stopFor("nope")).toBe(Number(DEFAULT_THEME));
  });

  it("the palette reaches the balloons, fills, hairlines, tips and buttons, light and dark", () => {
    for (const v of ["accent", "on-accent", "accent-soft", "soft", "fill", "line"]) {
      expect(css).toContain(`--${v}: var(--l-${v},`);
      expect(css.split(`--${v}: var(--d-${v},`).length - 1).toBe(2); // the system's dark, and Dark chosen
    }
    expect(css).not.toContain("data-theme");
    expect(css).toMatch(/\.tip \{[^}]*background: var\(--soft\)/);
    expect(css).toMatch(/\.btn \{[^}]*background: var\(--soft\)/);
    expect(css).toMatch(/\.me \{[^}]*background: var\(--soft\)/);
  });

  it("text size: Large is the first design's; Normal and Small about 1 pt and 2 pt less", () => {
    expect(css).toContain(':root[data-size="normal"] { --step: -1.33px; }');
    expect(css).toContain(':root[data-size="small"] { --step: -2.67px; }');
    expect(css).toContain("--base: calc(18px + var(--step))");
  });
});
