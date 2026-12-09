// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
//
// The sha app (SPEC §7.4): your topics with your own computer, one open at a time, end-to-end encrypted.

import "./style.css";
import { applyTheme } from "./themes";
import { APP_RELEASE, APP_VERSION, Client, pruneCache, shortFingerprint, DEFAULT_SETTINGS, type Identity, type Settings, type Stats, pair, parsePairLink } from "./client";
import { type Tap, MAX_TAPS, checkButton, tapOnImage, tapsValue } from "./taps";
import { Ratchet, type RatchetState, b64e } from "./crypto";
import { actNode, chatView } from "./view";
import { watchMotion } from "./motion";
import { finder } from "./find";
import { BUILD, ICONS, ask, h, homeName, icon, infoPopup, topMenu as makeTopMenu, tell, tip } from "./dom";
import { runRecords } from "./details";
import { modelLines, statsChips } from "./stats";
import { statusTip as statusTipOf } from "./tips";
import { type SettingsUi, openSettings } from "./settings";
import { type BrowserUi, openBrowser } from "./browser";
import { MODEL_ERRORS, downloadError } from "./models";
import { type PromptUi, openPrompt } from "./prompt";
import { type ReportUi, openReport } from "./report";
import { type SecurityUi, openSecurity } from "./security";
import { type Snapshot, dayWords } from "./fold";
import { scheduleStrip, setIdleAfter } from "./topics";
import { formatDate, render } from "./markdown";
import { externalUrl, platform, standalone } from "./links";
import { type Item, type Photo, Store, readLook } from "./store";
import { versionPane } from "./version";
import { keysHint as keysHintBox } from "./keys";
import { workingLine } from "./working";

const app = document.getElementById("app") as HTMLElement;

// The look at once, from the copy kept in localStorage: this module runs before DOMContentLoaded, when Firefox
// reads the web app manifest (themes.ts), and before the first paint. boot() applies the stored settings after.
const look = readLook();
applyTheme(look.theme, look.appearance, look.size);
// What opens or closes fades in, shortly (motion.ts).
watchMotion(document.body);

/** An image the chat shows: only these types, as the computer sends them (sha_local/items.py IMAGE_TYPES). */
const isImage = (img: { mime?: string; b64?: string } | undefined): img is { mime: string; b64: string } =>
  !!img && /^image\/(png|jpeg|webp)$/.test(img.mime ?? "");

// A photo for sha (SPEC §7.4): at most 1600 px on its longest side, re-encoded as JPEG, which also drops its
// location and other metadata; smaller again if it's still over ~900 kB.
async function shrinkPhoto(file: File): Promise<Photo> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  for (const [side, quality] of [[1600, 0.85], [1280, 0.75], [1024, 0.7]] as const) {
    const scale = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", quality));
    if (!blob) break;
    if (blob.size <= 900_000) return { mime: "image/jpeg", b64: b64e(new Uint8Array(await blob.arrayBuffer())) };
  }
  throw new Error("photo too large");
}

/** The wordmark: an accent dot, then "sha". */
function mark(): HTMLElement {
  return h("div", { class: "mark", "aria-label": "sha" }, h("span", { class: "mark-dot", "aria-hidden": "true" }), h("span", { class: "word" }, "sha"));
}

function screen(...children: (Node | string)[]): HTMLElement {
  app.replaceChildren(h("div", { class: "screen" }, ...children));
  return app;
}

// ---- boot

async function boot(): Promise<void> {
  if (!window.isSecureContext || !crypto.subtle) {
    screen(mark(), h("h1", {}, "Secure connection needed"), h("p", {}, "Open sha over https (or on this computer at localhost)."));
    return;
  }
  const store = await Store.open();
  const saved = await store.get<Settings>("settings");
  applyTheme(saved?.theme, saved?.appearance, saved?.size);
  if (location.hash.startsWith("#pair=")) return pairingScreen(store);
  const identity = await store.get<Identity>("identity");
  if (!identity) return welcomeScreen(store);
  return chat(store, identity);
}

const onIphone = () => platform(navigator.userAgent, navigator.maxTouchPoints) === "ios";

function welcomeScreen(store: Store): void {
  // The installed app on an iPhone can't be reached by scanning: the camera opens the link in Safari, whose data
  // is separate from the Home Screen app's. So the link can be pasted here too.
  const link = h("input", { type: "url", placeholder: "Paste the pairing link", "aria-label": "Pairing link", autocomplete: "off" }) as HTMLInputElement;
  const go = h("button", { class: "primary", type: "button" }, "Pair");
  const msg = h("p", { class: "error" });
  go.onclick = () => {
    const at = link.value.indexOf("#pair=");
    if (at < 0) {
      msg.textContent = "That isn't a pairing link. It starts with the app's address and has #pair= in it.";
      return;
    }
    location.hash = link.value.slice(at).trim();
    void pairingScreen(store);
  };
  screen(
    mark(),
    h("h1", {}, "sha, a self-hosted assistant"),
    h("p", {}, "To use sha, pair this device with your own computer: run ", h("code", {}, "sha pair <your name>"), " there and scan the QR code it shows."),
    standalone() && onIphone()
      ? h("p", {}, "In the Home Screen app, paste the link instead: point the Camera at the QR code, touch and hold the link it shows, choose Copy, and paste it here.")
      : h("p", { class: "fine" }, "Or paste the link the QR code holds:"),
    link,
    go,
    msg,
    h("p", { class: "fine" }, `Messages are end-to-end encrypted between this device and your computer. Version ${APP_VERSION} (${BUILD}).`),
  );
}

