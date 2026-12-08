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

// The header as main.ts makes it: the wordmark, the page's title, the state of the computer and the menu.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="app"></div><script type="module">
import "/src/style.css";
import { stats } from "/src/client.ts";
import { statusTip } from "/src/tips.ts";
import { homeName, menu, tip } from "/src/dom.ts";
const app = document.getElementById("app");
const m = menu(["Filter", "Security", "Prompt", "Settings"]);
const status = document.createElement("div");
status.className = "status";
status.innerHTML = '<span class="dot on"></span>';
status.append(homeName("The Lighthouse Cottage"));
const right = document.createElement("div");
right.className = "right";
right.append(status, m.button);
const title = Object.assign(document.createElement("button"), { className: "page-title", hidden: true });
title.innerHTML = '<span class="elsewhere"></span><span class="t">Reply to Marta about Friday</span>';
const header = document.createElement("header");
header.className = "top";
header.innerHTML = '<div class="mark"><span class="mark-dot"></span><span class="word">sha</span></div>';
header.append(title, right, m.list);
app.append(header);
window.show = (msg) => tip(status, statusTip("The Lighthouse Cottage · online", stats(msg)));
window.show({ t: "stats", cpu: { load: 23, temp: 54 }, mem: { used: 31.4, total: 125.7 }, gpu: { load: 91, temp: 78, mem: 14.1, mem_total: 15.9 } });
window.topic = (on) => { app.classList.toggle("in-topic", on); title.hidden = !on; };
window.ready = true;
</script></body></html>`;

// Settings → Model's rows as settings.ts makes them: a download running, one to download, one that won't fit, and
// the context choice with a change waiting.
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
  { id: "a", name: "Qwen3.5-4B-Q4_K_M", note: "Good all-round model that fits almost any computer. sha is built around it. Fast on strong hardware.", ready: true, size: 3413361504, fits: true },
  { id: "b", name: "Qwen3.8-27B-UD-IQ3_S", note: "Dense, all 27B used per token. Most capable. Needs 16 GB VRAM.", ready: false, size: 12968490592, fits: true },
  { id: "c", name: "Ternary-Bonsai-2.5-27B-PTQ1_0", note: "Best for very long tasks and coding; most people won't need it. Needs 12 GB of video memory and is a bit slow there; fast with 16 GB.", ready: false, size: 6924980704, fits: true },
  { id: "d", name: "Too-Big-Model-UD-Q8", note: "Needs 48 GB VRAM.", ready: false, size: 50e9, fits: true, fit: "wont_fit" },
], download: { model: "b", done: 3.1e9, total: 12968490592, state: "downloading" },
  context: { value: "64k", tokens: 65536, want: "128k" } });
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
      const download = page.locator(".model-row", { hasText: "PTQ1_0" }).locator(".btn");
      expect(await download.innerText()).toBe("Download · 6.9 GB");
      expect((await download.boundingBox())!.height).toBeLessThan(40); // one line
      expect(await page.locator(".model-progress small").innerText()).toBe("3.1 of 13 GB");
      expect(await page.locator(".model-row", { hasText: "Too-Big" }).locator(".btn").innerText()).toBe("Download · 50 GB");
      // Context: two choices side by side, each a full tap target on screen, the fine print on one line.
      const choices = await page.locator(".model-context [role=radio]").all();
      expect(choices.length).toBe(2);
      const [a, b] = await Promise.all(choices.map(async (c) => (await c.boundingBox())!));
      for (const r of [a, b]) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width).toBeLessThanOrEqual(width);
        expect(r.height).toBeGreaterThanOrEqual(44);
      }
      expect(a.y).toBe(b.y);
      const fine = page.locator(".model-context > small");
      expect(await fine.innerText()).toBe("65,536 tokens · Changes when sha is idle.");
      const f = (await fine.boundingBox())!;
      expect(f.x + f.width).toBeLessThanOrEqual(width);
      expect(f.height).toBeLessThan(24); // one line
      await page.close();
    });
  }
});

// Settings as settings.ts makes it, with two accounts (one with a long address) and two devices.
const SETTINGS = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><script type="module">
import "/src/style.css";
import { openSettings } from "/src/settings.ts";
const store = { put: async () => {}, get: async () => undefined };
const client = { computer: true, settings: { appearance: "light" }, identity: { name: "Ana", home: "Home", fp: "" }, send: async () => true };
const ui = openSettings(store, client, () => {});
ui.showDevices([{ id: "1", name: "Pixel 9", last_seen: 1796000000, this: true }, { id: "2", name: "Laptop Firefox", last_seen: 1795000000, this: false }]);
ui.showConnections(["ana.souza@example.com", "household.shared.account.for.the.whole.family@example.com"], { "ana.souza@example.com": ["gmail", "calendar"] });
window.ui = ui;
window.ready = true;
</script></body></html>`;

