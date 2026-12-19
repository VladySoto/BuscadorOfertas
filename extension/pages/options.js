import { withDefaults } from "../src/engine.js";
import { normalizeGroup } from "../src/groups.js";
import { h, send } from "./ui.js";

const $ = (id) => document.getElementById(id);
const list = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
let cfg;

// Los precios de cada búsqueda se escriben en Bs y se guardan en USD.
const toBs = (usd) => (usd == null ? "" : Math.round(usd * cfg.bobPerUsd));

function searchRow(s = { kind: "otro" }) {
  const kind = h("select", { "data-k": "kind" },
    h("option", { value: "otro" }, "Otro producto"), h("option", { value: "auto" }, "Auto"));
  kind.value = s.kind || "auto";
  const row = h("div", { class: "s" },
    h("input", { type: "text", placeholder: "Nombre (opcional)", value: s.name || "", "data-k": "name" }),
    h("input", { type: "text", placeholder: "Qué buscar, p. ej. iphone 13", value: s.query || "", "data-k": "query" }),
    kind,
    h("input", { type: "number", min: "0", placeholder: "Bs mín.", value: toBs(s.minPriceUsd), "data-k": "min" }),
    h("input", { type: "number", min: "0", placeholder: "Bs máx.", value: toBs(s.maxPriceUsd), "data-k": "max" }),
    h("button", { type: "button", title: "Quitar", onclick: () => row.remove() }, "✕"));
  return row;
}

function searchHeader() {
  return h("div", { class: "s head" },
    h("span", {}, "Nombre"), h("span", {}, "Qué buscar"), h("span", {}, "Tipo"),
    h("span", {}, "Precio mín. (Bs)"), h("span", {}, "Precio máx. (Bs)"), h("span", {}));
}

function groupRow(g) {
  const row = h("div", { class: "g", "data-slug": g.slug, "data-name": g.name || g.slug },
    h("label", { class: "check", style: "margin:0" },
      h("input", { type: "checkbox", checked: g.enabled !== false, "data-k": "enabled" }),
      h("span", {}, g.name || g.slug)),
    h("span", { class: "muted" }, g.slug),
    h("button", { type: "button", title: "Quitar", onclick: () => row.remove() }, "✕"));
  return row;
}

function currentSlugs() {
  return new Set([...document.querySelectorAll("#groups .g")].map((r) => r.dataset.slug));
}

function addGroup(g) {
  if (!g.slug || currentSlugs().has(g.slug)) return false;
  $("groups").append(groupRow(g));
  return true;
}

async function load() {
  cfg = withDefaults((await chrome.storage.local.get("config")).config);
  $("citySlugs").value = cfg.citySlugs.join(", ");
  $("radiusKm").value = cfg.radiusKm;
  $("accept").value = cfg.accept.join(", ");
  $("searches").replaceChildren(searchHeader(), ...cfg.searches.map(searchRow));
  $("searchesPerCycle").value = cfg.searchesPerCycle;
  $("groups").replaceChildren(...cfg.groups.map(groupRow));
  $("groupsPerCycle").value = cfg.groupsPerCycle;
  $("groupScrolls").value = cfg.groupScrolls;
  $("skipWantedAds").checked = cfg.skipWantedAds;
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
  const bob = num("bobPerUsd", 6.96);
  const used = new Set();
  const searches = [...document.querySelectorAll("#searches .s:not(.head)")].map((row) => {
    const get = (k) => row.querySelector(`[data-k=${k}]`).value.trim();
    const query = get("query");
    const kind = get("kind");
    if (!query && kind !== "auto") return null; // un producto necesita texto a buscar
    let name = get("name") || query || "vehículos (categoría)";
    while (used.has(name)) name += " ·";
    used.add(name);
    const s = { name, kind };
    if (query) s.query = query; else s.category = "vehicles";
    if (get("min")) s.minPriceUsd = Number(get("min")) / bob;
    if (get("max")) s.maxPriceUsd = Number(get("max")) / bob;
    return s;
  }).filter(Boolean);
  const lo = Math.max(5, num("cycleMin", 20)), hi = Math.max(lo, num("cycleMax", 40));
  return {
    ...cfg,
    citySlugs: list($("citySlugs").value).length ? list($("citySlugs").value) : ["lapaz"],
    radiusKm: num("radiusKm", 40),
    accept: list($("accept").value),
    searches: searches.length ? searches : cfg.searches,
    searchesPerCycle: Math.max(1, num("searchesPerCycle", 3)),
    groups: [...document.querySelectorAll("#groups .g")].map((r) => ({
      slug: r.dataset.slug, name: r.dataset.name, enabled: r.querySelector("[data-k=enabled]").checked,
    })),
    groupsPerCycle: Math.max(0, num("groupsPerCycle", 3)),
    groupScrolls: Math.min(15, Math.max(1, num("groupScrolls", 4))),
    skipWantedAds: $("skipWantedAds").checked,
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
$("addSearch").addEventListener("click", () => {
  const row = searchRow();
  $("searches").append(row);
  row.querySelector("[data-k=query]").focus();
});

$("addGroup").addEventListener("click", () => {
  const slug = normalizeGroup($("groupUrl").value);
  if (!slug) return ($("groupsMsg").textContent = "Ese enlace no parece de un grupo de Facebook.");
  $("groupsMsg").textContent = addGroup({ slug, name: slug, enabled: true }) ? "Agregado. No olvides Guardar." : "Ya estaba en la lista.";
  $("groupUrl").value = "";
});

$("fetchGroups").addEventListener("click", async () => {
  $("fetchGroups").disabled = true;
  $("groupsMsg").textContent = "Leyendo tus grupos en Facebook (tarda unos segundos)…";
  const res = await send({ type: "listGroups" });
  $("fetchGroups").disabled = false;
  if (!res.ok) return ($("groupsMsg").textContent = "❌ " + res.error);
  const have = currentSlugs();
  const list = res.groups.filter((g) => !have.has(g.slug));
  $("groupsMsg").textContent = res.groups.length
    ? `Encontré ${res.groups.length} grupos. Agrega los de compra-venta:`
    : "No encontré grupos. Pega el enlace del grupo arriba.";
  $("myGroups").replaceChildren(...list.map((g) => {
    const b = h("button", { type: "button", onclick: () => { addGroup({ ...g, enabled: true }); b.remove(); } },
      `+ ${g.name}`);
    return b;
  }));
});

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
