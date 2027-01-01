// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
//
// Safe Markdown for sha's replies: no raw HTML, no remote images (they would leak that you read
// the message), links only http(s) and mailto, opened without a referrer.

import MarkdownIt from "markdown-it";
import { PLACES, PLACE_PREFIX } from "./places";

const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
md.disable(["image", "lheading"]);
// A heading reads as a bold line in a chat bubble, not a page title (the computer leaves the model's words alone).
md.renderer.rules.heading_open = () => "<p><strong>";
md.renderer.rules.heading_close = () => "</strong></p>\n";

const SAFE_LINK = /^(https?:|mailto:)/i;
const REPLY = /^#/;
const escape = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
md.validateLink = (url: string) => SAFE_LINK.test(url.trim()) || REPLY.test(url);

const defaultLinkOpen = md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet("target", "_blank");
  tokens[idx].attrSet("rel", "noopener noreferrer nofollow");
  return defaultLinkOpen(tokens, idx, options, env, self);
};

const CODE_SPAN_OR_REPLY_TARGET = /(`+)[^`][^]*?\1(?!`)|\]\(#reply[:\s][^)\n]*\)/g;
md.core.ruler.before("inline", "reply_targets", (state) => {
  for (const block of state.tokens) if (block.type === "inline") block.content = block.content.replace(CODE_SPAN_OR_REPLY_TARGET, (found) => (found.startsWith("`") ? found : "](#reply)"));
});
md.core.ruler.push("reply_links", (state) => {
  for (const block of state.tokens) {
    if (block.type !== "inline" || !block.children) continue;
    const out: typeof block.children = [];
    const kids = block.children;
    for (let i = 0; i < kids.length; i++) {
      if (kids[i].type !== "link_open" || !REPLY.test(String(kids[i].attrGet("href")))) {
        out.push(kids[i]);
        continue;
      }
      const href = String(kids[i].attrGet("href"));
      let label = "";
      while (++i < kids.length && kids[i].type !== "link_close") label += kids[i].type.endsWith("break") ? " " : kids[i].content;
      const place = href.startsWith(PLACE_PREFIX) ? href.slice(PLACE_PREFIX.length) : null;
      const link = new state.Token(place === null ? "reply_link" : Object.hasOwn(PLACES, place) ? "place_link" : "text", "", 0);
      link.content = label.replace(/\s+/g, " ").trim();
      link.meta = { place };
      out.push(link);
    }
    block.children = out;
  }
});
md.renderer.rules.reply_link = (tokens, idx) => (tokens[idx].content ? `<span class="reply-link">${escape(tokens[idx].content)}</span>` : "");
md.renderer.rules.place_link = (tokens, idx) =>
  tokens[idx].content ? `<span class="place" role="link" tabindex="0" aria-label="${escape(tokens[idx].content)}" data-place="${escape(String(tokens[idx].meta?.place))}">${escape(tokens[idx].content)}</span>` : "";
