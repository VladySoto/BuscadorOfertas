import test from "node:test";
import assert from "node:assert/strict";

import { parseCard, parseNumber, parsePrice, parseTitle, locationAccepted } from "../extension/src/parser.js";
import { PriceModel, discount } from "../extension/src/pricing.js";
import { Learner, combinedScore } from "../extension/src/learner.js";
import {
  applyVote, buildUrl, chooseSearches, emptyState, ingest, pendingAlerts, prune,
  recordSearchRun, rescore, withDefaults, betaSample,
} from "../extension/src/engine.js";
import { formatListing } from "../extension/src/telegram.js";

const close = (a, b, rel) => assert.ok(Math.abs(a - b) <= Math.abs(b) * rel, `${a} ≉ ${b}`);

function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

// --- parser ---------------------------------------------------------------
test("parseNumber", () => {
  for (const [s, n] of [["85.000", 85000], ["85,000", 85000], ["1.250.000", 1250000], ["12500", 12500], ["99,5", 99.5]]) {
    assert.equal(parseNumber(s), n);
  }
});

test("parsePrice", () => {
  for (const [t, a, c] of [["Bs85.000", 85000, "BOB"], ["BOB 120,000", 120000, "BOB"], ["$12,500", 12500, "USD"],
    ["12.500 $us", 12500, "USD"], ["US$9,999", 9999, "USD"]]) {
    const p = parsePrice(t);
    assert.deepEqual([p.amount, p.currency], [a, c], t);
  }
});

test("parseTitle", () => {
  const cases = [
    ["2015 Toyota Corolla XLi", "toyota", "corolla", 2015],
    ["2008 Toyota Land Cruiser Prado", "toyota", "landcruiser", 2008],
    ["Vendo Suzuki Grand Vitara 2012 4x4", "suzuki", "grandvitara", 2012],
    ["2019 Nissan X-Trail", "nissan", "xtrail", 2019],
    ["2010 VW Gol", "volkswagen", "gol", 2010],
    ["2018 Mercedes-Benz C200", "mercedes-benz", "c200", 2018],
    ["Vagoneta en venta", null, null, null],
  ];
  for (const [t, brand, model, year] of cases) assert.deepEqual(parseTitle(t), { brand, model, year }, t);
});

test("parseCard de vehículo", () => {
  const it = parseCard("/marketplace/item/123456789/?ref=search",
    "Bs104.400\nBs110.000\n2016 Toyota Rav4\nEl Alto, Bolivia\n85K km", "http://img", 6.96);
  assert.equal(it.id, "123456789");
  assert.equal(it.price, 104400);
  assert.equal(it.currency, "BOB");
  close(it.priceUsd, 15000, 1e-3);
  assert.deepEqual([it.brand, it.model, it.year], ["toyota", "rav4", 2016]);
  assert.equal(it.location, "El Alto, Bolivia");
  assert.equal(it.mileageKm, 85000);
});

test("filtro de zona", () => {
  assert.ok(locationAccepted("El Alto, Bolivia", ["la paz", "el alto"]));
  assert.ok(!locationAccepted("Cochabamba, Bolivia", ["la paz", "el alto"]));
});

// --- precios --------------------------------------------------------------
function corollas(n = 40, seed = 1) {
  const rand = rng(seed);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const year = 2008 + Math.floor(rand() * 13);
    rows.push({ brand: "toyota", model: "corolla", year, priceUsd: 9000 * 1.08 ** (year - 2008) * (0.9 + rand() * 0.2) });
  }
  rows.push({ brand: "toyota", model: "corolla", year: 2015, priceUsd: 300 }); // precio falso
  return rows;
}

test("el modelo de precios aprende la depreciación", () => {
  const m = new PriceModel(5).fit(corollas());
  const old = m.predict("toyota", "corolla", 2009).fair;
  const nw = m.predict("toyota", "corolla", 2019);
  assert.ok(nw.fair > old * 1.6);
  assert.ok(nw.n >= 5);
  close(m.predict("toyota", "corolla", 2014).fair, 9000 * 1.08 ** 6, 0.15);
});

