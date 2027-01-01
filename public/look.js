try {
  if (JSON.parse(localStorage.getItem("sha-voice") ?? "{}").mode === true && /^\/(index\.html)?$/.test(location.pathname) && !location.hash.startsWith("#pair=")) location.replace("/voice.html");
} catch {}
try {
  const look = JSON.parse(localStorage.getItem("sha-look") ?? "{}");
  const root = document.documentElement;
  if (look.appearance === "light" || look.appearance === "dark") root.dataset.mode = look.appearance;
  if (look.band) root.dataset.band = look.band;
  if (look.size === "small" || look.size === "normal") root.dataset.size = look.size;
  for (const [name, value] of Object.entries(look.vars ?? {})) root.style.setProperty(name, value);
  const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
  const chosen = metas.find((meta) => meta.media === `(prefers-color-scheme: ${look.appearance})`);
  if (chosen) for (const meta of metas) meta.content = chosen.content;
} catch {}
