// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
import type { Store } from "./store";

const HAND_OFF_MS = 5000;

export interface Session {
  lock(store: Store): Promise<void>;
  handOff: () => Promise<void>;
}

export function session(otherTab: (useHere: () => void) => void): Session {
  let held: Promise<void> | null = null;
  const self: Session = { lock: (store) => (held ??= take().then(() => store.holdSession())), handOff: async () => {} };

  function take(): Promise<void> {
    return new Promise((taken) => {
      const handOffs = new BroadcastChannel("sha-session");
      let mine = false;
      const hold = (options: LockOptions): void => {
        void navigator.locks
          .request("sha-session", options, (lock) => {
            if (!lock) return wait();
            mine = true;
            taken();
            return new Promise<void>((release) => {
              handOffs.onmessage = () =>
                void self.handOff().finally(() => {
                  release();
                  location.reload();
                });
            });
          })
          .catch(() => mine && location.reload());
      };
      const wait = (): void => {
        const queued = new AbortController();
        otherTab(() => {
          handOffs.postMessage("hand-off");
          setTimeout(() => {
            if (mine) return;
            queued.abort();
            hold({ steal: true });
          }, HAND_OFF_MS);
        });
        hold({ signal: queued.signal });
      };
      hold({ ifAvailable: true });
    });
  }

  return self;
}