describe.skipIf(!installed)("Settings → Connections on a phone, real CSS (SPEC §7.4)", () => {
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

  const right = async (page: Page, selector: string, width: number) => {
    for (const el of await page.locator(selector).all()) {
      const b = (await el.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
    }
  };

  for (const width of [390, 360]) {
    it(`keeps Disconnect on screen beside a long address, Add a pill like the others, and the sheet inside at ${width}px`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
      await page.route(`${base}/settings.html`, (r) => r.fulfill({ contentType: "text/html", body: SETTINGS }));
      await page.goto(`${base}/settings.html`);
      await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
      const rows = page.locator(".row.account");
      expect(await rows.count()).toBe(3);
      expect(await rows.nth(0).innerText()).toBe("ana.souza@example.com\nGmail · Calendar\nDisconnect");
      expect(await rows.nth(2).innerText()).toBe("Google account\nGmail, Calendar, Drive\nAdd");
      const long = rows.nth(1).locator(".address");
      expect(await long.evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis")).toBe(true);
      await right(page, ".row.account .btn", width);
      const size = async (text: string, scope = page.locator(".sheet-in")) => (await scope.locator(".btn", { hasText: new RegExp(`^${text}$`) }).first().boundingBox())!;
      const [add, disconnect, revoke] = [await size("Add"), await size("Disconnect"), await size("Revoke")];
      for (const other of [disconnect, revoke]) expect(Math.abs(add.height - other.height)).toBeLessThanOrEqual(1);
      expect(add.height).toBeLessThan(40); // one line
      const filled = await page.locator(".row.account .btn", { hasText: "Add" }).evaluate((el) => getComputedStyle(el).backgroundColor === getComputedStyle(el).borderColor);
      expect(filled).toBe(false); // an outline pill, not the accent fill
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      await page.locator(".row.account .btn", { hasText: "Add" }).click();
      const sheet = page.locator('dialog[aria-label="Add Google account"]');
      await expect.poll(() => sheet.isVisible()).toBe(true);
      expect(await sheet.locator(".chips button").allInnerTexts()).toEqual(["Gmail", "Calendar", "Drive"]);
      expect(await sheet.locator(".steps li > p:first-child").allInnerTexts()).toEqual(["Sign in, tick what sha may use.", "Last page won't load. Paste its address:"]);
      await page.evaluate(() => (window as unknown as { ui: { onConnect(r: object): void } }).ui.onConnect({ error: "state" }));
      const wrong = sheet.locator(".steps li").nth(1).locator('[role="status"]');
      expect(await wrong.isVisible()).toBe(true); // under the step it concerns
      const [cancel, finish] = [await size("Cancel", sheet), await size("Finish", sheet)];
      expect(Math.abs(cancel.y - finish.y)).toBeLessThanOrEqual(1); // together on one line
      expect(cancel.x).toBeLessThan(finish.x);
      const sheetBox = (await sheet.boundingBox())!;
      expect(finish.x + finish.width).toBeGreaterThan(sheetBox.x + sheetBox.width - 40); // on the right
      await right(page, 'dialog[aria-label="Add Google account"] :is(button, a, input, p, li)', width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.locator('dialog[aria-label="Add Google account"] .btn', { hasText: "Cancel" }).click();
      expect(await sheet.count()).toBe(0);
      expect(await page.locator('dialog[aria-label="Settings"]').isVisible()).toBe(true);
      await page.close();
    });

    it(`in dark, the colour slider's track is dark: the stops as the accent shows in dark, at ${width}px`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true, colorScheme: "dark" });
      await page.route(`${base}/settings.html`, (r) => r.fulfill({ contentType: "text/html", body: SETTINGS.replace('appearance: "light"', 'appearance: "auto"') }));
      await page.goto(`${base}/settings.html`);
      await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
      const slider = page.locator("input.hue");
      expect(await slider.getAttribute("data-mode")).toBe("dark");
      // the rendered track, sampled along its middle: no pixel near white
      await slider.scrollIntoViewIfNeeded();
      const shot = await slider.screenshot();
      const brightest = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
        const g = c.getContext("2d")!;
        g.drawImage(img, 0, 0);
        const y = Math.floor(img.height / 2);
        let max = 0;
        // past the thumb at the left: the track's own colours
        for (let x = Math.floor(img.width * 0.15); x < img.width - 8; x++) {
          const [r, gg, bb] = g.getImageData(x, y, 1, 1).data;
          max = Math.max(max, (r + gg + bb) / 3);
        }
        return max;
      }, shot.toString("base64"));
      expect(brightest).toBeLessThan(215); // white is 255
      await page.close();
    });

    it(`the buttons in rows: one size, on one line, on the right; text size above one colour slider, at ${width}px`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
      await page.route(`${base}/settings.html`, (r) => r.fulfill({ contentType: "text/html", body: SETTINGS }));
      await page.goto(`${base}/settings.html`);
      await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
      const sheet = page.locator('dialog[aria-label="Settings"]');
      expect(await sheet.locator("h4").allInnerTexts()).toEqual(["Appearance", "Text size", "Colour", "This device", "Your history", "Connections", "Model", "Clear", "Your devices", "Your computer"]);
      const boxes = await Promise.all((await sheet.locator(".row > .btn").all()).map(async (b) => (await b.boundingBox())!));
      expect(boxes.length).toBeGreaterThanOrEqual(5);
      const sheetBox = (await sheet.boundingBox())!;
      for (const b of boxes) {
        expect(b.height).toBeLessThan(40); // one line: nothing breaks over two or three
        expect(Math.abs(b.height - boxes[0].height)).toBeLessThanOrEqual(1);
        expect(b.width).toBeGreaterThanOrEqual(112);
        expect(b.x + b.width).toBeGreaterThan(sheetBox.x + sheetBox.width - 32); // on the right
      }
      const colours = await sheet.locator(".row > .btn").evaluateAll((bs) => [...new Set(bs.map((b) => getComputedStyle(b).color))]);
      const ink = await page.evaluate(() => getComputedStyle(document.body).color);
      expect(colours).toEqual([ink]); // Disconnect, Clear, Revoke, Unpair: the normal text colour, no red
      expect(await sheet.locator('[role="radiogroup"][aria-label="Text size"] button').allInnerTexts()).toEqual(["Small", "Normal", "Large"]);
      expect(await sheet.locator('[aria-label="Text size"] [aria-checked="true"]').innerText()).toBe("Large");
      const slider = sheet.locator('input.hue[type="range"]');
      expect(await slider.getAttribute("max")).toBe("72");
      expect(await slider.getAttribute("data-mode")).toBe("light");
      const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
      await slider.fill("0");
      expect(await accent()).toMatch(/^#(\w\w)\1\1$/); // grey
      await slider.fill("60");
      expect(await accent()).not.toMatch(/^#(\w\w)\1\1$/);
      const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
      const large = await size();
      await sheet.locator('[aria-label="Text size"] button', { hasText: "Small" }).click();
      expect(large - (await size())).toBeCloseTo(2.67, 1); // about 2 pt less
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.close();
    });
  }
});

