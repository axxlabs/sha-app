// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// The Browser panel (SPEC §5.8, §7.4 "Browser panel"): the page of the person's own browser on their computer, as
// images, while the panel is open and the app on screen. The right half of a wide window, the top of a narrow one;
// never modal. Each image is acknowledged once drawn: the computer sends the next only then. Nothing is kept.
import type { BrowserFrame, BrowserState, Client } from "./client";
import { ICONS, h, icon } from "./dom";

export interface BrowserUi {
  frame(f: BrowserFrame): void;
  state(s: BrowserState): void;
  online(on: boolean): void; // the computer connected or went
  shut(): void;
}

const SAYS: Record<BrowserState["status"], string> = {
  starting: "Starting the browser…",
  live: "",
  off: "The browser is not available.",
  blocked: "This page is not shown.",
};

export function openBrowser(client: Client, onClose: () => void): BrowserUi {
  const back = h("button", { class: "icon-btn", type: "button", "aria-label": "Back", disabled: "" }, icon(ICONS.back));
  const forward = h("button", { class: "icon-btn", type: "button", "aria-label": "Forward", disabled: "" }, icon(ICONS.forward));
  const host = h("span", { class: "browser-host" });
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
  const watching = h("p", { class: "browser-watch", hidden: "" }, "sha is working. You can watch.");
  const img = h("img", { alt: "The page in your browser", hidden: "" }) as HTMLImageElement;
  const says = h("p", { class: "browser-says", role: "status" });
  const panel = h(
    "section",
    { class: "browser", "aria-label": "Browser" },
    h("div", { class: "browser-bar" }, back, forward, host, close),
    watching,
    h("div", { class: "browser-view" }, img, says),
  );
  document.body.append(panel);
  document.body.classList.add("with-browser");
  // On a narrow window the chat starts below the panel, whose height follows the page's shape (style.css).
  const height = new ResizeObserver(() => document.body.style.setProperty("--browser-h", `${panel.offsetHeight}px`));
  height.observe(panel);

  let state: BrowserState | null = null;
  let online = client.computer;
  let drawn = 0; // the newest image drawn
  let shown = false; // an image of the page that's live now is drawn
  const view = (on: boolean) => {
    if (client.computer) void client.send({ t: "browser_view", on });
  };
  const paint = () => {
    const live = online && state?.status === "live";
    says.textContent = !online ? "Connection lost." : !state ? SAYS.starting : SAYS[state.status] || (state.site ? "" : "No page is open.");
    says.hidden = !says.textContent;
    img.hidden = !live || !shown;
    watching.hidden = !live || state?.control !== false;
    const insecure = live && !!state?.site && !state.secure;
    host.replaceChildren(...(insecure ? [h("span", { class: "insecure" }, "http://")] : []), live ? (state?.site ?? "") : "");
  };
  const seen = () => view(document.visibilityState === "visible"); // a hidden app asks for no images
  document.addEventListener("visibilitychange", seen);
  let open = true;
  const shut = () => {
    if (!open) return;
    open = false;
    view(false);
    document.removeEventListener("visibilitychange", seen);
    height.disconnect();
    panel.remove();
    document.body.classList.remove("with-browser");
    document.body.style.removeProperty("--browser-h");
    onClose();
  };
  close.onclick = shut;
  paint();
  view(true);

  return {
    async frame(f) {
      if (!open || f.n <= drawn) return;
      drawn = f.n;
      panel.style.setProperty("--ratio", String(f.h / f.w));
      img.src = `data:image/jpeg;base64,${f.jpeg}`;
      await img.decode().catch(() => undefined); // drawn, or not an image: either way the next may come
      if (!open) return;
      void client.send({ t: "browser_input", ack: f.n });
      shown = true;
      paint();
    },
    state(s) {
      state = s;
      if (s.status !== "live") [shown, drawn] = [false, 0]; // the next stream numbers its images afresh
      paint();
    },
    online(on) {
      if (on && !online) view(true); // a reconnected computer has forgotten who's watching
      online = on;
      paint();
    },
    shut,
  };
}
