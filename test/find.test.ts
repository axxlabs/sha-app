// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
import { afterEach, describe, expect, it } from "vitest";
import { finder, hits, mark, phraseOf, unmark } from "../src/find";
import type { Item } from "../src/store";
import { chatView } from "../src/view";

const T = new Date(2026, 10, 24, 10, 0).getTime() / 1000;
let n = 0;
const msg = (topic: number, ts: number, text: string, role = "sha") => ({ seq: ++n, ts, t: "msg", role, text, topic }) as Item;

/** A chat whose messages are drawn as Markdown would: links and code in them. */
function setup() {
  n = 0;
  document.body.replaceChildren();
  const col = document.createElement("div");
  const scroller = document.createElement("main");
  scroller.append(col);
  const composer = document.createElement("form");
  composer.className = "composer-in";
  const message = document.createElement("textarea");
  composer.append(message);
  const footer = document.createElement("footer");
  const box = document.createElement("input");
  box.type = "search";
  let cleared = 0;
  const clear = () => {
    cleared++;
    box.value = "";
    box.dispatchEvent(new Event("input"));
    view.filter(null);
  };
  const find = finder(box, col, clear);
  document.body.append(box, find.el, scroller, footer);
  const view = chatView({
    col,
    scroller,
    working: document.createElement("div"),
    composer,
    footer,
    node: (it) => {
      if (it.t !== "msg") return null;
      const el = document.createElement("div");
      el.className = String(it.role);
      // as markdown.ts draws: the text as HTML, only in this test
      el.innerHTML = String(it.text);
      return el;
    },
    resolve: () => undefined,
    dayLabel: (ts) => new Date(ts * 1000).toDateString(),
    busy: () => false,
    busyTopic: () => null,
    waking: () => null,
    behind: () => 0,
    frame: (fn) => fn(),
    drawn: () => find.refresh(),
  });
  const type = (q: string) => {
    box.value = q;
    box.dispatchEvent(new Event("input"));
    view.filter(q.trim() ? view.localMatches(q) : null, q);
  };
  const key = (target: EventTarget, k: string, o: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
    target.dispatchEvent(e);
    return e;
  };
  const count = () => (find.el.querySelector(".find-count") as HTMLElement).textContent;
  const current = () => col.querySelector(".current");
  const [prev, next] = [...find.el.querySelectorAll("button")];
  return { view, col, box, find, type, key, count, current, prev: prev!, next: next!, message, cleared: () => cleared };
}

afterEach(() => document.body.replaceChildren());

describe("the filter's phrase, marked (SPEC §7.4 Filter)", () => {
  it("finds the phrase, case and accents ignored, in the text's own characters", () => {
    expect(hits("Book the Café Rouge, café!", "cafe")).toEqual([[9, 13], [21, 25]]);
    expect(hits("nothing", "")).toEqual([]);
  });

  it("two words are one phrase: never either word alone, any run of spaces between them", () => {
    const p = phraseOf("  Café   ROUGE ");
    expect(p).toBe("cafe rouge");
    expect(hits("Book the Café  Rouge, café!", p)).toEqual([[9, 20]]); // the whole phrase, one mark
    expect(hits("rouge cafe, a cafe in rouge", p)).toEqual([]);
    expect(hits("a.b a-b", phraseOf("a.b"))).toEqual([[0, 3]]); // literal, not a pattern
    const el = document.createElement("div");
    el.textContent = "The Café Rouge, not the cafe";
    mark(el, p);
    expect([...el.querySelectorAll("mark.hit")].map((m) => m.textContent)).toEqual(["Café Rouge"]);
  });

  it("marks text only: a link's address and code stay as they were, and unmarking gives the text back", () => {
    const el = document.createElement("div");
    el.innerHTML = 'See <a href="https://cafe.example/cafe">the cafe page</a> and <code>cafe()</code>.';
    const before = el.innerHTML;
    mark(el, "cafe");
    expect(el.querySelector("a")!.getAttribute("href")).toBe("https://cafe.example/cafe");
    expect(el.querySelector("a mark.hit")!.textContent).toBe("cafe");
    expect(el.querySelector("code")!.textContent).toBe("cafe()");
    expect(el.querySelector("code mark.hit")).not.toBeNull();
    expect(el.textContent).toBe("See the cafe page and cafe().");
    unmark(el);
    expect(el.innerHTML).toBe(before);
  });
});