test("si no conoce el modelo usa la marca", () => {
  const m = new PriceModel(5).fit(corollas());
  assert.equal(m.predict("toyota", "hilux", 2015).level, "marca");
  assert.deepEqual(m.predict("kia", "rio", 2015), { fair: null, level: null, n: 0 });
  close(discount(8000, 10000), 0.2, 1e-9);
});

// --- aprendizaje ----------------------------------------------------------
const L = (brand, model, priceUsd, vote = null) => ({
  brand, model, year: 2014, priceUsd, mileageKm: 90000, location: "La Paz, Bolivia",
  title: `2014 ${brand} ${model}`, discount: 0.1, vote,
});

test("aprende tus gustos", () => {
  const votes = [...Array(6)].map(() => L("toyota", "rav4", 15000, 1))
    .concat([...Array(6)].map(() => L("suzuki", "alto", 6000, -1)));
  const lr = new Learner().train(votes);
  assert.ok(lr.predict(L("toyota", "rav4", 15500)) > 0.75);
  assert.ok(lr.predict(L("suzuki", "alto", 6100)) < 0.25);
  assert.ok(lr.topFeatures(5).likes.some(([k]) => k.includes("rav4") || k.includes("toyota")));
  // El estado se puede guardar y restaurar.
  const restored = new Learner(JSON.parse(JSON.stringify(lr.toState())));
  assert.equal(restored.predict(L("toyota", "rav4", 15500)), lr.predict(L("toyota", "rav4", 15500)));
});

test("los votos pesan más con el tiempo", () => {
  close(combinedScore(0.2, 0.9, 0, 8, 0.7), 0.5, 1e-9);
  assert.ok(combinedScore(0.2, 0.9, 100, 8, 0.7) > 0.7);
});

// --- motor ----------------------------------------------------------------
test("URLs de Marketplace", () => {
  const cfg = withDefaults({});
  const u = new URL(buildUrl({ query: "toyota" }, "lapaz", cfg));
  assert.equal(u.pathname, "/marketplace/lapaz/search/");
  assert.equal(u.searchParams.get("query"), "toyota");
  assert.equal(u.searchParams.get("minPrice"), String(Math.round(1500 * 6.96)));
  assert.equal(new URL(buildUrl({ category: "vehicles" }, "lapaz", cfg)).pathname, "/marketplace/lapaz/vehicles/");
});

test("betaSample está entre 0 y 1 y respeta la media", () => {
  const rand = rng(5);
  let s = 0;
  for (let i = 0; i < 2000; i++) {
    const x = betaSample(8, 2, rand);
    assert.ok(x > 0 && x < 1);
    s += x;
  }
  close(s / 2000, 0.8, 0.05);
});

test("prioriza las búsquedas que dan buenos resultados", () => {
  const cfg = withDefaults({ searchesPerCycle: 1 });
  const stats = { toyota: { good: 30, bad: 1, new: 40 }, suzuki: { good: 0, bad: 20, new: 100 } };
  const rand = rng(9);
  let toyota = 0;
  for (let i = 0; i < 200; i++) if (chooseSearches(cfg, stats, rand)[0].name === "toyota") toyota++;
  assert.ok(toyota > 120, `toyota elegida ${toyota}/200`);
});