describe.skipIf(!installed)("header on a phone, real CSS (SPEC §7.4.48)", () => {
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
    it(`has the menu button at the top right, and its menu holds Filter, Security, Prompt and Settings, at ${width}px`, async () => {
      const page = await phone(width);
      for (const topic of [false, true]) {
        await page.evaluate((on) => (window as unknown as { topic(on: boolean): void }).topic(on), topic);
        const b = (await page.locator(".menu-btn").boundingBox())!;
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.x + b.width).toBeLessThanOrEqual(width);
        expect(b.x + b.width).toBeGreaterThan(width - 24);
        expect(b.y).toBeLessThan(40);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
      // In a topic: the dot of the wordmark, the title in the middle, the menu; no name of the computer.
      expect(await page.locator(".status").isVisible()).toBe(false);
      expect(await page.locator(".mark .word").isVisible()).toBe(false);
      const t = (await page.locator(".page-title").boundingBox())!;
      expect(Math.abs(t.x + t.width / 2 - width / 2)).toBeLessThanOrEqual(1);
      expect(t.height).toBeGreaterThanOrEqual(44);
      await page.locator(".menu-btn").tap();
      const items = page.locator('.menu [role="menuitem"]');
      expect(await items.allInnerTexts()).toEqual(["Filter", "Security", "Prompt", "Settings"]);
      for (const item of await items.all()) expect((await item.boundingBox())!.height).toBe(44);
      const list = (await page.locator(".menu").boundingBox())!;
      expect(list.width).toBe(184);
      expect(list.x + list.width).toBeLessThanOrEqual(width);
      await page.touchscreen.tap(width / 2, 600); // elsewhere: it closes
      expect(await page.locator(".menu").isVisible()).toBe(false);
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
      expect(box).toBeLessThanOrEqual(ch + 12 * 0.01 * 15 + 0.5); // 12ch; the probe is set 0.01em tighter
      expect(await home.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      const buttons = await page.locator(".menu-btn").boundingBox();
      expect(buttons!.x + buttons!.width).toBeLessThanOrEqual(width);
      const b = (await home.boundingBox())!;
      await page.touchscreen.tap(b.x + 5, b.y + 5); // a tap does not slide it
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

  it("a tap on the state of the computer opens one tip with the load, and it follows new numbers (SPEC §7.4.43)", async () => {
    const page = await phone(390);
    await page.locator(".status .dot").tap();
    const popup = page.locator('[role="tooltip"]');
    await expect.poll(() => popup.isVisible()).toBe(true);
    const text = async () => (await popup.innerText()).replace(/\s+/g, " ");
    expect(await text()).toBe("The Lighthouse Cottage · online End-to-end encrypted LOAD CPU 23% 54°C GPU 91% 78°C MEMORY VRAM 14.1 of 15.9 GB RAM 31.4 of 126 GB");
    expect(await popup.locator(".tip-meter").count()).toBe(4); // a meter each: CPU, GPU, VRAM, RAM
    expect(await popup.locator(".tip-meter i.lv-hot").count()).toBe(2); // the GPU at 91%, VRAM at 89%
    await page.evaluate(() => (window as unknown as { show: (m: unknown) => void }).show({ t: "stats", cpu: { load: 80, temp: 71 } }));
    expect(await text()).toBe("The Lighthouse Cottage · online End-to-end encrypted LOAD CPU 80% 71°C");
    expect(await popup.isVisible()).toBe(true);
    await page.close();
  });

  it("a tap on the state of the computer shows what the model server holds, inside a 360 px screen (SPEC §7.4.129-135)", async () => {
    const page = await phone(360);
    await page.evaluate(() =>
      (window as unknown as { show: (m: unknown) => void }).show({
        t: "stats",
        mem: { used: 31.4, total: 125.7 },
        gpu: { load: 3, temp: 45, mem: 14.9, mem_total: 15.9 },
        model: { id: "bonsai-2.5-27b-ptq1-128k", state: "loaded", device: "gpu", name: "Ternary-Bonsai-2.5-27B-PTQ1_0", ctx: 131072, slots: 1, cache_ram: 16384, kv: ["q8_0", "q8_0"], weights: 21811, vision: 858 },
      }),
    );
    await page.locator(".status .dot").tap();
    const popup = page.locator('[role="tooltip"]');
    await expect.poll(() => popup.isVisible()).toBe(true);
    const model = (await popup.locator(".tip-sec").last().innerText()).replace(/\s+/g, " ");
    expect(model).toBe(
      "MODEL bonsai-2.5-27b-ptq1-128k Context 128k File 21.3 GB Ternary-Bonsai-2.5-27B-PTQ1_0 Weights card, rest in RAM KV cache q8_0 Prompt cache up to 16.0 GB RAM Vision 0.8 GB card 128k fits on the card, 1.0 GB free (estimate).",
    );
    for (const r of await popup.locator(".tip-row").all()) expect((await r.boundingBox())!.height).toBeLessThan(40); // one line each
    const b = (await popup.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(360);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.close();
  });
});

// The filter bar as main.ts makes it, over a chat with an open topic whose messages hold the words (find.ts).
const FILTER = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="app"><script type="module">
import "/src/style.css";
import { finder, mark, phraseOf } from "/src/find.ts";
const box = Object.assign(document.createElement("input"), { type: "search", className: "filter", placeholder: "Filter topics" });
const col = document.createElement("div");
col.className = "col";
const find = finder(box, col, () => {});
const row = document.createElement("div");
row.className = "filter-row";
row.append(box, find.el);
const bar = document.createElement("div");
bar.className = "filter-bar";
bar.append(row);
for (let i = 0; i < 12; i++) {
  const p = document.createElement("p");
  p.textContent = i % 4 ? "Nothing here, just a line to scroll past." : "The Café Rouge has a table at 8 for the cafe dinner.";
  col.append(p);
}
const main = document.createElement("main");
main.className = "chat";
main.style.cssText = "height: 400px; overflow: auto";
const folded = document.createElement("p"); // folded away: its matches aren't stops
folded.hidden = true;
folded.textContent = "cafe dinner cafe";
col.append(folded);
main.append(col);
document.getElementById("app").append(bar, main);
box.value = "cafe";
mark(col, phraseOf(box.value));
find.refresh();
window.ready = true;
</script></div></body></html>`;

describe.skipIf(!installed)("The filter's ▲ ▼ on a phone, real CSS (SPEC §7.4 Filter)", () => {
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
    it(`fits the field, count and buttons on one line at ${width}px, and a tap on ▼ moves to the next match`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 700 }, hasTouch: true, isMobile: true });
      await page.route(`${base}/filter.html`, (r) => r.fulfill({ contentType: "text/html", body: FILTER }));
      await page.goto(`${base}/filter.html`);
      await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const field = (await page.locator(".filter").boundingBox())!;
      expect(field.width).toBeGreaterThan(150); // room left to type
      for (const b of await page.locator(".find-btn").all()) {
        const r = (await b.boundingBox())!;
        expect(r.x + r.width).toBeLessThanOrEqual(width);
        expect(r.width).toBeGreaterThanOrEqual(36); // a finger's target
        expect(r.height).toBeGreaterThanOrEqual(36);
        expect(Math.abs(r.y - field.y)).toBeLessThan(field.height); // one line with the field
        const svg = b.locator("svg");
        expect(await svg.isVisible()).toBe(true); // a thin chevron, not a filled triangle
        expect(parseFloat(await svg.evaluate((e) => getComputedStyle(e).strokeWidth))).toBeLessThanOrEqual(1.5);
        expect(await svg.evaluate((e) => getComputedStyle(e).fill)).toBe("none");
      }
      expect(await page.locator(".find-count").innerText()).toBe("6");
      const next = page.getByRole("button", { name: "Next match" });
      await next.tap();
      expect(await page.locator(".find-count").innerText()).toBe("1 of 6");
      await next.tap();
      await next.tap();
      await next.tap();
      expect(await page.locator(".find-count").innerText()).toBe("4 of 6");
      await page.getByRole("button", { name: "Previous match" }).tap();
      expect(await page.locator(".find-count").innerText()).toBe("3 of 6");
      await next.tap();
      const current = page.locator("mark.hit.current");
      expect(await current.innerText()).toBe("cafe"); // the second line's second match
      expect(await current.evaluate((m) => getComputedStyle(m).backgroundColor)).not.toBe(
        await page.locator("mark.hit:not(.current)").first().evaluate((m) => getComputedStyle(m).backgroundColor),
      );
      const shown = (await current.boundingBox())!;
      const chat = (await page.locator("main.chat").boundingBox())!;
      expect(shown.y >= chat.y && shown.y + shown.height <= chat.y + chat.height).toBe(true); // scrolled into view
      await page.close();
    });
  }
});

// An open topic as view.ts draws it, with its context bar fed mid-task (`context`, SPEC §7.4.40-42).
const BAR = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="app" class="in-topic"><main class="chat"><div class="col"></div></main></div><script type="module">
import "/src/style.css";
import { actNode, chatView } from "/src/view.ts";
import { runRecords } from "/src/details.ts";
const col = document.querySelector(".col");
const records = runRecords({ computer: false, send: async () => true });
const el = (tag, cls) => Object.assign(document.createElement(tag), { className: cls });
const composer = el("form", "composer-in");
composer.append(el("textarea", ""));
const view = chatView({
  col, scroller: document.querySelector("main"), working: el("div", "working"), composer, footer: el("footer", ""),
  node: (it) => it.t === "act" ? actNode(it) : it.t === "steps" ? records.row(it.seq, it.task, it.steps === undefined ? undefined : { steps: it.steps, calls: it.calls })
    : Object.assign(el("div", it.role), { textContent: it.text }),
  resolve: () => {}, dayLabel: () => "Today", frame: (fn) => fn(), looking: () => true,
});
const act = (seq) => ({ seq, ts: 1796380000 + seq, t: "act", text: "Read news.example/markets/today", topic: 1 });
view.add([{ seq: 1, ts: 1796380000, t: "msg", role: "me", text: "Read the three pages", topic: 1 },
  { seq: 2, ts: 1796380001, t: "steps", task: "r1", topic: 1 }, act(3), act(4), act(5), act(6), act(7),
  { seq: 8, ts: 1796380009, t: "msg", role: "sha", text: "Done.", topic: 1 },
  { seq: 9, ts: 1796380010, t: "steps", task: "r1", topic: 1, steps: 12, calls: 34 }]);
view.open(1);
window.feed = (c) => view.context(c);
window.feed({ topic: 1, tokens: 9000, window: 32768, parts: [["system", 3000], ["tools", 2000], ["request", 4000]], cached: 8800, new: 200, read: 875, write: 32, step: 3, steps: 40, cuts: 0, kept: 2, model: "qwen" });
window.ready = true;
</script></body></html>`;

describe.skipIf(!installed)("the context bar on a phone, real CSS (SPEC §7.4.40-42)", () => {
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

  it("on a wide window, the bar is 2 px, right under the message box, the topic's last line (SPEC §7.4.40)", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.route(`${base}/bar.html`, (r) => r.fulfill({ contentType: "text/html", body: BAR }));
    await page.goto(`${base}/bar.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    const bar = (await page.locator(".prompt-line .prompt-bar").boundingBox())!;
    const box = (await page.locator(".composer-in").boundingBox())!;
    expect(bar.height).toBe(2);
    expect(bar.y).toBe(box.y + box.height); // under the message box
    expect(bar.width).toBe(box.width); // as wide as the column
    expect(await page.locator(".prompt-line").evaluate((el) => getComputedStyle(el).position)).toBe("static"); // in the page: nothing passes under it
    await page.close();
  });

  it("a run's row: hidden with its folded lines; opened, one line after the last, and a tap opens its record in a sheet (SPEC §7.4.37)", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
    await page.route(`${base}/bar.html`, (r) => r.fulfill({ contentType: "text/html", body: BAR }));
    await page.goto(`${base}/bar.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    const row = page.locator(".run-row");
    expect(await row.isVisible()).toBe(false); // folded: the newest line only
    expect(await page.locator(".act").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 0).length)).toBe(1);
    await page.locator(".act-more").tap();
    expect(await row.isVisible()).toBe(true);
    expect((await row.innerText()).replace(/\s+/g, " ")).toBe("Full record · 12 steps · 34 calls ›");
    const r = (await row.boundingBox())!;
    const last = (await page.locator(".act").last().boundingBox())!;
    expect(r.height).toBeLessThanOrEqual(44); // one line: nothing drops alone
    expect(r.y).toBeGreaterThanOrEqual(last.y + last.height - 10); // after the last line
    expect(r.x + r.width).toBeLessThanOrEqual(390);
    await row.tap();
    const sheet = page.locator('dialog.sheet[aria-label="Full record"]');
    await expect.poll(() => sheet.isVisible()).toBe(true);
    await page.keyboard.press("Escape");
    await expect.poll(() => sheet.count()).toBe(0);
    await page.close();
  });

  for (const width of [390, 360]) {
    it(`a tap opens its tip, which says the topic's number and follows each model call, at ${width}px`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
      await page.route(`${base}/bar.html`, (r) => r.fulfill({ contentType: "text/html", body: BAR }));
      await page.goto(`${base}/bar.html`);
      await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
      const row = page.locator(".prompt-line");
      expect(await row.innerText()).toBe(""); // no label
      const box = (await row.boundingBox())!;
      const composer = (await page.locator(".composer-in").boundingBox())!;
      expect(box.width).toBe(composer.width); // the column's width
      expect(box.height).toBeGreaterThanOrEqual(12); // a target a finger can find, the bar itself 2px
      const bar = (await row.locator(".prompt-bar").boundingBox())!;
      expect(bar.height).toBe(2);
      expect(bar.y).toBe(composer.y + composer.height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await row.tap();
      const popup = page.locator('[role="tooltip"]');
      await expect.poll(() => popup.isVisible()).toBe(true);
      const text = (await popup.innerText()).replace(/\s+/g, " ");
      expect(await popup.locator(".tip-title").innerText()).toMatch(/^Topic 1/); // its number first
      expect(await row.getAttribute("aria-label")).toContain("Topic 1; ");
      expect(text).toContain("Used 9,000 of 32,768 27%");
      expect(await popup.locator(".tip-stack .part").count()).toBe(3); // the split, drawn
      expect(text).toContain("Cache hit 98%"); // the cached part, in percent, as a meter
      expect(text).toContain("Step 3 of 40");
      const tipBox = (await popup.boundingBox())!;
      expect(tipBox.x).toBeGreaterThanOrEqual(0);
      expect(tipBox.x + tipBox.width).toBeLessThanOrEqual(width); // on screen
      for (const r of await popup.locator(".tip-row").all()) expect((await r.boundingBox())!.height).toBeLessThan(40); // no row wraps badly
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      // the next call, a for_each's item running: the same tip, open, shows it
      await page.evaluate(() =>
        (window as unknown as { feed(c: object): void }).feed({ topic: 1, tokens: 9000, window: 32768, parts: [["system", 3000], ["tools", 2000], ["request", 4000]], cached: 100, new: 700, step: 3, steps: 40, cuts: 0, kept: 2, sub: { n: 1, of: 3 } }),
      );
      expect(await popup.isVisible()).toBe(true);
      expect((await popup.innerText()).replace(/\s+/g, " ")).toContain("Sub-task 1 of 3");
      expect((await popup.innerText()).replace(/\s+/g, " ")).toContain("Cache hit 13%");
      await page.close();
    });
  }
});

// The app's frame as main.ts makes it, in wrong-version mode (SPEC §3.9): the header, the screen, and under them
// what the mode hides.
const WRONG_VERSION = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="app"></div><script type="module">
import "/src/style.css";
import { versionPane } from "/src/version.ts";
const app = document.getElementById("app");
const el = (tag, cls, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const pane = versionPane(9);
app.append(el("header", "top", "sha"), el("div", "filter-bar", "filter"), el("div", "banner", "offline"), pane.el, el("main", "chat", "chat"), el("footer", "composer", "composer"));
window.show = (state) => { app.classList.toggle("wrong-version", state.kind === "wrong"); pane.show(state); };
window.show({ kind: "wrong", behind: "computer", computer: 8, gateway: 9, update: "retrying", next: 1796000000 });
window.ready = true;
</script></body></html>`;

describe.skipIf(!installed)("wrong-version mode on a phone, real CSS (SPEC §3.9)", () => {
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

  it("shows only the header and the screen, on screen at 360px, and the chat again after", async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });
    await page.route(`${base}/wrong.html`, (r) => r.fulfill({ contentType: "text/html", body: WRONG_VERSION }));
    await page.goto(`${base}/wrong.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    for (const hidden of [".chat", ".composer", ".filter-bar", ".banner:not(.version)"]) expect(await page.locator(hidden).isVisible()).toBe(false);
    expect(await page.locator("header.top").isVisible()).toBe(true);
    expect(await page.locator(".version h1").innerText()).toBe("Computer needs an update");
    expect(await page.locator(".version code").innerText()).toBe("sha update");
    const box = (await page.locator(".version").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y + box.height).toBeLessThanOrEqual(800);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    const code = (await page.locator(".version code").boundingBox())!;
    expect(code.height).toBeLessThan(32); // the command stays on one line
    await page.evaluate(() => (window as unknown as { show(s: object): void }).show({ kind: "ok" }));
    expect(await page.locator(".chat").isVisible()).toBe(true);
    expect(await page.locator(".version").isVisible()).toBe(false);
    await page.close();
  });
});

