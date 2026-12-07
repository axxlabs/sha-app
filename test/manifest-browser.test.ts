// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// The manifest link in a real browser (Chromium, through Playwright), with the app's own index.html and main.ts
// from Vite: it must name the right manifest by DOMContentLoaded, when Firefox on Android reads it. Skipped where
// no Chromium is installed (`npx playwright-core install chromium-headless-shell`).
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright");
const installed = existsSync(cache) && readdirSync(cache).some((d) => d.startsWith("chromium"));

describe.skipIf(!installed)("the manifest link at DOMContentLoaded, real browser (SPEC §7.4)", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let base: string;

  beforeAll(async () => {
    server = await createServer({ root, logLevel: "silent", server: { port: 0, strictPort: false, hmr: false, ws: false } });
    await server.listen();
    base = server.resolvedUrls!.local[0]!.replace(/\/$/, "");
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  // The href the link has when DOMContentLoaded fires, for a stored look and the system's scheme.
  const atLoad = async (look: object | null, scheme: "light" | "dark") => {
    const page = await browser.newPage({ colorScheme: scheme });
    await page.addInitScript((l) => {
      if (l) localStorage.setItem("sha-look", JSON.stringify(l));
      document.addEventListener("DOMContentLoaded", () => {
        (window as unknown as { atLoad?: string }).atLoad = document.querySelector('link[rel="manifest"]')?.getAttribute("href") ?? "";
      });
    }, look);
    await page.goto(`${base}/`);
    await page.waitForFunction(() => (window as unknown as { atLoad?: string }).atLoad !== undefined);
    const href = await page.evaluate(() => (window as unknown as { atLoad: string }).atLoad);
    await page.close();
    return href;
  };

  it("names the stored choice: Dark on a light system, Light on a dark one", async () => {
    expect(await atLoad({ theme: "sea-glass", appearance: "dark" }, "light")).toContain("sea-glass-dark");
    expect(await atLoad({ theme: "sea-glass", appearance: "light" }, "dark")).toContain("sea-glass-light");
  }, 30_000);

  it("on Auto, or with nothing stored, follows the system", async () => {
    expect(await atLoad({ theme: "midnight-ink", appearance: "auto" }, "dark")).toContain("midnight-ink-dark");
    expect(await atLoad(null, "dark")).toContain("saffron-hour-dark");
    expect(await atLoad(null, "light")).toContain("saffron-hour-light");
  }, 30_000);
});