test("ciclo completo: ingesta, precio, avisos, rebajas y votos", () => {
  const cfg = withDefaults({ searchesPerCycle: 2 });
  const state = emptyState();
  const rand = rng(3);
  const cards = [];
  for (let i = 0; i < 30; i++) {
    const year = 2010 + Math.floor(rand() * 9);
    const usd = 12000 * 1.07 ** (year - 2010) * (0.95 + rand() * 0.1);
    cards.push({ href: `/marketplace/item/${1000 + i}/`,
      text: `$${Math.round(usd).toLocaleString("en-US")}\n${year} Toyota Corolla\nLa Paz, Bolivia\n100K km` });
  }
  cards.push({ href: "/marketplace/item/9001/", text: "$11,000\n2016 Toyota Corolla\nEl Alto, Bolivia" });
  cards.push({ href: "/marketplace/item/9002/", text: "$2,000\n2017 Toyota Corolla\nLa Paz, Bolivia" });
  cards.push({ href: "/marketplace/item/9003/", text: "$9,000\n2016 Toyota Corolla\nSanta Cruz, Bolivia" });

  const res = ingest(state, "toyota", cards, cfg);
  assert.equal(res.seen, 32);
  assert.ok(!res.changed.includes("9003"));
  rescore(state, cfg);
  recordSearchRun(state, "toyota", res.seen, res.changed, cfg);

  const alerts = pendingAlerts(state, cfg).map((r) => r.id);
  assert.ok(state.listings["9001"].discount > 0.2);
  assert.ok(alerts.includes("9001"));
  assert.ok(state.listings["9002"].suspicious && !alerts.includes("9002"));
  assert.ok(state.searchStats.toyota.good >= 1);
  for (const id of alerts) state.listings[id].notified = true;

  // Rebaja de precio -> vuelve a avisar.
  const r2 = ingest(state, "toyota", [{ href: "/marketplace/item/9001/", text: "$10,000\n2016 Toyota Corolla\nEl Alto, Bolivia" }], cfg);
  assert.deepEqual(r2.changed, ["9001"]);
  assert.equal(state.listings["9001"].prevPriceUsd, 11000);
  rescore(state, cfg);
  assert.ok(pendingAlerts(state, cfg).some((r) => r.id === "9001"));

  // Votos -> aprende y acredita a la búsqueda.
  const goodBefore = state.searchStats.toyota.good;
  for (let i = 0; i < 10; i++) applyVote(state, String(1000 + i), i % 2 ? 1 : -1, cfg);
  assert.equal(state.learner.nVotes, 10);
  assert.notEqual(state.listings["1001"].interest, null);
  assert.equal(state.searchStats.toyota.good, goodBefore + 5);
  assert.equal(state.searchStats.toyota.bad, 5);
  // Quitar un voto descuenta.
  applyVote(state, "1001", null, cfg);
  assert.equal(state.searchStats.toyota.good, goodBefore + 4);

  // El estado sobrevive a JSON (chrome.storage).
  const copy = JSON.parse(JSON.stringify(state));
  rescore(copy, cfg);
  assert.equal(copy.listings["9001"].fairLevel, state.listings["9001"].fairLevel);

  // Prune: borra viejos sin voto, conserva votados.
  const future = Date.now() + 200 * 86400e3;
  prune(state, cfg, future);
  assert.ok(state.listings["1000"]);
  assert.ok(!state.listings["9001"]);

  assert.match(formatListing(copy.listings["9001"]), /Precio justo/);
});

// --- cualquier producto (no autos) ------------------------------------------
import { keywords, SimilarityModel } from "../extension/src/similar.js";
import { priceBounds } from "../extension/src/engine.js";

test("palabras clave de un título", () => {
  assert.deepEqual(keywords("Vendo iPhone 13 128 GB como nuevo"), ["iphone", "13", "128gb", "nuevo"]);
  assert.deepEqual(keywords("PS5 + 2 controles"), ["ps5", "2", "controles"]);
});

test("precio justo por anuncios parecidos", () => {
  const rand = rng(11);
  const rows = [];
  let id = 0;
  const add = (title, base, n) => {
    for (let i = 0; i < n; i++) rows.push({ id: String(id++), title, priceUsd: base * (0.9 + rand() * 0.2) });
  };
  add("iPhone 13 128GB", 500, 8);
  add("iPhone 13 Pro 256GB", 750, 8);
  add("iPhone 11 64GB", 280, 8);
  add("Funda iPhone 13", 8, 6);
  const m = new SimilarityModel({ minSamples: 5 }).fit(rows);
  close(m.predict({ id: "x", title: "Iphone 13 128 gb impecable" }).fair, 500, 0.12);
  close(m.predict({ id: "y", title: "iphone 13 pro 256gb" }).fair, 750, 0.12);
  close(m.predict({ id: "z", title: "IPHONE 11 64GB usado" }).fair, 280, 0.15);
  assert.equal(m.predict({ id: "w", title: "Refrigerador Samsung" }).fair, null);
});

