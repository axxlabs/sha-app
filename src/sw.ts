// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
//
// Service worker (SPEC §6.6, §7.4): lets the app open offline, and shows notifications. A notification's text
// is fixed ("New message from sha") unless the push carries a preview that decrypts and verifies under this
// device's push key, so a forged push can't put words on the screen. It never shows anything else.

/// <reference lib="webworker" />
import type { Identity } from "./client";
import { b64d, pushOpen, type SealedPush } from "./crypto";
import { Store } from "./store";

declare const self: ServiceWorkerGlobalScope;
const CACHE = "sha-shell-v2";
const FIXED = "New message from sha";
const SLOW_NETWORK_MS = 3000;
const HASHED = "/assets/";
const keptPages = new Set<string>();

self.addEventListener("install", (e) => {
  void self.skipWaiting();
  e.waitUntil(
    fetch("/")
      .then((res) => keepPage("/", res))
      .catch(() => undefined),
  );
});
self.addEventListener("activate", (e) => e.waitUntil(Promise.all([self.clients.claim(), dropOlderCaches()])));

async function dropOlderCaches(): Promise<void> {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
}

async function keepPage(request: RequestInfo, res: Response): Promise<void> {
  if (!res.ok) return;
  const cache = await caches.open(CACHE);
  const named = new Set((await res.clone().text()).match(/\/assets\/[\w.-]+/g) ?? []);
  const missing: string[] = [];
  for (const path of named) if (!(await cache.match(path))) missing.push(path);
  await cache.addAll(missing);
  await cache.put(request, res);
  if (!missing.length) return;
  for (const key of await cache.keys()) {
    const path = new URL(key.url).pathname;
    if (path.startsWith(HASHED) && !named.has(path)) await cache.delete(key);
  }
}

async function hashedFile(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(request);
  if (kept) return kept;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

async function freshFile(e: FetchEvent): Promise<Response> {
  const page = e.request.mode === "navigate";
  const cache = await caches.open(CACHE);
  const kept = (await cache.match(e.request)) ?? (page ? await cache.match("/") : undefined);
  const network = fetch(e.request).then((res) => {
    const keeping = page ? keepPage(e.request, res.clone()) : res.ok ? cache.put(e.request, res.clone()) : undefined;
    e.waitUntil(Promise.resolve(keeping).catch(() => undefined));
    return res;
  });
  e.waitUntil(network.catch(() => undefined));
  if (!kept) return network;
  if (keptPages.has(e.clientId)) return kept;
  const answer = network.catch(() => kept);
  if (e.request.cache !== "default") return answer;
  const slow = new Promise<Response>((resolve) => {
    const timer = setTimeout(() => {
      if (page) keptPages.add(e.resultingClientId);
      resolve(kept);
    }, SLOW_NETWORK_MS);
    void answer.then(() => clearTimeout(timer));
  });
  return Promise.race([answer, slow]);
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(url.pathname.startsWith(HASHED) ? hashedFile(e.request) : freshFile(e));
});

async function previewFrom(data: unknown): Promise<string | null> {
  try {
    const store = await Store.open();
    const identity = await store.get<Identity>("identity");
    if (!identity) return null;
    const payload = pushOpen(b64d(identity.pushKey, 32), data as SealedPush) as { preview?: unknown; seq?: unknown };
    // A preview is shown once: a push whose item isn't newer than the last one shown is a replay (the gateway or the
    // push service sending an old one again), so it gets the fixed text
    const seq = typeof payload.seq === "number" ? payload.seq : -1;
    const last = (await store.get<number>("pushSeq")) ?? -1;
    if (seq <= last) return null;
    await store.put("pushSeq", seq);
    return typeof payload.preview === "string" && payload.preview.trim() ? payload.preview.slice(0, 120) : null;
  } catch {
    return null;
  }
}

self.addEventListener("push", (e) => {
  e.waitUntil(
    (async () => {
      let data: unknown = null;
      try {
        data = e.data?.json();
      } catch {
        data = null;
      }
      const preview = data ? await previewFrom(data) : null;
      await self.registration.showNotification("sha", { body: preview ?? FIXED, icon: "/sha-192.png", tag: "sha", renotify: true } as NotificationOptions);
    })(),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = all.find((c) => new URL(c.url).origin === self.location.origin);
      if (open) await (open as WindowClient).focus();
      else await self.clients.openWindow("/");
    })(),
  );
});
