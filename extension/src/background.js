// Service worker: programa las búsquedas, abre Marketplace, guarda, valora y avisa.

import {
  applyVote, buildUrl, chooseGroups, chooseSearches, emptyState, ingest, ingestPosts, pendingAlerts,
  prune, recordGroupRun, recordSearchRun, rescore, retrain, withDefaults,
} from "./engine.js";
import { extractGroupPosts, extractMyGroups, groupFeedUrl } from "./groups.js";
import { Telegram } from "./telegram.js";

const CYCLE_ALARM = "cycle";
const TELEGRAM_ALARM = "telegram";

// ---------- almacenamiento (un solo escritor, en serie) ----------
let chain = Promise.resolve();
function withState(fn) {
  const run = chain.then(async () => {
    const { state = emptyState(), config } = await chrome.storage.local.get(["state", "config"]);
    const cfg = withDefaults(config);
    const result = await fn(state, cfg);
    await chrome.storage.local.set({ state });
    return result;
  });
  chain = run.catch(() => {});
  return run;
}

async function getConfig() {
  return withDefaults((await chrome.storage.local.get("config")).config);
}

async function setStatus(patch) {
  const { status = {} } = await chrome.storage.local.get("status");
  await chrome.storage.local.set({ status: { ...status, ...patch } });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = ([a, b]) => a + Math.random() * (b - a);

function telegramFor(cfg) {
  return cfg.telegramToken && cfg.telegramChatId ? new Telegram(cfg.telegramToken, cfg.telegramChatId) : null;
}

// ---------- programación ----------
async function scheduleNext(minutes) {
  const cfg = await getConfig();
  const delay = minutes ?? rand(cfg.cycleMinutes);
  await chrome.alarms.create(CYCLE_ALARM, { delayInMinutes: Math.max(0.5, delay) });
  await setStatus({ nextRun: Date.now() + delay * 60e3 });
}

async function ensureAlarms() {
  if (!(await chrome.alarms.get(CYCLE_ALARM))) await scheduleNext(0.5);
  if (!(await chrome.alarms.get(TELEGRAM_ALARM))) {
    await chrome.alarms.create(TELEGRAM_ALARM, { periodInMinutes: 1 });
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  const { config } = await chrome.storage.local.get("config");
  if (!config) await chrome.storage.local.set({ config: withDefaults({}) });
  await ensureAlarms();
  if (details.reason === "install") chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(ensureAlarms);

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === CYCLE_ALARM) await runCycle();
  if (alarm.name === TELEGRAM_ALARM) await pollTelegram();
});

// ---------- lectura de Marketplace ----------
// Esta función se ejecuta DENTRO de la página de Facebook.
async function extractCards(scrolls) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (location.pathname.includes("/login") || document.querySelector("input[name='pass']")) {
    return { loggedOut: true, cards: [] };
  }
  const sel = "a[href*='/marketplace/item/']";
  for (let i = 0; i < 40 && !document.querySelector(sel); i++) await wait(500);
  const cards = new Map();
  const collect = () => {
    for (const a of document.querySelectorAll(sel)) {
      const href = (a.getAttribute("href") || "").split("?")[0];
      const img = a.querySelector("img");
      cards.set(href, { href, text: a.innerText || "", img: img ? img.src : null });
    }
  };
  for (let i = 0; i < scrolls; i++) {
    collect();
    window.scrollBy(0, 2500 + Math.random() * 1500);
    await wait(1500 + Math.random() * 2000);
  }
  collect();
  return { loggedOut: false, cards: [...cards.values()] };
}

async function waitForLoad(tabId, timeoutMs = 45000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete") return;
    await sleep(500);
  }
}

class Browser {
  constructor(cfg) {
    this.cfg = cfg;
    this.windowId = null;
    this.tabId = null;
  }

  // Abre una página y ejecuta `func` dentro de ella.
  async run(url, func, args) {
    if (this.tabId == null) {
      const win = await chrome.windows.create({
        url, focused: false, state: this.cfg.visibleWindow ? "normal" : "minimized",
        ...(this.cfg.visibleWindow ? { width: 1100, height: 800 } : {}),
      });
      this.windowId = win.id;
      this.tabId = win.tabs[0].id;
    } else {
      await chrome.tabs.update(this.tabId, { url });
    }
    await sleep(1000);
    await waitForLoad(this.tabId);
    await sleep(2000);
    const [res] = await chrome.scripting.executeScript({ target: { tabId: this.tabId }, func, args });
    return res?.result || {};
  }

