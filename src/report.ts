// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// Feedback (SPEC §7.4.80, §7.7): the problem report, in a pane of its own from the menu. The menu shows it only
// while the gateway takes reports: the sync says `reports` (SPEC §7.7.11).
import { APP_VERSION, type Client } from "./client";
import { BUILD, ICONS, h, icon, openSheet } from "./dom";

export interface ReportUi {
  onReport(msg: { t: string; id: string; text?: string; ok?: boolean; code?: string }): void;
  close(): void;
}

const REPORT_ERRORS: Record<string, string> = {
  reports_off: "This gateway doesn't take problem reports.",
  rate_limited: "Too many reports for now. Please try again in an hour.",
  expired: "That preview expired. Please preview it again.",
  gateway_unreachable: "Couldn't reach the gateway. Please try again.",
};

/** Report a problem (SPEC §7.7): preview the exact text from the computer, then send it on request. */
function reportView(client: Client, back: () => void) {
  const note = h("textarea", { rows: "3", maxlength: "2000", placeholder: "What went wrong? (optional)", "aria-label": "What went wrong" }) as HTMLTextAreaElement;
  const count = h("select", { "aria-label": "How many of the latest messages to include" }) as HTMLSelectElement;
  for (const n of [1, 2, 4, 6, 10, 20]) {
    const o = h("option", { value: String(n) }, `The last ${n} message${n > 1 ? "s" : ""}`) as HTMLOptionElement;
    if (n === 4) o.selected = true;
    count.append(o);
  }
  const details = h("input", { type: "checkbox", id: "report-details" }) as HTMLInputElement;
  const status = h("p", { class: "fine" });
  const previewBtn = h("button", { class: "btn", type: "button" }, "Preview the report");
  const sendBtn = h("button", { class: "btn primary", type: "button", hidden: "" }, "Send to Axxlabs");
  const draft = h("pre", { class: "report-draft", hidden: "" });
  const backBtn = h("button", { class: "btn", type: "button" }, "Close");
  let draftId = "";
  const el = h(
    "section",
    {},
    h("h4", {}, "Report a problem"),
    h("p", { class: "fine" }, "Send Axxlabs the latest messages so we can see what went wrong. You'll see exactly what's sent before anything leaves your computer."),
    note,
    h("div", { class: "row" }, h("span", {}, "Include"), count),
    h("label", { class: "row", for: "report-details" }, h("span", {}, "Include technical details", h("small", {}, "The searches, pages and tools sha used for these messages. Helps us find the problem.")), details),
    draft,
    h("p", { class: "fine", hidden: "" }, "Only the text above is sent. It goes to Axxlabs as a private report, without your name or account, and is deleted once we've dealt with it (at most 90 days)."),
    status,
    h("div", { class: "row" }, backBtn, h("span", {}, previewBtn, " ", sendBtn)),
  );
  const consent = el.querySelector("p[hidden]") as HTMLElement;
  const reset = () => {
    draftId = "";
    draft.hidden = sendBtn.hidden = consent.hidden = true;
    previewBtn.textContent = "Preview the report";
  };
  for (const input of [note, count, details]) input.addEventListener("input", reset);
  previewBtn.onclick = async () => {
    status.textContent = "";
    const ok = await client.send({ t: "report_preview", count: Number(count.value), note: note.value, details: details.checked, app: `${APP_VERSION} (${BUILD})` });
    status.textContent = ok ? "Asking your computer for the report…" : "Your computer is offline. Reports are built there, so try again when it's online.";
  };
  sendBtn.onclick = async () => {
    if (!draftId) return;
    sendBtn.disabled = true;
    status.textContent = (await client.send({ t: "report_send", id: draftId })) ? "Sending…" : "Your computer is offline.";
  };
  backBtn.onclick = back;
  return {
    el,
    onReport(msg: { t: string; id: string; text?: string; ok?: boolean; code?: string }) {
      if (msg.t === "report_draft") {
        draftId = msg.id;
        draft.textContent = msg.text ?? "";
        draft.hidden = sendBtn.hidden = consent.hidden = false;
        sendBtn.disabled = false;
        previewBtn.textContent = "Preview again";
        status.textContent = "";
      } else if (msg.t === "report_sent" && msg.id === draftId) {
        if (msg.ok) {
          el.replaceChildren(h("h4", {}, "Report a problem"), h("p", {}, "Thank you. Your report was sent."), h("div", { class: "row" }, backBtn));
        } else {
          status.textContent = REPORT_ERRORS[msg.code ?? ""] ?? "The report couldn't be sent. Please try again later.";
          sendBtn.disabled = false;
          if (msg.code === "expired") reset();
        }
      }
    },
  };
}

export function openReport(client: Client, onClose: () => void): ReportUi {
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
  let shut = () => {};
  const report = reportView(client, () => shut());
  const content = h("div", { class: "sheet-in" }, h("header", {}, h("h2", {}, "Feedback"), close), report.el);
  shut = openSheet("Feedback", content, onClose).shut;
  close.onclick = shut;
  return { onReport: report.onReport, close: shut };
}
