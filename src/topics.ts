// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// A topic that checks on its own (SPEC §7.4.10-25): under its title, a strip with when it wakes next,
// how often and until what, and Run now, Edit and Stop; the person's own actions, so no card.
import type { Client } from "./client";
import { ask, h, say, tip } from "./dom";
import type { Schedule } from "./fold";
import { formatDate } from "./markdown";

/** "Every 30 min", "Every 4 hours", "Every day at 08:00", "Every week on Mon 08:00", "Once on 2026-12-24 09:00". */
export function everyWords(s: Pick<Schedule, "every" | "at" | "repeat">): string {
  if (s.at?.length) {
    const times = s.at.join(" and ");
    if (s.repeat === "once") return `Once on ${times}`;
    if (s.repeat === "weekly") return `Every week on ${times}`;
    if (s.repeat === "monthly") return `Every month on day ${s.at.map((t) => t.replace(" ", " at ")).join(" and ")}`;
    return `Every day at ${times}`;
  }
  const m = Math.round(s.every / 60);
  if (m % 1440 === 0) return m === 1440 ? "Every day" : `Every ${m / 1440} days`;
  if (m % 60 === 0) return m === 60 ? "Every hour" : `Every ${m / 60} hours`;
  return `Every ${m} min`;
}

/** An epoch time as a datetime-local input's value, in this device's time. */
export function toLocalInput(epoch: number): string {
  const d = new Date(epoch * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A datetime-local input's value as epoch seconds, or null when empty or not a time. */
export function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : Math.round(t / 1000);
}

/** The strip's first line: when it wakes next. */
export function nextWords(s: Pick<Schedule, "next" | "paused">, now: number, when: (epoch: number) => string): string {
  if (s.paused) return "Paused until you answer";
  return s.next <= now ? "Next check when sha is idle" : `Next check ${when(s.next)}`;
}

/** The idle line (SPEC §3.4): checks wait for a quiet household, as long as the computer says (`topic_idle`);
 * 5 minutes until it has. */
let idleAfter = 300;
export function idleLine(seconds = idleAfter): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return `Checks run after ${m === 1 ? "a minute" : `${m} minutes`} with no one using sha.`;
}

/** The computer said how long checks wait: every strip shown says it too. */
export function setIdleAfter(seconds: number): void {
  idleAfter = seconds;
  for (const el of document.querySelectorAll(".idle-line")) el.textContent = idleLine();
}

export interface ScheduleStrip {
  el: HTMLElement;
  show(s: Schedule, running: boolean): void;
}

