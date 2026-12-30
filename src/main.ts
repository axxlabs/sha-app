// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
//
// The sha app: your topics with your own computer, one open at a time, end-to-end encrypted.

import { applyTheme } from "./themes";
import { APP_RELEASE, APP_NAMED, Client, MAX_TEXT, NOT_SENT, REFUSED, pruneCache, shortFingerprint, DEFAULT_SETTINGS, type Identity, type Settings, type Spend, type Stats, type Thermal, pair, parsePairLink } from "./client";
import { Ratchet, type RatchetState, b64e } from "./crypto";
import { actNode, chatView } from "./view";
import { CALM_MS, EASE, reducedMotion, settle, watchMotion } from "./motion";
import { finder } from "./find";
import { type Closer, ICONS, ask, h, icon, holdHistory, infoPopup, modalCloser, paneCloser, pinTip, tell, tip, tipCloser, topMenu as makeTopMenu, topSheet } from "./dom";
import { type CardField, cardFields } from "./card";
import { PLACES, pointAt } from "./places";
import { runRecords } from "./details";
import { modelLines, statsChips } from "./stats";
import { money, statusTip as statusTipOf } from "./tips";
import { type SettingsUi, forgetThisDevice, openSettings } from "./settings";
import { type BrowserUi, openBrowser } from "./browser";
import { MODEL_ERRORS, modelError, wholeMoney } from "./models";
import { type MemoryUi, openMemory } from "./memory";
import { type PromptUi, openPrompt } from "./prompt";
import { type ReportUi, openReport } from "./report";
import { LAN_ERRORS, type SecurityUi, openSecurity } from "./security";
import { type Snapshot, stamp } from "./fold";
import { type ScheduleStrip, scheduleStrip } from "./topics";
import { render, tagAccounts } from "./markdown";
import { fitTables } from "./tables";
import { externalUrl, platform, installedApp } from "./links";
import { type Item, type Photo, Store, readLook } from "./store";
import { versionPane } from "./version";
import { keysHint as keysHintBox } from "./keys";
import { workingLine } from "./working";
import { blankSlate } from "./slate";
import { fullScreenSideways } from "./sideways";

const SECURITY_NAMES: Record<string, string> = {
  open_any: "Open websites to read without asking",
  message_on_approval: "Message people without asking after the first approval",
  schedule_without_card: "Create schedules without asking",
  blacklist: "Blacklist",
  lan: "Home network",
};
const NEW_TOPIC = "Ask sha something new";
const NEW_TOPIC_LABEL = "Message to sha: starts a new topic";
const app = document.getElementById("app") as HTMLElement;

// The look at once, from the copy kept in localStorage: this module runs before DOMContentLoaded, when Firefox
// reads the web app manifest (themes.ts). boot() applies the stored settings after.
const look = readLook();
applyTheme(look.theme, look.appearance, look.size);
// What opens or closes settles in softly (motion.ts).
watchMotion(document.body);
fullScreenSideways();

/** An image the chat shows: only these types, as the computer sends them (sha_local/items.py IMAGE_TYPES). */
const isImage = (img: { mime?: string; b64?: string } | undefined): img is { mime: string; b64: string } =>
  !!img && /^image\/(png|jpeg|webp)$/.test(img.mime ?? "");

// A photo for sha: at most 1600 px on its longest side, re-encoded as JPEG, which also drops its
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

/** The wordmark: "sha", the logo's ball over the a. */
function mark(): HTMLElement {
  return h("div", { class: "mark", "aria-label": "sha" }, h("span", { class: "word" }, "sh", h("span", { class: "a" }, "a")));
}

function picture(image: { mime: string; b64: string }, alt: string): HTMLElement {
  return h("img", { class: "picture", alt, src: `data:${image.mime};base64,${image.b64}` });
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
  if (!("locks" in navigator)) {
    screen(mark(), h("h1", {}, "This browser is too old for sha"), h("p", {}, "Update it, or open sha in another browser."));
    return;
  }
  const store = await Store.open(() => location.reload());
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
    installedApp() && onIphone()
      ? h("p", {}, "In the Home Screen app, paste the link instead: point the Camera at the QR code, touch and hold the link it shows, choose Copy, and paste it here.")
      : h("p", { class: "fine" }, "Or paste the link the QR code holds:"),
    link,
    go,
    msg,
    h("p", { class: "fine" }, `Messages are end-to-end encrypted between this device and your computer. Version ${APP_NAMED}.`),
  );
}

async function pairingScreen(store: Store): Promise<void> {
  await sessionLock(store);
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
  const copy = h("button", { class: "do", type: "button" }, "Copy pairing link");
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(fullLink);
      copy.textContent = "Copied. Open sha from the Home Screen and paste it.";
    } catch {
      copy.textContent = "Couldn't copy";
    }
  };
  const iphoneBox =
    onIphone() && !installedApp()
      ? h(
          "div",
          { class: "note-box" },
          h("p", {}, h("b", {}, "Using sha from your Home Screen?"), " Pair there, not here: on iPhone the Home Screen app keeps its own data, separate from Safari, so a pairing made in Safari isn't in it."),
          h("p", { class: "fine" }, "Copy the link, add sha to your Home Screen (Share → Add to Home Screen), open it from there and paste the link."),
          copy,
        )
      : "";
  const existing = await store.get<Identity>("identity");
  // A link for a different computer than the one this device is paired with.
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
      if (different) await store.clearPairing();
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
  return /iPhone|iPod/.test(ua) ? "iPhone" : onIphone() ? "iPad" : /Android/.test(ua) ? "Android phone" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows PC" : "Computer";
}

// ---- the chat

const HAND_OFF_MS = 5000;
let handOff: () => Promise<void> = async () => {};
let session: Promise<void> | null = null;
const sessionLock = (store: Store): Promise<void> => (session ??= takeSession().then(() => store.holdSession()));

