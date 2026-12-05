import { withDefaults, emptyState } from "../src/engine.js";
import { Learner } from "../src/learner.js";
import { median } from "../src/pricing.js";
import { ago, h, inMinutes, money, pct, send } from "./ui.js";

let view = new URLSearchParams(location.search).get("view") || "ofertas";
const $content = document.getElementById("content");
const $status = document.getElementById("status");
const $banner = document.getElementById("banner");

const VIEWS = {
  ofertas: {
    filter: (r) => !r.suspicious && r.fairPrice,
    sort: (a, b) => (b.score || 0) - (a.score || 0),
    empty: "Todavía no hay ofertas con precio de referencia. El sistema necesita ver al menos 5 autos parecidos por modelo.",
  },
  sin_votar: {
    filter: (r) => r.vote == null && !r.suspicious,
    sort: (a, b) => (b.score || 0) - (a.score || 0),
    empty: "No hay anuncios sin votar.",
  },
  recientes: { filter: () => true, sort: (a, b) => b.firstSeen - a.firstSeen, empty: "Aún no hay anuncios." },
  me_gustan: {
    filter: (r) => r.vote === 1, sort: (a, b) => (b.votedAt || 0) - (a.votedAt || 0),
    empty: "Aún no marcaste ningún auto con 👍.",
  },
};

async function load() {
  const { state = emptyState(), config, status = {} } =
    await chrome.storage.local.get(["state", "config", "status"]);
  return { state, cfg: withDefaults(config), status };
}

function renderStatus({ status, state, cfg }) {
  $status.replaceChildren();
  const n = Object.keys(state.listings).length;
  const votes = Object.values(state.listings).filter((r) => r.vote != null).length;
  const parts = [`${n} anuncios · ${votes} votos · `];
  if (status.running) parts.push(`🔎 Buscando: ${status.current || "…"}`);
  else if (cfg.paused) parts.push("⏸️ En pausa");
  else parts.push(`Última búsqueda ${ago(status.lastRun)} · próxima ${inMinutes(status.nextRun)}`);
  $status.append(...parts);
  if (status.lastError) $status.append(h("div", { class: "err" }, "⚠️ " + status.lastError));
  document.getElementById("runNow").disabled = !!status.running;

  $banner.replaceChildren();
  if (status.loggedIn === false) {
    $banner.append(h("div", { class: "banner" },
      "No has iniciado sesión en Facebook. ",
      h("a", { href: "https://www.facebook.com/marketplace/", target: "_blank" }, "Abre Facebook"),
      " e inicia sesión; luego presiona «Buscar ahora»."));
  } else if (!status.lastRun && !status.running) {
    $banner.append(h("div", { class: "banner" },
      "Primera vez: revisa la ciudad en ⚙️ Ajustes, asegúrate de tener la sesión de Facebook abierta y presiona «Buscar ahora»."));
  }
}

function card(r, cfg) {
  const vote = (v) => async () => {
    await send({ type: "vote", id: r.id, vote: r.vote === v ? null : v });
  };
  const isNew = r.notified && !r.seenByUser && r.vote == null;
  const dropped = r.prevPriceUsd && r.priceUsd < r.prevPriceUsd;
  return h("div", { class: "card" },
    h("a", { href: r.url, target: "_blank", rel: "noopener" },
      r.image ? h("img", {
        class: "img", src: r.image, loading: "lazy", referrerpolicy: "no-referrer", alt: "",
        onerror: (e) => e.target.replaceWith(h("div", { class: "img" })), // las fotos de FB vencen
      })
        : h("div", { class: "img" })),
    h("div", { class: "body" },
      h("a", { class: "title", href: r.url, target: "_blank", rel: "noopener" },
        isNew ? [h("span", { class: "new" }, "NUEVA"), " "] : null, r.title || "Sin título"),
      h("div", { class: "price" }, r.priceRaw,
        r.currency === "BOB" ? h("span", { class: "muted" }, ` ≈ ${money(r.priceUsd)}`) : null,
        dropped ? [" ", h("span", { class: "pill" }, `⬇️ antes ${money(r.prevPriceUsd)}`)] : null),
      r.fairPrice
        ? h("div", { class: "muted" }, `Justo ≈ ${money(r.fairPrice)} (${r.fairLevel}, ${r.fairN}) → `,
          h("b", { class: r.discount >= 0 ? "good" : "bad" }, pct(r.discount)))
        : h("div", { class: "muted" }, "Sin referencia de precio aún"),
      r.suspicious ? h("div", { class: "bad", style: "font-size:13px" }, "⚠️ Precio sospechosamente bajo") : null,
      h("div", { class: "muted" },
        [r.year, r.mileageKm ? `${r.mileageKm.toLocaleString("en-US")} km` : null, r.location]
          .filter(Boolean).join(" · ")),
      h("div", {},
        h("span", { class: "score" }, `⭐ ${Math.round((r.score || 0) * 100)}`), " ",
        r.interest != null ? h("span", { class: "muted" }, `🧠 ${Math.round(r.interest * 100)}%`) : null),
      h("div", { class: "votes" },
        h("button", { class: r.vote === 1 ? "on-1" : "", onclick: vote(1) }, "👍 Me interesa"),
        h("button", { class: r.vote === -1 ? "on--1" : "", onclick: vote(-1) }, "👎 No")),
    ));
}