// This app (release 9) behind the computer, as main.ts makes it: the same screen, with Reload; the header keeps
// only the mark and the state.
const APP_BEHIND = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="app"></div><script type="module">
import "/src/style.css";
import { versionPane } from "/src/version.ts";
const app = document.getElementById("app");
const el = (tag, cls, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
window.reloads = 0;
const pane = versionPane(9, () => window.reloads++);
const right = el("div", "right");
right.append(el("div", "status", "Online"), el("button", "menu-btn", "menu"));
const top = el("header", "top");
top.append(el("div", "mark", "sha"), el("button", "page-title", "Topic"), right, el("div", "menu", "items"));
app.append(top, el("div", "filter-bar", "filter"), el("div", "banner", "offline"), pane.el, el("main", "chat", "chat"), el("footer", "composer", "composer"));
window.show = (state) => {
  app.classList.toggle("wrong-version", state.kind === "wrong");
  app.classList.toggle("app-behind", state.kind === "wrong" && state.behind === "app");
  pane.show(state);
};
window.show({ kind: "wrong", behind: "app", app: 9, computer: 10 });
window.ready = true;
</script></body></html>`;

describe.skipIf(!installed)("this app behind the computer, real CSS (SPEC §7.4)", () => {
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

  it("the full screen at 360px: no chat, composer, menu or topic; the mark, the state and Reload; all of it again after", async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    await page.route(`${base}/behind.html`, (r) => r.fulfill({ contentType: "text/html", body: APP_BEHIND }));
    await page.goto(`${base}/behind.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    for (const hidden of [".chat", ".composer", ".filter-bar", ".banner:not(.version)", ".menu-btn", ".page-title", ".menu"]) expect(await page.locator(hidden).isVisible()).toBe(false);
    for (const shown of [".mark", ".status"]) expect(await page.locator(shown).isVisible()).toBe(true);
    expect(await page.locator("dialog").count()).toBe(0); // no pop-up
    expect(await page.locator(".version h1").innerText()).toBe("App needs an update");
    expect(await page.locator(".version p").innerText()).toBe("Computer on release 10; app on release 9.");
    const box = (await page.locator(".version").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y + box.height).toBeLessThanOrEqual(740);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.locator(".version").getByRole("button", { name: "Reload" }).click();
    expect(await page.evaluate(() => (window as unknown as { reloads: number }).reloads)).toBe(1);
    await page.evaluate(() => (window as unknown as { show(s: object): void }).show({ kind: "ok" }));
    for (const shown of [".chat", ".menu-btn", ".page-title"]) expect(await page.locator(shown).isVisible()).toBe(true);
    expect(await page.locator(".version").isVisible()).toBe(false);
    await page.close();
  });
});

