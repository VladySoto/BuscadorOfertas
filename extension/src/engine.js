// Lógica del buscador sin dependencias de Chrome (se puede probar con Node).
//
// `state` = { listings: {id: listing}, searchStats: {name: stats}, learner: {...} }

import { locationAccepted, parseCard } from "./parser.js";
import { discount, PriceModel } from "./pricing.js";
import { combinedScore, Learner } from "./learner.js";
import { SimilarityModel } from "./similar.js";

export const DEFAULT_CONFIG = {
  // Segmento de ciudad en la URL de Marketplace (facebook.com/marketplace/<ciudad>/).
  citySlugs: ["lapaz"],
  radiusKm: 40,
  accept: ["la paz", "el alto"],
  bobPerUsd: 6.96,
  // Límites de precio por defecto para búsquedas de autos (cada búsqueda puede tener los suyos).
  minPriceUsd: 1500,
  maxPriceUsd: 150000,
  // kind: "auto" (precio justo por marca/modelo/año) u "otro" (por anuncios parecidos).
  searches: [
    { name: "vehículos (categoría)", kind: "auto", category: "vehicles" },
    { name: "toyota", kind: "auto", query: "toyota" },
    { name: "suzuki", kind: "auto", query: "suzuki" },
    { name: "nissan", kind: "auto", query: "nissan" },
    { name: "vagoneta", kind: "auto", query: "vagoneta" },
    { name: "camioneta", kind: "auto", query: "camioneta" },
    { name: "4x4", kind: "auto", query: "4x4" },
  ],
  searchesPerCycle: 3,
  cycleMinutes: [20, 40],
  scrolls: 5,
  delaySeconds: [5, 12],
  visibleWindow: false,
  minSamples: 5,
  lookbackDays: 120,
  suspiciousDiscount: 0.6,
  minVotes: 8,
  maxWeight: 0.7,
  minScore: 0.45,
  minDiscount: 0.12,
  maxAlertsPerCycle: 10,
  desktopNotifications: true,
  telegramToken: "",
  telegramChatId: "",
  paused: false,
};

export function withDefaults(cfg) {
  return { ...DEFAULT_CONFIG, ...(cfg || {}) };
}

export function emptyState() {
  return { listings: {}, searchStats: {}, learner: {} };
}

export const searchKind = (search) => (search && search.kind) || "auto";

// Límites de precio (USD) de una búsqueda: los suyos, o los de autos por defecto.
export function priceBounds(search, cfg) {
  const auto = searchKind(search) === "auto";
  return {
    lo: search.minPriceUsd ?? (auto ? cfg.minPriceUsd : 1) ?? 0,
    hi: search.maxPriceUsd ?? (auto ? cfg.maxPriceUsd : null) ?? Infinity,
  };
}

// --- URLs -----------------------------------------------------------------
export function buildUrl(search, city, cfg) {
  const p = new URLSearchParams({ sortBy: "creation_time_descend", exact: "false" });
  if (cfg.radiusKm) p.set("radius", String(cfg.radiusKm));
  // Los filtros de precio de la URL van en moneda local (Bs).
  const { lo, hi } = priceBounds(search, cfg);
  if (lo) p.set("minPrice", String(Math.round(lo * cfg.bobPerUsd)));
  if (hi && hi !== Infinity) p.set("maxPrice", String(Math.round(hi * cfg.bobPerUsd)));
  const city_ = encodeURIComponent(city);
  if (search.query) {
    p.set("query", search.query);
    return `https://www.facebook.com/marketplace/${city_}/search/?${p}`;
  }
  return `https://www.facebook.com/marketplace/${city_}/${search.category || "vehicles"}/?${p}`;
}

