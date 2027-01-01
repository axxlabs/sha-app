// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import { Ratchet, type RatchetState } from "../crypto";
import { type Identity, Link } from "../link";
import { session } from "../session";
import { Store } from "../store";

const root = document.getElementById("voice") as HTMLElement;
const line = root.querySelector(".state") as HTMLElement;

function show(state: string, text: string): void {
  root.dataset.state = state;
  line.textContent = text;
}

const STATUS: Record<string, string> = {
  pin: "The gateway's key changed. Open sha to see why.",
  other_tab: "sha is open in another tab.",
};

async function main(): Promise<void> {
  const store = await Store.open(() => location.reload());
  const tabs = session((useHere) => {
    show("elsewhere", "sha is open in another tab. Tap to use it here.");
    root.onclick = () => {
      root.onclick = null;
      useHere();
    };
  });
  const identity = await store.get<Identity>("identity");
  if (!identity || !(await store.get<RatchetState>("ratchet"))) return show("unpaired", "This browser isn't paired.");
  window.addEventListener("pageshow", (e) => e.persisted && location.reload());
  await tabs.lock(store);
  const state = await store.get<RatchetState>("ratchet");
  if (!state) return location.reload();
  const link = new Link(store, identity, Ratchet.fromJSON(state), {
    status: (s) => show(s.computer ? "ready" : "connecting", s.computer ? "Connected." : s.connected ? "Computer offline." : "Connecting…"),
    computer: async () => {},
    message: async () => {},
    closed: () => {},
    removed: () => show("removed", "This device was removed."),
    error: (code) => show("error", STATUS[code]),
  });
  tabs.handOff = () => link.halt();
  root.querySelector<HTMLAnchorElement>(".close")!.onclick = (e) => {
    e.preventDefault();
    void link.halt().then(() => location.assign("/"));
  };
  link.start();
}

void main();
