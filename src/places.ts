// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited

export const PLACES: Record<string, string[]> = {
  browser: ["browser"],
  computer: ["computer"],
  "computer/layers": ["computer", "Layers in RAM"],
  "computer/load": ["computer", "Load"],
  "computer/memory": ["computer", "Memory"],
  "computer/model": ["computer", "Model"],
  "computer/temperature": ["computer", "Temperature"],
  feedback: ["feedback"],
  memory: ["memory"],
  prompt: ["prompt"],
  "prompt/personality": ["prompt", "Personality"],
  "prompt/topics-only": ["prompt", "Topics only"],
  "prompt/wakeups-only": ["prompt", "Wakeups only"],
  "prompt/writing-style": ["prompt", "Writing style"],
  security: ["security"],
  "security/actions": ["security", "Actions"],
  "security/browser": ["security", "Browser"],
  "security/people": ["security", "People"],
  "security/websites": ["security", "Websites"],
  settings: ["settings"],
  "settings/accounts": ["settings", "Accounts"],
  "settings/accounts/google": ["settings", "Accounts", "Google account"],
  "settings/appearance": ["settings", "Appearance"],
  "settings/computer": ["settings", "Computer"],
  "settings/device": ["settings", "This device"],
  "settings/device/enter": ["settings", "This device", "Send with Enter"],
  "settings/device/links": ["settings", "This device", "Links"],
  "settings/device/notifications": ["settings", "This device", "Notifications"],
  "settings/devices": ["settings", "Devices"],
  "settings/history": ["settings", "History"],
  "settings/model": ["settings", "Model"],
  "settings/model/cache": ["settings", "Model", "Prompt cache"],
  "settings/model/remote": ["settings", "Model", "Remote models"],
  "settings/model/remote/assistant": ["settings", "Model", "Remote models", "Assistant"],
  "settings/model/remote/context": ["settings", "Model", "Remote models", "Context size"],
  "settings/model/remote/key": ["settings", "Model", "Remote models", "Privatemode key"],
  "settings/model/remote/reader": ["settings", "Model", "Remote models", "Private reader"],
  "settings/model/remote/web": ["settings", "Model", "Remote models", "Web agent"],
  "settings/model/remote/writer": ["settings", "Model", "Remote models", "Private writer"],
  "settings/model/requests": ["settings", "Model", "Requests at once"],
  "settings/model/steps": ["settings", "Model", "Subagents step limit"],
  "settings/model/vision": ["settings", "Model", "Read images in RAM"],
};

export const PLACE_PREFIX = "#sha/";
const POINTED_MS = 1600;

const nameOf = (el: Element) => (el.matches(".row, .tip-row, summary") ? el.firstElementChild?.firstChild : el.firstChild)?.textContent?.trim();
const shown = (el: Element) => !el.closest("[hidden]");

function find(scope: Element, labels: string[]): { found: HTMLElement | null; depth: number } {
  let found: HTMLElement | null = null;
  let depth = 0;
  for (const label of labels) {
    const at: HTMLElement | undefined = [...(found ?? scope).querySelectorAll<HTMLElement>("h4, summary, .row, .tip-h, .tip-row")].find((el) => nameOf(el) === label && shown(el));
    if (!at) break;
    found = at.matches("h4, summary, .tip-h") ? at.parentElement : at;
    depth++;
  }
  return { found, depth };
}

function show(el: HTMLElement, pointed: boolean): void {
  for (let fold = el.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
  el.scrollIntoView({ block: "center" });
  if (!pointed) return;
  el.classList.remove("pointed");
  void el.offsetWidth;
  el.classList.add("pointed");
  setTimeout(() => el.classList.remove("pointed"), POINTED_MS);
}

export function pointAt(scope: Element, labels: string[]): void {
  let best = -1;
  const look = () => {
    if (!scope.isConnected || (scope as HTMLElement).hidden || (scope instanceof HTMLDialogElement && !scope.open)) return stop();
    const { found, depth } = find(scope, labels);
    if (depth > best && found) show(found, depth === labels.length);
    else if (depth === best) found?.scrollIntoView({ block: "nearest" });
    best = Math.max(best, depth);
  };
  const watch = new MutationObserver(look);
  const stop = () => {
    watch.disconnect();
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) scope.removeEventListener(type, stop);
  };
  watch.observe(scope, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) scope.addEventListener(type, stop);
  look();
}