function takeSession(): Promise<void> {
  return new Promise((held) => {
    const handOffs = new BroadcastChannel("sha-session");
    let mine = false;
    const hold = (options: LockOptions): void => {
      void navigator.locks
        .request("sha-session", options, (lock) => {
          if (!lock) return waitForOtherTab();
          mine = true;
          held();
          return new Promise<void>((release) => {
            handOffs.onmessage = () => void handOff().finally(() => {
              release();
              location.reload();
            });
          });
        })
        .catch(() => mine && location.reload());
    };
    const waitForOtherTab = (): void => {
      const queued = new AbortController();
      const useHere = h("button", { class: "primary", type: "button" }, "Use here");
      useHere.onclick = () => {
        useHere.setAttribute("disabled", "");
        handOffs.postMessage("hand-off");
        setTimeout(() => {
          if (mine) return;
          queued.abort();
          hold({ steal: true });
        }, HAND_OFF_MS);
      };
      screen(mark(), h("h1", {}, "sha is open in another tab"), h("p", {}, "Use that tab, or use sha here."), useHere);
      hold({ signal: queued.signal });
    };
    hold({ ifAvailable: true });
  });
}

async function chat(store: Store, paired: Identity): Promise<void> {
  if (!(await store.get<RatchetState>("ratchet"))) return welcomeScreen(store);
  // Restored from the back-forward cache (Back, then Forward): its connection is gone, so start fresh.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  await sessionLock(store);
  const state = await store.get<RatchetState>("ratchet");
  const identity = (await store.get<Identity>("identity")) ?? paired;
  if (!state || identity.keys.sigPub !== paired.keys.sigPub) return location.reload();
  const ratchet = Ratchet.fromJSON(state);
  const settings: Settings = { ...DEFAULT_SETTINGS, ...((await store.get<Settings>("settings")) ?? {}) };
  // What's typed and not sent, per topic (0: a new topic), kept on this device, encrypted like the rest (2026-11-29).
  const drafts: Record<string, string> = (await store.get<Record<string, string>>("drafts")) ?? {};
  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  function keepDraft(n: number, text: string): void {
    if (text) drafts[n] = text;
    else delete drafts[n];
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(() => void store.put("drafts", drafts), 400);
  }

  // The state of the computer: the wordmark's dot. Its tip: the computer's name and state, the encryption, the
  // live load of the computer, and what the model server holds.
  const statusBox = mark();
  statusBox.classList.add("status");
  statusBox.prepend(h("span", { class: "mark-dot", "aria-hidden": "true" }, icon(ICONS.unlinked), h("i"), h("i"), h("i")));
  const link = { connected: false, computer: false };
  let loadLines: string[] = [];
  let lastStats: Stats | null = null;
  let lastThermal: Thermal | null = null;
  const topicSeen = { open: false, elsewhere: false };
  const statusTip = () => {
    const state = !link.connected ? "connecting" : !link.computer ? "offline" : lastStats?.busy ? "working" : "online";
    statusBox.dataset.state = state === "connecting" || state === "offline" ? state : topicSeen.open ? (topicSeen.elsewhere ? "unread" : "") : lastStats?.busy ? "working" : "";
    const statusWords = `${identity.home} · ${state === "connecting" ? "connecting…" : state}`;
    const unreadWords = topicSeen.elsewhere ? "Unread in other topics" : "";
    tip(statusBox, statusTipOf(statusWords, lastStats, unreadWords, lastThermal)); // drawn: bars, meters, one verdict (tips.ts)
    statusBox.setAttribute("aria-label", [`sha: ${statusWords}`, unreadWords, ...loadLines].filter(Boolean).join("; "));
  };
  statusTip();
  // One menu button, top right at each width: Filter, Browser, Security, Prompt, Memory, Feedback, Settings.
  // Feedback only while the gateway takes problem reports, which each sync says.
  const topMenu = makeTopMenu();
  const { filter: filterItem, browser: browserBtn, security: securityBtn, prompt: promptBtn, memory: memoryBtn, feedback: feedbackBtn, settings: settingsBtn } = topMenu;
  // The open topic's title is the page's title: a press goes back to the list. A dot on it while a
  // different topic needs input or has something new.
  const pageTitleText = h("span", { class: "t" });
  const pageTitle = h("button", { class: "page-title", type: "button" }, icon(ICONS.back), pageTitleText);
  pageTitle.onclick = () => view.open(null);
  const pageHead = h("div", { class: "page-head", hidden: "", "data-still": "" }, pageTitle);
  const banner = h("div", { class: "banner", hidden: "" });
  // The computer's release against the gateway's and this app's (version.ts): in version-mismatch mode,
  // a screen in the chat's place. Its Reload, when this app is the one behind, fetches the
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
    if (!a || client.settings.links !== "browser" || !installedApp()) return;
    const url = externalUrl(a.href, platform(navigator.userAgent, navigator.maxTouchPoints));
    if (url === a.href) return;
    e.preventDefault();
    location.href = url;
  });
  const scroller = h("main", { class: "chat" }, col);
  const workingBox = workingLine(); // what the run does now (working.ts)
  const working = workingBox.el;
  const desktop = matchMedia("(hover: hover) and (pointer: fine)").matches;
  const messageBoxes = new Map<number, MessageBox>();
  function messageBoxOf(n: number): MessageBox {
    let box = messageBoxes.get(n);
    if (!box) messageBoxes.set(n, (box = messageBox(n)));
    return box;
  }
  const shownMessageBox = () => messageBoxOf(view.opened() ?? 0);
  const newTopicBox = messageBoxOf(0);
  let focusOnDraw: HTMLTextAreaElement | null = null;
  let holdOpened = () => {};
  let startedTopic = false;
  let openedSlate = false;
  const slate = blankSlate(newTopicBox.input, () => view.opened() === null);
  const leaveSlate = () => {
    slate.off();
    newTopicBox.input.blur();
  };
  const slateCancel = h("button", { class: "slate-cancel", type: "button" }, desktop ? "Esc cancels" : "Cancel");
  slateCancel.onpointerdown = (e) => e.preventDefault();
  slateCancel.onclick = leaveSlate;
  newTopicBox.el.prepend(slateCancel);
  const footer = h("footer", { class: "composer" }, newTopicBox.el);
  if (desktop) {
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
        if (view.opened() === null) newTopicBox.input.focus();
        else focusOnDraw = newTopicBox.input;
        view.open(null);
        return;
      }
      // Every shortcut is Alt or Ctrl with a key (2026-12-06): no bare key does anything of its own.
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyM") {
        e.preventDefault();
        shownMessageBox().input.focus();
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
    ["Esc", "close the topic, the filter, then the panel"],
  ]);
  keysHint.hidden = !desktop;
  // Above the message box's line, however tall the box grows (2026-12-01: the line crossed the hint).
  if (typeof ResizeObserver !== "undefined")
    new ResizeObserver(() => document.documentElement.style.setProperty("--composer-h", `${footer.offsetHeight}px`)).observe(footer);
  // Safari deletes a non-installed site's storage after 7 days without a visit, and the pairing with it.
  const ios = onIphone();
  const installHint = h("div", { class: "banner" }, "Safari may delete this pairing after 7 days without a visit. To keep sha on your Home Screen, add it (Share → Add to Home Screen) and pair it again there: it keeps its own data, so this pairing isn't in it.");
  installHint.hidden = !ios || installedApp();
  // The topic filter: only the topics whose content matches, each with its count. This device
  // answers at once from what it keeps; the computer then answers from the whole history.
  const filterBox = h("input", { type: "search", class: "filter", placeholder: "Filter topics", "aria-label": "Filter topics", autocapitalize: "off", spellcheck: "false" }) as HTMLInputElement;
  // Its words marked where they show, and ▲ ▼ from one to the next, as a browser's find bar (find.ts).
  const find = finder(filterBox, col);
  if (desktop) tip(filterBox, "Enter or ↓ next match, Shift+Enter or ↑ previous; Ctrl+G, Ctrl+Shift+G anywhere; Esc clears");
  // Shown from the menu (Filter), Ctrl+F or Alt+F, and while it holds a phrase.
  const filterRow = h("div", { class: "filter-row" }, filterBox, find.el);
  const spendLines = h("div", { class: "spend-lines", hidden: "" });
  let spend: Spend | undefined;
  const showSpend = () => {
    const part = (label: string, p: Spend["day"], currency: string) => `${label} ${money(p.spent, currency)}${p.cap === undefined ? "" : ` of ${wholeMoney(p.cap, currency)}`}`;
    const month = new Date().toLocaleString(undefined, { month: "long" });
    const lines = spend && (spend.day.spent > 0 || spend.month.spent > 0) ? [part("Today", spend.day, spend.currency), part(month, spend.month, spend.currency)] : [];
    spendLines.replaceChildren(...lines.map((text) => h("div", {}, text)));
    spendLines.hidden = !lines.length || view.opened() !== null;
  };
  const pulled = h("div", { class: "pulled" }, filterRow, spendLines);
  const filterBar = h("div", { class: "filter-bar", hidden: "" }, pulled);
  const showFilter = () => {
    slate.off();
    filterBar.hidden = false;
    filterBox.focus();
    filterBox.select();
  };
  filterItem.onclick = showFilter;
  filterBox.addEventListener("blur", () => {
    if (!filterBox.value) filterBar.hidden = true;
  });
  const FILTER_PULL_PX = 48;
  const FILTER_DRAG_FULL_PX = 120;
  const FILTER_DRAG_OPEN_PX = 60;
  let filterPull = 0;
  let touchY = 0;
  let filterTop = 0;
  let dragFrom: number | null = null;
  let dragBy = 0;
  scroller.addEventListener("scroll", () => (filterTop = scroller.scrollTop), { passive: true });
  const pullFilter = (delta: number, reveal: boolean) => {
    if (slate.isOn()) return;
    filterPull = Math.sign(delta) === Math.sign(filterPull) ? filterPull + delta : delta;
    if (filterPull > 0 && Math.max(filterTop, scroller.scrollTop) > 0) filterPull = 0;
    if (reveal && filterPull >= FILTER_PULL_PX) filterBar.hidden = false;
    if (filterPull <= -FILTER_PULL_PX && !filterBox.value && document.activeElement !== filterBox) filterBar.hidden = true;
  };
  const sizeFilter = (px: number | null) => {
    filterBar.style.height = px === null ? "" : `${px}px`;
    filterBar.style.overflow = px === null ? "" : "hidden";
  };
  const dragFilter = (by: number) => {
    dragBy = Math.max(0, by);
    const reach = Math.min(1, dragBy / FILTER_DRAG_FULL_PX);
    filterBar.hidden = dragBy === 0;
    sizeFilter(pulled.offsetHeight * (1 - (1 - reach) ** 2));
  };
  const releaseFilter = () => {
    dragFrom = null;
    if (!dragBy) return sizeFilter(null);
    const open = dragBy >= FILTER_DRAG_OPEN_PX;
    const from = filterBar.offsetHeight;
    dragBy = 0;
    const settle = () => {
      if (!open && !filterBox.value && document.activeElement !== filterBox) filterBar.hidden = true;
      sizeFilter(null);
    };
    if (reducedMotion() || typeof filterBar.animate !== "function") return settle();
    const slide = filterBar.animate([{ height: `${from}px` }, { height: `${open ? pulled.offsetHeight : 0}px` }], { duration: CALM_MS, easing: EASE, fill: "forwards" });
    slide.onfinish = () => {
      settle();
      slide.cancel();
    };
  };
  scroller.addEventListener("wheel", (e) => pullFilter(-e.deltaY * (e.deltaMode ? 16 : 1), true), { passive: true });
  scroller.addEventListener("touchstart", (e) => {
    touchY = e.touches[0]!.clientY;
    dragFrom = filterBar.hidden && !slate.isOn() && scroller.scrollTop <= 0 && e.touches.length === 1 ? touchY : null;
  }, { passive: true });
  scroller.addEventListener("touchmove", (e) => {
    const y = e.touches[0]!.clientY;
    if (dragFrom !== null && (!e.cancelable || e.touches.length > 1 || (y <= dragFrom && !dragBy))) dragFrom = null;
    if (dragFrom !== null) {
      e.preventDefault();
      dragFilter(y - dragFrom);
    } else pullFilter(y - touchY, false);
    touchY = y;
  }, { passive: false });
  scroller.addEventListener("touchend", releaseFilter, { passive: true });
  scroller.addEventListener("touchcancel", releaseFilter, { passive: true });
  // Before find.ts's own: a hidden field takes no focus.
  document.addEventListener(
    "keydown",
    (e) => {
      const ctrlF = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f";
      const altF = e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyF";
      if (!(ctrlF || altF) || e.shiftKey) return;
      slate.off();
      filterBar.hidden = false;
    },
    true,
  );
  let searchId = 0; // only the answer to what's typed now counts
  let searchTimer = 0;
  app.replaceChildren(
    h("header", { class: "top" }, statusBox, pageHead, h("div", { class: "right" }, topMenu.button), topMenu.list),
    filterBar,
    installHint,
    banner,
    versionUi.el,
    scroller,
    footer,
    keysHint,
  );

  const alertsOpen = new Map<string, HTMLElement>(); // the pop-ups on screen, by id (sent again at each sync)
  let historyStart = 1; // the first message the computer still holds
  const strips = new Map<number, ScheduleStrip>();
  const wholeTopics = new Set<number>();
  const askingTopics = new Set<number>();
  function askTopic(n: number | null): void {
    if (n === null || wholeTopics.has(n) || askingTopics.has(n) || !client.computer) return;
    askingTopics.add(n);
    const held = view.oldest(n);
    void client.send({ t: "history_request", topic: n, before: held === Infinity ? client.last + 1 : held, limit: 50 });
  }
  // The chat view (src/view.ts): the items are its only state, and it draws everything from them.
  const view = chatView({
    col,
    scroller,
    frame: (fn) => void client.handled().then(() => requestAnimationFrame(fn)),
    working,
    // A run that waits for a slot of the model or for the browser says so.
    workingWords: (waits, doing) => workingBox.words(waits, doing),
    messageBox: (n) => messageBoxOf(n).el,
    footer,
    welcome: h("p", { class: "welcome-note" }, "Hi! I'm ", h("b", {}, "sha"), ", a truly private personal assistant, running on your own computer. Ask me anything, or say ", h("b", {}, "help"), "."),
    node,
    runRow: (it, group) => (records && typeof it.task === "string" && it.task ? records.row(it.seq, it.task, undefined, group) : null),
    resolve: (_it, st, el) => applyState(el, st),
    strip(n, schedule, running) {
      let strip = strips.get(n);
      if (!strip) strips.set(n, (strip = scheduleStrip(client, n, () => view.invalidate())));
      strip.show(schedule, running);
      return strip.el;
    },
    page(title, elsewhere, mark) {
      // The page's title: the open topic's; none on the list.
      app.classList.toggle("in-topic", title !== null);
      pageHead.hidden = title === null;
      for (const x of [...pageHead.children]) if (x !== pageTitle && x !== mark) x.remove();
      if (mark && mark.parentElement !== pageHead) pageHead.append(mark);
      if (pageTitleText.textContent !== (title ?? "")) pageTitleText.textContent = title ?? "";
      pageTitle.setAttribute("aria-label", title === null ? "" : `${title}. Back to the topics${elsewhere ? ". A different topic needs a look" : ""}`);
      if (topicSeen.open !== (title !== null) || topicSeen.elsewhere !== elsewhere) {
        Object.assign(topicSeen, { open: title !== null, elsewhere });
        statusTip();
      }
    },
    mark(n, marked) {
      void client.send({ t: "topic_mark", topic: n, marked });
    },
    remove(n) {
      void ask(`Delete this topic? Its messages go from your computer and all your devices, and it stops anything it was checking on.`, "Delete topic").then((yes) => {
        if (yes) void client.send({ t: "topic_delete", topic: n });
      });
    },
    opened(n, started) {
      showSpend();
      if (n) openedSlate = true;
      if (n && started) {
        startedTopic = true;
        const to = messageBoxOf(n);
        if (document.activeElement === newTopicBox.input) focusOnDraw = to.input;
        to.set(newTopicBox.input.value, newTopicBox.photo());
        newTopicBox.set("", null);
      }
      queueMicrotask(showStop); // Stop shows only in the topic sha works in
      askTopic(n);
    },
    see(n, seq) {
      void client.send({ t: "seen", topic: n, seq });
    },
    reply: (n, text) => void say(text, undefined, n, true),
    resend: (it) => void say(String(it.text ?? ""), isImage(it.image as Photo | undefined) ? (it.image as Photo) : undefined, Number(it.topic) || 0),
    gone(n) {
      strips.delete(n);
      messageBoxes.delete(n);
      wholeTopics.delete(n);
      keepDraft(n, "");
    },
    news: tabDot,
    handled: () => client.handled(),
    // Each topic's run, as the computer says it: Stop follows it.
    drawn: () => {
      if (openedSlate) slate.off();
      openedSlate = false;
      if (startedTopic) holdOpened();
      startedTopic = false;
      find.refresh();
      showStop();
      focusOnDraw?.focus();
      focusOnDraw = null;
    },
  });

  const toBottom = view.toBottom;

  /** Live diagnostics only while the app is on screen: each reading is a saved step of the device's
   * encryption on the computer, so a hidden app asks for none. */
  function watchStats(): void {
    if (client?.computer) void client.send({ t: "stats_watch", on: document.visibilityState === "visible" });
  }
  let records: ReturnType<typeof runRecords> | null = null; // each run's full record; made with the client
  // The person's connected accounts, shown as labels in replies; asked once online.
  let accounts: string[] = [];
  let askedAccounts = false;
  function relabel(list: string[]): void {
    if (list.join() === accounts.join()) return;
    accounts = list;
    for (const el of view.elements()) tagAccounts(el, accounts);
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
      el.innerHTML = render(text);
      tagAccounts(el, accounts);
      fitTables(el);
      const img = it.image as { mime?: string; b64?: string } | undefined;
      if (isImage(img)) el.append(picture(img, "Image"));
      // When it came, at its foot: the open topic's line no longer says it.
      if (text.trim() || img) el.append(h("time", { class: "msg-time" }, stamp(it.ts)));
      // What a request did shows as its ✓ lines, where it happened, and its record's row after them.
      return text.trim() || img ? el : null;
    }
    if (it.t === "approval") return approvalCard(it);
    // A run's record: its row, which the view puts after each group of the run's action
    // lines; the item at the run's end brings its numbers.
    if (it.t === "steps") {
      if (!records || typeof it.task !== "string" || !it.task) return null;
      const sent = typeof it.steps === "number" ? { steps: it.steps, calls: typeof it.calls === "number" ? it.calls : 0 } : undefined;
      return records.row(it.seq, it.task, sent);
    }
    // One thing a request did, where it happened: the computer's line, not the model's.
    // A for_each's line is updated in place and holds its items' lines (`view.ts`).
    if (it.t === "act") return actNode(it);
    // The harness telling the person something about the topic: older messages left
    // sha's view. A divider where it happened, the computer's words.
    if (it.t === "note" && typeof it.text === "string") return h("div", { class: "note", role: "note" }, it.text);
    return null; // not shown
  }

  let messagesOnApproval = false;
  let askedSwitches = false;
  function askSwitches(): void {
    if (askedSwitches || !link.computer) return;
    askedSwitches = true;
    void client.send({ t: "security_request" });
  }
  function showMessagesOnApproval(on: boolean): void {
    messagesOnApproval = on;
    document.body.classList.toggle("messages-on-approval", on);
    if (on) for (const box of [...view.elements()].flatMap((el) => [...el.querySelectorAll<HTMLInputElement>(".card.messages .always input:enabled")])) box.checked = false;
  }

  function approvalCard(it: Item): HTMLElement {
    const id = String(it.id);
    const buttons = (it.buttons as string[]) ?? ["Approve", "Decline"];
    const dl = cardFields((it.fields as CardField[]) ?? []);
    const stateEl = h("div", { class: "state" });
    const actions = h("div", { class: "actions" });
    // The computer sends each card's icon; a card from an older computer has none.
    const icon = typeof it.icon === "string" && it.icon.length <= 8 ? it.icon : "✋";
    // No frame: a line above and a line below. Its question as a small heading, "Why sha asks" beside it.
    const head = h("div", { class: "card-head" }, h("h3", {}, `${icon} ${String(it.title)}`));
    const card = h("article", { class: `card card-${String(it.kind ?? "action")}` }, head);
    // Why this card is shown, as the computer's code decided it: the button's tip (dom.ts tip),
    // shown on hover and kept open by a click or tap (phones have no hover); a second tap, a tap elsewhere or Escape
    // closes it.
    const why = typeof it.why === "string" ? it.why.trim() : "";
    if (why) head.append(infoPopup(why, "Why sha asks"));
    card.append(actions, stateEl);
    const decline = h("button", { type: "button" }, buttons[buttons.length - 1] ?? "Decline");
    const waits = (on: boolean, text: string) => {
      for (const b of actions.querySelectorAll("button")) b.disabled = on;
      stateEl.textContent = text;
    };
    const reply = async (answer: object) => {
      waits(true, "Sending…");
      const why = await client.request({ t: "approval_reply", id, ...answer });
      const answered = [...view.items.values()].some((x) => x.t === "approval_state" && String(x.id) === id);
      if (!answered) waits(false, why || REFUSED);
    };
    decline.onclick = () => void reply({ decision: "decline" });
    // A hand-over: one item; the page is in the Browser panel. Its first button opens the panel and
    // sends nothing, Done there approves it, its last declines.
    if (it.kind === "handover") {
      actions.append(browserLink(buttons[0] ?? "Open browser"), decline);
      return card;
    }
    const img = it.image as { mime?: string; b64?: string } | undefined;
    if (isImage(img) && it.kind !== "action" && it.kind !== "browser") actions.before(picture(img, "Photo"));
    // "Always allow for this topic": on every action card; ticked, the same action isn't asked
    // again in this topic, its wakeups included, until it's done.
    const always = it.always === true ? (h("input", { type: "checkbox" }) as HTMLInputElement) : null;
    // `always_for`: what it covers, named on it (an open card's site: every address on it).
    const covers = typeof it.always_for === "string" && it.always_for ? ` for ${it.always_for}` : "";
    actions.before(dl);
    // A card has two answers, approve or decline.
    const choices = Array.isArray(it.choices) ? (it.choices as unknown[]).filter((c): c is string => typeof c === "string") : [];
    if (choices.length) {
      actions.append(
        ...choices.map((choice, i) => {
          const b = h("button", { type: "button" }, buttons[i] ?? choice);
          b.onclick = () => void reply({ decision: choice });
          return b;
        }),
      );
      return card;
    }
    const approve = h("button", { class: "primary", type: "button" }, buttons[0] ?? "Approve");
    const messages = !!always && (it.kind === "browser" || it.kind === "email") && ((it.fields as CardField[]) ?? []).some((f) => (f.label === "To" || f.label === "Cc") && String(f.value ?? "").trim());
    if (messages) {
      card.classList.add("messages");
      askSwitches();
    }
    // One row on a desktop, Always allow at its end; on a phone, Always allow first, then Approve (style.css).
    actions.append(approve, decline, ...(it.kind === "browser" ? [browserLink("Open browser")] : []), ...(always ? [h("label", { class: "always" }, always, h("span", {}, `Always allow for this topic${covers}`))] : []), ...(messages ? [h("p", { class: "messages-after" }, "After this, sha messages them without asking. Security has the switch.")] : []));
    approve.onclick = () => void reply({ decision: "approve", ...(always?.checked && !(messages && messagesOnApproval) ? { always: true } : {}) });
    return card;
  }

  function browserLink(text: string): HTMLElement {
    const go = h("button", { class: "link", type: "button" }, text);
    go.onclick = showBrowser;
    return go;
  }

  /** A card's answer, on the card (the view calls it once per card). */
  function applyState(card: HTMLElement, st: string): void {
    for (const b of card.querySelectorAll("button")) b.setAttribute("disabled", "");
    for (const i of card.querySelectorAll("input")) i.setAttribute("disabled", "");
    const label: Record<string, string> = { approved: "✓ Approved", declined: "Declined", cancelled: "Cancelled", expired: "Expired", stopped: "Stopped", blacklisted_page: "Page blacklisted", blacklisted_site: "Site blacklisted", ignored: "Nothing done" };
    const el = card.querySelector(".state");
    if (!el) return;
    el.textContent = label[st] ?? st;
    if (card.isConnected) settle(el);
  }

  function setStatus(connected: boolean, computer: boolean): void {
    Object.assign(link, { connected, computer });
    if (!computer) {
      loadLines = [];
      lastStats = null;
      lastThermal = null;
    }
    statusTip();
    banner.toggleAttribute("hidden", !connected || computer);
    banner.textContent = "Your sha computer is offline. What you write waits here and is sent when it's back.";
  }

  // The send button turns into Stop while sha works in the open topic (never in another one, nor in the bar for a
  // new topic), but only from 1.5 s after the last send, so a double tap
  // or a second tap on Send never cancels the message just sent.
  const STOP_GRACE = 1500;
  const COMPRESS_GRACE = 10_000;
  const COMPRESS_TITLE = "This topic is full";
  const COMPRESS_ASK = "sha will replace what it keeps in mind of this topic with a gist. Your text tells sha what to keep. Empty is fine: sha decides what is important.";
  let lastSend = 0;
  const showStop = () => shownMessageBox().showStop();

  async function say(text: string, image: Photo | undefined, topic: number, reply = false): Promise<void> {
    lastSend = Date.now();
    setTimeout(showStop, STOP_GRACE + 50);
    showPending(await client.say(text, image, topic, reply), text, client.computer, image, topic);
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
      // never guessed from what arrives.
      view.add([it]);
    },
    waiting(queued) {
      view.waitingMessages(queued);
    },
    alert(a) {
      // A pop-up, never a chat item: shown once while open, gone for this device when closed.
      const by = a.by || "A device";
      const lines =
        a.kind === "device_paired" ? ["A new device was paired. Not expected? Remove it in Devices."]
        : a.kind === "device_revoked" ? [`${by} removed ${a.name || "a device"}. Not expected? Check Devices.`]
        : a.kind === "security_changed" ? [`${by} changed Security:`, ...a.what.map(([name, value]) => `${SECURITY_NAMES[name] ?? name}: ${value}`), "Not expected? Remove it in Devices."]
        : null;
      if (!lines) return;
      const text = alertsOpen.get(a.id) ?? h("span", { class: "alert-lines" });
      text.replaceChildren(...lines.map((line) => h("span", {}, line)));
      if (alertsOpen.has(a.id)) return;
      alertsOpen.set(a.id, text);
      void ask(text, "Devices", false, "OK").then((go) => {
        alertsOpen.delete(a.id);
        void client.send({ t: "alert_seen", id: a.id });
        if (go) showDevices();
      });
    },
    version(state) {
      wrongVersion = state.kind === "wrong";
      const appBehind = state.kind === "wrong" && state.behind === "app";
      app.classList.toggle("wrong-version", wrongVersion); // only the header and the screen show (style.css)
      // This app behind the computer: nothing works, so no menu, pane or pop-up stays open.
      if (wrongVersion) browserUi?.shut(); // the computer serves no page now
      if (appBehind && !app.classList.contains("app-behind")) {
        topMenu.show(false);
        closePanes();
        view.open(null);
        for (const d of document.querySelectorAll<HTMLDialogElement>("dialog[open]")) {
          d.dispatchEvent(new Event("cancel", { cancelable: true }));
          d.close();
        }
      }
      app.classList.toggle("app-behind", appBehind); // the header shows only the wordmark (style.css)
      versionUi.show(state);
    },
    status(s) {
      setStatus(s.connected, s.computer);
      if (!s.computer) slate.off();
      browserUi?.online(s.computer);
      if (s.computer) {
        watchStats(); // a reconnected computer has forgotten who's watching
        askingTopics.clear();
        askTopic(view.opened());
      }
      askedSwitches &&= s.computer;
      if ([...view.elements()].some((el) => el.matches(".card.messages") || el.querySelector(".card.messages"))) askSwitches();
      if (s.computer && !askedAccounts) {
        askedAccounts = true;
        void client.send({ t: "connections_request" });
      }
      for (const [, el] of view.pendingEntries()) {
        const note = el.querySelector(".note");
        if (note) note.textContent = s.computer ? "Sending…" : "Waiting for your computer";
      }
    },
    history(older, topic, more) {
      view.add(older); // the view keeps what's on screen in place as older messages go in above
      if (topic === undefined) {
        loadingOlder = false;
        return;
      }
      askingTopics.delete(topic);
      if (more) askTopic(topic);
      else wholeTopics.add(topic);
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
    prompt(agents) {
      promptUi?.prompt(agents);
    },
    knowledge(entries) {
      memoryUi?.show(entries);
    },
    search(id, found) {
      if (id !== searchId || !filterBox.value.trim()) return; // an answer to what was typed before
      view.filter(new Map(found.map((x) => [x.topic, x.count])), filterBox.value);
    },
    security(items, switches, blacklist, lan) {
      showMessagesOnApproval(switches.message_on_approval === true);
      securityUi?.show(items, switches, blacklist, lan);
    },
    topics(list, at) {
      view.topics(list, at);
    },
    devices(list) {
      settingsUi?.showDevices(list);
    },
    connections(accounts) {
      relabel(accounts.map((a) => a.email));
      settingsUi?.showConnections(accounts);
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
    fullResult(part) {
      records?.fullResult(part);
    },
    browserState(s) {
      browserUi?.state(s);
    },
    browserFrame(f) {
      browserUi?.frame(f);
    },
    stats(s) {
      loadLines = [...statsChips(s).map((c) => c.full), ...(s.model ? modelLines(s.model, s.gpu?.mem) : []), ...(s.remote ?? []).map((r) => `${r.provider} ${r.model}: ${r.agents.join(", ")}`)];
      lastStats = s;
      spend = s.spend;
      showSpend();
      statusTip();
    },
    thermal(t) {
      lastThermal = t;
      statusTip();
    },
    context(c) {
      view.context(c);
      showStop();
    },
    contexts(list) {
      view.contexts(list);
      showStop();
    },
    uncompressed(n, text, why) {
      messageBoxOf(n).uncompressed(text);
      if (why) void tell(why);
    },
    usage(topic, u) {
      view.usage(topic, u);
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
      if (MODEL_ERRORS.includes(code)) settingsUi?.modelNote(modelError(code));
      if (code === "bad_address") securityUi?.blacklistNote("That isn't a web address.");
      if (code === "blacklist_full") securityUi?.blacklistNote("The blacklist is full.");
      if (code in LAN_ERRORS) securityUi?.lanNote(LAN_ERRORS[code]);
      if (code === "bad_site") securityUi?.browserNote("That isn't a web site's name. Type it like waitrose.com.");
      if (code === "other_tab") screen(mark(), h("h1", {}, "sha is open somewhere else"), h("p", {}, "This device connected again from another tab or window."));
      if (code === "pin") screen(mark(), h("h1", {}, "Gateway key changed"), h("p", { class: "error" }, "The gateway's key no longer matches the one from pairing, so sha won't connect. Pair this device again."));
    },
    removed() {
      void forgetThisDevice(client, store);
    },
    revoked() {
      client.stop();
      const remove = h("button", { class: "primary", type: "button" }, "Remove from this device");
      remove.onclick = () => void forgetThisDevice(client, store);
      const again = h("button", { type: "button" }, "Try again");
      again.onclick = () => location.reload();
      screen(mark(), h("h1", {}, "This device may have been removed."), h("p", {}, "The gateway says the computer no longer lists it. Its keys stay here until removed."), remove, again);
    },
  });
  handOff = () => client.halt();
  records = runRecords(client, () => closePanes());
  // In wrong-version mode nothing is pushed: ask again, for how the update stands, and to see it end (a sync).
  window.setInterval(() => {
    if (wrongVersion && client.computer) void client.send({ t: "sync_request", after: client.last });
  }, 30_000);

  // cached messages first
  // The device keeps the last 5 days; older messages come from the computer on scroll.
  const cached = await store.items();
  await pruneCache(store, settings);
  await store.dropTopicless();
  // The computer's list of topics as the last sync had it: what shows until the next one.
  const snap = await store.get<Snapshot>("topics");
  if (snap && Array.isArray(snap.list)) view.topics(snap.list, typeof snap.at === "number" ? snap.at : 0);
  view.add(cached.filter((it) => store.holds(it.seq)));
  // a pending approval's card stays usable only if no state was recorded for it
  await store.unqueueEchoed(cached);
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
    if (view.opened() !== null && scroller.scrollTop < 40 && !loadingOlder && first > historyStart && first !== Infinity && client.computer) {
      loadingOlder = true;
      void client.send({ t: "history_request", before: first, limit: 50 });
    }
  });

  type MessageBox = ReturnType<typeof messageBox>;
  function messageBox(n: number) {
    const input = h("textarea", { rows: "1", placeholder: n ? "Reply" : NEW_TOPIC, "aria-label": n ? "Reply" : NEW_TOPIC_LABEL, enterkeyhint: "enter", maxlength: String(MAX_TEXT) }) as HTMLTextAreaElement;
    input.value = drafts[n] ?? "";
    const sendBtn = h("button", { class: "send", type: "submit", "aria-label": "Send", hidden: "" }, icon(ICONS.send));
    const photoBtn = h("button", { class: "attach", type: "button", "aria-label": "Add a photo" }, icon(ICONS.photo));
    const fileInput = h("input", { type: "file", accept: "image/*", hidden: "" }) as HTMLInputElement;
    const attachment = h("div", { class: "attachment", hidden: "" });
    const sendHint = h("span", { class: "send-hint", "aria-hidden": "true" });
    const inputMeasure = h("textarea", { class: "measure", rows: "1", tabindex: "-1", "aria-hidden": "true" }) as HTMLTextAreaElement;
    const form = h("form", {}, input, inputMeasure, sendHint, fileInput, photoBtn, sendBtn);
    let photo: Photo | null = null;
    const stopMode = (): boolean => !!n && !input.value.trim() && !photo && Date.now() - lastSend >= STOP_GRACE && !!view.runOf(n);
    // A full topic: Send is Compress, and the box's text says what to keep. One at a time: from the tap until its run shows.
    let compressAsked = 0;
    const compressMode = (): boolean => {
      if (view.runOf(n)) compressAsked = 0;
      return !!n && !view.runOf(n) && view.fullOf(n) && Date.now() - compressAsked >= COMPRESS_GRACE;
    };
    function showStop(): void {
      const stop = stopMode();
      const compress = !stop && compressMode();
      const does = stop ? "Stop" : compress ? "Compress" : "Send";
      sendBtn.classList.toggle("stop", stop);
      sendBtn.replaceChildren(icon(stop ? ICONS.stop : compress ? ICONS.compress : ICONS.send));
      sendBtn.setAttribute("aria-label", does);
      const has = !!input.value.trim() || !!photo;
      sendBtn.hidden = !stop && !compress && !has;
      const key = client.settings.enterSends ? "Enter" : `${/Mac/.test(navigator.userAgent) ? "Cmd" : "Ctrl"}+Enter`;
      sendHint.textContent = `${key} ${compress ? "compresses" : "sends"}`;
      sendHint.hidden = !desktop || has;
    }
    async function compress(): Promise<void> {
      if (!(await ask(COMPRESS_ASK, "Compress", false, "Cancel", COMPRESS_TITLE))) return;
      const text = input.value.trim();
      if (!client.computer || !(await client.send({ t: "topic_compress", topic: n, text }))) return void tell(NOT_SENT);
      compressAsked = Date.now();
      setTimeout(showStop, COMPRESS_GRACE + 50);
      set("", photo);
    }
    function uncompressed(text: string): void {
      compressAsked = 0;
      if (input.value.trim()) showStop();
      else set(text, photo);
    }
    const grow = () => {
      inputMeasure.style.width = `${input.offsetWidth}px`;
      inputMeasure.value = input.value;
      const full = inputMeasure.scrollHeight + input.offsetHeight - input.clientHeight;
      const max = window.innerHeight * 0.4;
      input.style.height = `${Math.min(full, max)}px`;
      input.style.overflowY = full > max ? "auto" : "hidden";
      showStop();
    };
    input.addEventListener("input", () => {
      grow();
      keepDraft(n, input.value);
    });
    new ResizeObserver(() => requestAnimationFrame(grow)).observe(input);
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
    function set(text: string, p: Photo | null): void {
      input.value = text;
      setPhoto(p);
      input.dispatchEvent(new Event("input"));
    }
    function attach(file: File): void {
      input.focus();
      void shrinkPhoto(file).then(setPhoto, () => void tell("That photo couldn't be used. Try another one, or a screenshot of it."));
    }
    photoBtn.onclick = () => fileInput.click();
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (file) attach(file);
    });
    input.addEventListener("keydown", (e) => {
      const sends = e.ctrlKey || e.metaKey || (client.settings.enterSends && !e.shiftKey);
      if (e.key === "Enter" && sends && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (compressMode()) return void compress();
      const text = input.value.trim();
      if (!text && !photo) {
        if (stopMode()) await client.send({ t: "stop", topic: n });
        return;
      }
      const image = photo ?? undefined;
      if (slate.isOn() && !n && client.computer) slate.sent();
      else slate.off();
      set("", null);
      await say(text, image, n);
    });
    return { el: h("div", { class: "composer-in" }, attachment, form), input, photo: () => photo, set, attach, showStop, uncompressed };
  }
  document.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files") && !document.querySelector("dialog[open]")) e.preventDefault();
  });
  document.addEventListener("drop", (e) => {
    const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (!file || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    shownMessageBox().attach(file);
  });
  const takesText = (el: Element | null) =>
    !!el && (el.matches("input, textarea, select, [contenteditable=''], [contenteditable='true']") || !!el.closest("dialog[open]"));
  document.addEventListener("keydown", (e) => {
    if (wrongVersion || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length !== 1 || takesText(document.activeElement) || document.querySelector("dialog[open]")) return;
    shownMessageBox().input.focus();
  });
  document.addEventListener("paste", (e) => {
    const { input, attach } = shownMessageBox();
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
      attach(file);
      return;
    }
    if (inBox) return;
    e.preventDefault();
    input.focus();
    const text = data.getData("text/plain");
    if (!text) return;
    const at = input.selectionStart ?? input.value.length;
    const to = input.selectionEnd ?? at;
    const room = Math.max(0, MAX_TEXT - (input.value.length - (to - at)));
    input.setRangeText(text.slice(0, room), at, to, "end");
    if (text.length > room) void tell("That was too long for one message. Only its start was pasted.");
    input.dispatchEvent(new Event("input"));
  });

  // Settings, Prompt, Security and Feedback share the side pane: each button toggles its own, and opening one closes the
  // other. The Browser panel is one of them too: one side thing at a time.
  let settingsUi: SettingsUi | null = null;
  let promptUi: PromptUi | null = null;
  let memoryUi: MemoryUi | null = null;
  let securityUi: SecurityUi | null = null;
  let reportUi: ReportUi | null = null;
  let browserUi: BrowserUi | null = null;
  const closePanes = () => {
    browserUi?.shut();
    records?.close();
    settingsUi?.close();
    promptUi?.close();
    memoryUi?.close();
    securityUi?.close();
    reportUi?.close();
  };
  const showSettings = () => {
    if (settingsUi) return settingsUi;
    closePanes();
    return (settingsUi = openSettings(store, client, () => (settingsUi = null)));
  };
  settingsBtn.onclick = () => (settingsUi ? settingsUi.close() : showSettings());
  function showDevices(): void {
    showSettings().toDevices();
  }
  const showPrompt = () => {
    if (promptUi) return;
    closePanes();
    promptUi = openPrompt(client, () => (promptUi = null));
  };
  promptBtn.onclick = () => (promptUi ? promptUi.close() : showPrompt());
  const showMemory = () => {
    if (memoryUi) return;
    closePanes();
    memoryUi = openMemory(client, () => (memoryUi = null));
  };
  memoryBtn.onclick = () => (memoryUi ? memoryUi.close() : showMemory());
  const showReport = () => {
    if (reportUi) return;
    closePanes();
    reportUi = openReport(client, () => (reportUi = null));
  };
  feedbackBtn.onclick = () => (reportUi ? reportUi.close() : showReport());
  browserBtn.onclick = () => (browserUi ? browserUi.shut() : showBrowser());
  function showBrowser(): void {
    if (browserUi) return;
    closePanes();
    browserUi = openBrowser(client, () => (browserUi = null), view.titleOf);
  }
  const showSecurity = () => {
    if (securityUi) return;
    closePanes();
    securityUi = openSecurity(client, () => (securityUi = null));
  };
  securityBtn.onclick = () => (securityUi ? securityUi.close() : showSecurity());

  const panes: Record<string, () => Element | null | undefined> = {
    browser: () => (showBrowser(), topSheet()),
    computer: () => pinTip(statusBox),
    feedback: () => (feedbackBtn.hidden ? topMenu.show(true, false) : showReport(), null),
    memory: () => (showMemory(), topSheet()),
    prompt: () => (showPrompt(), topSheet()),
    security: () => (showSecurity(), topSheet()),
    settings: () => (showSettings(), topSheet()),
  };
  const visit = (e: Event) => {
    const link = (e.target as Element).closest?.<HTMLElement>(".place[data-place]");
    const [pane, ...labels] = PLACES[link?.dataset.place ?? ""] ?? [];
    if (!pane) return;
    e.preventDefault();
    const scope = panes[pane]();
    if (scope && labels.length) pointAt(scope, labels);
  };
  col.addEventListener("click", visit);
  col.addEventListener("keydown", (e) => {
    if (e.key === "Enter") visit(e);
  });

  const closers: Closer[] = [
    [topMenu.isOpen, () => topMenu.show(false)],
    modalCloser,
    [() => !!records?.isOpen(), () => records?.close()],
    [view.expanded, view.collapse],
    [() => view.opened() !== null, () => view.open(null)],
    [slate.isOn, leaveSlate],
    [() => !filterBar.hidden, () => {
      clearFilter();
      filterBox.blur();
      filterBar.hidden = true;
    }],
    paneCloser,
  ];
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
    const closer = [tipCloser, ...closers].find(([isOpen]) => isOpen());
    if (!closer) return;
    e.preventDefault();
    closer[1]();
  });

  holdOpened = holdHistory(closers);
  // Looked at again: drawn again (a day may have turned, so "Today" and "Yesterday" move); where it was scrolled
  // stays (2026-11-29: switching desktops and back to the browser jumped the chat to its end).
  document.addEventListener("visibilitychange", () => {
    watchStats();
    if (document.visibilityState !== "visible") return;
    view.invalidate();
    view.look();
  });
  addEventListener("focus", () => view.look()); // back to this window: what's on screen is seen now
  const redrawAtMidnight = () => setTimeout(() => (view.invalidate(), redrawAtMidnight()), new Date().setHours(24, 0, 0, 0) - Date.now());
  redrawAtMidnight();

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
      g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--unread").trim() || "#E8A33D";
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
