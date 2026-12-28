// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import { APPEARANCES, SIZES, applyTheme, stopFor } from "./themes";
import { STOPS, track } from "./hue";
import { APP_VERSION, type Client, HISTORY_CHOICES, type ModelListing, type Settings, cacheDays, shortFingerprint } from "./client";
import { BUILD, ICONS, OFF_ON, action, ask, h, icon, line, longPress, openSheet, reveal, row, say, tell, words } from "./dom";
import { b64urlDecode } from "./crypto";
import { type ConnectReply, SERVICES, connectView } from "./connect";
import { OFFLINE, OFFLINE_LATER, modelsView } from "./models";
import { formatDate } from "./markdown";
import { platform, installedApp } from "./links";
import type { Store } from "./store";

export interface SettingsUi {
  showHistory(days: number | null): void;
  showDevices(list: { id: string; name: string; created: number; last_seen: number; this: boolean }[]): void;
  showConnections(accounts: { email: string; services: string[] }[]): void;
  onConnect(r: ConnectReply): void;
  showModel(m: ModelListing): void;
  modelNote(text: string): void;
  toDevices(): void;
  close(): void;
}

const small = (text: string) => h("small", {}, text);
const section = (title: string, ...children: Node[]) => h("section", {}, h("h4", {}, title), ...children);
const foot = (...children: (Node | string)[]) => h("p", { class: "fine foot" }, ...children);

function seenWords(epoch: number): string {
  if (!epoch) return "Not seen yet";
  const d = new Date(epoch * 1000);
  const clock = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `Seen ${new Date().toDateString() === d.toDateString() ? "today" : formatDate(d)}, ${clock}`;
}

const UNPAIR_UNCONFIRMED = "The computer didn't confirm. It may keep this device on its list until `sha revoke` or another device removes it.";

async function unsubscribePush(): Promise<void> {
  const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
}

export async function forgetThisDevice(client: Client, store: Store): Promise<void> {
  client.stop();
  await unsubscribePush().catch(() => undefined);
  try {
    await store.wipe();
  } catch {
    return tell("The keys could not be deleted. Try again.");
  }
  location.reload();
}