test("búsqueda de producto: ingesta, límites en Bs, precio justo y avisos", () => {
  const cfg = withDefaults({});
  const search = { name: "iphone", kind: "otro", query: "iphone", minPriceUsd: 700 / 6.96 };
  const b = priceBounds(search, cfg);
  close(b.lo, 100.57, 1e-3);
  assert.equal(b.hi, Infinity);
  assert.equal(new URL(buildUrl(search, "lapaz", cfg)).searchParams.get("maxPrice"), null);
  // Por defecto un producto no hereda el mínimo de autos.
  assert.equal(priceBounds({ kind: "otro" }, cfg).lo, 1);

  const state = emptyState();
  const rand = rng(21);
  const cards = [];
  for (let i = 0; i < 12; i++) {
    const bs = Math.round(3500 * (0.92 + rand() * 0.16));
    cards.push({ href: `/marketplace/item/${500 + i}/`, text: `Bs${bs.toLocaleString("en-US")}\nIphone 13 128gb\nLa Paz, Bolivia` });
  }
  cards.push({ href: "/marketplace/item/600/", text: "Bs2.600\niPhone 13 128 GB\nEl Alto, Bolivia" });   // ganga
  cards.push({ href: "/marketplace/item/601/", text: "Bs50\nFunda iphone 13\nLa Paz, Bolivia" });       // bajo el mínimo
  cards.push({ href: "/marketplace/item/602/", text: "Bs3.000\nMemoria RAM 16GB\nLa Paz, Bolivia" });
  const res = ingest(state, search, cards, cfg);
  assert.equal(res.seen, 14);
  assert.ok(!state.listings["601"]);
  assert.equal(state.listings["602"].brand, null); // "RAM" no es la marca de autos aquí
  assert.equal(state.listings["600"].kind, "otro");
  rescore(state, cfg);
  const deal = state.listings["600"];
  assert.equal(deal.fairLevel, "similares");
  assert.ok(deal.discount > 0.15, `descuento ${deal.discount}`);
  assert.ok(pendingAlerts(state, cfg).some((r) => r.id === "600"));
  assert.match(formatListing(deal, 6.96), /Precio justo ≈ Bs3,/);
  // Autos y productos no se mezclan al calcular precios.
  ingest(state, "toyota", [{ href: "/marketplace/item/9/", text: "$9,000\n2015 Toyota Corolla\nLa Paz, Bolivia" }], cfg);
  rescore(state, cfg);
  assert.equal(state.listings["9"].fairPrice, null);
});

// --- grupos de compra-venta ---------------------------------------------------
import {
  cleanPostLines, isWantedAd, matchesSearch, normalizeGroup, parsePost, parsePostPrice,
} from "../extension/src/groups.js";
import { chooseGroups, ingestPosts, recordGroupRun } from "../extension/src/engine.js";

test("precio dentro del texto de una publicación", () => {
  const cases = [
    ["Vendo iPhone 13 128gb a 3500bs", 3500, "BOB"],
    ["Precio: 3.500 Bs. negociable", 3500, "BOB"],
    ["Toyota Rav4 2014, $us 15.500", 15500, "USD"],
    ["vendo mi auto en 12.000 dólares", 12000, "USD"],
    ["Laptop i7 16 GB RAM, 1.200 bolivianos", 1200, "BOB"],
    ["PS5 con 2 controles precio 3800", 3800, "BOB"],
  ];
  for (const [t, a, c] of cases) {
    const p = parsePostPrice(t);
    assert.deepEqual([p.amount, p.currency], [a, c], t);
  }
  assert.equal(parsePostPrice("iPhone 13 128GB batería 90% cel 77712345").amount, null);
  // Autos sin moneda: en Bolivia se entiende $us.
  assert.equal(parsePostPrice("Suzuki Vitara 2012 precio 9500", "USD").currency, "USD");
});