  async open(url) {
    const r = await this.run(url, extractCards, [this.cfg.scrolls]);
    return { loggedOut: !!r.loggedOut, cards: r.cards || [] };
  }

  async openGroup(slug) {
    const r = await this.run(groupFeedUrl(slug), extractGroupPosts, [this.cfg.groupScrolls]);
    return { loggedOut: !!r.loggedOut, posts: r.posts || [], groupName: r.groupName || "" };
  }

  async close() {
    if (this.windowId != null) {
      try { await chrome.windows.remove(this.windowId); } catch (_) { /* ya cerrada */ }
    }
  }
}

// ---------- ciclo principal ----------
let running = false;

async function runCycle({ manual = false } = {}) {
  const cfg = await getConfig();
  if (running) return { skipped: "ya está buscando" };
  if (cfg.paused && !manual) {
    await scheduleNext();
    return { skipped: "pausado" };
  }
  running = true;
  await setStatus({ running: true, lastStart: Date.now(), lastError: null });
  const browser = new Browser(cfg);
  let summary = { searches: 0, groups: 0, found: 0, changed: 0, sent: 0 };
  const loggedOutError = async () => {
    await setStatus({ loggedIn: false });
    return new Error("No has iniciado sesión en Facebook. Abre facebook.com e inicia sesión.");
  };
  try {
    const { state = emptyState() } = await chrome.storage.local.get("state");
    const searches = chooseSearches(cfg, state.searchStats || {});
    const perSearch = [];
    for (const search of searches) {
      for (const city of cfg.citySlugs) {
        await setStatus({ current: `${search.name} (${city})` });
        const { loggedOut, cards } = await browser.open(buildUrl(search, city, cfg));
        if (loggedOut) throw await loggedOutError();
        await setStatus({ loggedIn: true });
        const res = await withState((st, c) => ingest(st, search, cards, c));
        perSearch.push([search.name, res]);
        summary.found += res.seen;
        summary.changed += res.changed.length;
        await sleep(rand(cfg.delaySeconds) * 1000);
      }
      summary.searches++;
    }

    // Grupos de compra-venta: una visita por grupo sirve para todas las búsquedas.
    const perGroup = [];
    for (const group of chooseGroups(cfg, state.groupStats || {})) {
      await setStatus({ current: `grupo ${group.name || group.slug}` });
      const { loggedOut, posts, groupName } = await browser.openGroup(group.slug);
      if (loggedOut) throw await loggedOutError();
      if (groupName && (!group.name || group.name === group.slug)) {
        group.name = groupName; // se agregó por enlace: guardar su nombre real
        const { config } = await chrome.storage.local.get("config");
        const g = (config?.groups || []).find((x) => x.slug === group.slug);
        if (g) { g.name = groupName; await chrome.storage.local.set({ config }); }
      }
      await setStatus({ loggedIn: true });
      const res = await withState((st, c) => ingestPosts(st, group, posts, c));
      perGroup.push([group, res]);
      summary.groups++;
      summary.found += res.seen;
      summary.changed += res.changed.length;
      await sleep(rand(cfg.delaySeconds) * 1000);
    }

    const alerts = await withState((st, c) => {
      rescore(st, c);
      for (const [name, res] of perSearch) recordSearchRun(st, name, res.seen, res.changed, c);
      for (const [group, res] of perGroup) recordGroupRun(st, group, res, c);
      prune(st, c);
      return pendingAlerts(st, c);
    });
    summary.sent = await notify(alerts, cfg);
    await setStatus({ lastRun: Date.now(), lastSummary: summary });
  } catch (e) {
    await setStatus({ lastError: String(e.message || e) });
    if (/sesión/.test(String(e.message))) await notifyText(cfg, `⚠️ ${e.message}`);
  } finally {
    await browser.close();
    running = false;
    await setStatus({ running: false, current: null });
    await scheduleNext();
    await updateBadge();
  }
  return summary;
}

// ---------- avisos ----------
async function notify(alerts, cfg) {
  const tg = telegramFor(cfg);
  const sentIds = [];
  for (const r of alerts) {
    let ok = false;
    if (tg) {
      try { await tg.sendListing(r, cfg.bobPerUsd); ok = true; } catch (e) { console.warn("Telegram:", e); }
    }
    if (cfg.desktopNotifications) {
      const d = r.discount != null ? `${Math.round(r.discount * 100)}% bajo el precio justo` : "";
      chrome.notifications.create(`deal:${r.id}`, {
        type: "basic", iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: `${r.title} — ${r.priceRaw}`,
        message: [d, r.location, r.source === "grupo" ? `Grupo: ${r.group}` : null].filter(Boolean).join(" · "),
        contextMessage: `Puntaje ${Math.round((r.score || 0) * 100)}/100`,
        buttons: [{ title: "👍 Me interesa" }, { title: "👎 No me interesa" }],
        requireInteraction: false,
      });
      ok = true;
    }
    if (ok || (!tg && !cfg.desktopNotifications)) sentIds.push(r.id);
  }
  if (sentIds.length) {
    await withState((st) => { for (const id of sentIds) if (st.listings[id]) st.listings[id].notified = true; });
  }
  return sentIds.length;
}