export function openSettings(store: Store, client: Client, onClose: () => void): SettingsUi {
  const save = async (change: Partial<Settings>) => {
    client.settings = { ...client.settings, ...change };
    await store.put("settings", client.settings);
  };
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));

  const theme = words("Theme", APPEARANCES, client.settings.appearance ?? "auto", async (id) => {
    applyTheme(client.settings.theme, id, client.settings.size);
    await save({ appearance: id });
    paintSlider();
  });
  const sizes = words("Text size", SIZES, client.settings.size ?? "large", async (id) => {
    applyTheme(client.settings.theme, client.settings.appearance, id);
    await save({ size: id });
  });
  const slider = h("input", { type: "range", class: "hue", min: "0", max: String(STOPS - 1), step: "1", "aria-label": "Colour" }) as HTMLInputElement;
  slider.value = String(stopFor(client.settings.theme));
  const paintSlider = () => {
    const set = document.documentElement.dataset.mode;
    const mode = set === "dark" || (set !== "light" && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
    slider.dataset.mode = mode;
    slider.style.setProperty("--track", track(mode));
  };
  paintSlider();
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", paintSlider);
  slider.oninput = () => applyTheme(slider.value, client.settings.appearance, client.settings.size);
  slider.onchange = () => save({ theme: slider.value });

  const onOff = (on: unknown) => (on ? "on" : "off");
  const notify = words("Notifications", OFF_ON, onOff(client.settings.notifications), async (id) => {
    say(notifyNote, "");
    await (id === "on" ? turnOn() : turnOff());
    notify.set(onOff(client.settings.notifications));
  });
  const notifyNote = line("bad");
  const enterSends = words("Send with Enter", OFF_ON, onOff(client.settings.enterSends), (id) => save({ enterSends: id === "on" }));
  const linksApply = installedApp() && platform(navigator.userAgent, navigator.maxTouchPoints) !== "other";
  const links = words(
    "Links",
    [
      { id: "app" as const, name: "In the app" },
      { id: "browser" as const, name: "In the browser" },
    ],
    client.settings.links ?? "app",
    (id) => save({ links: id }),
  );

  const keep = h("select", { "aria-label": "Keep history", disabled: "" }) as HTMLSelectElement;
  for (const [days, label] of HISTORY_CHOICES) keep.append(h("option", { value: days === null ? "forever" : String(days) }, label));
  const keepNote = line("bad");
  const keptFoot = foot();
  const showKeep = (days: number | null | undefined) => {
    if (days === undefined) return;
    keep.value = days === null ? "forever" : String(days);
    const kept = cacheDays({ ...client.settings, historyDays: days });
    keptFoot.textContent = `Kept on the computer. This device keeps the last ${kept === 1 ? "day" : `${kept} days`}; older messages load on scrolling up.`;
  };
  showKeep(client.settings.historyDays);
  const clearHistory = action("Clear chat history…", true);
  const clearNote = line("bad");

  const connections = h("div", { class: "group" });
  const connect = connectView((m) => client.send(m));
  const models = modelsView((m) => client.send(m));
  const devices = h("div", { class: "group" });

  const waiting = section("On the computer", h("p", { class: "fine" }, client.computer ? "Loading…" : `${OFFLINE} History, accounts, model and devices need it.`));
  const history = section("History", row("Keep history", keep, keepNote), row(clearHistory, null, clearNote), keptFoot);
  const accounts = section("Accounts", connections, connect.el);
  const model = h("section", {}, models.el);
  const devicesSection = section("Devices", devices);
  for (const s of [history, accounts, model, devicesSection]) s.hidden = true;
  const arrived = (s: HTMLElement) => {
    s.hidden = false;
    waiting.hidden = true;
  };
  const fp = client.identity.fp;

  const content = h(
    "div",
    { class: "sheet-in" },
    h("header", {}, h("h2", {}, "Settings"), close),
    section("Appearance", row("Theme", theme), row("Text size", sizes), row("Colour", slider), foot("Text size changes the chat only.")),
    section(
      "This device",
      row("Notifications", notify, small("Show only “New message from sha”."), notifyNote),
      row("Send with Enter", enterSends, small("Shift+Enter starts a new line.")),
      ...(linksApply ? [row("Links", links)] : []),
    ),
    waiting,
    history,
    accounts,
    model,
    devicesSection,
    section(
      "Computer",
      row("Name", h("span", { class: "value" }, client.identity.home)),
      ...(fp ? [row("Fingerprint", h("code", { class: "fp" }, shortFingerprint(fp)))] : []),
      foot(...(fp ? ["The fingerprint matches ", h("code", {}, "sha status"), " on the computer."] : ["Pair again to see the fingerprint."])),
    ),
    h("p", { class: "fine" }, `sha ${APP_VERSION} (${BUILD}) · end-to-end encrypted (SHA-PQ v1) · `, h("a", { href: "https://github.com/axxlabs/sha-app", target: "_blank", rel: "noopener noreferrer" }, "source")),
  );
  const { shut } = openSheet("Settings", content, () => {
    connect.close();
    onClose();
  });
  close.onclick = shut;
  void client.send({ t: "history_settings_request" });
  void client.send({ t: "devices_request" });
  void client.send({ t: "connections_request" });
  void client.send({ t: "model_request" });

  keep.onchange = async () => {
    say(keepNote, "");
    const days = keep.value === "forever" ? null : Number(keep.value);
    const shorter = days !== null && (client.settings.historyDays == null || days < client.settings.historyDays);
    const label = (keep.selectedOptions[0]?.textContent ?? "").toLowerCase();
    if (shorter && !(await ask(`Keep ${label} of history? Older messages are deleted from the computer now.`, `Keep ${label}`))) {
      showKeep(client.settings.historyDays);
      return;
    }
    keep.disabled = true;
    if (!(await client.send({ t: "history_settings_set", days }))) {
      say(keepNote, OFFLINE);
      showKeep(client.settings.historyDays);
      keep.disabled = false;
    }
  };
  clearHistory.onclick = async () => {
    say(clearNote, "");
    if (!(await ask("Delete every topic and its messages, from the computer and from the devices listed here? Scheduled checks stop. Sign-ins stay.", "Clear chat history"))) return;
    clearHistory.disabled = true;
    if (await client.send({ t: "history_clear" })) clearHistory.textContent = "Chat history cleared";
    else {
      say(clearNote, OFFLINE);
      clearHistory.disabled = false;
    }
  };

  const setNotifications = async (on: boolean, push: unknown) => {
    await save({ notifications: on });
    await client.send({ t: "hello", name: client.identity.deviceName, version: `${APP_VERSION} (${BUILD})`, push });
  };
  const turnOn = async () => {
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !client.vapid) return say(notifyNote, "Not available in this browser.");
    if ((await Notification.requestPermission()) !== "granted") return say(notifyNote, "Blocked in the browser's settings.");
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlDecode(client.vapid) as BufferSource });
    await setNotifications(true, sub.toJSON());
  };
  const turnOff = async () => {
    await unsubscribePush();
    await setNotifications(false, null);
  };

  const unpair = async () => {
    if (!(await ask("Unpair this device? Its keys and cached messages are deleted. Pairing again needs a new QR code.", "Unpair"))) return;
    if (!(await client.revokeThisDevice()) && !(await ask(UNPAIR_UNCONFIRMED, "Unpair anyway"))) return;
    await forgetThisDevice(client, store);
  };
  let scrollToDevices = false;

  return {
    toDevices() {
      scrollToDevices = devicesSection.hidden === true;
      if (!scrollToDevices) devicesSection.scrollIntoView({ block: "start" });
    },
    close: shut,
    showModel(m) {
      arrived(model);
      models.show(m);
    },
    modelNote(text) {
      models.note(text);
    },
    showHistory(days) {
      arrived(history);
      showKeep(days);
      keep.disabled = false;
      say(keepNote, "");
    },
    onConnect(r) {
      connect.onReply(r);
    },
    showConnections(list) {
      arrived(accounts);
      const names = Object.fromEntries(SERVICES);
      const rows = list.map(({ email, services }) => {
        const btn = action("Disconnect", true);
        btn.onclick = async () => {
          if (!(await ask(`Disconnect ${email}? sha loses its mail and calendar until it is connected again.`, "Disconnect"))) return;
          btn.disabled = true;
          if (!(await client.send({ t: "email_disconnect", email }))) {
            btn.disabled = false;
            void tell(OFFLINE_LATER);
          }
        };
        const what = services.length ? services.map((x) => names[x] ?? x).join(" · ") : "Nothing";
        const address = h("span", { class: "address" }, h("span", {}, email));
        longPress(address, () => reveal(address));
        const r = row(address, btn, small(what));
        r.classList.add("account");
        return r;
      });
      connections.replaceChildren(...rows);
      connect.connected(list.length > 0);
    },
    showDevices(list) {
      arrived(devicesSection);
      devices.replaceChildren(
        ...list.map((d) => {
          const b = action(d.this ? "Unpair" : "Remove", true);
          b.onclick = d.this
            ? unpair
            : async () => {
                if (await ask(`Remove “${d.name}”? It can no longer reach sha.`, "Remove")) await client.send({ t: "revoke_device", device: d.id });
              };
          return row(d.name, b, small(d.this ? "This device" : seenWords(d.last_seen)));
        }),
      );
      if (scrollToDevices) this.toDevices();
    },
  };
}