export function scheduleStrip(client: Client, n: number, redraw: () => void): ScheduleStrip {
  const when = (epoch: number) => {
    const d = new Date(epoch * 1000);
    const clock = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    return new Date().toDateString() === d.toDateString() ? clock : `${formatDate(d)} ${clock}`;
  };
  const next = h("b", {});
  const every = h("span", {});
  const run = h("button", { class: "run", type: "button" });
  const edit = h("button", { class: "run", type: "button", "aria-expanded": "false" }, "Edit");
  const stop = h("button", { class: "run quiet", type: "button" }, "Stop");
  const del = h("button", { class: "run quiet", type: "button" }, "Delete");
  tip(del, "It won't check on its own any more", { press: true });
  const waitingFor = h("summary", {});
  const how = h("p", {});
  const idle = h("p", { class: "fine idle-line" });
  const said = h("p", { class: "fine error", hidden: "" });
  const parts = [
    h("p", { class: "strip-line" }, next, every),
    h("details", {}, waitingFor, how, idle),
    h("div", { class: "strip-actions" }, run, edit, stop, del),
    said,
  ];
  const el = h("div", { class: "strip", role: "group", "aria-label": `Topic ${n} checks on its own` }, ...parts);
  let s: Schedule;
  let running = false;
  let asked: HTMLButtonElement | null = null;
  let form: HTMLElement | null = null;

  const put = (at: HTMLElement, text: string) => {
    if (at.textContent !== text) at.textContent = text;
  };
  const draw = () => {
    if (form) return;
    if (el.firstChild !== parts[0]) el.replaceChildren(...parts);
    put(next, nextWords(s, Date.now() / 1000, when));
    put(every, ` · ${everyWords(s)}, ${s.done_when === "never" ? "until you stop it" : `until ${s.done_when}`}`);
    put(run, running ? "Running…" : s.starting || asked === run ? "Starting…" : "Run now");
    run.disabled = running || !!s.starting || asked === run;
    stop.disabled = !running || asked === stop;
    del.disabled = asked === del;
    const stopTip = running ? "Stop what it's doing now" : "Nothing running";
    if (stop.dataset.tip !== stopTip) tip(stop, stopTip, { press: true });
    put(waitingFor, `Waiting for: ${s.waiting_for}`);
    put(how, s.prompt);
    put(idle, idleLine());
  };
  const request = async (button: HTMLButtonElement, message: object) => {
    asked = button;
    say(said, "");
    draw();
    const why = await client.request(message);
    asked = null;
    say(said, why);
    redraw();
  };
  const shut = () => {
    form = null;
    redraw();
  };
  run.onclick = () => void request(run, { t: "topic_run", topic: n });
  stop.onclick = () => void request(stop, { t: "stop", topic: n });
  del.onclick = async () => {
    if (await ask(`Delete topic ${n}'s schedule? The topic stays; it just won't check on its own.`, "Delete schedule")) void request(del, { t: "topic_stop", topic: n });
  };
  edit.onclick = () => {
    const field = (label: string, input: HTMLElement) => h("label", {}, h("span", {}, label), input);
    const title = h("input", { type: "text", value: s.waiting_for, maxlength: "120" }) as HTMLInputElement;
    const box = h("textarea", { rows: "5" }, s.prompt) as HTMLTextAreaElement;
    const doneWhen = h("input", { type: "text", value: s.done_when, placeholder: "What ends it, or never" }) as HTMLInputElement;
    const minutes = h("input", { type: "number", min: "5", step: "1", value: String(Math.round(s.every / 60)) }) as HTMLInputElement;
    const at = h("input", { type: "text", value: s.at?.length ? `${s.repeat ?? "daily"} ${s.at.join(", ")}` : "", placeholder: "daily 08:00 · weekly Mon 08:00 · monthly 15 08:00 · once 2026-12-24 09:00", autocapitalize: "off" }) as HTMLInputElement;
    const nextShown = toLocalInput(Math.max(s.next, Date.now() / 1000));
    const nextAt = h("input", { type: "datetime-local", value: nextShown }) as HTMLInputElement;
    const error = h("p", { class: "fine error", hidden: "" });
    const save = h("button", { class: "run", type: "button" }, "Save");
    const back = h("button", { class: "run quiet", type: "button", "aria-expanded": "true" }, "Cancel");
    form = h(
      "div",
      { class: "task-edit" },
      field("Waiting for", title),
      field("How it checks", box),
      field("Done when (or never)", doneWhen),
      h("div", { class: "task-edit-row" }, field("Check every (minutes)", minutes), field("Or at set times", at), field("Next check", nextAt)),
      error,
      h("div", { class: "task-edit-actions" }, back, save),
    );
    say(said, "");
    el.replaceChildren(form);
    back.onclick = shut;
    save.onclick = async () => {
      const each = Number(minutes.value);
      const nextTime = nextAt.value === nextShown ? null : fromLocalInput(nextAt.value);
      if (!at.value.trim() && (!Number.isFinite(each) || each < 5)) return say(error, "Check at most every 5 minutes.");
      save.disabled = true;
      say(error, "");
      const why = await client.request({
        t: "topic_edit",
        topic: n,
        title: title.value.trim(),
        prompt: box.value.trim(),
        done_when: doneWhen.value.trim(),
        ...(at.value.trim() ? { when: at.value.trim() } : { every: Math.round(each) * 60 }),
        ...(nextTime ? { next: nextTime } : {}),
      });
      if (!why) return shut();
      save.disabled = false;
      say(error, why);
    };
    title.focus();
  };
  return {
    el,
    show(schedule, isRunning) {
      s = schedule;
      running = isRunning;
      draw();
    },
  };
}