// --- elegir búsquedas (muestreo de Thompson) -------------------------------
function gammaSample(k, rand) {
  if (k < 1) return gammaSample(k + 1, rand) * Math.pow(rand(), 1 / k);
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do {
      // Box-Muller
      x = Math.sqrt(-2 * Math.log(rand() || 1e-12)) * Math.cos(2 * Math.PI * rand());
      v = 1 + c * x;
    } while (v <= 0);
    v = v ** 3;
    const u = rand();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function betaSample(a, b, rand = Math.random) {
  const x = gammaSample(a, rand), y = gammaSample(b, rand);
  return x / (x + y);
}

// Prioriza búsquedas que trajeron ofertas buenas o 👍, sin dejar de probar las demás.
export function chooseSearches(cfg, searchStats, rand = Math.random) {
  const k = Math.min(cfg.searchesPerCycle || cfg.searches.length, cfg.searches.length);
  return cfg.searches
    .map((s) => {
      const st = searchStats[s.name] || {};
      const good = st.good || 0, bad = st.bad || 0;
      const dull = Math.max(0, (st.new || 0) - good) * 0.1;
      return [betaSample(good + 1, bad + dull + 1, rand), s];
    })
    .sort((a, b) => b[0] - a[0])
    .slice(0, k)
    .map(([, s]) => s);
}

// --- recolección ----------------------------------------------------------
// Devuelve { seen, changed: [ids nuevos o rebajados] }.
export function ingest(state, search, cards, cfg, now = Date.now()) {
  if (typeof search === "string") search = { name: search };
  const searchName = search.name;
  const kind = searchKind(search);
  const { lo, hi } = priceBounds(search, cfg);
  let seen = 0;
  const changed = [];
  for (const c of cards) {
    const item = parseCard(c.href, c.text, c.img, cfg.bobPerUsd);
    if (!item || item.priceUsd == null) continue;
    if (item.location && !locationAccepted(item.location, cfg.accept)) continue;
    if (item.priceUsd < lo || item.priceUsd > hi) continue;
    if (kind !== "auto") Object.assign(item, { mileageKm: null, brand: null, model: null });
    seen++;
    const old = state.listings[item.id];
    if (!old) {
      state.listings[item.id] = {
        ...item, kind, search: searchName, firstSeen: now, lastSeen: now, timesSeen: 1,
        priceHistory: [[now, item.priceUsd]], prevPriceUsd: null,
        notified: false, vote: null, seenByUser: false,
      };
      changed.push(item.id);
      continue;
    }
    const diff = item.priceUsd - old.priceUsd;
    Object.assign(old, {
      title: item.title, priceRaw: item.priceRaw, price: item.price, currency: item.currency,
      image: item.image || old.image, lastSeen: now, timesSeen: (old.timesSeen || 1) + 1,
    });
    if (Math.abs(diff) > 1) {
      old.prevPriceUsd = old.priceUsd;
      old.priceUsd = item.priceUsd;
      old.priceHistory = [...(old.priceHistory || []), [now, item.priceUsd]].slice(-20);
      if (diff < 0) {
        old.notified = false; // rebaja: volver a avisar
        changed.push(item.id);
      }
    }
  }
  return { seen, changed };
}

export function recordSearchRun(state, name, seen, changedIds, cfg, now = Date.now()) {
  const st = (state.searchStats[name] ||= { runs: 0, seen: 0, new: 0, good: 0, bad: 0 });
  const good = changedIds.filter((id) => {
    const r = state.listings[id];
    return r && !r.suspicious && (r.score || 0) >= cfg.minScore;
  }).length;
  st.runs++;
  st.seen += seen;
  st.new += changedIds.length;
  st.good += good;
  st.lastRun = now;
}

// --- valoración -----------------------------------------------------------
export function rescore(state, cfg, now = Date.now()) {
  const since = now - cfg.lookbackDays * 86400e3;
  const all = Object.values(state.listings);
  const recent = all.filter((r) => r.lastSeen >= since);
  const pool = recent.filter((r) => !r.suspicious);
  const kindOf = (r) => r.kind || "auto";
  // Autos: marca/modelo/año. Todo lo demás: anuncios de título parecido (por tipo).
  const model = new PriceModel(cfg.minSamples).fit(pool.filter((r) => kindOf(r) === "auto"));
  const similar = {};
  for (const kind of new Set(all.map(kindOf))) {
    similar[kind] = new SimilarityModel({ minSamples: cfg.minSamples })
      .fit(pool.filter((r) => kindOf(r) === kind));
  }
  const learner = new Learner(state.learner);
  for (const r of all) {
    let { fair, level, n } = kindOf(r) === "auto"
      ? model.predict(r.brand, r.model, r.year)
      : { fair: null, level: null, n: 0 };
    if (fair == null) ({ fair, level, n } = similar[kindOf(r)].predict(r));
    r.fairPrice = fair;
    r.fairLevel = level;
    r.fairN = n;
    r.discount = discount(r.priceUsd, fair);
    r.suspicious = r.discount != null && r.discount >= cfg.suspiciousDiscount;
    r.interest = learner.nVotes >= cfg.minVotes ? learner.predict(r) : null;
    r.score = combinedScore(r.suspicious ? null : r.discount, r.interest, learner.nVotes,
      cfg.minVotes, cfg.maxWeight);
  }
}

export function isAlert(r, cfg) {
  if (r.notified || r.vote != null || r.suspicious) return false;
  if ((r.score || 0) >= cfg.minScore) return true;
  return r.discount != null && r.discount >= cfg.minDiscount && (r.interest == null || r.interest >= 0.5);
}

export function pendingAlerts(state, cfg, limit = cfg.maxAlertsPerCycle) {
  return Object.values(state.listings)
    .filter((r) => isAlert(r, cfg))
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, limit);
}

// --- aprendizaje por votos ------------------------------------------------
export function applyVote(state, id, vote, cfg, now = Date.now()) {
  const r = state.listings[id];
  if (!r) return false;
  const prev = r.vote;
  r.vote = vote || null;
  r.votedAt = vote ? now : null;
  r.seenByUser = true;
  // Acreditar/descontar a la búsqueda que encontró el anuncio.
  const st = (state.searchStats[r.search] ||= { runs: 0, seen: 0, new: 0, good: 0, bad: 0 });
  for (const [v, sign] of [[prev, -1], [r.vote, 1]]) {
    if (v === 1) st.good = Math.max(0, st.good + sign);
    if (v === -1) st.bad = Math.max(0, st.bad + sign);
  }
  retrain(state, cfg, now);
  return true;
}

export function retrain(state, cfg, now = Date.now()) {
  const learner = new Learner().train(Object.values(state.listings));
  state.learner = learner.toState();
  rescore(state, cfg, now);
}

// Borra anuncios viejos que no votaste (los votados se guardan para aprender).
export function prune(state, cfg, now = Date.now()) {
  const limit = now - cfg.lookbackDays * 86400e3;
  for (const [id, r] of Object.entries(state.listings)) {
    if (r.vote == null && r.lastSeen < limit) delete state.listings[id];
  }
}
