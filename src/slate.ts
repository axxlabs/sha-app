// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited

const GESTURE_MS = 1000;

export function blankSlate(input: HTMLTextAreaElement, listShown: () => boolean): { isOn: () => boolean; off: () => void } {
  let gestureAt = -Infinity;
  let on = false;
  const set = (value: boolean) => {
    on = value;
    document.body.classList.toggle("slate", value);
  };
  const markGesture = (e: Event) => {
    if (e.isTrusted) gestureAt = e.timeStamp;
  };
  document.addEventListener("pointerdown", markGesture, true);
  document.addEventListener("keydown", markGesture, true);
  input.addEventListener("focus", (e) => {
    if (listShown() && e.timeStamp - gestureAt < GESTURE_MS) set(true);
  });
  input.addEventListener("blur", () => {
    if (on && !input.value.trim()) set(false);
  });
  return { isOn: () => on, off: () => set(false) };
}
