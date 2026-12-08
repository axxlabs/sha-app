// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/store";
import type { TopicMeta } from "../src/fold";
import { actNode, chatView } from "../src/view";
import { FADE_MS, FADE_MS_REDUCED } from "../src/motion";

const T = new Date(2026, 10, 24, 10, 0).getTime() / 1000;
/** An element's name, one line each: the words of its tip. */
const said = (el: HTMLElement) => (el.getAttribute("aria-label") ?? "").split("; ").join("\n");
/** The drawn tip of an element, as the one popup shows it (dom.ts). */
function tipped(el: HTMLElement): HTMLElement {
  let top: HTMLElement = el;
  while (top.parentElement) top = top.parentElement;
  if (!top.isConnected) document.body.append(top);
  el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" } as PointerEventInit));
  return document.querySelector(".tip .tip-rich") as HTMLElement;
}
let n = 0;
const me = (topic: number, ts: number, text: string, extra: Record<string, unknown> = {}) => ({ seq: ++n, ts, t: "msg", role: "me", text, topic, ...extra }) as Item;
const sha = (topic: number, ts: number, text: string) => ({ seq: ++n, ts, t: "msg", role: "sha", text, topic }) as Item;

function setup(behind: Record<number, number> = {}, more?: (it: Item) => HTMLElement | null) {
  n = 0;
  const col = document.createElement("div");
  const scroller = document.createElement("main");
  const working = document.createElement("div");
  working.className = "working";
  const composer = document.createElement("form");
  composer.className = "composer-in";
  const footer = document.createElement("footer");
  const welcome = document.createElement("p");
  welcome.className = "welcome-note";
  const opened: (number | null)[] = [];
  const replied: [number, string][] = [];
  const pages: [string | null, boolean][] = [];
  let made = 0;
  const view = chatView({
    col,
    scroller,
    working,
    composer,
    footer,
    welcome,
    node: (it) => {
      if (it.t === "act") return actNode(it);
      if (more && it.t === "steps") return more(it);
      if (it.t !== "msg" && it.t !== "approval") return null;
      made++;
      const el = document.createElement(it.t === "approval" ? "article" : "div");
      el.className = it.t === "approval" ? "card" : String(it.role);
      el.textContent = String(it.text ?? it.id);
      if (it.t === "approval") el.append(document.createElement("input"));
      return el;
    },
    resolve: () => undefined,
    strip: () => Object.assign(document.createElement("div"), { className: "strip", textContent: "[strip]" }),
    dayLabel: (ts) => new Date(ts * 1000).toDateString(),
    behind: (x) => behind[x] ?? 0,
    opened: (x) => opened.push(x),
    reply: (x, text) => replied.push([x, text]),
    page: (title, elsewhere) => pages.push([title, elsewhere]),
    frame: (fn) => fn(), // draw at once
  });
  /** What the chat shows: ▸title for a topic's row in the list, then an open topic's messages. */
  const shown = () =>
    [...col.querySelectorAll(".fold, .me, .sha, .card, .strip, .composer-in")].map((el) =>
      el.classList.contains("fold") ? `▸${el.querySelector(".title")?.textContent}` : el.classList.contains("composer-in") ? "[composer]" : (el.textContent ?? ""),
    );
  return { col, scroller, view, shown, footer, composer, opened, replied, pages, made: () => made };
}