// A card at the end of a topic as main.ts makes it, in the chat that keeps its bottom (stick.ts), with the message
// box under it.
const CARD = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="app" class="in-topic"><header class="top"><div class="mark"><span class="mark-dot"></span></div></header></div><script type="module">
import "/src/style.css";
import { infoPopup } from "/src/dom.ts";
import { bottomStick } from "/src/stick.ts";
const el = (tag, cls, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const col = el("div", "col");
for (let i = 0; i < 30; i++) col.append(el("p", "", "Earlier in the topic, a line to scroll past."));
const head = el("div", "card-head");
head.append(el("h3", "", "🔎 Search Google for this?"), infoPopup("A search sends its words to the search engine. Check the words: nothing private goes out.", "Why sha asks"));
const card = el("article", "card card-action");
card.append(head, el("dl", ""));
col.append(card);
const chat = el("main", "chat");
chat.append(col);
const composer = el("footer", "composer");
composer.append(el("textarea", ""));
document.getElementById("app").append(chat, composer);
bottomStick(chat, col);
chat.scrollTop = chat.scrollHeight;
window.ready = true;
</script></body></html>`;

describe.skipIf(!installed)("a card's Why sha asks on a phone, real CSS (SPEC §7.4.125-127)", () => {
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

  it("a tap shows the why at 360px, and it stays when the keyboard closes; a second tap, a tap elsewhere or Escape closes it", async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 440 }, hasTouch: true, isMobile: true }); // the keyboard up
    await page.route(`${base}/card.html`, (r) => r.fulfill({ contentType: "text/html", body: CARD }));
    await page.goto(`${base}/card.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    const why = page.locator(".card .why");
    const popup = page.locator('[role="tooltip"]');
    await why.tap();
    expect(await popup.isVisible()).toBe(true);
    expect(await popup.innerText()).toBe("A search sends its words to the search engine. Check the words: nothing private goes out.");
    // The tap took the focus from the message box: the keyboard goes, the chat grows and scrolls by itself.
    await page.setViewportSize({ width: 360, height: 740 });
    await page.waitForTimeout(100);
    expect(await popup.isVisible()).toBe(true);
    const b = (await why.boundingBox())!;
    const p = (await popup.boundingBox())!;
    expect(p.y >= b.y + b.height || p.y + p.height <= b.y).toBe(true); // next to its button, not over it
    expect(Math.min(Math.abs(p.y - (b.y + b.height)), Math.abs(b.y - (p.y + p.height)))).toBeLessThanOrEqual(8);
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.width).toBeLessThanOrEqual(360);
    await why.tap(); // a second tap
    expect(await popup.isVisible()).toBe(false);
    await why.tap();
    expect(await popup.isVisible()).toBe(true);
    await page.touchscreen.tap(20, 200); // elsewhere
    expect(await popup.isVisible()).toBe(false);
    await why.tap();
    await page.keyboard.press("Escape");
    expect(await popup.isVisible()).toBe(false);
    await page.close();
  });
});

