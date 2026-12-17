// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// The colour slider (SPEC §7.4): one position makes the whole palette. Position 0 is grey; then the hues as pastels;
// then the hues again, saturated. Each palette is computed in OKLCH (even lightness across hues), brought into
// sRGB by less chroma, and its text colours picked for WCAG AA contrast.

export const HUES = 36; // one stop each 10°
export const STOPS = 1 + 2 * HUES; // grey, pastels, saturated
const FIRST_HUE = 20; // the first stop: a red

export type Band = "grey" | "pastel" | "vivid";
/** What a slider position is: its band and its hue in degrees. */
export function stopOf(pos: number): { band: Band; hue: number } {
  const p = Math.max(0, Math.min(STOPS - 1, Math.round(pos)));
  if (p === 0) return { band: "grey", hue: 0 };
  const k = (p - 1) % HUES;
  return { band: p <= HUES ? "pastel" : "vivid", hue: (FIRST_HUE + 10 * k) % 360 };
}

// ---- OKLCH to sRGB (Björn Ottosson's OKLab)
type RGB = [number, number, number]; // 0..1, gamma-encoded

function oklabToLinear(L: number, a: number, b: number): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}
const encode = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const decode = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);

/** OKLCH to sRGB, with less chroma until it fits the gamut. */
export function oklch(L: number, C: number, H: number): string {
  const rad = (H * Math.PI) / 180;
  const fits = (c: number) => oklabToLinear(L, c * Math.cos(rad), c * Math.sin(rad)).every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  let c = C;
  if (!fits(c)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    c = lo;
  }
  const lin = oklabToLinear(L, c * Math.cos(rad), c * Math.sin(rad));
  return `#${lin.map((v) => Math.round(255 * encode(Math.max(0, Math.min(1, v)))).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function rgbOf(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map(decode);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two colours. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** The hue of a colour in OKLCH, in degrees (for moving an old named colour onto the slider). */
export function hueOf(hex: string): number {
  const [r, g, b] = rgbOf(hex).map(decode);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
}

/** The palette of one position and appearance: the accent and what it's on, and the tinted neutrals (the person's
 * balloon, fills, hairlines, tips and buttons). The page's background stays white or dark grey. */
export interface Palette {
  accent: string;
  onAccent: string;
  accentSoft: string;
  soft: string;
  float: string;
  fill: string;
  line: string;
}

// [lightness, chroma] for each part, by band, light then dark. The tint of the neutrals is faint; the accent of the
// pastel band is light and soft, of the vivid band strong.
const SPEC: Record<"light" | "dark", Record<Band, Record<keyof Omit<Palette, "onAccent">, [number, number]>>> = {
  light: {
    grey: { accent: [0.62, 0], accentSoft: [0.93, 0], soft: [0.97, 0], float: [0.97, 0], fill: [0.945, 0], line: [0.915, 0] },
    pastel: { accent: [0.85, 0.08], accentSoft: [0.94, 0.035], soft: [0.965, 0.014], float: [0.965, 0.014], fill: [0.94, 0.018], line: [0.905, 0.02] },
    vivid: { accent: [0.72, 0.16], accentSoft: [0.92, 0.05], soft: [0.962, 0.018], float: [0.962, 0.018], fill: [0.935, 0.026], line: [0.89, 0.035] },
  },
  dark: {
    grey: { accent: [0.66, 0], accentSoft: [0.32, 0], soft: [0.3, 0], float: [0.3, 0], fill: [0.31, 0], line: [0.37, 0] },
    pastel: { accent: [0.72, 0.075], accentSoft: [0.32, 0.03], soft: [0.3, 0.014], float: [0.3, 0.005], fill: [0.31, 0.016], line: [0.37, 0.02] },
    vivid: { accent: [0.72, 0.15], accentSoft: [0.33, 0.05], soft: [0.31, 0.024], float: [0.31, 0.008], fill: [0.32, 0.028], line: [0.38, 0.035] },
  },
};

/** The palette of a slider position, for light or dark. */
export function palette(pos: number, mode: "light" | "dark"): Palette {
  const { band, hue } = stopOf(pos);
  const s = SPEC[mode][band];
  const c = (k: keyof typeof s) => oklch(s[k][0], s[k][1], hue);
  const accent = c("accent");
  // The text on the accent: near-black or white, whichever reads better.
  const onAccent = contrast(accent, "#111111") >= contrast(accent, "#FFFFFF") ? "#111111" : "#FFFFFF";
  return { accent, onAccent, accentSoft: c("accentSoft"), soft: c("soft"), float: c("float"), fill: c("fill"), line: c("line") };
}

/** The slider's track: each stop's accent as it shows in that appearance, left to right. */
export function track(mode: "light" | "dark"): string {
  const stops = Array.from({ length: STOPS }, (_, p) => palette(p, mode).accent);
  return `linear-gradient(to right, ${stops.map((c, p) => `${c} ${((100 * p) / (STOPS - 1)).toFixed(2)}%`).join(", ")})`;
}

/** The slider position nearest to a colour: the vivid stop of its hue. */
export function nearestStop(hex: string): number {
  const h = hueOf(hex);
  const k = Math.round((((h - FIRST_HUE) % 360) + 360) % 360 / 10) % HUES;
  return 1 + HUES + k;
}
