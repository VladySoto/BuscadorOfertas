// Utilidades compartidas por las páginas de la extensión.

// Crea elementos sin usar innerHTML (los títulos vienen de Facebook).
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const money = (v) => (v ? "$" + Math.round(v).toLocaleString("en-US") : "?");
export const pct = (v) => `${v >= 0 ? "+" : ""}${Math.round(v * 100)}%`;

export function ago(ts) {
  if (!ts) return "nunca";
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return "hace un momento";
  if (m < 60) return `hace ${m} min`;
  const hrs = Math.round(m / 60);
  return hrs < 24 ? `hace ${hrs} h` : `hace ${Math.round(hrs / 24)} d`;
}

export function inMinutes(ts) {
  if (!ts) return "";
  const m = Math.round((ts - Date.now()) / 60000);
  return m <= 0 ? "en un momento" : `en ${m} min`;
}

export const send = (msg) => chrome.runtime.sendMessage(msg);