// A topic's action lines as view.ts draws them: one that didn't work, with its why, and one from an older computer.
const ACTS = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="app" class="in-topic"><main class="chat"><div class="col"></div></main></div><script type="module">
import "/src/style.css";
import { actNode, chatView } from "/src/view.ts";
const col = document.querySelector(".col");
const el = (tag, cls) => Object.assign(document.createElement(tag), { className: cls });
const composer = el("form", "composer-in");
composer.append(el("textarea", ""));
const view = chatView({
  col, scroller: document.querySelector("main"), working: el("div", "working"), composer, footer: el("footer", ""),
  node: (it) => it.t === "act" ? actNode(it) : Object.assign(el("div", it.role), { textContent: it.text }),
  resolve: () => {}, dayLabel: () => "Today", frame: (fn) => fn(), looking: () => true,
});
view.add([{ seq: 1, ts: 1796380000, t: "msg", role: "me", text: "Pay the bill", topic: 1 },
  { seq: 2, ts: 1796380001, t: "act", text: "Read shop.example (didn't work)", failed: true, why: "HTTP 402", topic: 1 },
  { seq: 3, ts: 1796380002, t: "act", text: "Used old (didn't work)", failed: true, topic: 1 },
  { seq: 4, ts: 1796380003, t: "msg", role: "sha", text: "The shop asks for payment.", topic: 1 }]);
