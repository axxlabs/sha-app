// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Bottom first (SPEC §7.4 "Scrolling"), in a real browser (Chromium, through Playwright) with the app's CSS and
// view: at the bottom it stays there; anywhere else nothing on screen moves; the filter's ▲ ▼ still go where they
// go. Real layout, ResizeObserver and scroll events, which jsdom hasn't. Skipped where no Chromium is installed
// (`npx playwright-core install chromium-headless-shell`).
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright");
const installed = existsSync(cache) && readdirSync(cache).some((d) => d.startsWith("chromium"));

// The chat as main.ts lays it out: the header's place, the scroller, the bar at the bottom; topic 1 open with many
// messages, a for_each line with an id, and the filter.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content"></head>
<body><div id="app"></div><script type="module">
import "/src/style.css";
import { chatView, actNode } from "/src/view.ts";
import { finder } from "/src/find.ts";
const app = document.getElementById("app");
const col = document.createElement("div"); col.className = "col";
const scroller = document.createElement("main"); scroller.className = "chat"; scroller.append(col);
const composer = document.createElement("div"); composer.className = "composer-in";
composer.append(Object.assign(document.createElement("textarea"), { rows: 1 }));
const footer = document.createElement("footer"); footer.className = "composer";
const box = Object.assign(document.createElement("input"), { type: "search", className: "filter" });
const find = finder(box, col, () => {});
app.append(box, find.el, scroller, footer);
const working = document.createElement("div"); working.className = "working"; working.hidden = true;
const collapseAll = Object.assign(document.createElement("button"), { className: "cut collapse-all", textContent: "[collapse all]" });
const view = chatView({
  col, scroller, working, composer, footer, collapseAll,
  node: (it) => {
    if (it.t === "act") return actNode(it);
    if (it.t !== "msg") return null;
    const el = document.createElement("div");
    el.className = it.role;
    el.textContent = it.text;
    if (it.img) { const img = document.createElement("img"); img.className = "grow"; img.style.display = "block"; img.style.height = "0px"; el.append(img); }
    return el;
  },
  resolve: () => {}, dayLabel: () => "Today", busy: () => false, busyTopic: () => null,
  looking: () => true, drawn: () => find.refresh(),
});
const T = 1796000000;
let seq = 0;
const msg = (topic, text, role = "sha", extra = {}) => ({ seq: ++seq, ts: T + seq, t: "msg", role, text, topic, ...extra });
const items = [msg(1, "start here", "me")];
for (let i = 1; i <= 30; i++) items.push(msg(1, "message " + i + (i === 3 ? " needle" : "") + " — some words to make it a line or two long", "sha", i === 2 ? { img: true } : {}));
items.push({ seq: ++seq, ts: T + seq, t: "act", text: "Looking at 3 pages", topic: 1, id: "fe" });
view.add(items);
view.topics([{ topic: 1, title: "Long topic", state: "" }]);
view.draw();
view.open(1);
view.draw();
const s = scroller;
window.t = {
  gap: () => s.scrollHeight - s.scrollTop - s.clientHeight,
  top: () => s.scrollTop,
  to: (y) => { s.scrollTop = y; },
  add: (text) => view.add([msg(1, text)]),
  line: (text) => view.add([{ seq: ++seq, ts: T + seq, t: "act_state", id: "fe", text, topic: 1 }]),
  older: () => view.add([{ seq: -100 - seq++, ts: T - 1000, t: "msg", role: "me", text: "an older topic", topic: 9 }]),
  // where a message is on screen
  at: (text) => [...col.querySelectorAll(".sha, .me")].find((el) => el.textContent.startsWith(text)).getBoundingClientRect().top,
  // the first message whose top is on screen
  first: () => { const v = s.getBoundingClientRect().top; return [...col.querySelectorAll(".sha")].find((el) => el.getBoundingClientRect().top >= v).textContent.slice(0, 11); },
  // an image loads, outside any draw
  grow: (px) => { col.querySelector("img.grow").style.height = px + "px"; },
  filter: (q) => { box.value = q; box.dispatchEvent(new Event("input")); view.filter(view.localMatches(q), q); },
  next: () => find.step(1),
  mark: () => { const m = col.querySelector("mark.current, mark"); const r = m.getBoundingClientRect(), v = s.getBoundingClientRect(); return { top: r.top - v.top, bottom: v.bottom - r.bottom }; },
};
window.ready = true;
</script></body></html>`;

/** Two frames: a draw, then ResizeObserver and the scroll event after it. */
const settle = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

describe.skipIf(!installed)("bottom first in a real browser (SPEC §7.4 \"Scrolling\")", () => {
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

  const open = async (mobile: boolean) => {
    const page = await browser.newPage(mobile ? { viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true } : { viewport: { width: 1200, height: 800 } });
    await page.route(`${base}/scroll.html`, (r) => r.fulfill({ contentType: "text/html", body: PAGE }));
    await page.goto(`${base}/scroll.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready);
    await settle(page);
    return page;
  };
  type T = { first(): string; gap(): number; top(): number; to(y: number): void; add(t: string): void; line(t: string): void; older(): void; at(t: string): number; grow(px: number): void; filter(q: string): void; next(): void; mark(): { top: number; bottom: number } };
  const t = <R>(page: Page, fn: (t: T, arg: string) => R, arg = "") => page.evaluate(`(${fn.toString()})(window.t, ${JSON.stringify(arg)})`) as Promise<R>;

  for (const mobile of [true, false]) {
    const where = mobile ? "a phone" : "a desktop";

    it(`at the bottom, stays there as items arrive, a line changes and an image loads, on ${where}`, async () => {
      const page = await open(mobile);
      expect(await t(page, (t) => t.gap())).toBeLessThanOrEqual(1); // the open topic, the last one, at the chat's end
      await t(page, (t) => t.add("a new answer that arrives while at the bottom"));
      await settle(page);
      expect(await t(page, (t) => t.gap())).toBeLessThanOrEqual(1);
      await t(page, (t) => t.line("Looked at 3 pages\nand then a much longer line that wraps onto more lines than before it did"));
      await t(page, (t) => t.grow(300)); // above the screen, outside any draw
      await settle(page);
      expect(await t(page, (t) => t.gap())).toBeLessThanOrEqual(1);
      await page.close();
    });

    it(`scrolled up, nothing on screen moves as items arrive, lines change and things grow above, on ${where}`, async () => {
      const page = await open(mobile);
      await t(page, (t) => t.to(t.top() - 400)); // reading up
      await settle(page);
      const top = await t(page, (t) => t.top());
      const was = await t(page, (t) => t.at("message 20"));
      await t(page, (t) => t.add("one more"));
      await t(page, (t) => t.line("Looked at 3 pages\nthen two more lines\nand another"));
      await settle(page);
      expect(await t(page, (t) => t.top())).toBe(top); // grew below: the scroll is the same
      expect(await t(page, (t) => t.at("message 20"))).toBeCloseTo(was, 0);
      await t(page, (t) => t.grow(250)); // an image loads above the screen
      await settle(page);
      expect(await t(page, (t) => t.at("message 20"))).toBeCloseTo(was, 0);
      await t(page, (t) => t.older()); // older history comes in above
      await settle(page);
      expect(await t(page, (t) => t.at("message 20"))).toBeCloseTo(was, 0);
      expect(await t(page, (t) => t.gap())).toBeGreaterThan(300);
      await page.close();
    });

    it(`the filter's ▼ still goes to its match, and stays there as things arrive, on ${where}`, async () => {
      const page = await open(mobile);
      await t(page, (t) => t.filter("needle"));
      await settle(page);
      await t(page, (t) => t.next());
      await settle(page);
      const m = await t(page, (t) => t.mark());
      expect(m.top).toBeGreaterThan(0);
      expect(m.bottom).toBeGreaterThan(0); // on screen, far from the bottom
      await t(page, (t) => t.add("an answer while looking at the match"));
      await settle(page);
      expect((await t(page, (t) => t.mark())).top).toBeCloseTo(m.top, 0);
      await page.close();
    });
  }

  it("stays at the bottom as the keyboard opens and closes on a phone", async () => {
    const page = await open(true);
    await page.setViewportSize({ width: 390, height: 400 }); // the keyboard opens (resizes-content)
    await settle(page);
    expect(await t(page, (t) => t.gap())).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 390, height: 700 }); // and closes
    await settle(page);
    expect(await t(page, (t) => t.gap())).toBeLessThanOrEqual(1);
    await page.close();
  });

  it("keeps what's on screen as the keyboard opens when scrolled up", async () => {
    const page = await open(true);
    await t(page, (t) => t.to(t.top() - 500));
    await settle(page);
    const was = await t(page, (t) => t.at("message 15"));
    await page.setViewportSize({ width: 390, height: 400 });
    await settle(page);
    expect(await t(page, (t) => t.at("message 15"))).toBeCloseTo(was, 0);
    await page.close();
  });

  it("follows a touch scroll up and back down: unpinned, then pinned again", async () => {
    const page = await open(true);
    const s = await page.locator("main.chat").boundingBox();
    const x = s!.x + s!.width / 2;
    const drag = async (from: number, to: number) => {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
      for (let i = 1; i <= 10; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from + ((to - from) * i) / 10 }] });
      await page.waitForTimeout(300); // held still before lifting: no fling
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await settle(page);
    };
    await drag(s!.y + 100, s!.y + 400); // finger down: the chat scrolls up
    const gap = await t(page, (t) => t.gap());
    expect(gap).toBeGreaterThan(100);
    const seen = await t(page, (t) => t.first());
    const was = await t(page, (t, seen) => t.at(seen), seen);
    await t(page, (t) => t.add("arrives while reading up"));
    await settle(page);
    expect(await t(page, (t, seen) => t.at(seen), seen)).toBeCloseTo(was, 0);
    await t(page, (t) => t.to(1e6)); // back at the end
    await settle(page);
    await t(page, (t) => t.add("arrives at the bottom"));
    await settle(page);
    expect(await t(page, (t) => t.gap())).toBeLessThanOrEqual(1);
    await page.close();
  });
});
