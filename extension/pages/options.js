import { withDefaults } from "../src/engine.js";
import { h, send } from "./ui.js";

const $ = (id) => document.getElementById(id);
const list = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
let cfg;

function searchRow(s = {}) {
  const row = h("div", { class: "s" },
    h("input", { type: "text", placeholder: "Nombre", value: s.name || "", "data-k": "name" }),
    h("input", { type: "text", placeholder: "Texto a buscar (vacío = categoría)", value: s.query || "", "data-k": "query" }),
    h("input", { type: "number", placeholder: "Precio máx. USD", value: s.maxPriceUsd ?? "", "data-k": "maxPriceUsd" }),
    h("button", { type: "button", title: "Quitar", onclick: () => row.remove() }, "✕"));
  return row;
}

async function load() {
  cfg = withDefaults((await chrome.storage.local.get("config")).config);
  $("citySlugs").value = cfg.citySlugs.join(", ");
  $("radiusKm").value = cfg.radiusKm;
  $("accept").value = cfg.accept.join(", ");
  $("searches").replaceChildren(...cfg.searches.map(searchRow));
  $("searchesPerCycle").value = cfg.searchesPerCycle;
  $("cycleMin").value = cfg.cycleMinutes[0];
  $("cycleMax").value = cfg.cycleMinutes[1];
  $("visibleWindow").checked = cfg.visibleWindow;
  $("paused").checked = cfg.paused;
  $("bobPerUsd").value = cfg.bobPerUsd;
  $("minSamples").value = cfg.minSamples;
  $("minPriceUsd").value = cfg.minPriceUsd;
  $("maxPriceUsd").value = cfg.maxPriceUsd;
  $("minScore").value = Math.round(cfg.minScore * 100);
  $("minDiscount").value = Math.round(cfg.minDiscount * 100);
  $("desktopNotifications").checked = cfg.desktopNotifications;
  $("telegramToken").value = cfg.telegramToken;
  $("telegramChatId").value = cfg.telegramChatId;
}

function read() {
  const num = (id, def) => (Number.isFinite(parseFloat($(id).value)) ? parseFloat($(id).value) : def);
  const searches = [...document.querySelectorAll("#searches .s")].map((row) => {
    const get = (k) => row.querySelector(`[data-k=${k}]`).value.trim();
    const query = get("query");
    const s = { name: get("name") || query || "vehículos (categoría)" };
    if (query) s.query = query; else s.category = "vehicles";
    if (get("maxPriceUsd")) s.maxPriceUsd = Number(get("maxPriceUsd"));
    return s;
  });
  const lo = Math.max(5, num("cycleMin", 20)), hi = Math.max(lo, num("cycleMax", 40));
  return {
    ...cfg,
    citySlugs: list($("citySlugs").value).length ? list($("citySlugs").value) : ["lapaz"],
    radiusKm: num("radiusKm", 40),
    accept: list($("accept").value),
    searches: searches.length ? searches : cfg.searches,
    searchesPerCycle: Math.max(1, num("searchesPerCycle", 3)),
    cycleMinutes: [lo, hi],
    visibleWindow: $("visibleWindow").checked,
    paused: $("paused").checked,
    bobPerUsd: num("bobPerUsd", 6.96),
    minSamples: Math.max(2, num("minSamples", 5)),
    minPriceUsd: num("minPriceUsd", 0),
    maxPriceUsd: num("maxPriceUsd", 150000),
    minScore: num("minScore", 45) / 100,
    minDiscount: num("minDiscount", 12) / 100,
    desktopNotifications: $("desktopNotifications").checked,
    telegramToken: $("telegramToken").value.trim(),
    telegramChatId: $("telegramChatId").value.trim(),
  };
}

async function save() {
  cfg = read();
  await chrome.storage.local.set({ config: cfg });
  await send({ type: "configChanged" });
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  await save();
  $("saved").textContent = "✅ Guardado";
  setTimeout(() => ($("saved").textContent = ""), 2500);
});
$("addSearch").addEventListener("click", () => $("searches").append(searchRow()));

$("detectChat").addEventListener("click", async () => {
  const token = $("telegramToken").value.trim();
  if (!token) return ($("tgMsg").textContent = "Primero pega el token.");
  $("tgMsg").textContent = "Buscando…";
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
    const data = await resp.json();
    if (!data.ok) throw new Error(data.description);
    const msg = [...data.result].reverse().find((u) => u.message?.chat?.id);
    if (!msg) return ($("tgMsg").textContent = "Escríbele un mensaje a tu bot y vuelve a intentar.");
    $("telegramChatId").value = msg.message.chat.id;
    $("tgMsg").textContent = `Chat encontrado: ${msg.message.chat.first_name || msg.message.chat.title || ""}`;
  } catch (e) {
    $("tgMsg").textContent = "Error: " + e.message;
  }
});

$("testTelegram").addEventListener("click", async () => {
  await save();
  const res = await send({ type: "testTelegram" });
  $("tgMsg").textContent = res.ok ? "✅ Mensaje enviado" : "❌ " + res.error;
});

$("reset").addEventListener("click", async () => {
  if (!confirm("¿Borrar todos los anuncios, votos y lo aprendido?")) return;
  await send({ type: "resetData" });
  alert("Datos borrados.");
});

load();
