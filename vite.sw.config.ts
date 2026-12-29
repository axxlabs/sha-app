// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (C) 2026 Axxlabs Limited
// The service worker is built on its own, as one classic script at /sw.js (all imports inlined).
import { defineConfig } from "vite";
import { build } from "./vite.config.ts";

export default defineConfig({
  define: { __BUILD__: JSON.stringify(build()) },
  build: {
    target: "es2022",
    emptyOutDir: false,
    sourcemap: false,
    lib: { entry: "src/sw.ts", formats: ["iife"], name: "shaSw", fileName: () => "sw.js" },
  },
});