async function notifyText(cfg, text) {
  const tg = telegramFor(cfg);
  if (tg) { try { await tg.sendText(text); } catch (_) { /* nada */ } }
  if (cfg.desktopNotifications) {
    chrome.notifications.create({
      type: "basic", iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: "Buscador de Ofertas", message: text,
    });
  }
}

chrome.notifications.onButtonClicked.addListener(async (notifId, idx) => {
  if (!notifId.startsWith("deal:")) return;
  await vote(notifId.slice(5), idx === 0 ? 1 : -1);
  chrome.notifications.clear(notifId);
});

chrome.notifications.onClicked.addListener(async (notifId) => {
  if (notifId.startsWith("deal:")) {
    chrome.tabs.create({ url: `https://www.facebook.com/marketplace/item/${notifId.slice(5)}/` });
  } else {
    chrome.tabs.create({ url: chrome.runtime.getURL("pages/dashboard.html") });
  }
  chrome.notifications.clear(notifId);
});

async function vote(id, v) {
  const ok = await withState((st, cfg) => applyVote(st, id, v, cfg));
  await updateBadge();
  return ok;
}

async function pollTelegram() {
  const cfg = await getConfig();
  const tg = telegramFor(cfg);
  if (!tg) return;
  try {
    const { tgOffset = 0 } = await chrome.storage.local.get("tgOffset");
    const { offset, votes } = await tg.pollVotes(tgOffset);
    await chrome.storage.local.set({ tgOffset: offset });
    for (const [id, v] of votes) await vote(id, v);
  } catch (e) {
    console.warn("Telegram:", e);
  }
}

async function updateBadge() {
  const { state = emptyState(), config } = await chrome.storage.local.get(["state", "config"]);
  const cfg = withDefaults(config);
  const n = Object.values(state.listings).filter(
    (r) => r.notified && r.vote == null && !r.seenByUser && (r.score || 0) >= cfg.minScore,
  ).length;
  await chrome.action.setBadgeBackgroundColor({ color: "#127a3e" });
  await chrome.action.setBadgeText({ text: n ? String(n) : "" });
}

// ---------- mensajes desde el panel / popup / opciones ----------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case "runNow":
        runCycle({ manual: true });
        return { started: true };
      case "vote":
        return { ok: await vote(msg.id, msg.vote) };
      case "markSeen":
        await withState((st) => { for (const id of msg.ids) if (st.listings[id]) st.listings[id].seenByUser = true; });
        await updateBadge();
        return { ok: true };
      case "configChanged":
        await withState((st, cfg) => retrain(st, cfg));
        await chrome.alarms.clear(CYCLE_ALARM);
        await scheduleNext(1);
        return { ok: true };
      case "testTelegram": {
        const tg = telegramFor(await getConfig());
        if (!tg) return { ok: false, error: "Falta el token o el chat id." };
        try { await tg.sendText("✅ Buscador de Ofertas conectado."); return { ok: true }; }
        catch (e) { return { ok: false, error: String(e.message || e) }; }
      }
      case "listGroups": {
        const browser = new Browser({ ...(await getConfig()), visibleWindow: false });
        try {
          const r = await browser.run("https://www.facebook.com/groups/joins/?nav_source=tab", extractMyGroups, [6]);
          if (r.loggedOut) return { ok: false, error: "Inicia sesión en Facebook primero." };
          return { ok: true, groups: r.groups || [] };
        } catch (e) {
          return { ok: false, error: String(e.message || e) };
        } finally {
          await browser.close();
        }
      }
      case "resetData":
        await withState((st) => { Object.assign(st, emptyState()); });
        await updateBadge();
        return { ok: true };
      default:
        return { error: "mensaje desconocido" };
    }
  })().then(sendResponse);
  return true; // respuesta asíncrona
});

// Si el service worker se reinició a mitad de un ciclo, el ciclo ya no corre.
setStatus({ running: false, current: null });
ensureAlarms();