async function pairingScreen(store: Store): Promise<void> {
  let data;
  try {
    data = parsePairLink(location.hash);
  } catch (e) {
    history.replaceState(null, "", location.pathname);
    screen(mark(), h("h1", {}, "That link doesn't work"), h("p", { class: "error" }, String((e as Error).message)));
    return;
  }
  const fullLink = location.origin + location.pathname + location.hash;
  // The secret must not stay in the address bar or the history.
  history.replaceState(null, "", location.pathname);
  // On an iPhone, Safari and the Home Screen app keep separate data: a pairing made in Safari isn't in the app.
  const copy = h("button", { class: "btn", type: "button" }, "Copy pairing link");
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(fullLink);
      copy.textContent = "Copied: now open sha from your Home Screen and paste it";
    } catch {
      copy.textContent = "Couldn't copy";
    }
  };
  const iphoneBox =
    onIphone() && !standalone()
      ? h(
          "div",
          { class: "note-box" },
          h("p", {}, h("b", {}, "Using sha from your Home Screen?"), " Pair there, not here: on iPhone the Home Screen app keeps its own data, separate from Safari, so a pairing made in Safari isn't in it."),
          h("p", { class: "fine" }, "Copy the link, add sha to your Home Screen (Share → Add to Home Screen), open it from there and paste the link."),
          copy,
        )
      : "";
  const existing = await store.get<Identity>("identity");
  // A link for a different computer than the one this device is paired with (SPEC §6.4).
  const different = !!existing && (existing.fp ? existing.fp !== data.fp : existing.gw !== data.gw || existing.home !== data.home);
  const confirmInput = h("input", { type: "text", maxlength: "60", "aria-label": "Type the computer's name to confirm" }) as HTMLInputElement;
  const button = h("button", { class: "primary", type: "button" }, `Pair with ${data.home} as ${data.name}`);
  if (different) {
    button.setAttribute("disabled", "");
    confirmInput.addEventListener("input", () => button.toggleAttribute("disabled", confirmInput.value.trim() !== data.home));
  }
  const nameInput = h("input", { type: "text", maxlength: "60", value: defaultName(), "aria-label": "Name of this device" }) as HTMLInputElement;
  const msg = h("p", {});
  screen(
    mark(),
    h("h1", {}, `Hi ${data.name}`),
    h("p", {}, `This connects this device to sha on “${data.home}”. Everything you write is end-to-end encrypted to that computer.`),
    existing && !different ? h("p", { class: "error" }, "This device is already paired; pairing again replaces it.") : "",
    iphoneBox,
    different
      ? h(
          "div",
          { class: "warn-box" },
          h("p", {}, h("b", {}, `This isn't your computer “${existing!.home}”.`), ` If someone sent you this link, don't pair: they would receive everything you write.`),
          h("label", { class: "fine" }, `To pair with “${data.home}” anyway, type its name:`),
          confirmInput,
        )
      : "",
    h("p", { class: "fine" }, `Through the gateway ${new URL(data.gw).host}. Computer fingerprint ${shortFingerprint(data.fp)} (\`sha status\` shows it). Only pair with a QR code your own computer showed you.`),
    h("label", { class: "fine" }, "Name of this device"),
    nameInput,
    button,
    msg,
  );
  button.onclick = async () => {
    button.setAttribute("disabled", "");
    msg.textContent = "Pairing…";
    try {
      const { identity, ratchet } = await pair(data, nameInput.value.trim() || defaultName());
      await store.put("identity", identity);
      await store.put("ratchet", ratchet.toJSON());
      await store.put("pushSeq", -1); // a new pairing's items count from its own start (sw.ts)
      await store.put("settings", DEFAULT_SETTINGS);
      await store.put("last", 0);
      await store.clearItems();
      await chat(store, identity);
    } catch (e) {
      button.removeAttribute("disabled");
      msg.className = "error";
      msg.textContent = (e as Error).message;
    }
  };
}

function defaultName(): string {
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android phone" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows PC" : "Computer";
}

// ---- the chat