test("detecta publicaciones de compra (busco/compro)", () => {
  assert.ok(isWantedAd("Busco iPhone 13 en buen estado"));
  assert.ok(isWantedAd("COMPRO autos al contado"));
  assert.ok(!isWantedAd("Vendo iPhone 13"));
});

test("coincidencia con la búsqueda", () => {
  assert.ok(matchesSearch("Vendo IPHONE 13 de 128 GB", { query: "iphone 13" }));
  assert.ok(!matchesSearch("Vendo iPhone 12", { query: "iphone 13" }));
  assert.ok(!matchesSearch("iphone 130", { query: "iphone 13" }));
  assert.ok(matchesSearch("Remato laptops HP", { query: "laptop" }));
  assert.ok(matchesSearch("Vagoneta 4x4 Toyota", { query: "4x4" }));
  assert.ok(!matchesSearch("cualquier cosa", { category: "vehicles" }));
});

test("enlace de grupo", () => {
  assert.equal(normalizeGroup("https://www.facebook.com/groups/1234567890/?ref=share"), "1234567890");
  assert.equal(normalizeGroup("https://web.facebook.com/groups/compraventalapaz"), "compraventalapaz");
  assert.equal(normalizeGroup("https://www.facebook.com/groups/feed/"), null);
  assert.equal(normalizeGroup("hola mundo"), null);
});

const GROUP = { slug: "123", name: "Compra Venta La Paz" };
const postText = (author, body) =>
  `${author}\nCompra Venta La Paz\n3 h\n·\n${body}\nMe gusta\nComentar\nCompartir\n12\n3 comentarios`;

test("interpreta una publicación de grupo", () => {
  const lines = cleanPostLines(postText("Juan Pérez", "Vendo iPhone 13 128GB\nBatería 89%, sin detalles\nPrecio 3.200 Bs"), "Juan Pérez", GROUP.name);
  assert.deepEqual(lines, ["Vendo iPhone 13 128GB", "Batería 89%, sin detalles", "Precio 3.200 Bs"]);
  const it = parsePost({
    postId: "987", href: "https://www.facebook.com/groups/123/posts/987/", author: "Juan Pérez",
    text: postText("Juan Pérez", "Vendo iPhone 13 128GB\nBatería 89%, sin detalles\nPrecio 3.200 Bs"),
  }, { kind: "otro", bob: 6.96, group: GROUP });
  assert.equal(it.id, "g:987");
  assert.equal(it.title, "Vendo iPhone 13 128GB");
  assert.equal(it.price, 3200);
  assert.equal(it.source, "grupo");
  assert.equal(it.group, "Compra Venta La Paz");
  // Publicación "en venta" que enlaza a Marketplace: mismo id que en Marketplace.
  const sale = parsePost({ itemId: "555", author: "Ana", text: "Ana\nPS5 Slim\nBs3.800\nEl Alto" }, { group: GROUP });
  assert.equal(sale.id, "555");
  assert.equal(sale.title, "PS5 Slim");
  // Sin id: un id estable a partir del texto.
  const a = parsePost({ text: "X\nVendo bici Bs500" }, { group: GROUP });
  const b = parsePost({ text: "X\nVendo bici Bs500" }, { group: GROUP });
  assert.equal(a.id, b.id);
});

