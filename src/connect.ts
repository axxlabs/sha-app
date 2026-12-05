// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Settings → Connections → Connect (SPEC §3.4 "Connecting"): the person connects their own Google account. The
// computer makes the sign-in link; after Google, the phone lands on a page that doesn't load (127.0.0.1), and its
// address is pasted back here. The app only ever gets the link and the address, never a token.
import { h, tip } from "./dom";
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
  expired: "That sign-in expired. Tap Connect to start again.",
  state: "That address is from another sign-in. Paste the one from this sign-in, or tap Connect again.",
  denied: "Google's page was cancelled. Nothing was connected.",
  refused: "Google refused the sign-in. Tap Connect to try again.",
  no_scopes: "Nothing was ticked on Google's page, so nothing was connected.",
  no_refresh: "Google didn't give a lasting sign-in. Remove sha at myaccount.google.com/permissions, then connect again.",
  bad_services: "Tick at least one.",
};

type Send = (message: object) => Promise<boolean>;

/** The Connect part of Settings → Connections. `name`: the person, for the computer's command an older sha needs. */
export function connectView(send: Send, name: string) {
  const boxes = SERVICES.map(([id, label]) => {
    const box = h("input", { type: "checkbox", value: id, checked: "" }) as HTMLInputElement;
    return h("label", { class: "service" }, box, label);
  });
  const connect = h("button", { class: "btn primary", type: "button" }, "Connect");
  tip(connect, "Sign in with Google. Your mail stays between Google and your computer.", { press: true });
  const status = h("p", { class: "fine", role: "status", hidden: "" });
  const open = h("a", { class: "btn primary", target: "_blank", rel: "noopener noreferrer" }, "Open Google") as HTMLAnchorElement;
  const paste = h("input", { type: "url", placeholder: "http://127.0.0.1…", "aria-label": "Address of the page that didn't load", autocomplete: "off" }) as HTMLInputElement;
  const finish = h("button", { class: "btn primary", type: "button" }, "Finish");
  const cancel = h("button", { class: "btn", type: "button" }, "Cancel");
  const start = h("div", { class: "connect" }, h("div", { class: "row" }, h("span", { class: "services" }, ...boxes), connect));
  const steps = h(
    "div",
    { class: "connect", hidden: "" },
    h("p", { class: "fine" }, "1. Sign in with Google and tick what sha may use."),
    h("div", { class: "row" }, open),
    h("p", { class: "fine" }, "2. The last page won't load. Copy its address (it starts with http://127.0.0.1) and paste it here."),
    paste,
    h("div", { class: "row" }, cancel, finish),
  );
  const el = h("div", {}, start, steps, status);
  let waiting: "" | "start" | "finish" = ""; // what the computer is answering

  const say = (text: string) => {
    status.textContent = text;
    status.hidden = !text;
  };
  const show = (step: "start" | "steps") => {
    start.hidden = step !== "start";
    steps.hidden = step !== "steps";
    connect.disabled = finish.disabled = false;
  };

  connect.onclick = async () => {
    const services = boxes.map((b) => b.querySelector("input") as HTMLInputElement).filter((b) => b.checked).map((b) => b.value);
    if (!services.length) return say(ERRORS.bad_services);
    connect.disabled = true;
    waiting = "start";
    say("Asking your computer…");
    if (!(await send({ t: "connect_start", services }))) {
      waiting = "";
      connect.disabled = false;
      say(OFFLINE);
    }
  };
  // In the installed app, the phone's own browser: its address bar is where the address gets copied (links.ts).
  open.onclick = (e) => {
    if (!standalone()) return;
    const url = externalUrl(open.href, platform(navigator.userAgent, navigator.maxTouchPoints));
    if (url === open.href) return;
    e.preventDefault();
    location.href = url;
  };
  finish.onclick = async () => {
    const redirect = paste.value.trim();
    if (!redirect) return say("Paste the address first.");
    finish.disabled = true;
    waiting = "finish";
    say("Connecting…");
    if (!(await send({ t: "connect_finish", redirect }))) {
      waiting = "";
      finish.disabled = false;
      say(OFFLINE);
    }
  };
  cancel.onclick = () => {
    waiting = "";
    show("start");
    say("");
  };

  return {
    el,
    /** The computer's answer: the link, the address connected, or why not. */
    onReply(r: ConnectReply) {
      waiting = "";
      if (r.url) {
        open.href = r.url;
        paste.value = "";
        show("steps");
        say("");
      } else if (r.email) {
        show("start");
        say(`Connected ${r.email}.`);
      } else {
        const keep = r.error === "state"; // a wrong paste: the sign-in still waits for the right one
        show(keep ? "steps" : "start");
        say(ERRORS[r.error ?? ""] ?? "That didn't work. Tap Connect to try again.");
      }
    },
    /** The computer didn't know the message: a sha from before Connect in the app. True if it was ours. */
    onUnknown(): boolean {
      if (!waiting) return false;
      waiting = "";
      show("start");
      say(`sha on your computer can't connect from here yet: update it, or run \`sha mail connect ${name}\` there.`);
      return true;
    },
  };
}
