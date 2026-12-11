// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axxlabs Limited
// Settings (SPEC §7.4).
import { APPEARANCES, SIZES, applyTheme, stopFor } from "./themes";
import { STOPS, track } from "./hue";
import { APP_VERSION, type Client, HISTORY_CHOICES, type ModelListing, shortFingerprint } from "./client";
import { BUILD, ICONS, ask, h, icon, longPress, openSheet, reveal, tell } from "./dom";
import { b64urlDecode } from "./crypto";
import { type ConnectReply, SERVICES, connectView } from "./connect";
import { modelsView } from "./models";
import type { Store } from "./store";
export interface SettingsUi {
  showHistory(days: number | null): void;
  showDevices(list: { id: string; name: string; created: number; last_seen: number; this: boolean }[]): void;
  showConnections(emails: string[], services?: Record<string, string[]>): void;
  onConnect(r: ConnectReply): void;
  connectUnknown(): boolean;
  showModel(m: ModelListing): void;
  modelNote(text: string): void;
  modelUnknown(): boolean;
  toDevices(): void; // scroll to Your devices (the new-device pop-up's button)
  close(): void;
}

export function openSettings(store: Store, client: Client, onClose: () => void): SettingsUi {
  const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Close" }, icon(ICONS.close));
  const devices = h("div", {}, h("p", { class: "fine" }, client.computer ? "Loading…" : "Your computer is offline."));
  // Model (SPEC §3.2): one choice for the whole household, since there is one graphics card.
  const models = modelsView((m) => client.send(m), client.computer);
  // Your history (SPEC §3.8.10-15): kept on the computer for as long as the person chooses; this device keeps 5 days.
  const keep = h("select", { "aria-label": "Keep my history", disabled: "" }) as HTMLSelectElement;
  for (const [days, label] of HISTORY_CHOICES) keep.append(h("option", { value: days === null ? "forever" : String(days) }, label));
  const showKeep = (days: number | null | undefined) => {
    if (days === undefined) return;
    keep.value = days === null ? "forever" : String(days);
  };
  showKeep(client.settings.historyDays);
  const clearHistory = h("button", { class: "btn", type: "button", disabled: "" }, "Clear");
  const historyNote = h("p", { class: "fine" });
  const note = (text: string) => {
    historyNote.textContent = text;
    historyNote.hidden = !text;
  };
  note(client.computer ? "" : "Your computer is offline: these need it online.");
  const notify = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Notifications" });
  const notifyHint = h("small", { hidden: "" });
  // Open links (links.ts): only the installed app on a phone can choose.
  const linkModes = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Open links" });
  for (const [id, name] of [["app", "In the app"], ["browser", "In my browser"]] as const) {
    const b = h("button", { type: "button", role: "radio", "aria-checked": String(id === (client.settings.links ?? "app")) }, name);
    b.onclick = async () => {
      for (const o of linkModes.children) o.setAttribute("aria-checked", String(o === b));
      client.settings = { ...client.settings, links: id };
      await store.put("settings", client.settings);
    };
    linkModes.append(b);
  }
  const enterSends = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Enter" });
  for (const [on, name] of [[false, "New line"], [true, "Sends"]] as const) {
    const b = h("button", { type: "button", role: "radio", "aria-checked": String(on === !!client.settings.enterSends) }, name);
    b.onclick = async () => {
      for (const o of enterSends.children) o.setAttribute("aria-checked", String(o === b));
      client.settings = { ...client.settings, enterSends: on };
      await store.put("settings", client.settings);
    };
    enterSends.append(b);
  }
  const unpair = h("button", { class: "btn", type: "button" }, "Unpair");
  // Settings → Connections (SPEC §7.4): one row per connected account, each with its own Disconnect, then Add.
  const connections = h("div", {}, h("p", { class: "fine" }, "Checking…"));
  const connect = connectView((m) => client.send(m), client.identity.name);
  const modes = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Appearance" });
  for (const m of APPEARANCES) {
    const b = h("button", { type: "button", role: "radio", "aria-checked": String(m.id === (client.settings.appearance ?? "auto")) }, m.name);
    b.onclick = async () => {
      for (const o of modes.children) o.setAttribute("aria-checked", String(o === b));
      applyTheme(client.settings.theme, m.id, client.settings.size);
      client.settings = { ...client.settings, appearance: m.id };
      await store.put("settings", client.settings);
      paintSlider();
    };
    modes.append(b);
  }
  // Text size (SPEC §7.4): about 1 pt a step.
  const sizes = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Text size" });
  for (const z of SIZES) {
    const b = h("button", { type: "button", role: "radio", "aria-checked": String(z.id === (client.settings.size ?? "large")) }, z.name);
    b.onclick = async () => {
      for (const o of sizes.children) o.setAttribute("aria-checked", String(o === b));
      applyTheme(client.settings.theme, client.settings.appearance, z.id);
      client.settings = { ...client.settings, size: z.id };
      await store.put("settings", client.settings);
    };
    sizes.append(b);
  }
  // Colour (SPEC §7.4): one slider; grey, then pastels, then the hues saturated (hue.ts). Its track shows each stop.
  const slider = h("input", { type: "range", class: "hue", min: "0", max: String(STOPS - 1), step: "1", "aria-label": "Colour" }) as HTMLInputElement;
  slider.value = String(stopFor(client.settings.theme));
  const paintSlider = () => {
    const set = document.documentElement.dataset.mode;
    const mode = set === "dark" || (set !== "light" && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
    slider.dataset.mode = mode;
    slider.style.setProperty("--track", track(mode)); // the stops as they show in this appearance; CSSOM, which the CSP allows
  };
  paintSlider();
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", paintSlider); // Auto: the system turned
  slider.oninput = () => applyTheme(slider.value, client.settings.appearance, client.settings.size);
  slider.onchange = async () => {
    client.settings = { ...client.settings, theme: slider.value };
    await store.put("settings", client.settings);
  };
  const devicesSection = h("section", {}, h("h4", {}, "Your devices"), devices, h("div", { class: "row" }, h("span", {}, "Unpair this device", h("small", {}, "Deletes its keys and cached messages.")), unpair));
  const content = h(
      "div",
      { class: "sheet-in" },
      h("header", {}, h("h2", {}, "Settings"), close),
      h("section", {}, h("h4", {}, "Appearance"), modes),
      h("section", {}, h("h4", {}, "Text size"), sizes),
      h("section", {}, h("h4", {}, "Colour"), slider),
      h(
        "section",
        {},
        h("h4", {}, "This device"),
        h("div", { class: "row col-row" }, h("span", {}, "Enter key", h("small", {}, "With Sends, Shift+Enter is a new line. Ctrl/Cmd+Enter always sends.")), enterSends),
        h("div", { class: "row" }, h("span", {}, "Notifications", h("small", {}, "They only say “New message from sha”."), notifyHint), notify),
        h("div", { class: "row col-row" }, h("span", {}, "Open links", h("small", {}, "In the installed app on a phone: over the app, or in your phone's browser.")), linkModes),
      ),
      h(
        "section",
        {},
        h("h4", {}, "Your history"),
        h("div", { class: "row" }, h("span", {}, "Keep my history", h("small", {}, "On your computer. This device keeps the last 5 days; scroll up for older messages.")), keep),
        historyNote,
      ),
      h(
        "section",
        {},
        h("h4", {}, "Connections"),
        connections,
        connect.el,
      ),
      h(
        "section",
        {},
        h("h4", {}, "Model"),
        h("p", { class: "fine" }, "For everyone in your household. The first reply after a change takes a little longer while it loads."),
        models.el,
      ),
      h(
        "section",
        {},
        h("h4", {}, "Clear"),
        h("div", { class: "row" }, h("span", {}, "Chat history", h("small", {}, "Deletes every topic and its messages from your computer and all your devices, and stops everything sha was checking on for you. Sign-ins stay.")), clearHistory),
      ),
      devicesSection,
      h(
        "section",
        {},
        h("h4", {}, "Your computer"),
        h(
          "div",
          { class: "row" },
          h("span", {}, client.identity.home, h("small", {}, client.identity.fp ? "Fingerprint: compare with `sha status` on your computer." : "Pair again to see its fingerprint.")),
          h("code", { class: "fp" }, client.identity.fp ? shortFingerprint(client.identity.fp) : "—"),
        ),
      ),
      h("p", { class: "fine" }, `sha ${APP_VERSION} (${BUILD}) · end-to-end encrypted (SHA-PQ v1) · `, h("a", { href: "https://github.com/axxlabs/sha-app", target: "_blank", rel: "noopener noreferrer" }, "source (AGPL-3.0)")),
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
    const days = keep.value === "forever" ? null : Number(keep.value);
    const shorter = days !== null && (client.settings.historyDays == null || days < client.settings.historyDays);
    const label = keep.selectedOptions[0]?.textContent ?? "";
    if (shorter && !(await ask(`Keep ${label.toLowerCase()} of history? Anything older is deleted from your computer now.`, `Keep ${label.toLowerCase()}`))) {
      showKeep(client.settings.historyDays);
      return;
    }
    keep.disabled = true;
    if (!(await client.send({ t: "history_settings_set", days }))) {
      note("Your computer is offline: try again when it's back.");
      showKeep(client.settings.historyDays);
      keep.disabled = false;
    }
  };
  clearHistory.onclick = async () => {
    if (!(await ask("Delete every topic and its messages from your computer and all your devices, and stop everything sha was checking on? Sign-ins stay.", "Clear chat history"))) return;
    clearHistory.disabled = true;
    if (await client.send({ t: "history_clear" })) clearHistory.textContent = "Cleared";
    else {
      note("Your computer is offline: try again when it's back.");
      clearHistory.disabled = false;
    }
  };
  const notifyNote = (text: string) => {
    notifyHint.textContent = text;
    notifyHint.hidden = !text;
  };
  const showNotify = () => {
    for (const o of notify.children) o.setAttribute("aria-checked", String((o === notify.lastChild) === !!client.settings.notifications));
  };
  const setNotifications = async (on: boolean, push: unknown) => {
    client.settings = { ...client.settings, notifications: on };
    await store.put("settings", client.settings);
    await client.send({ t: "hello", name: client.identity.deviceName, version: `${APP_VERSION} (${BUILD})`, push });
    showNotify();
  };
  const turnOn = async () => {
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !client.vapid) return notifyNote("Not available here");
    if ((await Notification.requestPermission()) !== "granted") return notifyNote("Blocked in browser settings");
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlDecode(client.vapid) as BufferSource });
    await setNotifications(true, sub.toJSON());
  };
  const turnOff = async () => {
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
    await setNotifications(false, null);
  };
  for (const [on, name] of [[false, "Off"], [true, "On"]] as const) {
    const b = h("button", { type: "button", role: "radio" }, name);
    b.onclick = async () => {
      notifyNote("");
      if (on !== !!client.settings.notifications) await (on ? turnOn() : turnOff());
    };
    notify.append(b);
  }
  showNotify();
  unpair.onclick = async () => {
    if (!(await ask("Unpair this device? It won't be able to reach sha any more, and its keys and cached messages will be deleted. Pair it again with a new QR code.", "Unpair"))) return;
    await client.send({ t: "revoke_device", device: client.dev });
    client.stop();
    await store.wipe();
    location.reload();
  };

  return {
    toDevices: () => devicesSection.scrollIntoView({ block: "start" }),
    close: shut,
    showModel(m) {
      models.show(m);
    },
    modelNote(text) {
      models.note(text);
    },
    modelUnknown() {
      return models.unknown();
    },
    showHistory(days) {
      showKeep(days);
      keep.disabled = false;
      clearHistory.disabled = false;
      note("");
    },
    onConnect(r) {
      connect.onReply(r);
    },
    connectUnknown() {
      return connect.onUnknown();
    },
    showConnections(emails, services) {
      const rows = emails.map((email) => {
        const btn = h("button", { class: "btn", type: "button" }, "Disconnect");
        btn.onclick = async () => {
          if (!(await ask(`Disconnect ${email}? sha won't be able to use its email or calendar until it's connected again.`, "Disconnect"))) return;
          btn.setAttribute("disabled", "");
          if (!(await client.send({ t: "email_disconnect", email }))) {
            btn.removeAttribute("disabled");
            void tell("Your computer is offline: try again when it's back.");
          }
        };
        // What this account was given (SPEC §3.4.46-48): the person chose, or unticked some on Google's page.
        const names = Object.fromEntries(SERVICES);
        const given = services?.[email];
        const what = given ? (given.length ? given.map((x) => names[x] ?? x).join(" · ") : "Nothing") : "Gmail · Calendar · Drive";
        // A long address is cut short; a long press slides the rest into view (dom.ts reveal).
        const address = h("span", { class: "address" }, h("span", {}, email));
        longPress(address, () => reveal(address));
        return h("div", { class: "row account" }, h("span", {}, address, h("small", {}, what)), btn);
      });
      connections.replaceChildren(...rows);
      connect.connected(emails.length > 0);
    },
    showDevices(list) {
      devices.replaceChildren(
        ...list.map((d) => {
          const seen = d.last_seen ? new Date(d.last_seen * 1000).toLocaleString() : "never";
          const row = h("div", { class: "row" }, h("span", {}, d.name + (d.this ? " (this device)" : ""), h("small", {}, `last seen ${seen}`)));
          const b = h("button", { class: "btn", type: "button" }, "Revoke");
          // This device too: the same as Unpair (its keys and cached messages are deleted here).
          b.onclick = d.this
            ? () => unpair.click()
            : async () => {
                if (await ask(`Revoke “${d.name}”? It won't be able to reach sha any more.`, "Revoke")) await client.send({ t: "revoke_device", device: d.id });
              };
          row.append(b);
          return row;
        }),
      );
    },
  };
}
