// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
//
// Colour themes (SPEC §7.4). Each is one choice for the person; the full palette for it is fixed in style.css.

import { saveLook } from "./store";

export interface Theme {
  id: string;
  name: string;
  swatch: string;
  light: string; // background, for the browser's theme-color: one set of neutrals for every colour (direction F)
  dark: string;
}

export const THEMES: Theme[] = [
  { id: "saffron-hour", name: "Blaze Rod", swatch: "#E8A33D", light: "#FFFFFF", dark: "#1C1C1E" },
  { id: "sea-glass", name: "Prismarine", swatch: "#2A9D8F", light: "#FFFFFF", dark: "#1C1C1E" },
  { id: "lavender-haze", name: "Amethyst", swatch: "#7C68D9", light: "#FFFFFF", dark: "#1C1C1E" },
  { id: "terracotta-sun", name: "Red Sandstone", swatch: "#C95F33", light: "#FFFFFF", dark: "#1C1C1E" },
  { id: "fern-hollow", name: "Moss", swatch: "#4F8A3E", light: "#FFFFFF", dark: "#1C1C1E" },
  { id: "midnight-ink", name: "Lapis", swatch: "#3563C9", light: "#FFFFFF", dark: "#1C1C1E" },
];

export const DEFAULT_THEME = THEMES[0].id;

export function themeById(id: string | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export type Appearance = "auto" | "light" | "dark";
export const APPEARANCES: { id: Appearance; name: string }[] = [
  { id: "auto", name: "Auto" },
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" },
];

// One web app manifest per colour and appearance (src/manifests), each the same but for background_color and
// theme_color: Firefox on Android colours the installed app's bars only from the manifest's theme_color (it has no
// <meta name="theme-color">). Firefox reads the manifest at each page load (DOMContentLoaded) and keeps it for the
// installed app, so a change shows from the next launch. The files get a content hash in their names (assets/),
// so no cache can serve an old one; id, start_url and scope are the same in all, so the installed app stays one app.
const MANIFESTS = import.meta.glob<string>("./manifests/*.webmanifest", { query: "?url", import: "default", eager: true });

/** The manifest for a colour and an appearance; "auto" follows the system's dark or light. */
export function manifestUrl(id: string | undefined, mode: Appearance | undefined, systemDark: boolean): string {
  const dark = mode === "dark" || (mode !== "light" && systemDark);
  return MANIFESTS[`./manifests/${themeById(id).id}-${dark ? "dark" : "light"}.webmanifest`];
}

const DARK_QUERY = "(prefers-color-scheme: dark)";
let current: { id: string | undefined; mode: Appearance | undefined } = { id: undefined, mode: "auto" };
let watching = false;

function setManifest(): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  const href = manifestUrl(current.id, current.mode, matchMedia(DARK_QUERY).matches);
  if (link && href && link.getAttribute("href") !== href) link.setAttribute("href", href);
}

/** Apply a colour and an appearance: the CSS palette by attributes, the browser's own bar colour and the manifest. */
export function applyTheme(id: string | undefined, mode: Appearance | undefined = "auto"): void {
  const theme = themeById(id);
  const root = document.documentElement;
  if (theme.id === DEFAULT_THEME) delete root.dataset.theme;
  else root.dataset.theme = theme.id;
  if (mode === "light" || mode === "dark") root.dataset.mode = mode;
  else delete root.dataset.mode;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const dark = mode === "dark" || (mode !== "light" && meta.media.includes("dark"));
    meta.content = dark ? theme.dark : theme.light;
  }
  current = { id: theme.id, mode };
  saveLook({ theme: theme.id, appearance: mode });
  setManifest();
  if (!watching) {
    watching = true; // on Auto, the manifest follows the system while the app is open
    matchMedia(DARK_QUERY).addEventListener("change", setManifest);
  }
}