function renderList(state, cfg) {
  const v = VIEWS[view];
  const rows = Object.values(state.listings).filter(v.filter).sort(v.sort).slice(0, 150);
  if (!rows.length) return h("div", { class: "empty" }, v.empty);
  // Marcar como vistas las ofertas nuevas que se muestran.
  const unseen = rows.filter((r) => r.notified && !r.seenByUser).map((r) => r.id);
  if (unseen.length) setTimeout(() => send({ type: "markSeen", ids: unseen }), 4000);
  return h("div", { class: "grid" }, rows.map((r) => card(r, cfg)));
}

function table(headers, rows) {
  return h("table", {},
    h("tr", {}, headers.map((x) => h("th", {}, x))),
    rows.map((cells) => h("tr", {}, cells.map((c) =>
      c instanceof Node ? h("td", {}, c) : h("td", { class: typeof c === "number" ? "num" : "" }, c)))));
}

function renderLearned(state, cfg) {
  const learner = new Learner(state.learner);
  const { likes, dislikes } = learner.topFeatures(15);
  const weightRows = (list, cls) => list.map(([k, w]) =>
    [k, h("span", { class: cls }, (w > 0 ? "+" : "") + w.toFixed(2))]);
  const needVotes = learner.nVotes < cfg.minVotes
    ? h("p", { class: "muted" }, `Llevas ${learner.nVotes} votos. Con ${cfg.minVotes} empieza a usar tus gustos para puntuar.`)
    : h("p", { class: "muted" }, `Aprendido de ${learner.nVotes} votos.`);

  const stats = Object.entries(state.searchStats || {})
    .sort((a, b) => (b[1].good || 0) - (a[1].good || 0))
    .map(([name, s]) => [name, s.runs || 0, s.seen || 0, s.new || 0,
      h("span", { class: "good" }, String(s.good || 0)), h("span", { class: "bad" }, String(s.bad || 0)),
      ago(s.lastRun)]);

  const groups = new Map();
  for (const r of Object.values(state.listings)) {
    if (!r.brand || !r.model || r.suspicious || !r.priceUsd) continue;
    const k = `${r.brand}|${r.model}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const models = [...groups.entries()].filter(([, l]) => l.length >= 3)
    .sort((a, b) => b[1].length - a[1].length).slice(0, 60)
    .map(([k, l]) => {
      const [brand, model] = k.split("|");
      const prices = l.map((r) => r.priceUsd);
      const years = l.map((r) => r.year).filter(Boolean);
      return [brand, model, l.length, years.length ? `${Math.min(...years)}–${Math.max(...years)}` : "",
        money(median(prices)), money(Math.min(...prices)), money(Math.max(...prices))];
    });

  return h("div", {},
    needVotes,
    h("div", { class: "cols" },
      h("div", {}, h("h3", {}, "Lo que te gusta"),
        likes.length ? table(["Característica", "Peso"], weightRows(likes, "good")) : h("p", { class: "muted" }, "—")),
      h("div", {}, h("h3", {}, "Lo que no te gusta"),
        dislikes.length ? table(["Característica", "Peso"], weightRows(dislikes, "bad")) : h("p", { class: "muted" }, "—"))),
    h("h3", {}, "Búsquedas (las que dan mejores resultados se ejecutan más seguido)"),
    stats.length ? table(["Búsqueda", "Ejecuciones", "Vistos", "Nuevos", "Buenos / 👍", "👎", "Última"], stats)
      : h("p", { class: "muted" }, "Aún no se ejecutó ninguna búsqueda."),
    h("h3", {}, "Precios de referencia por modelo (USD)"),
    models.length ? table(["Marca", "Modelo", "Anuncios", "Años", "Mediana", "Mín", "Máx"], models)
      : h("p", { class: "muted" }, "Aún no hay suficientes anuncios."));
}

async function render() {
  const data = await load();
  renderStatus(data);
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.view === view);
  const y = window.scrollY;
  $content.replaceChildren(view === "aprendio" ? renderLearned(data.state, data.cfg) : renderList(data.state, data.cfg));
  window.scrollTo(0, y);
}

document.getElementById("tabs").addEventListener("click", (e) => {
  const v = e.target.dataset?.view;
  if (!v) return;
  view = v;
  history.replaceState(null, "", `?view=${v}`);
  window.scrollTo(0, 0);
  render();
});
document.getElementById("runNow").addEventListener("click", () => send({ type: "runNow" }));

let pending = null;
chrome.storage.onChanged.addListener(() => {
  clearTimeout(pending);
  pending = setTimeout(render, 150);
});
setInterval(() => load().then(renderStatus), 30000);
render();
