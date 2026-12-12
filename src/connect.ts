// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Settings → Connections → Add (SPEC §3.4.42-45): the person connects their own Google account. The
// computer makes the sign-in link; after Google, the phone lands on a page that doesn't load (127.0.0.1), and its
// address is pasted back here. The app only ever gets the link and the address, never a token.
import { ICONS, h, icon, openSheet, tip } from "./dom";
import { externalUrl, platform, standalone } from "./links";

/** Google's services, as `sha mail connect --services` names them, in its order; all three by default. */
export const SERVICES: [id: string, name: string][] = [
  ["gmail", "Gmail"],
  ["calendar", "Calendar"],
  ["drive", "Drive"],
];

export interface ConnectReply {
  url?: string;
  email?: string;
  error?: string;
}

const OFFLINE = "Your computer is offline: try again when it's back.";
const ERRORS: Record<string, string> = {
  no_client: "Google isn't set up on your computer yet. Run `sha mail setup` there first (`sha mail --help` has the steps).",
  expired: "That sign-in expired. Tap Add to start again.",
  state: "That address is from another sign-in. Paste the one from this sign-in.",
  denied: "Google's page was cancelled. Nothing was connected.",
  refused: "Google refused the sign-in. Tap Add to try again.",
  no_scopes: "Nothing was ticked on Google's page, so nothing was connected.",
  no_refresh: "Google didn't give a lasting sign-in. Remove sha at myaccount.google.com/permissions, then add it again.",
  bad_services: "Tick at least one.",
};
const FAILED = "That didn't work. Tap Add to try again.";

type Send = (message: object) => Promise<boolean>;

const status = () => h("p", { class: "fine", role: "status", hidden: "" });
const say = (el: HTMLElement, text: string) => {
  el.textContent = text;
  el.hidden = !text;
};

/** The last row of Settings → Connections: "Google account" with Add, which opens the sign-in sheet. `name`: the
 * person, for the computer's command an older sha needs. */
export function connectView(send: Send, name: string) {
  const add = h("button", { class: "btn", type: "button" }, "Add");
  tip(add, "Sign in with Google. Mail stays between Google and the computer.", { press: true });
  const note = h("small", {}, "Gmail, Calendar, Drive");
  const after = status(); // why a sign-in ended, under the row whose Add starts the next one
  const el = h("div", {}, h("div", { class: "row account" }, h("span", {}, "Google account", note), add), after);
  let sheet: ReturnType<typeof addSheet> | null = null;
  let waiting: "" | "start" | "finish" = ""; // what the computer is answering

  /** The sheet ends: closed, connected, or a sign-in that can't go on (`why`, under the row). */
  const end = (why = "") => {
    waiting = "";
    const s = sheet;
    sheet = null;
    s?.shut();
    say(after, why);
  };

  function addSheet() {
    const chips = SERVICES.map(([id, label]) => h("button", { type: "button", "aria-pressed": "true", value: id }, label));
    const open = h("a", { class: "btn primary", target: "_blank", rel: "noopener noreferrer" }, "Open Google") as HTMLAnchorElement;
    const paste = h("input", { type: "url", placeholder: "http://127.0.0.1…", "aria-label": "Address of the page that didn't load", autocomplete: "off" }) as HTMLInputElement;
    const cancel = h("button", { class: "btn", type: "button" }, "Cancel");
    const finish = h("button", { class: "btn primary", type: "button" }, "Finish");
    const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
    const one = status();
    const two = status();
    const content = h(
      "div",
      { class: "sheet-in connect" },
      h("header", {}, h("h2", {}, "Add Google account"), close),
      h("div", { class: "chips", role: "group", "aria-label": "Services" }, ...chips),
      h(
        "ol",
        { class: "steps" },
        h("li", {}, h("p", {}, "Sign in, tick what sha may use."), open, one),
        h("li", {}, h("p", {}, "Last page won't load. Paste its address:"), paste, two),
      ),
      h("div", { class: "actions" }, cancel, finish),
    );

    // A sign-in for the services that are on; again whenever they change (the computer keeps only the latest).
    const start = async () => {
      open.removeAttribute("href");
      const services = chips.filter((c) => c.getAttribute("aria-pressed") === "true").map((c) => c.value);
      if (!services.length) return say(one, ERRORS.bad_services);
      waiting = "start";
      say(one, "Asking your computer…");
      if (!(await send({ t: "connect_start", services })) && waiting === "start") {
        waiting = "";
        say(one, OFFLINE);
      }
    };
    for (const c of chips)
      c.onclick = () => {
        c.setAttribute("aria-pressed", String(c.getAttribute("aria-pressed") !== "true"));
        void start();
      };
    // No link yet (offline, or still asking): a tap asks again. In the installed app, the phone's own browser:
    // its address bar is where the address gets copied (links.ts).
    open.onclick = (e) => {
      if (!open.href) {
        e.preventDefault();
        if (waiting !== "start") void start();
        return;
      }
      if (!standalone()) return;
      const url = externalUrl(open.href, platform(navigator.userAgent, navigator.maxTouchPoints));
      if (url === open.href) return;
      e.preventDefault();
      location.href = url;
    };
    finish.onclick = async () => {
      const redirect = paste.value.trim();
      if (!redirect) return say(two, "Paste the address first.");
      finish.disabled = true;
      waiting = "finish";
      say(two, "Connecting…");
      if (!(await send({ t: "connect_finish", redirect })) && waiting === "finish") {
        waiting = "";
        finish.disabled = false;
        say(two, OFFLINE);
      }
    };
    cancel.onclick = close.onclick = () => end();
    const { shut } = openSheet("Add Google account", content, () => sheet && end()); // Escape: as Cancel
    void start();
    return {
      shut,
      link(url: string) {
        open.href = url;
        say(one, "");
      },
      /** A wrong paste: the sign-in still waits for the right one. */
      wrong(text: string) {
        finish.disabled = false;
        say(two, text);
      },
    };
  }

  add.onclick = () => {
    say(after, "");
    sheet ??= addSheet();
  };

  return {
    el,
    /** Whether any account is connected: the row says what Add gives, or that nothing is. */
    connected(any: boolean) {
      note.textContent = any ? "Gmail, Calendar, Drive" : "Not connected";
    },
    /** The computer's answer: the link, the address connected (its row follows), or why not. */
    onReply(r: ConnectReply) {
      waiting = "";
      if (!sheet) return; // closed: that sign-in was cancelled
      if (r.url) sheet.link(r.url);
      else if (r.email) end();
      else if (r.error === "state") sheet.wrong(ERRORS.state);
      else end(ERRORS[r.error ?? ""] ?? FAILED);
    },
    /** The computer didn't know the message: a sha from before Connect in the app. True if it was ours. */
    onUnknown(): boolean {
      if (!waiting) return false;
      end(`sha on your computer can't connect from here yet: update it, or run \`sha mail connect ${name}\` there.`);
      return true;
    },
    /** Settings closed: the sheet goes too. */
    close() {
      if (sheet) end();
    },
  };
}
