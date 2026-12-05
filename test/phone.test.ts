// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// The header at phone width in a real browser (Chromium, through Playwright), with the app's own CSS and code from
// Vite: what jsdom can't tell, as it applies no stylesheet. Skipped where no Chromium is installed (`npx
// playwright-core install chromium-headless-shell`).
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright");
const installed = existsSync(cache) && readdirSync(cache).some((d) => d.startsWith("chromium"));

// The header as main.ts makes it: the mark, then the status, the stats panel and three buttons.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><script type="module">
import "/src/style.css";
import { statsPanel } from "/src/stats.ts";
import { stats } from "/src/client.ts";
import { homeName } from "/src/dom.ts";
const p = statsPanel();
const btn = () => Object.assign(document.createElement("button"), { className: "icon-btn", type: "button" });
const status = document.createElement("div");
status.className = "status";
status.innerHTML = '<span><span class="dot on"></span><b> · online</b></span><span class="lock">End-to-end encrypted</span>';
status.querySelector("b").prepend(homeName("The Lighthouse Cottage"));
const right = document.createElement("div");
right.className = "right";
right.append(status, p.el, btn(), btn(), btn());
const header = document.createElement("header");
header.className = "top";
header.innerHTML = '<div class="mark">sha</div>';
header.append(right);
document.body.append(header);
window.show = (m) => p.show(stats(m));
window.show({ t: "stats", cpu: { load: 23, temp: 54 }, mem: { used: 31.4, total: 125.7 }, gpu: { load: 91, temp: 78, mem: 14.1, mem_total: 15.9 } });
window.ready = true;
</script></body></html>`;

// Settings → Model's rows as settings.ts makes them: a download running, one to download, one that won't fit.
const MODELS = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><script type="module">
import "/src/style.css";
import { modelsView } from "/src/models.ts";
const v = modelsView(async () => true, true);
const sheet = document.createElement("div");
sheet.className = "sheet-in";
const section = document.createElement("section");
section.append(v.el);
sheet.append(section);
document.body.append(sheet);
v.show({ current: "a", choices: [
  { id: "a", name: "Qwen3.6-35B-A3B-UD-Q4_K_XL", note: "Mixture of experts, 3B active per token. Fits from 12 GB VRAM + 16 GB RAM up.", ready: true, size: 23259739840, fits: true },
  { id: "b", name: "Qwen3.8-27B-UD-IQ3_S", note: "Dense, all 27B used per token. Most capable. Needs 16 GB VRAM.", ready: false, size: 12968490592, fits: true },
  { id: "c", name: "Qwen3.6-35B-A3B-UD-IQ3_XXS", note: "Smaller quant of the same model.", ready: false, size: 14110439104, fits: true },
  { id: "d", name: "Too-Big-Model-UD-Q8", note: "Needs 48 GB VRAM.", ready: false, size: 50e9, fits: false },
], download: { model: "b", done: 3.1e9, total: 12968490592, state: "downloading" } });
window.ready = true;
</script></body></html>`;

describe.skipIf(!installed)("Settings → Model on a phone, real CSS (SPEC §3.2)", () => {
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

  for (const width of [390, 360]) {
    it(`keeps each row's control on screen and on one line at ${width}px`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
      await page.route(`${base}/models.html`, (r) => r.fulfill({ contentType: "text/html", body: MODELS }));
      await page.goto(`${base}/models.html`);
      await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      for (const el of await page.locator(".model-row .btn, .model-row progress, .model-row input").all()) {
        const b = (await el.boundingBox())!;
        expect(b.x + b.width).toBeLessThanOrEqual(width);
      }
      const download = page.locator(".model-row .btn", { hasText: "Download" });
      expect(await download.innerText()).toBe("Download · 14 GB");
      expect((await download.boundingBox())!.height).toBeLessThan(40); // one line
      expect(await page.locator(".model-progress small").innerText()).toBe("3.1 of 13 GB");
      await page.close();
    });
  }
});

describe.skipIf(!installed)("header on a phone, real CSS (SPEC §7.4 Live diagnostics)", () => {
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

  async function phone(width: number): Promise<Page> {
    const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
    await page.route(`${base}/phone.html`, (r) => r.fulfill({ contentType: "text/html", body: PAGE }));
    await page.goto(`${base}/phone.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    return page;
  }

  for (const width of [390, 360]) {
    it(`shows the bars, without temperatures, inside the header at ${width}px`, async () => {
      const page = await phone(width);
      const panel = page.locator(".stats");
      await expect.poll(() => panel.isVisible()).toBe(true);
      expect(await page.locator(".stats .bar").count()).toBe(3);
      for (const bar of await page.locator(".stats .bar").all()) expect(await bar.isVisible()).toBe(true);
      for (const temp of await page.locator(".stats .temp").all()) expect(await temp.isVisible()).toBe(false);
      const box = (await panel.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(38); // the tap target
      // nothing runs off the screen
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const buttons = await page.locator(".icon-btn").last().boundingBox();
      expect(buttons!.x + buttons!.width).toBeLessThanOrEqual(width);
      await page.close();
    });
  }

  for (const width of [390, 360]) {
    it(`cuts the computer's name at 12 characters at ${width}px; a long press slides it along`, async () => {
      const page = await phone(width);
      const home = page.locator(".status .home");
      expect(await home.textContent()).toBe("The Lighthouse Cottage"); // all of it in the page
      const { box, ch } = await home.evaluate((el) => {
        const probe = Object.assign(document.createElement("span"), { textContent: "0".repeat(12) });
        el.parentElement!.append(probe);
        const ch = probe.getBoundingClientRect().width;
        probe.remove();
        return { box: el.getBoundingClientRect().width, ch };
      });
      expect(box).toBeLessThanOrEqual(ch + 0.5);
      expect(await home.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      const buttons = await page.locator(".icon-btn").last().boundingBox();
      expect(buttons!.x + buttons!.width).toBeLessThanOrEqual(width);
      const b = (await home.boundingBox())!;
      await page.touchscreen.tap(b.x + 5, b.y + 5); // a tap does nothing
      expect(await home.evaluate((el) => el.classList.contains("reveal"))).toBe(false);
      const cdp = await page.context().newCDPSession(page);
      const point = [{ x: b.x + 5, y: b.y + 5 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point });
      await page.waitForTimeout(600);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      expect(await home.evaluate((el) => el.classList.contains("reveal"))).toBe(true);
      expect(await home.evaluate((el) => getComputedStyle(el.firstElementChild!).animationName)).toBe("reveal");
      await page.close();
    });
  }

  it("a tap opens one tip with every line, and it follows new numbers", async () => {
    const page = await phone(390);
    await page.locator(".stats").tap();
    const popup = page.locator('[role="tooltip"]');
    await expect.poll(() => popup.isVisible()).toBe(true);
    expect(await popup.innerText()).toBe("CPU 23% · 54°C\nRAM 31.4 of 126 GB\nGPU 91% · 78°C · VRAM 14.1 of 15.9 GB");
    await page.evaluate(() => (window as unknown as { show: (m: unknown) => void }).show({ t: "stats", cpu: { load: 80, temp: 71 } }));
    expect(await popup.innerText()).toBe("CPU 80% · 71°C");
    expect(await popup.isVisible()).toBe(true);
    await page.close();
  });
});
