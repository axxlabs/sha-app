// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Feedback (SPEC §7.4.80, §7.7): the problem report, in a pane of its own from the menu. The menu shows it only
// while the gateway takes reports: the sync says `reports` (SPEC §7.7.11).
import { APP_VERSION, type Client } from "./client";
import { BUILD, ICONS, OFF_ON, action, h, icon, line, openSheet, row, words } from "./dom";
import { OFFLINE } from "./models";

export interface ReportUi {
  onReport(msg: { t: string; id: string; text?: string; ok?: boolean; code?: string }): void;
  close(): void;
}

const REPORT_ERRORS: Record<string, string> = {
  reports_off: "This gateway takes no problem reports.",
  rate_limited: "Too many reports. Try again in an hour.",
  expired: "Preview expired. Preview again.",
  gateway_unreachable: "Gateway unreachable. Try again.",
};

/** Report a problem (SPEC §7.7): preview the exact text from the computer, then send it on request. */
function reportView(client: Client) {
  const note = h("textarea", { rows: "3", maxlength: "2000", placeholder: "What went wrong? (optional)", "aria-label": "What went wrong" }) as HTMLTextAreaElement;
  const count = h("select", { "aria-label": "How many of the latest messages to include" }) as HTMLSelectElement;
  for (const n of [1, 2, 4, 6, 10, 20]) {
    const o = h("option", { value: String(n) }, `The last ${n} message${n > 1 ? "s" : ""}`) as HTMLOptionElement;
    if (n === 4) o.selected = true;
    count.append(o);
  }
  let withDetails = false;
  const details = words("Include technical details", OFF_ON, "off", (id) => {
    withDetails = id === "on";
    reset();
  });
  const status = line();
  const previewBtn = action("Preview the report");
  const sendBtn = action("Send to Axxlabs");
  sendBtn.classList.add("go");
  sendBtn.hidden = true;
  const draft = h("pre", { class: "report-draft", hidden: "" });
  const consent = h("p", { class: "fine", hidden: "" }, "Only the text above is sent: a private report to Axxlabs, without name or account, deleted once dealt with (at most 90 days).");
  let draftId = "";
  const say = (text: string, kind = "") => {
    status.textContent = text;
    status.className = kind;
    status.hidden = !text;
  };
  const el = h(
    "section",
    {},
    h("h4", {}, "Report a problem"),
    h("p", { class: "fine" }, "Sends Axxlabs the latest messages. The exact text shows first, before anything leaves the computer."),
    note,
    row("Include", count),
    row("Include technical details", details, h("small", {}, "The searches, pages and tools sha used for these messages.")),
    draft,
    consent,
    h("div", { class: "acts" }, previewBtn, sendBtn),
    status,
  );
  const reset = () => {
    draftId = "";
    draft.hidden = sendBtn.hidden = consent.hidden = true;
    previewBtn.textContent = "Preview the report";
  };
  for (const input of [note, count]) input.addEventListener("input", reset);
  previewBtn.onclick = async () => {
    say("");
    const ok = await client.send({ t: "report_preview", count: Number(count.value), note: note.value, details: withDetails, app: `${APP_VERSION} (${BUILD})` });
    if (ok) say("Asking the computer…", "wait");
    else say(`${OFFLINE} Reports are built there. Try again later.`, "bad");
  };
  sendBtn.onclick = async () => {
    if (!draftId) return;
    sendBtn.disabled = true;
    if (await client.send({ t: "report_send", id: draftId })) say("Sending…", "wait");
    else say(OFFLINE, "bad");
  };
  return {
    el,
    onReport(msg: { t: string; id: string; text?: string; ok?: boolean; code?: string }) {
      if (msg.t === "report_draft") {
        draftId = msg.id;
        draft.textContent = msg.text ?? "";
        draft.hidden = sendBtn.hidden = consent.hidden = false;
        sendBtn.disabled = false;
        previewBtn.textContent = "Preview again";
        say("");
      } else if (msg.t === "report_sent" && msg.id === draftId) {
        if (msg.ok) {
          el.replaceChildren(h("h4", {}, "Report a problem"), h("p", {}, "Thank you. Report sent."));
        } else {
          say(REPORT_ERRORS[msg.code ?? ""] ?? "Not sent. Try again later.", "bad");
          sendBtn.disabled = false;
          if (msg.code === "expired") reset();
        }
      }
    },
  };
}

export function openReport(client: Client, onClose: () => void): ReportUi {
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
  const report = reportView(client);
  const content = h("div", { class: "sheet-in" }, h("header", {}, h("h2", {}, "Feedback"), close), report.el);
  const { shut } = openSheet("Feedback", content, onClose);
  close.onclick = shut;
  return { onReport: report.onReport, close: shut };
}