view.open(1);
window.ready = true;
</script></body></html>`;

describe.skipIf(!installed)("a failed action line's why, real CSS (SPEC §7.4.122-124)", () => {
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

  async function open(opts: Parameters<Browser["newPage"]>[0]): Promise<Page> {
    const page = await browser.newPage(opts);
    await page.route(`${base}/acts.html`, (r) => r.fulfill({ contentType: "text/html", body: ACTS }));
    await page.goto(`${base}/acts.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    return page;
  }

  it("a tap on the ✗ line shows why at 360px; a second tap or a tap elsewhere closes it; a line without a why has no tip", async () => {
    const page = await open({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    const [failed, old] = await page.locator(".act .act-text").all();
    const popup = page.locator('[role="tooltip"]');
    expect(await failed.innerText()).toBe("Read shop.example"); // the line as before
    await failed.tap();
    expect(await popup.isVisible()).toBe(true);
    expect(await popup.innerText()).toBe("HTTP 402");
    const p = (await popup.boundingBox())!;
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.width).toBeLessThanOrEqual(360);
    await failed.tap(); // a second tap
    expect(await popup.isVisible()).toBe(false);
    await failed.tap();
    await page.touchscreen.tap(180, 20); // elsewhere
    expect(await popup.isVisible()).toBe(false);
    await old.tap(); // from an older computer: no why, no tip
    expect(await popup.isVisible()).toBe(false);
    expect(await old.getAttribute("data-tip")).toBeNull();
    await page.close();
  });

  it("on a computer, hovering the ✗ line shows why and a click pins it; Escape closes it", async () => {
    const page = await open({ viewport: { width: 1280, height: 800 } });
    const [failed, old] = await page.locator(".act .act-text").all();
    const popup = page.locator('[role="tooltip"]');
    await old.hover();
    expect(await popup.count()).toBe(0); // no tip shown yet
    await failed.hover();
    expect(await popup.isVisible()).toBe(true);
    expect(await popup.innerText()).toBe("HTTP 402");
    await page.mouse.move(640, 20); // away: a hover's tip goes
    expect(await popup.isVisible()).toBe(false);
    await failed.click();
    await page.mouse.move(640, 20);
    expect(await popup.isVisible()).toBe(true); // pinned
    await page.keyboard.press("Escape");
    expect(await popup.isVisible()).toBe(false);
    await page.close();
  });
});

// Prompt as prompt.ts makes it: the person's rules, a fact and a topic.
const PROMPT = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><script type="module">
import "/src/style.css";
import { openPrompt } from "/src/prompt.ts";
window.sent = [];
const client = { computer: true, send: async (m) => (window.sent.push(m), true) };
const ui = openPrompt(client, () => {});
ui.show([{ id: "f1", text: "Vegetarian" }], [{ id: "t1", title: "Dinner on Friday", text: "Booked for 4 at 19:30.", ts: 1796000000 }], { text: "", wakeups: "" });
window.ui = ui;
window.ready = true;
</script></body></html>`;

describe.skipIf(!installed)("Prompt → Your Prompt and Wakeups on a phone, real CSS (SPEC §7.4)", () => {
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

  it("fits both titles, fields, counts and Saves inside 360px, and a typed prompt saves alone", async () => {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    await page.route(`${base}/prompt.html`, (r) => r.fulfill({ contentType: "text/html", body: PROMPT }));
    await page.goto(`${base}/prompt.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    const pane = page.locator('dialog[aria-label="Prompt"]');
    expect(await pane.locator("h2").innerText()).toBe("Prompt");
    const field = pane.locator(".rules textarea").first();
    const save = pane.locator(".rules-foot .btn").first();
    expect(await pane.locator(".rules h4").allInnerTexts()).toEqual(["Your Prompt", "Wakeups"]);
    expect(await pane.locator(".rules .fine, .rules .examples").count()).toBe(0);
    for (const el of await pane.locator(".rules h4, .rules textarea, .rules-count, .rules-foot .btn").all()) {
      const b = (await el.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(360);
    }
    const [f, s] = [(await field.boundingBox())!, (await save.boundingBox())!];
    expect(s.y).toBeGreaterThan(f.y + f.height - 1); // under the field
    expect(s.height).toBeLessThan(40); // one line, the rows' size
    expect(await save.isDisabled()).toBe(true);
    await field.fill("As an assistant, you should ask first.");
    expect(await pane.locator(".rules-count").first().innerText()).toBe("38 / 2,000");
    await save.click();
    expect(await page.evaluate(() => (window as unknown as { sent: object[] }).sent.at(-1))).toEqual({ t: "rules_set", text: "As an assistant, you should ask first." });
    await page.evaluate(() => (window as unknown as { ui: { rules(t: object): void } }).ui.rules({ text: "As an assistant, you should ask first.", wakeups: "" }));
    expect(await pane.locator(".rules-state").first().innerText()).toBe("Saved");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.close();
  });
});

// The spacing and the text at each text size (SPEC §7.4.159-163): a topic list, a topic with its action lines, its
// folded group's control, its run's row and a card, the message box; and a sheet, the menu and a tip, which keep
// Large's sizes; as main.ts, view.ts and settings.ts make them, at the size applyTheme sets.
const DENSITY = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><div id="app"><main class="chat"><div class="col"></div></main></div><script type="module">
import "/src/style.css";
import { applyTheme } from "/src/themes.ts";
import { h } from "/src/dom.ts";
applyTheme(undefined, "light", new URLSearchParams(location.search).get("size"));
const fold = (t) => h("div", { class: "fold", role: "button" }, h("span", { class: "st" }), h("span", { class: "title" }, h("span", {}, t)), h("time", {}, "10:16"));
const card = h("article", { class: "card" }, h("div", { class: "card-head" }, h("h3", {}, "Search Google for this?")),
  h("dl", {}, h("dt", {}, "Words"), h("dd", {}, "train times")),
  h("div", { class: "actions" }, h("button", { class: "primary", type: "button" }, "Approve"), h("button", { type: "button" }, "Decline")));