const ADDRESS_LIKE = /^(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}(?:[/:?#]|$)/iu;

const HOST_LIKE = /(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}/gu;
const FULL_STOPS = /[\u3002\uff0e\uff61]/g;

function namesAnotherHost(label: string, target: string): boolean {
  const written = label.normalize("NFKC").replace(FULL_STOPS, ".").trim();
  if (ADDRESS_LIKE.test(written)) return hostOf(written) !== target;
  return (written.match(HOST_LIKE) ?? []).some((name) => hostOf(name) !== target);
}

function hostOf(address: string): string | null {
  try {
    return new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

md.core.ruler.push("link_hosts", (state) => {
  for (const block of state.tokens) {
    if (block.type !== "inline" || !block.children) continue;
    const out: typeof block.children = [];
    let target: string | null = null;
    let label = "";
    for (const t of block.children) {
      out.push(t);
      if (t.type === "link_open") {
        target = /^https?:/i.test(String(t.attrGet("href"))) ? hostOf(String(t.attrGet("href"))) : null;
        label = "";
      } else if (t.type === "link_close" && target !== null) {
        if (namesAnotherHost(label, target)) {
          const host = new state.Token("text", "", 0);
          host.content = ` (${target})`;
          out.push(host);
        }
        target = null;
      } else if (target !== null) label += t.content;
    }
    block.children = out;
  }
});
md.core.ruler.push("table_align", (state) => {
  for (const token of state.tokens) {
    const align = String(token.attrGet("style") ?? "").replace("text-align:", "");
    if (align) token.attrs = [["data-align", align]];
  }
});

// Labels: every email address in a reply shows as a small tag, not plain text or a mail link;
// the person's own connected accounts in another colour, so "in fe@work.com" stands out from someone else's
// address. Decided here, from the addresses the computer sent; the model only writes the address.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
md.renderer.rules.email_label = (tokens, idx) => `<span class="label" data-tip="Email address" tabindex="0">${escape(tokens[idx].content)}</span>`;
md.core.ruler.push("email_labels", (state) => {
  const label = (address: string) => {
    const tok = new state.Token("email_label", "", 0);
    tok.content = address;
    return tok;
  };
  const text = (content: string) => {
    const tok = new state.Token("text", "", 0);
    tok.content = content;
    return tok;
  };
  for (const block of state.tokens) {
    if (block.type !== "inline" || !block.children) continue;
    const out: typeof block.children = [];
    const kids = block.children;
    for (let i = 0; i < kids.length; i++) {
      const t = kids[i];
      // A mailto: link (linkify makes one of every address): the whole link becomes the tag.
      const href = t.type === "link_open" ? String(t.attrGet("href") ?? "") : "";
      if (href.toLowerCase().startsWith("mailto:")) {
        out.push(label(safeDecode(href.slice(7)))); // a malformed one (%E0%A4%A) stays as written
        while (i < kids.length && kids[i].type !== "link_close") i++;
        continue;
      }
      if (t.type !== "text" || !t.content.includes("@")) {
        out.push(t);
        continue;
      }
      let last = 0;
      for (const m of t.content.matchAll(EMAIL)) {
        if (m.index > last) out.push(text(t.content.slice(last, m.index)));
        out.push(label(m[0]));
        last = m.index + m[0].length;
      }
      if (last < t.content.length) out.push(text(t.content.slice(last)));
    }
    block.children = out;
  }
});

// The app's own dates: day headings, message times, as "Wed, 2 of Dec".
// A reply's dates show as sha wrote them (its date labels went 2026-11-29).
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A date as "Wed, 2 of Dec"; the year only when it isn't this year. */
export function formatDate(d: Date, now = new Date()): string {
  const year = d.getFullYear();
  const other = year !== now.getFullYear() ? ` ${year}` : "";
  return `${WD[d.getDay()]}, ${d.getDate()} of ${MON[d.getMonth()]}${other}`;
}

export function shortDay(d: Date, now = new Date()): string {
  return `${WD[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ""}`;
}

export function render(text: string): string {
  return md.render(text);
}

/** A message of sha in the voice topic: what sha says, and what it puts on the screen. One that has no `say` is all said. */
export function voiceParts(it: Record<string, unknown>): { say: string; shown: string } {
  const text = String(it.text ?? "");
  return typeof it.say === "string" ? { say: it.say, shown: text.slice(it.say.length).trim() } : { say: text, shown: "" };
}

export function tagAccounts(el: HTMLElement, accounts: string[]): void {
  const mine = new Set(accounts.map((a) => a.toLowerCase()));
  for (const label of el.querySelectorAll<HTMLElement>(".label")) {
    const own = mine.has((label.textContent ?? "").toLowerCase());
    label.classList.toggle("mine", own);
    label.dataset.tip = own ? "Your account" : "Email address";
  }
}

/** decodeURIComponent, or the text as it is when it isn't valid percent-encoding: a reply must always draw. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
