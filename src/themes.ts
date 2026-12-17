// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
//
// The look (SPEC §7.4): one colour from the slider (hue.ts), an appearance and a text size. The colour's palette, for
// light and for dark, goes on the page as CSS variables (style.css picks the one the appearance shows).

import { STOPS, nearestStop, palette, stopOf } from "./hue";
import { saveLook } from "./store";

/** The page's background for the browser's bars: one for every colour. */
export const BACKGROUND = { light: "#FFFFFF", dark: "#1C1C1E" };

// The named colours before the slider, by their old ids: a saved one moves to the slider's nearest stop.
const OLD: Record<string, string> = {
  "saffron-hour": "#E8A33D",
  "sea-glass": "#2A9D8F",
  "lavender-haze": "#7C68D9",
  "terracotta-sun": "#C95F33",
  "fern-hollow": "#4F8A3E",
  "midnight-ink": "#3563C9",
};

/** The slider's position for the default look: the saffron of the first design. */
export const DEFAULT_STOP = nearestStop(OLD["saffron-hour"]);

/** A saved colour as a slider position: a number kept as text, an old named colour, else the default. */
export function stopFor(theme: string | undefined): number {
  if (theme && /^\d+$/.test(theme)) return Math.min(STOPS - 1, Number(theme));
  return theme && OLD[theme] ? nearestStop(OLD[theme]) : DEFAULT_STOP;
}

export type Appearance = "auto" | "light" | "dark";
export const APPEARANCES: { id: Appearance; name: string }[] = [
  { id: "auto", name: "Auto" },
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" },
];

/** Text size (SPEC §7.4): Large is the first design's; each step down is about 1 pt smaller. */
export type TextSize = "small" | "normal" | "large";
export const SIZES: { id: TextSize; name: string }[] = [
  { id: "small", name: "Small" },
  { id: "normal", name: "Normal" },
  { id: "large", name: "Large" },
];

// One web app manifest per appearance (src/manifests), each the same but for background_color and theme_color:
// Firefox on Android colours the installed app's bars only from the manifest's theme_color (it has no
// <meta name="theme-color">). Firefox reads the manifest at each page load (DOMContentLoaded) and keeps it for the
// installed app, so a change shows from the next launch. The files get a content hash in their names (assets/),
// so no cache can serve an old one; id, start_url and scope are the same in all, so the installed app stays one app.
const MANIFESTS = import.meta.glob<string>("./manifests/*.webmanifest", { query: "?url", import: "default", eager: true });

/** The manifest for an appearance; "auto" follows the system's dark or light. */
export function manifestUrl(mode: Appearance | undefined, systemDark: boolean): string {
  const dark = mode === "dark" || (mode !== "light" && systemDark);
  return MANIFESTS[`./manifests/${dark ? "dark" : "light"}.webmanifest`];
}

const DARK_QUERY = "(prefers-color-scheme: dark)";
let current: Appearance | undefined = "auto";
let watching = false;

function setManifest(): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  const href = manifestUrl(current, matchMedia(DARK_QUERY).matches);
  if (link && href && link.getAttribute("href") !== href) link.setAttribute("href", href);
}

const VARS = { accent: "accent", onAccent: "on-accent", accentSoft: "accent-soft", soft: "soft", float: "float", fill: "fill", line: "line" } as const;

/** Apply a colour, an appearance and a text size: the palette as CSS variables (CSSOM, which the CSP allows), the
 * browser's own bar colour and the manifest. */
export function applyTheme(theme: string | undefined, mode: Appearance | undefined = "auto", size: TextSize | undefined = "large"): void {
  const stop = stopFor(theme);
  const root = document.documentElement;
  const vars: Record<string, string> = {};
  for (const m of ["light", "dark"] as const) {
    const p = palette(stop, m);
    for (const [k, v] of Object.entries(VARS)) vars[`--${m[0]}-${v}`] = p[k as keyof typeof VARS];
  }
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
  const band = stopOf(stop).band;
  root.dataset.band = band;
  if (mode === "light" || mode === "dark") root.dataset.mode = mode;
  else delete root.dataset.mode;
  if (size === "small" || size === "normal") root.dataset.size = size;
  else delete root.dataset.size;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const dark = mode === "dark" || (mode !== "light" && meta.media.includes("dark"));
    meta.content = dark ? BACKGROUND.dark : BACKGROUND.light;
  }
  current = mode;
  saveLook({ theme: String(stop), band, appearance: mode, size, vars });
  setManifest();
  if (!watching) {
    watching = true; // on Auto, the manifest follows the system while the app is open
    matchMedia(DARK_QUERY).addEventListener("change", setManifest);
  }
}