describe("the chat view (SPEC §4.1, §7.4)", () => {
  it("says what sha is while there are no topics, and not once the first one starts", () => {
    const { view, col } = setup();
    view.add([]);
    expect(col.querySelector(".welcome-note")).not.toBeNull();
    view.add([me(1, T, "a table for two?")]);
    expect(col.querySelector(".welcome-note")).toBeNull();
  });

  it("shows quick replies under sha's latest message; a tap sends one; anything said after takes them away", () => {
    const { view, col, replied } = setup();
    const quick = () => [...col.querySelectorAll(".quick-reply")].map((b) => b.textContent);
    view.add([me(1, T, "a table?"), { ...sha(1, T + 5, "Which one?"), replies: ["Book 8pm", "Other times"] } as Item]);
    view.topics([{ topic: 1, title: "Table", state: "" }]);
    expect(quick()).toEqual([]); // collapsed: none
    view.open(1);
    expect(quick()).toEqual(["Book 8pm", "Other times"]);
    (col.querySelector(".quick-reply") as HTMLButtonElement).click();
    expect(replied).toEqual([[1, "Book 8pm"]]);
    view.add([me(1, T + 9, "Book 8pm")]);
    expect(quick()).toEqual([]);
  });

  it("starts with every topic collapsed, even the one going on (a refresh doesn't open one)", () => {
    const { view, shown, footer, composer } = setup();
    view.add([me(1, T, "order rice"), sha(1, T + 5, "ordered")]);
    expect(shown()).toEqual(["▸order rice"]);
    expect(view.opened()).toBe(null);
    expect(footer.hidden).toBe(false);
    expect(composer.parentElement).toBe(footer);
  });

  it("an opened topic is the whole page, the composer at its end; the list and the bar at the bottom hide", () => {
    const { view, shown, footer, pages } = setup();
    view.add([me(1, T - 3 * 3600, "old one"), sha(1, T - 3 * 3600 + 60, "done"), me(2, T, "order rice"), sha(2, T + 5, "ordered")]);
    view.seen(1, 99); // nothing new in topic 1
    view.open(2);
    expect(shown()).toEqual(["order rice", "ordered", "[composer]"]);
    expect(view.opened()).toBe(2);
    expect(footer.hidden).toBe(true);
    expect(pages.at(-1)).toEqual(["order rice", false]); // its title is the page's title
    view.open(null);
    expect(shown()).toEqual(["▸old one", "▸order rice"]);
    expect(pages.at(-1)).toEqual([null, false]);
  });

  it("while a topic is open, a different topic that needs input or has news shows on the page's title", () => {
    const { view, pages } = setup();
    view.add([me(1, T, "dinner"), me(2, T + 60, "weather")]);
    view.seen(1, 99);
    view.seen(2, 99);
    view.open(2);
    expect(pages.at(-1)).toEqual(["weather", false]);
    view.add([{ seq: ++n, ts: T + 130, t: "approval", id: "c9", topic: 1, title: "OK?" } as Item]);
    expect(pages.at(-1)).toEqual(["weather", true]);
  });

  it("after a break nothing is open: the composer is at the bottom, for a new topic", () => {
    const { view, shown, footer, composer } = setup();
    view.add([me(1, T, "order rice"), sha(1, T + 5, "ordered")]);
    expect(shown()).toEqual(["▸order rice"]);
    expect(view.opened()).toBe(null);
    expect(footer.hidden).toBe(false);
    expect(composer.parentElement).toBe(footer);
  });

  it("one topic open at a time: a row opens its topic, and the list comes back without one", () => {
    const { view, shown, col } = setup();
    view.add([me(1, T - 60, "first"), me(2, T, "second")]);
    (col.querySelector(".fold") as HTMLElement).click(); // topic 1's row
    expect(view.opened()).toBe(1);
    expect(shown()).toEqual(["first", "[composer]"]);
    expect(col.querySelector(".fold")).toBeNull();
    view.open(2);
    expect(shown()).toEqual(["second", "[composer]"]);
    view.open(null);
    expect(shown()).toEqual(["▸first", "▸second"]);
  });

  it("a message sent with every topic collapsed opens the topic it started, once echoed", () => {
    const { view, opened } = setup();
    view.add([me(1, T, "old")]);
    const el = document.createElement("div");
    view.sending("c1", el, 0);
    view.add([me(2, T + 4 * 3600, "new thing", { cid: "c1" })]);
    expect(view.opened()).toBe(2);
    expect(opened.at(-1)).toBe(2);
  });

  it("a topic with an open card is under Needs input, at the bottom, the card's question in its name", () => {
    const { view, col } = setup();
    view.add([me(1, T, "dinner with Natalia"), me(2, T + 60, "weather")]);
    view.add([{ seq: ++n, ts: T + 120, t: "topic", topic: 1, title: "Dinner", state: "waiting", question: "Which day?" } as Item]);
    view.add([{ seq: ++n, ts: T + 130, t: "approval", id: "c9", topic: 1, title: "She offered 17:00. OK?" } as Item]);
    const heads = [...col.querySelectorAll(".day")].map((d) => d.textContent);
    expect(heads.at(-1)).toBe("Needs input");
    const last = [...col.querySelectorAll(".fold")].at(-1) as HTMLElement;
    expect(last.querySelector(".title")?.textContent).toBe("Dinner");
    expect(last.getAttribute("aria-label")).toContain("She offered 17:00. OK?");
    expect(last.classList.contains("waiting")).toBe(true); // in bold (style.css)
    expect(last.querySelector(".st > .state-icon.waiting")).not.toBeNull();
  });

  it("a for_each line comes first, its progress and end on that line, its items' lines nested under it", () => {
    const { view, col } = setup();
    const act = (text: string, extra: Record<string, unknown> = {}) => ({ seq: ++n, ts: T + n, t: "act", text, topic: 1, ...extra }) as Item;
    const state = (text: string) => ({ seq: ++n, ts: T + n, t: "act_state", id: "each-1", text, topic: 1 }) as Item;
    view.add([me(1, T, "read my orders"), act("Working through 2 items, one at a time", { id: "each-1" }), state("Working through 2 items: item 1 of 2")]);
    view.open(1);
    const line = () => col.querySelector(".topic-box > .act") as HTMLElement;
    expect(line().querySelector(".act-text")?.textContent).toBe("Working through 2 items: item 1 of 2");
    view.add([act("Opened order 11", { under: "each-1" }), state("Working through 2 items: item 2 of 2"), act("Opened order 12", { under: "each-1" })]);
    view.add([state("Worked through 2 items, one at a time"), act("Saved a note")]);
    expect(col.querySelectorAll(".topic-box > .act").length).toBe(2); // the for_each line, then the request's next
    expect(line().querySelector(".act-text")?.textContent).toBe("Worked through 2 items, one at a time");
    expect([...line().querySelectorAll(".act-subs > .act")].map((el) => el.textContent)).toEqual(["\u2713Opened order 11", "\u2713Opened order 12"]);
  });

  it("a failed step shows ✗ without the old words' suffix; an app's older items keep theirs", () => {
    const { view, col } = setup();
    const act = (text: string, extra: Record<string, unknown> = {}) => ({ seq: ++n, ts: T + n, t: "act", text, topic: 1, ...extra }) as Item;
    const state = (text: string, extra: Record<string, unknown> = {}) => ({ seq: ++n, ts: T + n, t: "act_state", id: "each-2", text, topic: 1, ...extra }) as Item;
    view.add([me(1, T, "orders"), act("Used broken (didn't work)", { failed: true }), act("Read a page"), act("Used old (didn't work)")]);
    view.add([act("Working through 1 item, one at a time", { id: "each-2" }), act("Opened order 7 (didn't work)", { under: "each-2", failed: true })]);
    view.add([state("Worked through 1 item, one at a time (didn't work)", { failed: true })]);
    view.open(1);
    const lines = [...col.querySelectorAll(".topic-box > .act")] as HTMLElement[];
    expect(lines.map((el) => el.querySelector(":scope > .tick")?.textContent + (el.querySelector(":scope > .act-text")?.textContent ?? ""))).toEqual([
      "\u2717Used broken",
      "\u2713Read a page",
      "\u2713Used old (didn't work)", // no flag: the words say it
      "\u2717Worked through 1 item, one at a time",
    ]);
    expect(lines[0].classList.contains("failed") && !lines[1].classList.contains("failed")).toBe(true);
    expect(lines[0].getAttribute("aria-label")).toBe("sha tried, didn't work");
    expect(lines[3].querySelector(".act-subs > .act")?.textContent).toBe("\u2717Opened order 7");
  });

  it("a failed line's words have a tip with why it didn't work; a line without a why has none (SPEC §7.4.122-124)", () => {
    const { view, col } = setup();
    const act = (text: string, extra: Record<string, unknown> = {}) => ({ seq: ++n, ts: T + n, t: "act", text, topic: 1, ...extra }) as Item;
    const state = (text: string, extra: Record<string, unknown> = {}) => ({ seq: ++n, ts: T + n, t: "act_state", id: "sub-1", text, topic: 1, ...extra }) as Item;
    view.add([me(1, T, "pay"), act("Read shop.example (didn't work)", { failed: true, why: "HTTP 402" }), act("Used old (didn't work)", { failed: true }), act("Read a page", { why: "ignored" })]);
    view.add([act("Working on a sub-task: Read the orders", { id: "sub-1" })]);
    view.open(1);
    const words = () => [...col.querySelectorAll(".topic-box > .act > .act-text")] as HTMLElement[];
    expect(words().map((el) => el.dataset.tip ?? null)).toEqual(["HTTP 402", null, null, null]);
    expect(words()[0].textContent).toBe("Read shop.example"); // the line itself as before
    expect(words()[0].tabIndex).toBe(0);
    view.add([state("Sub-task stopped", { failed: true, why: "Stopped: the request ran out of steps" })]);
    expect(words()[3].dataset.tip).toBe("Stopped: the request ran out of steps");
  });

  it("a group of more than 3 action lines folds to its newest line and 'N more'; a press shows them all, a second folds them", () => {
    const { view, col } = setup();
    const act = (text: string) => ({ seq: ++n, ts: T + n, t: "act", text, topic: 1 }) as Item;
    view.add([me(1, T, "news"), act("Line 1"), act("Line 2"), act("Line 3")]);
    view.open(1);
    const lines = () => [...col.querySelectorAll(".topic-box > .act")] as HTMLElement[];
    const shownLines = () => lines().filter((el) => !el.hidden).map((el) => el.querySelector(".act-text")?.textContent);
    const more = () => col.querySelector(".topic-box > .act-more") as HTMLButtonElement | null;
    expect(more()).toBeNull(); // 3 lines: no fold
    expect(shownLines()).toEqual(["Line 1", "Line 2", "Line 3"]);
    view.add([act("Line 4")]);
    expect(shownLines()).toEqual(["Line 4"]);
    expect(more()?.textContent).toBe("›3 more");
    expect(more()?.nextElementSibling).toBe(lines()[0]); // above the group's lines
    view.add([act("Line 5")]); // the newest line follows the run
    expect(shownLines()).toEqual(["Line 5"]);
    expect(more()?.textContent).toBe("›4 more");
    more()!.click();
    expect(shownLines()).toEqual(["Line 1", "Line 2", "Line 3", "Line 4", "Line 5"]);
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
    view.add([sha(1, T + 99, "done"), act("Other group 1"), act("Other group 2")]);
    expect(shownLines()).toEqual(["Line 1", "Line 2", "Line 3", "Line 4", "Line 5", "Other group 1", "Other group 2"]); // each group its own
    more()!.click();
    expect(shownLines()).toEqual(["Line 5", "Other group 1", "Other group 2"]);
  });

  it("a run's row ends its action list, after its last line, past a card; it folds with the lines; alone, it shows (SPEC §7.4.37)", () => {
    const rows = new Map<string, HTMLElement>();
    // as main.ts: a run's first `steps` item is its row; the one at its end brings only numbers
    const { view, col } = setup({}, (it) => {
      if (it.t !== "steps" || it.steps !== undefined || rows.has(String(it.task))) return null;
      const el = Object.assign(document.createElement("button"), { className: "run-row", textContent: `row ${String(it.task)}` });
      rows.set(String(it.task), el);
      return el;
    });
    const act = (text: string) => ({ seq: ++n, ts: T + n, t: "act", text, topic: 1 }) as Item;
    const steps = (task: string, extra: Record<string, unknown> = {}) => ({ seq: ++n, ts: T + n, t: "steps", task, topic: 1, ...extra }) as Item;
    const card = () => ({ seq: ++n, ts: T + n, t: "approval", id: "c1", title: "OK?", topic: 1 }) as unknown as Item;
    view.add([me(1, T, "check"), steps("a"), act("A1"), act("A2"), card(), act("A3"), sha(1, T + 50, "done"), steps("a", { steps: 3, calls: 3 })]);
    view.add([me(1, T + 60, "again"), steps("b"), sha(1, T + 70, "nothing to do")]);
    view.open(1);
    const order = () =>
      [...col.querySelectorAll(".topic-box > .act, .topic-box > .run-row, .topic-box > .me, .topic-box > .sha, .topic-box > .card")]
        .filter((el) => !(el as HTMLElement).hidden)
        .map((el) => (el.classList.contains("act") ? el.querySelector(".act-text")?.textContent : el.classList.contains("card") ? "[card]" : el.textContent));
    expect(order()).toEqual(["check", "A1", "A2", "[card]", "A3", "row a", "done", "again", "row b", "nothing to do"]);
    // a run with more than 3 lines after its card: folded, its row hidden with the lines; opened, the row ends the list
    view.add([me(1, T + 80, "more"), steps("c"), act("C1"), act("C2"), act("C3"), act("C4")]);
    expect(order().slice(-3)).toEqual(["nothing to do", "more", "C4"]); // folded: the newest line, no row
    const more = [...col.querySelectorAll<HTMLButtonElement>(".topic-box > .act-more")].at(-1)!;
    more.click();
    expect(order().slice(-5)).toEqual(["C1", "C2", "C3", "C4", "row c"]);
    expect(rows.get("c")!.previousElementSibling?.querySelector(".act-text")?.textContent).toBe("C4");
  });

  it("a topic whose message waits for another topic says which, by its title, and why, on its line and at its end", () => {
    const { view, col } = setup({ 2: 1 });
    view.add([me(1, T, "book a table"), { seq: ++n, ts: T + 5, t: "approval", id: "c1", topic: 1 } as Item, me(2, T + 60, "weather?")]);
    const icon = (k: number) => [...col.querySelectorAll(".fold")].find((el) => el.querySelector(".title")?.textContent?.startsWith(k === 1 ? "book" : "weather"))?.querySelector(".state-icon");
    expect(icon(1)?.classList.contains("waiting")).toBe(true); // its card waits on you
    expect(icon(2)?.getAttribute("aria-label")).toBe("Waiting for an answer in “book a table”");
    view.open(2);
    expect(col.querySelector(".working.behind")?.textContent).toBe("sha answers after a reply in “book a table”.");
    view.add([{ seq: ++n, ts: T + 70, t: "approval_state", id: "c1", state: "approved" } as Item]);
    expect(col.querySelector(".working.behind")?.textContent).toBe("sha answers after “book a table” is done.");
    view.open(null);
    expect(icon(2)?.getAttribute("aria-label")).toBe("Waiting for “book a table” to finish");
  });

  it("the filter shows only matching topics, each with its count, and the device answers at once", () => {
    const { view, col } = setup();
    view.add([me(1, T, "Book the Café Rouge"), me(2, T + 60, "parcel tracking"), me(1, T + 120, "cafe at 8 please")]);
    view.topics([{ topic: 1, title: "Dinner", state: "" }, { topic: 2, title: "Parcel", state: "" }]);
    view.draw();
    const local = view.localMatches("CAFE");
    expect([...local]).toEqual([[1, 2]]); // accents and case don't matter
    expect([...view.localMatches("cafe rouge")]).toEqual([[1, 1]]); // one phrase: "cafe at 8" isn't it
    expect([...view.localMatches("rouge cafe")]).toEqual([]); // both words, not the phrase
    expect([...view.localMatches("parcel  TRACKING ")]).toEqual([[2, 1]]);
    view.filter(local);
    view.draw();
    expect([...col.querySelectorAll(".fold .title")].map((e) => e.textContent)).toEqual(["Dinner"]);
    expect(col.querySelector(".fold .match-count")?.textContent).toBe("2");
    view.filter(new Map([[2, 0]])); // the computer's answer: a title match, no count
    view.draw();
    expect([...col.querySelectorAll(".fold .title")].map((e) => e.textContent)).toEqual(["Parcel"]);
    expect(col.querySelector(".fold .match-count")).toBeNull();
    view.filter(null);
    view.draw();
    expect(col.querySelectorAll(".fold").length).toBe(2);
  });

  it("shows a scheduled topic's next wake on its line", () => {
    const { view, col } = setup();
    view.add([me(1, T, "parcel")]);
    view.topics([{ topic: 1, title: "Parcel", state: "", schedule: { waiting_for: "Parcel", prompt: "x", done_when: "delivered", every: 1800, next: T + 5 * 3600, checks: 2, paused: false } }]);
    const clock = col.querySelector(".state-icon.scheduled");
    expect(clock?.querySelector("svg")).not.toBeNull(); // a clock outline
    expect(clock?.getAttribute("aria-label")).toMatch(/^Checks on its own · next \d/);
  });

  it("draws the clock from the schedule alone, whatever the state (SPEC §4.1)", () => {
    const sched = (paused: boolean) => ({ waiting_for: "Parcel", prompt: "x", done_when: "delivered", every: 1800, next: T + 3600, checks: 1, paused });
    const icons = (meta: TopicMeta) => {
      const { view, col } = setup();
      view.add([me(1, T, "parcel")]);
      view.topics([meta]);
      return [...col.querySelectorAll(".state-icon")].map((el) => el.className.replace("state-icon ", ""));
    };
    expect(icons({ topic: 1, title: "Parcel", state: "waiting", question: "Which day?", schedule: sched(false) })).toEqual(["scheduled"]);
    expect(icons({ topic: 1, title: "Parcel", state: "waiting", schedule: sched(true) })).toEqual([]);
    expect(icons({ topic: 1, title: "Parcel", state: "waiting" })).toEqual([]);
    expect(icons({ topic: 1, title: "Parcel", state: "scheduled" })).toEqual([]); // an older computer's state, no schedule
    expect(icons({ topic: 1, title: "Parcel", state: "scheduled", schedule: sched(false) })).toEqual(["scheduled"]);
  });

  it("a topic with a card waiting and a schedule going on shows both, once, under Needs input", () => {
    const { view, col } = setup();
    const sched = { waiting_for: "Parcel", prompt: "x", done_when: "delivered", every: 1800, next: T + 3600, checks: 1, paused: false };
    view.add([me(1, T, "parcel"), { seq: ++n, ts: T + 5, t: "approval", id: "c1", topic: 1, title: "Pay the fee?" } as Item]);
    view.topics([{ topic: 1, title: "Parcel", state: "waiting", schedule: sched, open_card: "c1" }]);
    const lines = [...col.querySelectorAll(".fold")];
    expect(lines.length).toBe(1);
    expect([...col.querySelectorAll(".day")].map((d) => d.textContent)).toEqual(["Needs input"]);
    expect([...lines[0].querySelectorAll(".state-icon")].map((el) => el.className)).toEqual(["state-icon waiting", "state-icon scheduled"]);
  });

  it("a card keeps its element (and what's typed) across draws", () => {
    const { view, col, made } = setup();
    const card = { seq: 0, ts: T + 10, t: "approval", id: "a1", text: "card", topic: 1 } as Item;
    const ask = me(1, T, "book it");
    card.seq = ++n;
    view.add([ask, card]);
    view.open(1);
    const input = col.querySelector("input") as HTMLInputElement;
    input.value = "typed";
    const count = made();
    view.add([sha(1, T + 20, "more")]);
    expect(col.querySelector("input")).toBe(input);
    expect(input.value).toBe("typed");
    expect(made()).toBe(count + 1); // only the new item's element was made
  });

  it("a deleted topic goes, with its messages; if it was open, every topic is collapsed", () => {
    const { view, shown } = setup();
    view.add([me(1, T - 60, "keep"), me(2, T, "gone")]);
    view.open(2);
    view.add([{ seq: ++n, ts: T + 5, t: "topic", topic: 2, title: "", state: "deleted" } as Item]);
    expect(shown()).toEqual(["▸keep"]);
    expect(view.opened()).toBe(null);
  });

  it("a topic with a run shows moving dots on its line; open, working and its strip's Stop (SPEC §3.3, §7.4)", () => {
    const { view, col, footer } = setup();
    const run = { task: "t1", by: "schedule", since: 1, waits: "", sub: { name: "wakeup" } };
    view.add([me(1, T, "parcel"), me(2, T + 60, "weather")]);
    view.topics([{ topic: 1, title: "parcel", state: "", open_card: null, run } as never, { topic: 2, title: "weather", state: "", open_card: null } as never]);
    const line = [...col.querySelectorAll(".fold")].find((l) => l.querySelector(".title")?.textContent === "parcel");
    expect(line?.querySelector(".state-icon.running")).not.toBeNull();
    expect(col.querySelector(".working")).toBeNull(); // collapsed: only its line shows it
    expect(footer.hidden).toBe(false);
    expect(view.runOf(1)?.by).toBe("schedule");
    expect(view.runOf(2)).toBeUndefined();
    view.open(1);
    expect(col.querySelector(".topic-box .working")).not.toBeNull();
  });

  it("a run waiting on a card shows no dots and no working line; one with no run shows neither (SPEC §3.3)", () => {
    const { view, col } = setup();
    view.add([me(1, T, "parcel"), me(2, T + 60, "weather"), { seq: ++n, ts: T + 90, t: "note", text: "no topic" } as Item]);
    const run = { task: "t1", by: "user", since: 1, waits: "card" };
    view.topics([{ topic: 1, title: "parcel", state: "", open_card: null, run } as never, { topic: 2, title: "weather", state: "", open_card: null } as never]);
    expect(col.querySelector(".state-icon.running")).toBeNull();
    expect([...col.querySelectorAll(".fold .title")].map((x) => x.textContent)).toEqual(["parcel", "weather"]); // no "Untitled"
    view.open(1);
    expect(col.querySelector(".topic-box .working")).toBeNull();
    expect(view.runOf(1)?.waits).toBe("card"); // Stop still shows: the run is there
  });

  it("a scheduled topic's strip is at the end, over the message box", () => {
    const { view, shown } = setup();
    const sched = { waiting_for: "Reply", prompt: "x", done_when: "she replies", every: 300, next: T + 900, checks: 0, paused: false };
    view.add([me(1, T, "message her"), sha(1, T + 5, "sent"), me(1, T + 60, "monitor it"), { seq: ++n, ts: T + 61, t: "approval", id: "s1", kind: "task", topic: 1 } as Item, sha(1, T + 62, "watching")]);
    view.topics([{ topic: 1, title: "Natalia", state: "", schedule: sched }]);
    view.open(1);
    expect(shown()).toEqual(["message her", "sent", "monitor it", "s1", "watching", "[strip]", "[composer]"]);
  });

  it("a scheduled topic whose card isn't kept has its strip at the end too", () => {
    const { view, shown } = setup();
    const sched = { waiting_for: "Reply", prompt: "x", done_when: "she replies", every: 300, next: T + 900, checks: 0, paused: false };
    view.add([me(1, T, "watching")]);
    view.topics([{ topic: 1, title: "Natalia", state: "", schedule: sched }]);
    view.open(1);
    expect(shown()).toEqual(["watching", "[strip]", "[composer]"]);
  });

  it("a row shows the time today and yesterday; before, the date and the time", () => {
    const { view, col } = setup();
    const time = (ts: number) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    const date = new Date(T * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    vi.setSystemTime((T + 24 * 3600) * 1000); // the next day
    try {
      view.add([me(1, T, "hi")]);
      view.topics([{ topic: 1, title: "Hi", state: "" } as never]);
      expect(col.querySelector(".fold time")?.textContent).toBe(time(T));
      vi.setSystemTime((T + 3 * 24 * 3600) * 1000);
      view.topics([{ topic: 1, title: "Hi", state: "" } as never]);
      expect(col.querySelector(".fold time")?.textContent).toBe(`${date} ${time(T)}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an open topic shows its prompt bar after the message box, no label; a row in the list its time", () => {
    const { view, col, composer } = setup();
    view.add([me(1, T, "hi")]);
    const prompt = { window: 1000, parts: [["system", 100], ["tools", 50], ["context", 50], ["topic", 200], ["request", 100]] };
    view.topics([{ topic: 1, title: "Hi", state: "", prompt } as never]);
    expect(col.querySelector(".prompt-bar")).toBeNull(); // closed: no bar
    expect(col.querySelector(".fold time")).not.toBeNull();
    view.open(1);
    expect(col.querySelector(".fold")).toBeNull();
    const row = col.querySelector(".prompt-line") as HTMLElement;
    expect(row.textContent).toBe(""); // no label: the numbers are its name and its tip
    expect(row.previousElementSibling).toBe(composer); // under the message box, inside the topic
    const bar = row.querySelector(".prompt-bar") as HTMLElement;
    const parts = [...bar.querySelectorAll(".part")] as HTMLElement[];
    expect(parts.map((p) => [p.className, p.style.width])).toEqual([
      ["part system", "10%"],
      ["part tools", "5%"],
      ["part context", "5%"],
      ["part topic", "20%"],
      ["part request", "10%"],
    ]);
    // its tip, wherever on the bar: the topic's number, then every part, its tokens and its share of the window
    expect(said(row)).toBe(
      [
        "Topic 1",
        "Context: 500 of 1,000 tokens (50%)",
        "System prompt: 100 (10%)",
        "Tool definitions: 50 (5%)",
        "Context: today, you, what sha remembers: 50 (5%)",
        "This topic's messages: 200 (20%)",
        "This request: 100 (10%)",
      ].join("\n"),
    );
    expect(row.tabIndex).toBe(0);
    // drawn (tips.ts): each part with its share, a stacked bar, what's left
    const drawn = row.dataset.tip === "" ? tipped(row) : null;
    expect(drawn?.querySelector(".tip-title")?.textContent).toBe("Topic 1");
    expect([...drawn!.querySelectorAll(".tip-stack .part")].map((p) => p.className)).toEqual(["part system", "part tools", "part context", "part topic", "part request"]);
    expect(drawn!.textContent).toContain("Messages200");
    expect(drawn!.querySelector(".tip-verdict")?.textContent).toBe("500 tokens left.");
    expect(parts.every((p) => !p.hasAttribute("data-tip"))).toBe(true);
  });

  it("the bar follows each model call mid-task, the cache share and the call's numbers in its tip", () => {
    const { view, col } = setup();
    view.add([me(1, T, "read the pages")]);
    view.topics([{ topic: 1, title: "Pages", state: "", prompt: { window: 1000, parts: [["system", 100]] } } as never]);
    view.open(1);
    const row = col.querySelector(".prompt-line") as HTMLElement;
    const widths = () => [...row.querySelectorAll(".part")].map((p) => [p.className, (p as HTMLElement).style.width]);
    view.context({ topic: 1, tokens: 400, window: 1000, parts: [["system", 100], ["request", 300]], cached: 380, new: 20, read: 875, write: 32, step: 2, steps: 40, cuts: 0, kept: 1, model: "qwen" });
    expect(col.querySelector(".prompt-line")).toBe(row); // the same element, updated in place: an open tip follows
    expect(widths()).toEqual([["part system", "10%"], ["part request", "30%"]]);
    expect(said(row).split("\n")).toEqual([
      "Topic 1",
      "Context: 400 of 1,000 tokens (40%)",
      "System prompt: 100 (10%)",
      "This request: 300 (30%)",
      "Last call: cached 380, new 20 (95% hit)",
      "Reading 875 tok/s, writing 32 tok/s",
      "Step 2 of 40",
      "Cuts: 0",
      "Kept results: 1",
      "Model: qwen",
    ]);
    // a for_each's item: the parent's prompt, the item's own call, and which one runs
    view.context({ topic: 1, tokens: 400, window: 1000, parts: [["system", 100], ["request", 300]], cached: 10, new: 790, step: 2, steps: 40, cuts: 1, kept: 2, sub: { n: 2, of: 5 } });
    expect(said(row)).toContain("(1% hit)");
    expect(said(row)).toContain("Sub-task 2 of 5 running");
    expect(said(row)).toContain("Cuts: 1");
    view.context({ topic: 1, tokens: 400, window: 1000, cuts: 3, unnoted: 1 }); // cut anyway: the model kept no notes
    expect(said(row)).toContain("Cuts: 3 (1 with no notes)");
    view.context({ topic: 1, tokens: 400, window: 1000, parts: [["system", 100], ["request", 300]], sub: { n: 1, of: 1 } }); // a delegate's
    expect(said(row)).toContain("Sub-task running");
    expect(said(row)).not.toContain("1 of 1");
    view.context({ topic: 1, tokens: 500, window: 1000, parts: [["system", 100], ["request", 400]], cached: 300, new: 200 });
    expect(said(row)).toContain("(60% hit)");
    expect(said(row)).not.toContain("Sub-task");
  });

  it("another topic's value waits for that topic to open", () => {
    const { view, col } = setup();
    view.add([me(1, T, "a"), me(2, T + 60, "b")]);
    view.open(1);
    view.context({ topic: 2, tokens: 300, window: 1000, parts: [["request", 300]], cached: 0, new: 300 });
    expect(col.querySelector(".prompt-line")).toBeNull(); // topic 1 has none
    view.open(2);
    expect(said(col.querySelector(".prompt-line") as HTMLElement)).toContain("(0% hit)");
  });

  it("with no call since the computer started, the tip shows the cache kept with the topic (SPEC §7.4.128)", () => {
    const { view, col } = setup();
    view.add([me(1, T, "hi")]);
    view.topics([{ topic: 1, title: "Hi", state: "", prompt: { window: 1000, parts: [["request", 500]], cached: 450, new: 50 } } as never]);
    view.open(1);
    const row = col.querySelector(".prompt-line") as HTMLElement;
    expect(said(row).split("\n")).toEqual(["Topic 1", "Context: 500 of 1,000 tokens (50%)", "This request: 500 (50%)", "Last call: cached 450, new 50 (90% hit)"]);
    view.context({ topic: 1, tokens: 500, window: 1000, parts: [["request", 500]], cached: 100, new: 400 }); // a new call wins
    expect(said(row)).toContain("Last call: cached 100, new 400 (20% hit)");
    expect(said(row)).not.toContain("90% hit");
  });

  it("no cache line when the topic kept none, or only half of it", () => {
    const { view, col } = setup();
    view.add([me(1, T, "hi")]);
    view.topics([{ topic: 1, title: "Hi", state: "", prompt: { window: 1000, parts: [["request", 500]], cached: 450 } } as never]);
    view.open(1);
    expect(said(col.querySelector(".prompt-line") as HTMLElement)).not.toContain("Last call");
  });

  it("drops what's before the history's start", () => {
    const { view, col } = setup();
    view.add([me(1, T, "old")]);
    view.dropBefore(100);
    expect(col.querySelectorAll(".fold, [data-seq]").length).toBe(0);
  });

  it("remake draws chosen items again (labels after the accounts arrive)", () => {
    const { view, col } = setup();
    view.add([sha(1, T, "in fe@example.com")]);
    view.open(1);
    const before = col.querySelector("[data-seq]");
    view.remake((it) => it.role === "sha");
    expect(col.querySelector("[data-seq]")).not.toBe(before);
  });
});

describe("scrolling (2026-11-29: a message in a collapsed topic pulled the chat to the bottom)", () => {
  const real = Element.prototype.getBoundingClientRect;
  afterEach(() => {
    Element.prototype.getBoundingClientRect = real;
  });
  /** A layout for jsdom: every row 100px tall, in document order, in a 300px scroller. */
  function layout(col: HTMLElement, scroller: HTMLElement) {
    const rows = () => [...col.querySelectorAll(".fold, .me, .sha, .card, .strip, .composer-in")] as HTMLElement[];
    let top = 0;
    Object.defineProperty(scroller, "clientHeight", { value: 300, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", { get: () => rows().length * 100, configurable: true });
    Object.defineProperty(scroller, "scrollTop", {
      get: () => top,
      set: (v: number) => (top = Math.max(0, Math.min(v, rows().length * 100 - 300))),
      configurable: true,
    });
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 300 }) as DOMRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const all = rows();
      const inside = all.map((r, i) => [r, i] as const).filter(([r]) => this === r || this.contains(r));
      if (!inside.length) return { top: 0, bottom: 0 } as DOMRect;
      return { top: inside[0][1] * 100 - top, bottom: (inside[inside.length - 1][1] + 1) * 100 - top } as DOMRect;
    };
    scroller.dispatchEvent(new Event("scroll")); // where it is now: what a browser says as the layout comes
    /** The person scrolls to v. */
    const at = (v: number) => {
      top = v;
      scroller.dispatchEvent(new Event("scroll"));
    };
    return { at, top: () => top, end: () => rows().length * 100 - 300 };
  }

  it("keeps what's on screen when another topic's line moves to the end", () => {
    const { col, scroller, view, shown } = setup();
    view.add([1, 2, 3, 4, 5, 6, 7, 8].map((t) => me(t, T + t, `topic ${t}`)));
    view.draw();
    const s = layout(col, scroller);
    const rowOf = (text: string) => shown().indexOf(text);
    const before = rowOf("▸topic 4");
    s.at(before * 100); // topic 4's line at the top of the screen, the chat's end out of sight
    view.add([sha(2, T + 50, "news in topic 2")]); // topic 2's line goes to the end
    view.invalidate();
    expect(rowOf("▸topic 2")).toBeGreaterThan(rowOf("▸topic 8"));
    expect(rowOf("▸topic 4") * 100 - s.top()).toBe(0); // still at the top of the screen
  });

  it("puts the list back where it was when the topic opened from it (2026-11-29: it jumped to the end)", () => {
    const { col, scroller, view, shown } = setup();
    view.add([1, 2, 3, 4, 5, 6, 7, 8].map((t) => me(t, T + t, `topic ${t}`)));
    view.add([2, 3, 4].map((k) => sha(3, T + 3 + k / 10, `reply ${k}`)));
    view.draw();
    const s = layout(col, scroller);
    const row = () => shown().indexOf("▸topic 3");
    s.at(row() * 100 - 100); // its row a row from the top, the list's end out of sight
    view.open(3);
    expect(s.top()).toBe(s.end()); // the page shows its end
    view.open(null);
    expect(row() * 100 - s.top()).toBe(100);
  });

  it("stays at the bottom when it was there: news in another topic, an answer, a line (2026-12-06)", () => {
    const { col, scroller, view } = setup();
    view.add([1, 2, 3, 4, 5, 6].map((t) => me(t, T + t, `topic ${t}`)));
    view.draw();
    const s = layout(col, scroller);
    s.at(s.end()); // at the bottom
    view.add([sha(1, T + 50, "news")]); // topic 1's line goes to the end
    expect(s.top()).toBe(s.end());
    view.open(1);
    expect(s.top()).toBe(s.end()); // a topic opens at its end
    view.add([sha(1, T + 60, "more"), { seq: 900, ts: T + 61, t: "act", text: "Read it", topic: 1 } as Item]);
    expect(s.top()).toBe(s.end());
  });

  it("scrolled up, doesn't move as items arrive below and lines change in place", () => {
    const { col, scroller, view, shown } = setup();
    view.add([1, 2, 3, 4, 5, 6].map((t) => me(t, T + t, `topic ${t}`)));
    view.add([sha(6, T + 7, "one"), sha(6, T + 8, "two"), { seq: 50, ts: T + 9, t: "act", text: "Looking", topic: 6, id: "a" } as Item]);
    view.open(6);
    const s = layout(col, scroller);
    const rowOf = (text: string) => shown().indexOf(text);
    s.at(rowOf("one") * 100 - 100); // reading up: the end below the screen
    const was = s.top();
    view.add([{ seq: 51, ts: T + 10, t: "act_state", id: "a", text: "Looked at 3 pages", topic: 6 } as Item]);
    view.add([sha(6, T + 11, "three"), sha(6, T + 12, "four")]);
    expect(s.top()).toBe(was);
    expect(rowOf("one") * 100 - s.top()).toBe(100);
  });

  it("keeps what's on screen when older history comes in above it", () => {
    const { col, scroller, view, shown } = setup();
    view.add([5, 6, 7, 8].map((t) => ({ ...me(t, T + t, `topic ${t}`), seq: 100 + t }) as Item));
    view.draw();
    const s = layout(col, scroller);
    s.at(100); // topic 6 at the top of the screen, the end below it
    const rowOf = (text: string) => shown().indexOf(text);
    expect(rowOf("▸topic 6") * 100 - s.top()).toBe(0);
    view.add([1, 2, 3].map((t) => ({ ...me(t, T + t, `topic ${t}`), seq: t }) as Item)); // older, above
    expect(rowOf("▸topic 1")).toBe(0);
    expect(rowOf("▸topic 6") * 100 - s.top()).toBe(0); // still at the top of the screen
  });

  it("goes to the end when the person sends a message, from anywhere", () => {
    const { col, scroller, view } = setup();
    view.add([1, 2, 3, 4, 5, 6].map((t) => me(t, T + t, `topic ${t}`)));
    view.open(2);
    const s = layout(col, scroller);
    s.at(0);
    view.sending("c1", Object.assign(document.createElement("div"), { className: "me", textContent: "hi" }), 2);
    expect(s.top()).toBe(s.end());
  });
});

it("keeps a message not delivered yet in sight under its topic's line in the list", () => {
  const { view, shown } = setup();
  view.add([me(1, T, "one"), me(2, T + 1, "two")]);
  view.open(1);
  view.sending("c1", Object.assign(document.createElement("div"), { className: "me", textContent: "on its way" }), 1);
  view.open(null);
  expect(shown()).toEqual(["▸one", "on its way", "▸two"]); // the message box is in the bar at the bottom
});

it("puts a dot on a collapsed topic with something new, and takes it off once seen (SPEC §4.1 \"Seen\")", () => {
  const { view, col } = setup();
  view.add([me(1, T, "one"), sha(1, T + 1, "the answer"), me(2, T + 2, "two")]);
  const dots = () => [...col.querySelectorAll(".fold")].map((el) => !!el.querySelector(".new-dot"));
  expect(dots()).toEqual([true, false]);
  view.seen(1, 2); // seen on the phone
  expect(dots()).toEqual([false, false]);
});

describe("the switch between the list and a topic (SPEC §7.4.90, §7.4.92)", () => {
  afterEach(() => {
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    vi.unstubAllGlobals();
  });
  function fades(reduced = false) {
    const runs: { el: Element; frames: Keyframe[]; opts: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn> }[] = [];
    (HTMLElement.prototype as { animate?: unknown }).animate = function (this: Element, frames: Keyframe[], opts: KeyframeAnimationOptions) {
      const run = { el: this, frames, opts, cancel: vi.fn() };
      runs.push(run);
      return run as unknown as Animation;
    };
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q.includes("reduce") }));
    return runs;
  }

  it("fades the column in on open and on close, opacity only, short; not on the first draw or a redraw", () => {
    const runs = fades();
    const { view, col } = setup();
    view.add([me(1, T, "one"), me(2, T + 1, "two")]);
    expect(runs).toHaveLength(0);
    view.open(1);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.el).toBe(col);
    expect(runs[0]!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]); // no transform: nothing moves or scales
    expect(runs[0]!.opts.duration).toBe(FADE_MS);
    expect(FADE_MS).toBeLessThanOrEqual(180);
    view.add([sha(1, T + 2, "answer")]);
    view.open(2); // a topic to another: still a page
    expect(runs).toHaveLength(1);
    view.open(null);
    expect(runs).toHaveLength(2);
    expect(runs[0]!.cancel).toHaveBeenCalled(); // a second switch ends the first at once
  });

  it("with reduced motion, a shorter fade only", () => {
    const runs = fades(true);
    const { view } = setup();
    view.add([me(1, T, "one")]);
    view.open(1);
    expect(runs[0]!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(runs[0]!.opts.duration).toBe(FADE_MS_REDUCED);
  });

  it("without the Web Animations API, switches at once", () => {
    const { view, shown } = setup();
    view.add([me(1, T, "one")]);
    view.open(1);
    expect(shown()).toEqual(["one", "[composer]"]);
  });
});