describe("the filter inside a topic and ▲ ▼ (SPEC §7.4 Filter)", () => {
  function chat() {
    const s = setup();
    s.view.add([
      msg(1, T, "Book the Café Rouge", "me"),
      msg(1, T + 60, 'Booked: <a href="https://rouge.example/cafe">Cafe Rouge</a>, ask for <code>cafe-8</code>'),
      msg(2, T + 120, "parcel tracking", "me"),
      msg(3, T + 180, "a cafe near work", "me"),
    ]);
    s.view.topics([
      { topic: 1, title: "Dinner", state: "" },
      { topic: 2, title: "Parcel", state: "" },
      { topic: 3, title: "Cafe hunt", state: "" },
    ]);
    return s;
  }

  it("marks the words in the open topic's messages, never breaking links or code, and clearing takes them out", () => {
    const { view, col, type } = chat();
    view.open(1);
    type("CAFE");
    const marks = [...col.querySelectorAll("mark.hit")].map((m) => m.textContent);
    expect(marks).toEqual(["Café", "Cafe", "cafe", "Cafe"]); // topic 1's messages, then topic 3's title
    const a = col.querySelector("a")!;
    expect(a.getAttribute("href")).toBe("https://rouge.example/cafe");
    expect(a.textContent).toBe("Cafe Rouge");
    expect(col.querySelector("code")!.textContent).toBe("cafe-8");
    type("");
    expect(col.querySelectorAll("mark.hit").length).toBe(0);
    expect(a.textContent).toBe("Cafe Rouge");
    expect(a.childNodes.length).toBe(1); // one text node again
  });

  it("goes from match to match in order, round at both ends, saying which of how many", () => {
    const { view, type, count, current, prev, next } = chat();
    view.open(1);
    type("cafe");
    expect(count()).toBe("4");
    expect(prev.disabled || next.disabled).toBe(false);
    next.click();
    expect(count()).toBe("1 of 4");
    expect(current()!.textContent).toBe("Café");
    next.click();
    next.click();
    next.click();
    expect(count()).toBe("4 of 4");
    expect(current()!.closest(".fold .title")).not.toBeNull(); // topic 3's title
    next.click();
    expect(count()).toBe("1 of 4"); // round to the first
    prev.click();
    expect(count()).toBe("4 of 4"); // and back round to the last
    expect(current()!.classList.contains("hit")).toBe(true);
  });

  it("a collapsed topic's messages aren't stops: only what shows counts", () => {
    const { type, count, next, current, col } = chat();
    type("parcel");
    expect([...col.querySelectorAll("mark.hit")].map((m) => m.textContent)).toEqual(["Parcel"]); // its title
    expect(count()).toBe("1");
    type("parcel tracking"); // only in topic 2's message, and topic 2 is collapsed // only in topic 2's message, and topic 2 is collapsed
    expect(count()).toBe("0");
    next.click();
    expect(current()).toBeNull();
    expect(col.querySelector(".fold.current")).toBeNull();
  });

  it("counts again when a topic opens or closes, staying at the nearest match after where it was", () => {
    const { view, type, count, next, current } = chat();
    type("cafe");
    expect(count()).toBe("1"); // topic 3's title; topic 1's messages are folded away
    view.open(1);
    expect(count()).toBe("4"); // its messages show: three more
    next.click();
    next.click();
    expect(count()).toBe("2 of 4");
    expect(current()!.textContent).toBe("Cafe"); // in topic 1's second message
    view.open(null); // closed: its marks are gone, the next one shown is topic 3's title
    expect(count()).toBe("1 of 1");
    expect(current()!.closest(".fold .title")).not.toBeNull();
  });

  it("matches inside something closed in a message aren't stops until it opens", async () => {
    const s = setup();
    s.view.add([msg(1, T, "cafe <div class='steps-body' hidden>cafe and cafe</div>", "me")]);
    s.view.topics([{ topic: 1, title: "Lunch", state: "" }]);
    s.view.open(1);
    s.type("cafe");
    expect(s.count()).toBe("1");
    (s.col.querySelector(".steps-body") as HTMLElement).hidden = false;
    await Promise.resolve(); // the observer
    expect(s.count()).toBe("3");
  });

  it("no matches: 0, and the buttons do nothing", () => {
    const { type, count, prev, next, box } = chat();
    expect(prev.disabled && next.disabled).toBe(true); // empty filter
    expect((box.nextElementSibling!.querySelector(".find-count") as HTMLElement).hidden).toBe(true);
    type("zebra");
    expect(count()).toBe("0");
    expect(prev.disabled && next.disabled).toBe(true);
  });

  it("keeps the current match when drawn again", () => {
    const { view, type, count, next, current } = chat();
    view.open(1);
    type("cafe");
    for (let i = 0; i < 4; i++) next.click(); // topic 3's title: made anew at each draw
    view.add([msg(2, T + 240, "parcel came", "sha")]); // something arrives: drawn again
    expect(count()).toBe("4 of 4");
    expect(current()!.closest(".fold .title")).not.toBeNull();
  });

  it("keys in the field: ↓ and Enter next, ↑ and Shift+Enter back, Escape clears and leaves", () => {
    const { view, type, count, key, box, cleared } = chat();
    view.open(1);
    type("cafe");
    box.focus();
    expect(key(box, "ArrowDown").defaultPrevented).toBe(true);
    expect(count()).toBe("1 of 4");
    key(box, "Enter");
    expect(count()).toBe("2 of 4");
    key(box, "ArrowUp");
    expect(count()).toBe("1 of 4");
    key(box, "Enter", { shiftKey: true });
    expect(count()).toBe("4 of 4");
    key(box, "Escape");
    expect(cleared()).toBe(1);
    expect(box.value).toBe("");
    expect(document.activeElement).not.toBe(box);
  });

  it("anywhere: Ctrl/Cmd+F and Alt+F go to the field, Ctrl+G next and Ctrl+Shift+G back; never a bare key, nor in the message box", () => {
    const { view, type, count, key, box, message } = chat();
    view.open(1);
    box.value = "old";
    expect(key(document.body, "f", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(box);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, 3]);
    box.blur();
    key(document.body, "ƒ", { altKey: true, code: "KeyF" });
    expect(document.activeElement).toBe(box);
    box.blur();
    type("cafe");
    key(document.body, "g", { ctrlKey: true });
    expect(count()).toBe("1 of 4");
    key(document.body, "g", { metaKey: true });
    expect(count()).toBe("2 of 4");
    key(document.body, "G", { ctrlKey: true, shiftKey: true });
    expect(count()).toBe("1 of 4");
    for (const k of ["F3", "/", "Enter", "n"]) expect(key(document.body, k).defaultPrevented).toBe(false);
    expect(count()).toBe("1 of 4");
    message.focus();
    expect(key(message, "g", { ctrlKey: true }).defaultPrevented).toBe(false); // typing a message: the browser's
    expect(count()).toBe("1 of 4");
    expect(key(message, "f", { ctrlKey: true }).defaultPrevented).toBe(true); // but Ctrl+F still goes to the filter
    expect(document.activeElement).toBe(box);
  });

  it("the buttons are named thin chevrons, without title attributes", () => {
    const { prev, next } = setup();
    expect(prev.querySelector("svg path") && next.querySelector("svg path")).not.toBeNull();
    expect(prev.textContent + next.textContent).toBe("");
    expect(prev.getAttribute("aria-label")).toBe("Previous match");
    expect(next.getAttribute("aria-label")).toBe("Next match");
    expect(prev.hasAttribute("title") || next.hasAttribute("title")).toBe(false);
  });
});