const act = h("div", { class: "act" }, h("span", { class: "tick" }, "✓"), h("span", {}, "Read cp.pt/timetables"));
const more = h("button", { class: "act-more", type: "button" }, h("span", { class: "chev" }, "›"), h("span", { class: "words" }, "2 more"));
const run = h("button", { class: "run-row", type: "button" }, h("span", { class: "words" }, "Full record · 12 steps"), h("span", { class: "chev" }, "›"));
const box = h("div", { class: "topic-box" }, h("div", { class: "me" }, "Saturday, by train."), more, act, run,
  h("div", { class: "sha" }, h("p", {}, "Two options."), h("time", { class: "msg-time" }, "10:42")), card);
document.querySelector(".col").append(h("div", { class: "day" }, "Today"), fold("Plan the weekend trip"), fold("Reply to Marta about Friday"), box);
document.getElementById("app").append(h("footer", { class: "composer" }, h("div", { class: "composer-in" }, h("form", {}, h("textarea", { rows: "1" })))));
const sheet = h("dialog", { class: "sheet" }, h("div", { class: "sheet-in" }, h("header", {}, h("h2", {}, "Settings")), h("section", {}, h("div", { class: "row" }, h("span", {}, "Notifications"), h("button", { class: "btn" }, "Turn on")), h("div", { class: "row" }, h("span", {}, "Open links", h("small", {}, "Over the app, or in the browser."))))));
document.body.append(sheet, h("div", { class: "menu", role: "menu" }, h("button", { role: "menuitem" }, "Settings")), h("div", { class: "tip" }, "Why sha asks"));
sheet.show();
window.ready = true;
</script></body></html>`;

describe.skipIf(!installed)("spacing and text follow the text size, real CSS (SPEC §7.4.159-163)", () => {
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

  type Spacing = { row: number; rowGap: number; me: number; block: number; card: number; composer: number; sheet: number; sheetRow: number; approve: number; decline: number; sw: number; clipped: string[]; text: Record<string, number>; panel: string };
  const measure = async (size: string, width: number): Promise<Spacing> => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 640, isMobile: width < 640 });
    await page.route(`${base}/density.html*`, (r) => r.fulfill({ contentType: "text/html", body: DENSITY }));
    await page.goto(`${base}/density.html?size=${size}`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    const m = await page.evaluate(() => {
      const q = (s: string) => document.querySelector(s)!;
      const r = (s: string) => q(s).getBoundingClientRect();
      const px = (s: string, p: string) => parseFloat(getComputedStyle(q(s)).getPropertyValue(p));
      const folds = [...document.querySelectorAll(".fold")].map((e) => e.getBoundingClientRect());
      return {
        row: folds[0]!.height, rowGap: folds[1]!.top - folds[0]!.top, me: px(".me", "padding-top"), block: px(".topic-box", "padding-top"),
        card: px(".card", "row-gap"), composer: px(".composer", "padding-bottom"), sheet: px(".sheet-in", "row-gap"),
        sheetRow: r(".sheet-in .row").height, approve: r(".card .primary").height, decline: r(".card .actions button:not(.primary)").height,
        sw: document.documentElement.scrollWidth,
        text: Object.fromEntries([".sha p", ".act-more", ".run-row", ".act", ".sha .msg-time", ".fold time", ".day", ".card h3"].map((s) => [s, px(s, "font-size")])),
        panel: [".sheet-in", ".sheet-in h2", ".sheet-in .row", ".sheet-in .row small", ".sheet-in .btn", ".menu", ".menu [role=menuitem]", ".tip"]
          .map((s) => { const e = q(s), c = getComputedStyle(e), b = e.getBoundingClientRect(); return [s, b.width, b.height, c.fontSize, c.lineHeight, c.letterSpacing, c.padding, c.gap].join(" "); }).join("\n"),
        clipped: [...document.querySelectorAll<HTMLElement>(".fold, .fold .title, .me, .sha, .card button, .card h3, .card dt, .card dd, .composer textarea, .row, .btn")]
          .filter((e) => e.scrollHeight > e.clientHeight + 1).map((e) => e.className || e.tagName),
      };
    });
    await page.close();
    return m;
  };

  for (const width of [360, 1280]) {
    it(`Large keeps its spacing; Normal is tighter and Small the same; the text is smaller at each step; panels keep Large's; nothing clipped, at ${width}px`, async () => {
      const [large, normal, small] = [await measure("large", width), await measure("normal", width), await measure("small", width)];
      const phone = width < 640;
      // Large: the first design's spacing, to the pixel.
      expect(large).toMatchObject({ row: 48, rowGap: 48, me: 8, block: phone ? 20 : 24, card: phone ? 12 : 16, composer: 24, sheet: 24, sheetRow: 56 });
      expect(large.decline).toBe(44); // Large's controls keep their size
      // Two steps of spacing: Normal tighter than Large, Small the same as Normal.
      // Settings, the panels, the menu and the tips: Large's sizes at every text size.
      expect(normal.panel).toBe(large.panel);
      expect(small.panel).toBe(large.panel);
      for (const s of [normal, small]) expect([s.sheet, s.sheetRow]).toEqual([large.sheet, large.sheetRow]);
      for (const k of ["row", "me", "block", "card", "composer", "approve", "decline"] as const) {
        expect(normal[k], k).toBeLessThan(large[k]);
        expect(small[k], k).toBeCloseTo(normal[k], 1);
      }
      // Three steps of text, the grey lines included: Large as the first design, then smaller at each step.
      expect(large.text).toMatchObject({ ".act-more": 15, ".run-row": 15, ".act": 15, ".sha .msg-time": 13, ".fold time": 13, ".day": 13, ".card h3": 15 });
      for (const [k, v] of Object.entries(large.text)) {
        expect(normal.text[k], k).toBeLessThan(v);
        expect(small.text[k], k).toBeLessThan(normal.text[k]!);
      }
      for (const s of [large, normal, small]) {
        expect(s.rowGap).toBe(s.row);
        expect(s.clipped).toEqual([]); // no text cut by its box
        expect(s.sw).toBeLessThanOrEqual(width); // no sideways scroll
      }
    });
  }
});