test("grupos: ingesta, búsquedas, descartes, precio justo y votos", () => {
  const cfg = withDefaults({
    searches: [
      { name: "iphone 13", kind: "otro", query: "iphone 13", minPriceUsd: 1000 / 6.96 },
      { name: "iphone", kind: "otro", query: "iphone", minPriceUsd: 500 / 6.96 },
      { name: "autos", kind: "auto", category: "vehicles" },
    ],
    groups: [{ slug: "123", name: "Compra Venta La Paz" }, { slug: "456", name: "Otro", enabled: false }],
  });
  const state = emptyState();
  const posts = [];
  for (let i = 0; i < 8; i++) {
    posts.push({ postId: String(100 + i), author: `P${i}`,
      text: postText(`P${i}`, `Vendo iPhone 13 128GB\nPrecio ${3400 + i * 40} Bs`) });
  }
  posts.push({ postId: "200", author: "Ganga", text: postText("Ganga", "Remato iPhone 13 128 GB urgente\n2.500bs") });
  posts.push({ postId: "201", author: "B", text: postText("B", "Busco iPhone 13, pago hasta 3000 Bs") });
  posts.push({ postId: "202", author: "C", text: postText("C", "iPhone 13 128GB precio por interno") });
  posts.push({ postId: "203", author: "D", text: postText("D", "Funda iPhone 13 Bs 40") });
  posts.push({ postId: "204", author: "E", text: postText("E", "Vendo iPhone 11 64GB Bs 1.700") });
  posts.push({ postId: "205", author: "F", text: postText("F", "Vendo refrigerador Bs 2.000") });

  const res = ingestPosts(state, GROUP, posts, cfg);
  assert.equal(res.posts, 14);
  assert.ok(state.listings["g:200"], "ganga guardada");
  assert.ok(!state.listings["g:201"], "busco descartado");
  assert.ok(!state.listings["g:202"], "sin precio descartado");
  assert.ok(!state.listings["g:203"], "funda bajo el mínimo");
  assert.equal(state.listings["g:204"].search, "iphone"); // no es iphone 13
  assert.equal(state.listings["g:100"].search, "iphone 13"); // la búsqueda más específica
  assert.ok(!state.listings["g:205"]);
  assert.equal(res.seen, 10);

  rescore(state, cfg);
  recordGroupRun(state, GROUP, res, cfg);
  const deal = state.listings["g:200"];
  assert.equal(deal.fairLevel, "similares");
  assert.ok(deal.discount > 0.2, `descuento ${deal.discount}`);
  assert.ok(pendingAlerts(state, cfg).some((r) => r.id === "g:200"));
  assert.ok(state.groupStats["123"].good >= 1);
  assert.match(formatListing(deal, 6.96), /Grupo: Compra Venta La Paz/);

  applyVote(state, "g:200", 1, cfg);
  applyVote(state, "g:204", -1, cfg);
  assert.equal(state.groupStats["123"].bad, 1);
  // El grupo deshabilitado nunca se elige.
  for (let i = 0; i < 20; i++) assert.deepEqual(chooseGroups(cfg, state.groupStats).map((g) => g.slug), ["123"]);
});

test("líneas de solo símbolos no tapan un 'busco'", () => {
  const it = parsePost({ author: "Maria", text: "Maria\n·\n•\nBusco iPhone 13 hasta 3000 Bs" }, { group: GROUP });
  assert.ok(isWantedAd(it.description));
});

test("una publicación larga de grupo se compara bien", () => {
  const rows = [...Array(8)].map((_, i) => ({ id: String(i), title: "Vendo iPhone 13 128GB", priceUsd: 480 + i * 5 }));
  rows.push({ id: "x", title: "URGENTE remato iPhone 13 128 GB por viaje, todo funciona perfecto, solo efectivo y entrega en El Alto.", priceUsd: 350 });
  const m = new SimilarityModel({ minSamples: 5 }).fit(rows);
  const p = m.predict(rows[rows.length - 1]);
  assert.equal(p.level, "similares");
  close(p.fair, 497, 0.05);
});

test("título corto para publicaciones largas", () => {
  const it = parsePost({ author: "J", text: "J\nURGENTE remato iPhone 13 128 GB por viaje, todo funciona perfecto, solo efectivo.\n2.450 bs" }, { group: GROUP });
  assert.equal(it.title, "URGENTE remato iPhone 13 128 GB por viaje");
});