async function chat(store: Store, identity: Identity): Promise<void> {
  const state = await store.get<RatchetState>("ratchet");
  if (!state) return welcomeScreen(store);
  // Restored from the back-forward cache (Back, then Forward): its connection is gone, so start fresh.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  const ratchet = Ratchet.fromJSON(state);
  const settings: Settings = { ...DEFAULT_SETTINGS, ...((await store.get<Settings>("settings")) ?? {}) };
  // What's typed and not sent, per topic (0: a new topic), kept on this device, encrypted like the rest (2026-11-29).
  const drafts: Record<string, string> = (await store.get<Record<string, string>>("drafts")) ?? {};
  let draftTopic = 0;
  /** Another topic opened: what was typed stays with the one left, and the one opened gets its own back. */
  function switchDraft(n: number): void {
    if (n === draftTopic) return;
    if (input.value) drafts[draftTopic] = input.value;
    else delete drafts[draftTopic];
    draftTopic = n;
    input.value = drafts[n] ?? "";
    input.dispatchEvent(new Event("input")); // grows the box and keeps the draft
  }

  // One tab at a time uses the ratchet (SPEC §6.3).
  if ("locks" in navigator) {
    const got = await new Promise<boolean>((resolve) => {
      void navigator.locks.request("sha-session", { ifAvailable: true }, (lock) => {
        resolve(!!lock);
        return lock ? new Promise(() => {}) : undefined;
      });
    });
    if (!got) {
      screen(mark(), h("h1", {}, "sha is open in another tab"), h("p", {}, "Use that tab, or close it and reload this one."));
      return;
    }
  }

  // The state of the computer (SPEC §7.4.48): a dot and its name. Its tip: online or not, the encryption, the
  // live load of the computer (SPEC §7.4.43), which has no chips in the header, and what the model server holds
  // (SPEC §7.4.129-135).
  const statusText = h("span", {});
  const home = homeName(identity.home);
  const dot = h("span", { class: "dot" });
  const statusBox = h("div", { class: "status" }, dot, statusText);
  let statusWords = "Connecting…";
  let loadLines: string[] = [];
  let lastStats: Stats | null = null;
  const statusTip = () => {
    tip(statusBox, statusTipOf(statusWords, lastStats)); // drawn: bars, meters, one verdict (tips.ts)
    statusBox.setAttribute("aria-label", [statusWords, ...loadLines].join("; "));
  };
  statusTip();
  // One menu button, top right at each width (SPEC §7.4.48): Filter, Browser, Security, Prompt, Feedback, Settings.
  // Feedback only while the gateway takes problem reports, which each sync says (SPEC §7.7.11).
  const topMenu = makeTopMenu();
  const { filter: filterItem, browser: browserBtn, security: securityBtn, prompt: promptBtn, feedback: feedbackBtn, settings: settingsBtn } = topMenu;
  // The open topic's title is the page's title (SPEC §7.4): a press goes back to the list. A dot on it while a
  // different topic needs input or has something new.
  const pageTitleText = h("span", { class: "t" });
  const elsewhereDot = h("span", { class: "elsewhere", hidden: "" });
  const pageTitle = h("button", { class: "page-title", type: "button", hidden: "" }, icon(ICONS.back), elsewhereDot, pageTitleText);
  pageTitle.onclick = () => view.open(null);
  const banner = h("div", { class: "banner", hidden: "" });
  // The computer's release against the gateway's and this app's (version.ts): a banner, or, in version-mismatch
  // mode (SPEC §3.9, §7.4), a screen in the chat's place. Its Reload, when this app is the one behind, fetches the
  // newest build first: the service worker checks for a new sw.js, which takes over at once (sw.ts skipWaiting).
  const versionUi = versionPane(APP_RELEASE, () => {
    const update = "serviceWorker" in navigator ? navigator.serviceWorker.getRegistration().then((r) => r?.update()) : Promise.resolve();
    void update.catch(() => undefined).finally(() => location.reload());
  });
  let wrongVersion = false;
  const col = h("div", { class: "col" });
  // A link in a reply, in the installed app with "In my browser" chosen: hand it to the phone's browser (links.ts).
  col.addEventListener("click", (e) => {
    const a = (e.target as Element).closest?.(".sha a[href]") as HTMLAnchorElement | null;
    if (!a || client.settings.links !== "browser" || !standalone()) return;
    const url = externalUrl(a.href, platform(navigator.userAgent, navigator.maxTouchPoints));
    if (url === a.href) return;
    e.preventDefault();
    location.href = url;
  });
  const scroller = h("main", { class: "chat" }, col);
  const workingBox = workingLine(); // "Mining…": one random word per run (working.ts)
  const working = workingBox.el;
  const input = h("textarea", { rows: "1", placeholder: "New topic", "aria-label": "Message", enterkeyhint: "enter", maxlength: "20000" }) as HTMLTextAreaElement;
  const sendBtn = h("button", { class: "send", type: "submit", "aria-label": "Send", hidden: "" }, icon(ICONS.send));
  const photoBtn = h("button", { class: "attach", type: "button", "aria-label": "Add a photo" }, icon(ICONS.photo));
  const fileInput = h("input", { type: "file", accept: "image/*", hidden: "" }) as HTMLInputElement;
  const attachment = h("div", { class: "attachment", hidden: "" });
  let photo: Photo | null = null;
  // Which key sends, in the free space of the box (a desktop only, style.css).
  const sendHint = h("span", { class: "send-hint", "aria-hidden": "true" });
  const form = h("form", {}, input, sendHint, fileInput, photoBtn, sendBtn);
  // The message box: inside the open topic, or at the bottom for a new topic (SPEC §4.1.23-24).
  const composer = h("div", { class: "composer-in" }, attachment, form);
  const footer = h("footer", { class: "composer" }, composer);
  // The page's title in the header goes back to the list; on a desktop (a fine pointer that hovers) Escape does too.
  const desktop = matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (desktop) {
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (topMenu.isOpen()) {
        e.preventDefault(); // the menu first
        topMenu.show(false);
        return;
      }
      if (document.querySelector("dialog.ask[open]")) return; // a question (dom.ts ask) takes Escape: Cancel
      // Settings or Prompt open: the first Escape closes it, wherever the focus is; the next collapses
      // (2026-11-29: with the focus in the chat, Escape did nothing while Settings was open beside it).
      if (settingsUi || promptUi || securityUi || reportUi || records?.isOpen()) {
        e.preventDefault();
        if (!securityUi?.clearFilter()) closePanes(); // Security's filter first, then the pane (2026-12-03)
        return;
      }
      if (document.querySelector("dialog[open]")) return; // any other dialog or popup takes Escape itself
      if (browserUi) {
        e.preventDefault(); // then the Browser panel (SPEC §7.4.54)
        browserUi.shut();
        return;
      }
      if (view.opened() !== null) {
        e.preventDefault();
        view.open(null);
      } else if (filterBox.value) {
        e.preventDefault();
        clearFilter(); // the last thing Escape does (2026-12-02)
      }
    });
    // Moving around by keyboard (2026-11-29), each said in the margin (keysHint).
    document.addEventListener("keydown", (e) => {
      if (wrongVersion || e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return; // the mode: nothing to move to
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        const order = view.order();
        if (!order.length) return;
        e.preventDefault();
        const at = order.indexOf(view.opened() ?? -1);
        const up = e.key === "ArrowUp";
        const next = at < 0 ? (up ? order[order.length - 1] : order[0]) : order[Math.max(0, Math.min(order.length - 1, at + (up ? -1 : 1)))];
        view.open(next);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyN") {
        e.preventDefault();
        view.open(null);
        input.focus();
        return;
      }
      // Every shortcut is Alt or Ctrl with a key (2026-12-06): no bare key does anything of its own.
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyM") {
        e.preventDefault();
        input.focus();
      }
    });
  }
  // The keys, behind a glyph in the empty margin of a wide window: no room, no hint (keys.ts, style.css .keys-hint).
  const keysHint = keysHintBox([
    ["Alt ↑ ↓", "previous / next topic"],
    ["Alt N", "new topic"],
    ["Alt M", "type a message"],
    ["Ctrl F / Alt F", "filter topics"],
    ["Ctrl G / Ctrl ⇧ G", "next / previous match"],
    ["Ctrl Enter", "send"],
    ["Esc", "close Settings, then the topic"],
  ]);
  keysHint.hidden = !desktop;
  // Above the message box's line, however tall the box grows (2026-12-01: the line crossed the hint).
  if (typeof ResizeObserver !== "undefined")
    new ResizeObserver(() => document.documentElement.style.setProperty("--composer-h", `${footer.offsetHeight}px`)).observe(footer);
  // Safari deletes a non-installed site's storage after 7 days without a visit, and the pairing with it (SPEC §9.2).
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  const installHint = h("div", { class: "banner" }, "Safari may delete this pairing after 7 days without a visit. To keep sha on your Home Screen, add it (Share → Add to Home Screen) and pair it again there: it keeps its own data, so this pairing isn't in it.");
  installHint.hidden = !ios || installed;
  // The topic filter (SPEC §7.4.51-53): only the topics whose content matches, each with its count. This device
  // answers at once from what it keeps; the computer then answers from the whole history.
  const filterBox = h("input", { type: "search", class: "filter", placeholder: "Filter topics", "aria-label": "Filter topics", autocapitalize: "off", spellcheck: "false" }) as HTMLInputElement;
  // Its words marked where they show, and ▲ ▼ from one to the next, as a browser's find bar (find.ts).
  const find = finder(filterBox, col, () => clearFilter());
  if (desktop) tip(filterBox, "Enter or ↓ next match, Shift+Enter or ↑ previous; Ctrl+G, Ctrl+Shift+G anywhere; Esc clears");
  // Shown from the menu (Filter), Ctrl+F or Alt+F, and while it holds a phrase.
  const filterBar = h("div", { class: "filter-bar", hidden: "" }, h("div", { class: "filter-row" }, filterBox, find.el));
  const showFilter = () => {
    filterBar.hidden = false;
    filterBox.focus();
    filterBox.select();
  };
  filterItem.onclick = showFilter;
  filterBox.addEventListener("blur", () => {
    if (!filterBox.value) filterBar.hidden = true;
  });
  // Before find.ts's own: a hidden field takes no focus.
  document.addEventListener(
    "keydown",
    (e) => {
      const ctrlF = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f";
      const altF = e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyF";
      if ((ctrlF || altF) && !e.shiftKey) filterBar.hidden = false;
    },
    true,
  );
  let searchId = 0; // only the answer to what's typed now counts
  let searchTimer = 0;
  app.replaceChildren(
    h("header", { class: "top" }, mark(), pageTitle, h("div", { class: "right" }, statusBox, topMenu.button), topMenu.list),
    filterBar,
    installHint,
    banner,
    versionUi.el,
    scroller,
    footer,
    keysHint,
  );

  const alertsOpen = new Set<string>(); // the pop-ups on screen, by id (SPEC §6.6: sent again at each sync)
  let behind = new Map<number, number>(); // topic → the topic its message waits for (SPEC §4.1)
  let historyStart = 1; // the first message the computer still holds (SPEC §3.8.10-15)
  // The chat view (src/view.ts): the items are its only state, and it draws everything from them.
  const view = chatView({
    col,
    scroller,
    working,
    // The model answers one request at a time for the household (SPEC §3.3): say when it's someone else's turn.
    workingWords: (queued) => workingBox.words(queued),
    composer,
    footer,
    welcome: h("p", { class: "welcome-note" }, "Hi! I'm ", h("b", {}, "sha"), ", a truly private personal assistant, running on your own computer. Ask me anything, or say ", h("b", {}, "help"), "."),
    node,
    resolve: (_it, st, el) => applyState(el, st),
    dayLabel,
    behind: (n) => behind.get(n) ?? 0,
    strip: (n, sched, running) => scheduleStrip(client, n, sched, running),
    page(title, elsewhere) {
      // The page's title: the open topic's (SPEC §7.4); none on the list.
      app.classList.toggle("in-topic", title !== null);
      pageTitle.hidden = title === null;
      if (pageTitleText.textContent !== (title ?? "")) pageTitleText.textContent = title ?? "";
      pageTitle.setAttribute("aria-label", title === null ? "" : `${title}. Back to the topics${elsewhere ? ". A different topic needs a look" : ""}`);
      elsewhereDot.hidden = !elsewhere;
    },
    remove(n) {
      void ask(`Delete this topic? Its messages go from your computer and all your devices, and it stops anything it was checking on.`, "Delete topic").then((yes) => {
        if (yes) void client.send({ t: "topic_delete", topic: n });
      });
    },
    opened(n) {
      input.placeholder = n ? "Reply" : "New topic";
      switchDraft(n ?? 0);
      queueMicrotask(showStop); // Stop shows only in the topic sha works in
    },
    see(n, seq) {
      void client.send({ t: "seen", topic: n, seq });
    },
    async reply(n, text) {
      lastSend = Date.now();
      setTimeout(showStop, STOP_GRACE + 50);
      const cid = await client.say(text, undefined, n);
      showPending(cid, text, client.computer, undefined, n);
    },
    news(any) {
      tabDot(any);
    },
    // Each topic's run, as the computer says it (SPEC §3.3): Stop follows it.
    drawn: () => {
      find.refresh();
      showStop();
    },
  });

  const toBottom = view.toBottom;

  function dayLabel(ts: number): string {
    return dayWords(ts, Date.now() / 1000);
  }

  /** Live diagnostics only while the app is on screen (SPEC §7.4): each reading is a saved step of the device's
   * encryption on the computer, so a hidden app asks for none. */
  function watchStats(): void {
    if (client?.computer) void client.send({ t: "stats_watch", on: document.visibilityState === "visible" });
  }
  let records: ReturnType<typeof runRecords> | null = null; // each run's full record (SPEC §7.4.37-39); made with the client
  // The person's connected accounts, shown as labels in replies (SPEC §7.4.6-9); asked once online.
  let accounts: string[] = [];
  let askedAccounts = false;
  function relabel(list: string[]): void {
    if (list.join() === accounts.join()) return;
    accounts = list;
    view.remake((it) => it.t === "msg" && it.role === "sha"); // drawn again with the labels
  }

  function node(it: Item): HTMLElement | null {
    if (it.t === "msg" && it.role === "me") {
      const el = h("div", { class: "me" }, String(it.text ?? ""));
      const img = it.image as { mime?: string; b64?: string } | undefined;
      if (isImage(img)) el.prepend(h("img", { class: "photo", alt: "Your photo", src: `data:${img.mime};base64,${img.b64}` }));
      return el;
    }
    if (it.t === "msg") {
      const text = String(it.text ?? "");
      const el = h("div", { class: "sha" });
      el.innerHTML = render(text, accounts); // html disabled; labels
      const img = it.image as { mime?: string; b64?: string } | undefined;
      if (isImage(img)) el.append(h("img", { class: "shot", alt: "Screenshot", src: `data:${img.mime};base64,${img.b64}` }));
      // When it came, at its foot (SPEC §7.4): the open topic's line no longer says it.
      if (text.trim() || img) el.append(h("time", { class: "msg-time" }, stamp(it.ts)));
      // What a request did shows as its ✓ lines, where it happened, and its record's row after them (SPEC §7.4.34-37).
      return text.trim() || img ? el : null;
    }
    if (it.t === "approval") return approvalCard(it);
    // A run's record (SPEC §7.4.37): its row, which the view puts after the run's last action line; the item at the
    // run's end brings its numbers.
    if (it.t === "steps") {
      if (!records || typeof it.task !== "string" || !it.task) return null;
      const sent = typeof it.steps === "number" ? { steps: it.steps, calls: typeof it.calls === "number" ? it.calls : 0 } : undefined;
      return records.row(it.seq, it.task, sent);
    }
    // One thing a request did, where it happened (SPEC §7.4.34-36): the computer's line, not the model's.
    // A for_each's line is updated in place and holds its items' lines (`view.ts`).
    if (it.t === "act") return actNode(it);
    // The harness telling the person something about the topic (SPEC §4.1, §6.5 `note`): older messages left
    // sha's view. A divider where it happened, the computer's words.
    if (it.t === "note" && typeof it.text === "string") return h("div", { class: "note", role: "note" }, it.text);
    return null; // not shown
  }

  /** A message's time: HH:MM today, else its date too ("Wed, 2 of Dec 17:05"). */
  function stamp(ts: number): string {
    const d = new Date(ts * 1000);
    const clock = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    return new Date().toDateString() === d.toDateString() ? clock : `${formatDate(d)} ${clock}`;
  }

  function approvalCard(it: Item): HTMLElement {
    const id = String(it.id);
    const fields = (it.fields as { label: string; value: string; editable: boolean; kind?: string }[]) ?? [];
    const buttons = (it.buttons as string[]) ?? ["Approve", "Decline"];
    const dl = h("dl", {});
    const inputs: (HTMLInputElement | null)[] = [];
    fields.forEach((f) => {
      const hidden: Record<string, string> = f.kind === "taps" ? { hidden: "" } : {}; // a check card's taps are made on the screenshot
      const cls = f.kind === "longtext" ? "long" : f.kind === "bool" ? "tick" : "";
      dl.append(h("dt", cls === "tick" ? { class: "tick", ...hidden } : hidden, f.label));
      // A tick reads as ✓ or —.
      const dd = h("dd", cls ? { class: cls, ...hidden } : hidden, cls === "tick" ? (f.value === "true" ? "✓" : "—") : f.value);
      dl.append(dd);
      inputs.push(null);
    });
    const stateEl = h("div", { class: "state" });
    const actions = h("div", { class: "actions" });
    // The computer sends each card's icon (SPEC §6.5); a card from an older computer has none.
    const icon = typeof it.icon === "string" && it.icon.length <= 8 ? it.icon : "✋";
    // No frame: a line above and a line below (SPEC §7.4). Its question as a small heading, "Why sha asks" beside it.
    const head = h("div", { class: "card-head" }, h("h3", {}, `${icon} ${String(it.title)}`));
    const card = h("article", { class: `card card-${String(it.kind ?? "action")}` }, head);
    // Why this card is shown, as the computer's code decided it (SPEC §5.2, §7.4): the button's tip (dom.ts tip),
    // shown on hover and kept open by a click or tap (phones have no hover); a second tap, a tap elsewhere or Escape
    // closes it (SPEC §7.4.125-127).
    const why = typeof it.why === "string" ? it.why.trim() : "";
    if (why) head.append(infoPopup(why, "Why sha asks"));
    card.append(actions, stateEl);
    const decline = h("button", { type: "button" }, buttons[buttons.length - 1] ?? "Decline");
    const disable = (text: string) => {
      for (const b of actions.querySelectorAll("button")) b.setAttribute("disabled", "");
      stateEl.textContent = text;
    };
    decline.onclick = async () => {
      if (await client.send({ t: "approval_reply", id, decision: "decline" })) disable("Sending…");
    };
    // A hand-over (SPEC §5.8): one item; the page is in the Browser panel. Its first button opens the panel and
    // sends nothing, Done there approves it, its last declines.
    if (it.kind === "handover") {
      const go = h("button", { class: "link", type: "button" }, buttons[0] ?? "Approve");
      go.onclick = showBrowser;
      actions.append(go, decline);
      return card;
    }
    const img = it.image as { mime?: string; b64?: string } | undefined;
    const shot = isImage(img) ? (h("img", { alt: "Screenshot of the page", src: `data:${img.mime};base64,${img.b64}` }) as HTMLImageElement) : null;
    // A check card (SPEC §3.4, §5.3): the person taps the screenshot where they'd click.
    const tapsAt = it.kind === "check" ? fields.findIndex((f) => f.kind === "taps") : -1;
    const taps: Tap[] = [];
    let showTaps = () => {};
    if (shot && tapsAt >= 0) {
      const frame = h("div", { class: "tap-frame" }, shot);
      const undo = h("button", { class: "btn", type: "button", disabled: "" }, "Undo last tap");
      showTaps = () => {
        for (const d of frame.querySelectorAll(".tap")) d.remove();
        taps.forEach((t, i) => {
          const dot = h("span", { class: "tap" }, String(i + 1));
          dot.style.left = `${(t.x / shot.naturalWidth) * 100}%`; // CSSOM, which the CSP allows
          dot.style.top = `${(t.y / shot.naturalHeight) * 100}%`;
          frame.append(dot);
        });
        undo.toggleAttribute("disabled", taps.length === 0);
        approve.textContent = checkButton(taps);
      };
      shot.addEventListener("click", (e) => {
        if (approve.hasAttribute("disabled") || taps.length >= MAX_TAPS) return;
        const tap = tapOnImage(e.clientX, e.clientY, shot.getBoundingClientRect(), { width: shot.naturalWidth, height: shot.naturalHeight });
        if (!tap) return;
        taps.push(tap);
        showTaps();
      });
      undo.onclick = () => {
        taps.pop();
        showTaps();
      };
      actions.before(frame, h("p", { class: "fine" }, "Tap the picture where you'd click, then send your taps. When the check is done, tap “It's done”."), undo);
    } else if (shot) actions.before(shot);
    // "Always allow for this topic" (SPEC §4.1, §5.3): on every action card; ticked, the same action isn't asked
    // again in this topic, its wakeups included, until it's done.
    const always = it.always === true ? (h("input", { type: "checkbox" }) as HTMLInputElement) : null;
    // `always_for`: what it covers, named on it (an open card's site: every address on it).
    const covers = typeof it.always_for === "string" && it.always_for ? ` for ${it.always_for}` : "";
    actions.before(dl);
    // A card has two answers, approve or decline (SPEC §5.3). A sign-in card's inputs are open from the start: the
    // person types into them. A check card's only input is the screenshot.
    const openInputs = it.kind === "signin" || it.kind === "check";
    const inputFor = (f: (typeof fields)[number]): HTMLInputElement => {
      if (f.kind === "secret") {
        // Never pre-filled, never stored: cleared as soon as it's sent. Codes get the phone's one-time-code fill.
        const code = /code|otp|pin|verif/i.test(f.label);
        return h("input", {
          type: code ? "text" : "password",
          autocomplete: code ? "one-time-code" : "off",
          ...(code ? { inputmode: "numeric" } : {}),
          "aria-label": f.label,
        }) as HTMLInputElement;
      }
      return h("input", { type: "text", value: f.value, "aria-label": f.label, ...(openInputs ? { autocomplete: "username" } : {}) }) as HTMLInputElement;
    };
    const valueOf = (f: (typeof fields)[number], i: number): string => {
      if (i === tapsAt) return tapsValue(taps);
      return inputs[i]?.value ?? f.value;
    };
    const approve = h("button", { class: "primary", type: "button" }, buttons[0] ?? "Approve");
    // One row on a desktop, Always allow at its end; on a phone, Always allow first, then Approve (style.css).
    actions.append(approve, decline, ...(always ? [h("label", { class: "always" }, always, h("span", {}, `Always allow for this topic${covers}`))] : []));
    showTaps();
    approve.onclick = async () => {
      const values = fields.map(valueOf);
      const sent = await client.send({ t: "approval_reply", id, decision: "approve", ...(openInputs ? { values } : {}), ...(always?.checked ? { always: true } : {}) });
      fields.forEach((f, i) => {
        const inp = inputs[i];
        if (f.kind === "secret" && inp) inp.value = "";
      });
      if (sent) disable("Sending…");
    };
    if (openInputs) {
      [...dl.querySelectorAll("dd")].forEach((dd, i) => {
        if (i === tapsAt) return;
        if (!fields[i].editable) return;
        const inp = inputFor(fields[i]);
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.isComposing) {
            e.preventDefault();
            approve.click();
          }
        });
        inputs[i] = inp;
        dd.replaceChildren(inp);
      });
    }
    return card;
  }

  /** A card's answer, on the card (the view calls it once per card). */
  function applyState(card: HTMLElement, st: string): void {
    for (const b of card.querySelectorAll("button")) b.setAttribute("disabled", "");
    for (const i of card.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
      i.setAttribute("disabled", "");
      if (i.type === "password" || i.autocomplete === "one-time-code") i.value = "";
    }
    const label: Record<string, string> = { approved: "✓ Approved", declined: "Declined", cancelled: "Cancelled", expired: "Expired", stopped: "Stopped" };
    const el = card.querySelector(".state");
    if (el) el.textContent = label[st] ?? st;
  }

  function setStatus(connected: boolean, computer: boolean): void {
    dot.className = `dot${computer ? " on" : ""}`;
    if (!connected) statusText.textContent = "Connecting…";
    else statusText.replaceChildren(home);
    statusWords = !connected ? "Connecting…" : `${identity.home} · ${computer ? "online" : "offline"}`;
    if (!computer) {
      loadLines = [];
      lastStats = null;
    }
    statusTip();
    banner.toggleAttribute("hidden", !connected || computer);
    banner.textContent = "Your sha computer is offline. What you write waits here and is sent when it's back.";
  }

  // The send button turns into Stop while sha works in the open topic (never in another one, nor in the bar for a
  // new topic), but only from 1.5 s after the last send, so a double tap
  // or a second tap on Send never cancels the message just sent (SPEC §7.4).
  const STOP_GRACE = 1500;
  let lastSend = 0;
  const stopMode = () => !!view.runOf(view.opened()) && !input.value.trim() && !photo && Date.now() - lastSend >= STOP_GRACE;

  /** The send button: Stop or Send (what's typed, the photo, the open topic, the grace after a send). */
  function showStop(): void {
    const stop = stopMode();
    sendBtn.classList.toggle("stop", stop);
    sendBtn.replaceChildren(icon(stop ? ICONS.stop : ICONS.send));
    sendBtn.setAttribute("aria-label", stop ? "Stop" : "Send");
    // No send button while the box is empty (2026-12-07, direction F): it shows with text or a photo, or as Stop.
    const has = !!input.value.trim() || !!photo;
    sendBtn.hidden = !stop && !has;
    sendHint.textContent = client.settings.enterSends ? "Enter sends" : "Ctrl+Enter sends";
    sendHint.hidden = !desktop || has;
  }

  function showPending(cid: string, text: string, sent: boolean, image?: Photo, topic = 0): void {
    const el = h("div", { class: "me pending" }, text, h("span", { class: "note" }, sent ? "Sending…" : "Waiting for your computer"));
    if (image) el.prepend(h("img", { class: "photo", alt: "Your photo", src: `data:${image.mime};base64,${image.b64}` }));
    view.sending(cid, el, topic);
  }

  const client = new Client(store, identity, ratchet, settings, {
    item(it) {
      // Drawn on the next frame; it follows only if the chat is at its end (view.ts draw): reading up, or another
      // topic, nothing moves (2026-11-29). "Working" comes only from the computer (each topic's run state),
      // never guessed from what arrives (SPEC §3.3).
      view.add([it]);
    },
    waiting(list) {
      behind = new Map(list.map((w) => [w.topic, w.behind]));
      view.invalidate();
    },
    alert(a) {
      // A pop-up, never a chat item (SPEC §7.4): shown once while open, gone for this device when closed.
      if (a.kind !== "device_paired" || alertsOpen.has(a.id)) return;
      alertsOpen.add(a.id);
      void ask("A new device was paired. Not you? Revoke it in Your devices.", "Your devices", false, "OK").then((go) => {
        alertsOpen.delete(a.id);
        void client.send({ t: "alert_seen", id: a.id });
        if (go) showDevices();
      });
    },
    version(state) {
      wrongVersion = state.kind === "wrong";
      const appBehind = state.kind === "wrong" && state.behind === "app";
      app.classList.toggle("wrong-version", wrongVersion); // only the header and the screen show (style.css)
      // This app behind the computer: nothing works, so no menu, pane or pop-up stays open (SPEC §7.4).
      if (wrongVersion) browserUi?.shut(); // the computer serves no page now (SPEC §3.9)
      if (appBehind && !app.classList.contains("app-behind")) {
        topMenu.show(false);
        closePanes();
        view.open(null);
        for (const d of document.querySelectorAll<HTMLDialogElement>("dialog[open]")) {
          d.dispatchEvent(new Event("cancel", { cancelable: true }));
          d.close();
        }
      }
      app.classList.toggle("app-behind", appBehind); // the header shows only the mark and the state (style.css)
      versionUi.show(state);
    },
    status(s) {
      setStatus(s.connected, s.computer);
      browserUi?.online(s.computer);
      if (s.computer) watchStats(); // a reconnected computer has forgotten who's watching
      if (s.computer && !askedAccounts) {
        askedAccounts = true;
        void client.send({ t: "connections_request" });
        void client.send({ t: "topic_idle" }); // how long checks wait for a quiet household (topics.ts)
      }
      for (const [, el] of view.pendingEntries()) {
        const note = el.querySelector(".note");
        if (note) note.textContent = s.computer ? "Sending…" : "Waiting for your computer";
      }
    },
    history(older) {
      view.add(older); // the view keeps what's on screen in place as older messages go in above
      loadingOlder = false;
    },
    historyStart(start) {
      historyStart = Math.max(historyStart, start);
      view.dropBefore(start);
    },
    historySettings(days) {
      settingsUi?.showHistory(days);
    },
    rules(texts) {
      promptUi?.rules(texts);
    },
    search(id, found) {
      if (id !== searchId || !filterBox.value.trim()) return; // an answer to what was typed before
      view.filter(new Map(found.map((x) => [x.topic, x.count])), filterBox.value);
    },
    security(items, openAny) {
      securityUi?.show(items, openAny);
    },
    topics(list, at) {
      view.topics(list, at);
    },
    devices(list) {
      settingsUi?.showDevices(list);
    },
    connections(emails, services) {
      relabel(emails);
      settingsUi?.showConnections(emails, services);
    },
    connect(r) {
      settingsUi?.onConnect(r);
    },
    browser(list) {
      securityUi?.showBrowser(list);
    },
    model(m) {
      settingsUi?.showModel(m);
    },
    trace(seq, events) {
      records?.trace(seq, events);
    },
    step(task, event) {
      records?.step(task, event);
    },
    browserState(s) {
      browserUi?.state(s);
    },
    browserFrame(f) {
      browserUi?.frame(f);
    },
    stats(s) {
      loadLines = [...statsChips(s).map((c) => c.full), ...(s.model ? modelLines(s.model) : [])];
      lastStats = s;
      statusTip();
    },
    context(c) {
      view.context(c);
    },
    idle(seconds) {
      setIdleAfter(seconds);
    },
    seen(n, seq) {
      view.seen(n, seq);
    },
    report(msg) {
      reportUi?.onReport(msg);
    },
    reports(on) {
      topMenu.reports(on);
      if (!on) reportUi?.close();
    },
    error(code) {
      if (code === "unknown_type" && settingsUi?.connectUnknown()) return; // a computer from before Connect in the app
      if (code === "unknown_type" && settingsUi?.modelUnknown()) return; // a computer from before downloads in the app
      if (MODEL_ERRORS.includes(code)) settingsUi?.modelNote(downloadError(code));
      if (code === "bad_site") securityUi?.browserNote("That isn't a web site's name. Type it like waitrose.com.");
      if (code === "other_tab") screen(mark(), h("h1", {}, "sha is open somewhere else"), h("p", {}, "This device connected again from another tab or window."));
      if (code === "pin") screen(mark(), h("h1", {}, "Gateway key changed"), h("p", { class: "error" }, "The gateway's key no longer matches the one from pairing, so sha won't connect. Pair this device again."));
    },
    async revoked() {
      client.stop();
      await store.wipe();
      screen(mark(), h("h1", {}, "This device was unpaired"), h("p", {}, "Its keys and cached messages were deleted. Pair it again with a new QR code from your computer."));
    },
  });
  records = runRecords(client, () => closePanes());
  // In wrong-version mode nothing is pushed: ask again, for how the update stands, and to see it end (a sync).
  window.setInterval(() => {
    if (wrongVersion && client.computer) void client.send({ t: "sync_request", after: client.last });
  }, 30_000);

  // cached messages first
  // The device keeps the last 5 days (SPEC §7.5); older messages come from the computer on scroll.
  await pruneCache(store, settings);
  await store.dropTopicless();
  // The computer's list of topics as the last sync had it: what shows until the next one (SPEC §6.6).
  const snap = await store.get<Snapshot>("topics");
  if (snap && Array.isArray(snap.list)) view.topics(snap.list, typeof snap.at === "number" ? snap.at : 0);
  const cached = await store.items();
  view.add(cached);
  // a pending approval's card stays usable only if no state was recorded for it
  for (const m of await store.outbox()) showPending(m.cid, m.text, false, m.image, m.topic ?? 0);
  view.draw();
  toBottom();
  setStatus(false, false);
  await client.start();

  filterBox.addEventListener("input", () => {
    const q = filterBox.value.trim();
    clearTimeout(searchTimer);
    searchId += 1;
    if (!q) return view.filter(null);
    view.filter(view.localMatches(q), q);
    const id = searchId;
    searchTimer = window.setTimeout(() => void client.send({ t: "search", q, id }), 250);
  });
  function clearFilter(): void {
    filterBox.value = "";
    filterBox.dispatchEvent(new Event("input"));
  }

  // older history on demand
  let loadingOlder = false;
  scroller.addEventListener("scroll", () => {
    const first = view.oldest();
    if (scroller.scrollTop < 40 && !loadingOlder && first > historyStart && first !== Infinity && client.computer) {
      loadingOlder = true;
      void client.send({ t: "history_request", before: first, limit: 50 });
    }
  });

  // composer
  const grow = () => {
    // scrollHeight leaves out the border, so the box was 2px short and always scrollable: count it in, and only
    // let the box scroll once it's at its tallest.
    input.style.height = "auto";
    const full = input.scrollHeight + input.offsetHeight - input.clientHeight;
    const max = window.innerHeight * 0.4;
    input.style.height = `${Math.min(full, max)}px`;
    input.style.overflowY = full > max ? "auto" : "hidden";
    showStop();
  };
  input.addEventListener("input", grow);
  requestAnimationFrame(grow);
  function setPhoto(p: Photo | null): void {
    photo = p;
    attachment.replaceChildren();
    attachment.hidden = !p;
    if (p) {
      const remove = h("button", { type: "button", "aria-label": "Remove the photo" }, icon(ICONS.close));
      remove.onclick = () => setPhoto(null);
      attachment.append(h("img", { alt: "Photo to send", src: `data:${p.mime};base64,${p.b64}` }), remove);
    }
    showStop();
  }
  /** What's typed, kept for its topic (drafts above). */
  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  function keepDraft(): void {
    if (input.value) drafts[draftTopic] = input.value;
    else delete drafts[draftTopic];
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(() => void store.put("drafts", drafts), 400);
  }
  input.addEventListener("input", keepDraft);
  // An image dropped on the app attaches as the photo, as a pasted one does (2026-11-29).
  document.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files") && !document.querySelector("dialog[open]")) e.preventDefault();
  });
  document.addEventListener("drop", (e) => {
    const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (!file || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    input.focus();
    void shrinkPhoto(file).then(setPhoto, () => void tell("That photo couldn't be used. Try another one, or a screenshot of it."));
  });
  photoBtn.onclick = () => fileInput.click();
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    try {
      setPhoto(await shrinkPhoto(file));
      input.focus();
    } catch {
      setPhoto(null);
      void tell("That photo couldn't be used. Try another one, or a screenshot of it.");
    }
  });
  input.addEventListener("keydown", (e) => {
    // Enter is a new line (SPEC §7.4); the send button or Ctrl/Cmd+Enter sends. With "Enter sends" on, Enter sends
    // and Shift+Enter is the new line.
    const sends = e.ctrlKey || e.metaKey || (client.settings.enterSends && !e.shiftKey);
    if (e.key === "Enter" && sends && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  // Typing or pasting anywhere goes to the message box (SPEC §7.4), unless something else that takes text has the
  // focus (a card's fields, Settings, a dialog).
  const takesText = (el: Element | null) =>
    !!el && (el.matches("input, textarea, select, [contenteditable=''], [contenteditable='true']") || !!el.closest("dialog[open]"));
  document.addEventListener("keydown", (e) => {
    if (wrongVersion || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length !== 1 || takesText(document.activeElement) || document.querySelector("dialog[open]")) return;
    input.focus(); // the key lands in the box: focus moves before the browser inserts it
  });
  // An image pasted attaches as the photo, the message box focused or not (2026-11-29: pasting one into the box
  // did nothing: it takes text, so this stood back, and a text box drops an image).
  document.addEventListener("paste", (e) => {
    const inBox = document.activeElement === input;
    if (wrongVersion || (!inBox && takesText(document.activeElement)) || document.querySelector("dialog[open]")) return;
    const data = e.clipboardData;
    if (!data) return;
    const file =
      [...data.files].find((f) => f.type.startsWith("image/")) ??
      [...data.items].find((i) => i.kind === "file" && i.type.startsWith("image/"))?.getAsFile() ??
      undefined;
    if (file) {
      e.preventDefault();
      input.focus();
      void shrinkPhoto(file).then(setPhoto, () => void tell("That photo couldn't be used. Try another one, or a screenshot of it."));
      return;
    }
    if (inBox) return; // text into the box itself: the browser pastes it
    e.preventDefault();
    input.focus();
    const text = data.getData("text/plain");
    if (!text) return;
    const at = input.selectionStart ?? input.value.length;
    input.setRangeText(text, at, input.selectionEnd ?? at, "end");
    input.dispatchEvent(new Event("input")); // grows the box, and turns Stop back into Send
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text && !photo) {
      if (stopMode()) await client.send({ t: "stop", topic: view.opened() ?? 0 });
      return;
    }
    const image = photo ?? undefined;
    input.value = "";
    keepDraft();
    setPhoto(null);
    lastSend = Date.now();
    setTimeout(showStop, STOP_GRACE + 50);
    grow();
    const topic = view.opened() ?? 0; // the open topic, or a new one (SPEC §4.1.23-24)
    const cid = await client.say(text, image, topic);
    showPending(cid, text, client.computer, image, topic);
  });

  // Settings, Prompt, Security and Feedback share the side pane: each button toggles its own, and opening one closes the
  // other. The Browser panel is one of them too: one side thing at a time (SPEC §7.4).
  let settingsUi: SettingsUi | null = null;
  let promptUi: PromptUi | null = null;
  let securityUi: SecurityUi | null = null;
  let reportUi: ReportUi | null = null;
  let browserUi: BrowserUi | null = null;
  const closePanes = () => {
    browserUi?.shut();
    records?.close();
    settingsUi?.close();
    promptUi?.close();
    securityUi?.close();
    reportUi?.close();
  };
  settingsBtn.onclick = () => {
    if (settingsUi) return settingsUi.close();
    closePanes();
    settingsUi = openSettings(store, client, () => (settingsUi = null));
  };
  function showDevices(): void {
    if (!settingsUi) {
      closePanes();
      settingsUi = openSettings(store, client, () => (settingsUi = null));
    }
    settingsUi.toDevices();
  }
  promptBtn.onclick = () => {
    if (promptUi) return promptUi.close();
    closePanes();
    promptUi = openPrompt(client, () => (promptUi = null));
  };
  feedbackBtn.onclick = () => {
    if (reportUi) return reportUi.close();
    closePanes();
    reportUi = openReport(client, () => (reportUi = null));
  };
  browserBtn.onclick = () => (browserUi ? browserUi.shut() : showBrowser());
  function showBrowser(): void {
    if (browserUi) return;
    closePanes();
    browserUi = openBrowser(client, () => (browserUi = null));
  }
  securityBtn.onclick = () => {
    if (securityUi) return securityUi.close();
    closePanes();
    securityUi = openSecurity(client, () => (securityUi = null));
  };

  // Back (Android's edge swipe, the browser's button) does what Escape does on a desktop, one thing at a time: a
  // question is cancelled, Settings or Prompt closes, the open topic collapses, and last the filter is cleared
  // (2026-12-02). With all that done it leaves the app, as Back does anywhere (2026-11-30). So a history entry of our own sits on top only while something is
  // open, added after a tap or key (Chrome skips entries a page adds without one) and taken off once all is closed.
  const anyOpen = () => topMenu.isOpen() || view.opened() !== null || !!records?.isOpen() || !!settingsUi || !!promptUi || !!securityUi || !!reportUi || !!browserUi || !!filterBox.value || !!document.querySelector("dialog[open]");
  let held = !!(history.state as { sha?: number } | null)?.sha; // a reload on our entry: it's still there
  let unholding = false; // our history.back() is on its way: its popstate isn't the person's Back
  const holdBack = () => {
    if (unholding) return;
    const open = anyOpen();
    if (open && !held) {
      history.pushState({ sha: 1 }, "");
      held = true;
    } else if (!open && held) {
      held = false;
      unholding = true;
      history.back();
    }
  };
  const holdSoon = () => setTimeout(holdBack, 0);
  document.addEventListener("click", holdSoon, true);
  document.addEventListener("keydown", holdSoon, true);
  window.addEventListener("popstate", () => {
    if (unholding) {
      unholding = false;
      holdBack(); // opened again meanwhile
      return;
    }
    held = false;
    const dialog = document.querySelector<HTMLDialogElement>("dialog.ask[open]");
    const other = document.querySelector<HTMLDialogElement>("dialog[open]:not(.sheet)");
    if (dialog) dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    else if (topMenu.isOpen()) topMenu.show(false);
    else if (securityUi?.clearFilter()) {
      // Security's filter first, then the pane (2026-12-03)
    } else if (settingsUi || promptUi || securityUi || reportUi || records?.isOpen()) closePanes();
    else if (browserUi?.typing()) (document.activeElement as HTMLElement).blur(); // the keyboard first, then the panel
    else if (browserUi) browserUi.shut();
    else if (other) {
      if (other.dispatchEvent(new Event("cancel", { cancelable: true }))) other.close();
    } else if (view.opened() !== null) view.open(null);
    else if (filterBox.value) clearFilter();
    holdBack(); // more left open: Back again closes the next
  });
  // Looked at again: drawn again (a day may have turned, so "Today" and "Yesterday" move); where it was scrolled
  // stays (2026-11-29: switching desktops and back to the browser jumped the chat to its end).
  document.addEventListener("visibilitychange", () => {
    watchStats();
    if (document.visibilityState !== "visible") return;
    view.invalidate();
    view.look();
  });
  addEventListener("focus", () => view.look()); // back to this window: what's on screen is seen now

  // keep the cache window: prune every hour while open
  setInterval(() => {
    void pruneCache(store, client.settings);
  }, 3_600_000);

  if ("serviceWorker" in navigator && import.meta.env.PROD) void navigator.serviceWorker.register("/sw.js");
}

void boot();

/** A dot on the tab's icon while a topic has something the person hasn't seen (2026-11-29: "like WhatsApp"). */
let plainIcons: [HTMLLinkElement, string][] | null = null;
let dotted: Promise<string> | null = null;
let dotOn = false;
function tabDot(on: boolean): void {
  if (on === dotOn) return;
  dotOn = on;
  plainIcons ??= [...document.querySelectorAll<HTMLLinkElement>("link[rel='icon']")].map((l) => [l, l.href]);
  if (!on) {
    for (const [l, href] of plainIcons) l.href = href;
    return;
  }
  dotted ??= new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const g = c.getContext("2d");
      if (!g) return resolve("");
      g.drawImage(img, 0, 0, 64, 64);
      g.beginPath();
      g.arc(48, 16, 14, 0, 2 * Math.PI);
      g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#E8A33D";
      g.fill();
      g.lineWidth = 4;
      g.strokeStyle = "#fff";
      g.stroke();
      resolve(c.toDataURL("image/png"));
    };
    img.onerror = () => resolve("");
    img.src = "/sha-s-192.png";
  });
  void dotted.then((url) => {
    if (url && dotOn) for (const [l] of plainIcons ?? []) l.href = url; // still wanted when it's drawn
  });
}
