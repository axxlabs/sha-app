// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
//
// The computer's release against the gateway's and this app's. A computer on another numbered
// release than its gateway is in wrong-version mode: it serves nothing and answers every message with
// `error` `wrong_version`; the app then shows only why and what to do. This app behind the computer: the same
// screen, with Reload, and nothing else works.

import { h } from "./dom";

/** What the computer says in wrong-version mode: both releases and, when it is the one behind, its update. */
export interface WrongVersion {
  computer: number;
  gateway: number;
  update: string; // off | asked | fetching | waiting | installing | retrying | failed; "": not said (it is ahead)
  next: number; // the next try's time (epoch seconds), with `retrying`
  reason: string; // why the last try didn't complete, with `retrying` and `failed`; "": not said
}

/** Version-mismatch mode, and which side is behind: the computer or the gateway (the computer's own mode), or
 * this app (a sync names a newer computer release). */
export type Mismatch = ({ behind: "computer" | "gateway" } & WrongVersion) | { behind: "app"; app: number; computer: number };

export type VersionState = { kind: "ok" } | ({ kind: "wrong" } & Mismatch);

/** The frames this app sends in the mode: the handshake only, and what the computer still answers in its own. */
export function sendsInMode(m: Mismatch, t: string): boolean {
  return t === "hello" || t === "sync_request" || (m.behind !== "app" && (t === "devices_request" || t === "revoke_device"));
}

const release = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** An `error` `wrong_version` message's content; null when it doesn't name two different releases. */
export function wrongVersion(msg: { [k: string]: unknown }): Mismatch | null {
  if (!release(msg.computer) || !release(msg.gateway) || msg.computer === msg.gateway) return null;
  const behind = msg.computer < msg.gateway ? "computer" : "gateway";
  return { behind, computer: msg.computer, gateway: msg.gateway, update: typeof msg.update === "string" ? msg.update : "", next: typeof msg.next === "number" ? msg.next : 0, reason: typeof msg.reason === "string" ? msg.reason : "" };
}

/** What a sync says: this app behind the computer (the mode), or fine. */
export function servingState(app: number | null, computer: number | null): VersionState {
  return app !== null && computer !== null && appBehind(app, computer) ? { kind: "wrong", behind: "app", app, computer } : { kind: "ok" };
}

const clock = (ts: number): string => new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Why a try at the gateway's release didn't complete; "" for a reason this app doesn't know, or none said. */
export function reasonLine(v: WrongVersion): string {
  switch (v.reason) {
    case "not_published":
      return `Release ${v.gateway} isn't published yet.`;
    case "download_failed":
      return `The download of release ${v.gateway} failed.`;
    case "bad_signature":
      return `Release ${v.gateway} didn't pass its signature check.`;
    case "bad_file":
      return `The files of release ${v.gateway} didn't pass their check.`;
    case "model_download_failed":
      return "The download of the model failed.";
    case "model_bad_file":
      return "The model file didn't pass its check.";
    case "model_busy":
      return "Another download of the model is running.";
    case "no_space":
      return "The computer's disk has too little free space.";
    case "root_setup":
      return `Release ${v.gateway} needs a setup step first: "sha status" on the computer says which.`;
    case "put_back":
      return `Release ${v.gateway} didn't start; release ${v.computer} is back.`;
    default:
      return "";
  }
}

/** How the computer's own update stands, in a line; "" for a state this app doesn't know. */
export function updateLine(v: WrongVersion, time: (ts: number) => string = clock): string {
  const r = `Release ${v.gateway}`;
  switch (v.update) {
    case "off":
      return "Automatic updates are off.";
    case "asked":
      return "It updates by itself within minutes.";
    case "fetching":
      return `It is downloading release ${v.gateway} now.`;
    case "waiting":
      return `${r} is downloaded. It installs once the computer is idle.`;
    case "installing":
      return `It is installing release ${v.gateway} now.`;
    case "retrying":
      return `${reasonLine(v) || `The update of release ${v.gateway} didn't complete.`}${v.next ? ` Next try at ${time(v.next)}.` : ""}`;
    case "failed":
      return ["The automatic update failed.", reasonLine(v)].filter(Boolean).join(" ");
    default:
      return "";
  }
}

export function updatesByItselfNow(v: WrongVersion): boolean {
  return v.update === "fetching" || v.update === "waiting" || v.update === "installing";
}

export interface VersionWords {
  title: string;
  lines: string[];
  command: string; // typed on the computer ("" when it would change nothing: not behind, or its update is at work)
}

/** The wrong-version screen's words. `app`: this app's release (null: hot-staging), named with the gateway's
 * when they are the same one, as they normally are (the app and the gateway are released together). */
export function versionWords(v: Mismatch, app: number | null, time: (ts: number) => string = clock): VersionWords {
  if (v.behind === "app") return { title: "App needs an update", lines: [`Computer on release ${v.computer}; app on release ${v.app}.`], command: "" };
  const others = `${app === v.gateway ? "app and gateway" : "gateway"} on release ${v.gateway}`;
  const where = `Computer on release ${v.computer}; ${others}.`;
  if (v.behind === "computer") {
    const line = updateLine(v, time);
    return { title: "Computer needs an update", lines: [`${where} The computer needs updating to catch up.`, ...(line ? [line] : [])], command: updatesByItselfNow(v) ? "" : "sha update" };
  }
  return {
    title: "Gateway needs an update",
    lines: [`${where} The gateway needs updating to catch up.`, "The official gateway updates itself within minutes. A self-hosted one is updated by its operator."],
    command: "",
  };
}

/** This app is behind the computer: a newer app build is out. Unnumbered on either side (hot-staging, dev, or a
 * computer that doesn't say): never. */
export function appBehind(app: number | null, computer: number | null): boolean {
  return app !== null && computer !== null && app < computer;
}

/** The one place the app says anything about releases: nothing, or the version-mismatch screen.
 * `reload`: fetches this app's newest build, from the screen's Reload when this app is the one behind. */
export function versionPane(app: number | null, reload: () => void = () => location.reload()): { el: HTMLElement; show(state: VersionState): void } {
  const el = h("div", { class: "version", hidden: "", role: "status" });
  return {
    el,
    show(state) {
      el.toggleAttribute("hidden", state.kind === "ok");
      el.className = "version screen";
      if (state.kind === "ok") el.replaceChildren();
      else {
        const words = versionWords(state, app);
        el.replaceChildren(
          h("h1", {}, words.title),
          ...words.lines.map((line) => h("p", {}, line)),
          ...(words.command ? [h("p", {}, "To update now, on the computer: ", h("code", {}, words.command))] : []),
          ...(state.behind === "app" ? [Object.assign(h("button", { class: "primary", type: "button" }, "Reload"), { onclick: reload })] : []),
        );
      }
    },
  };
}
