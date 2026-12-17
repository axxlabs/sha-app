// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited

import { installedApp } from "./links";

const PHONE_SIDEWAYS = "(min-width: 641px) and (max-height: 500px) and (pointer: coarse)";

export function fullScreenSideways(): void {
  if (!installedApp() || !document.fullscreenEnabled) return;
  const sideways = () => matchMedia(PHONE_SIDEWAYS).matches;
  let wanted = sideways();
  const enter = () => {
    if (!wanted || document.fullscreenElement) return;
    document.documentElement.requestFullscreen({ navigationUI: "hide" }).then(() => (wanted = false), () => {});
  };
  screen.orientation.addEventListener("change", () => {
    wanted = sideways();
    if (wanted) enter();
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  });
  document.addEventListener("click", enter, true);
  document.addEventListener("keydown", enter, true);
}
