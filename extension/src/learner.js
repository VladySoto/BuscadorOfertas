// Aprende tus gustos a partir de tus votos (👍 / 👎) con una regresión logística
// sobre características del anuncio. Se reentrena con todos los votos cada vez.

import { normalize, STOPWORDS } from "./parser.js";

export function features(r) {
  const f = { bias: 1 };
  if (r.search) f[`búsqueda=${r.search}`] = 1;
  f[`fuente=${r.source === "grupo" ? "grupo" : "marketplace"}`] = 1;
  if (r.group) f[`grupo=${r.group}`] = 1;
  if (r.brand) {
    f[`marca=${r.brand}`] = 1;
    if (r.model) f[`modelo=${r.brand} ${r.model}`] = 1;
  }
  if (r.year) {
    f[`año=${Math.floor(r.year / 5) * 5}s`] = 1;
    f["año (más nuevo)"] = (r.year - 2012) / 10;
  }
  if (r.priceUsd) {
    const bucket = Math.floor(Math.log2(Math.max(r.priceUsd, 1000) / 1000));
    f[`precio~${1000 * 2 ** bucket}usd`] = 1;
  }
  if (r.mileageKm != null) {
    f[`km~${Math.min(Math.floor(r.mileageKm / 50000) * 50, 300)}k`] = 1;
  }
  const loc = normalize(r.location);
  if (loc.includes("el alto")) f["zona=el alto"] = 1;
  else if (loc.includes("la paz")) f["zona=la paz"] = 1;
  for (const tok of new Set(normalize(r.title).split(" "))) {
    if (tok.length > 2 && !/^\d+$/.test(tok) && !STOPWORDS.has(tok)) f[`palabra=${tok}`] = 1;
  }
  if (r.discount != null) {
    f["descuento (más barato)"] = Math.max(-0.5, Math.min(0.6, r.discount)) * 2;
  }
  return f;
}

const sigmoid = (z) => (z < -30 ? 0 : z > 30 ? 1 : 1 / (1 + Math.exp(-z)));

// Generador pseudoaleatorio con semilla (entrenamiento reproducible).
function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export class Learner {
  constructor(state = {}) {
    this.w = { ...(state.weights || {}) };
    this.nVotes = state.nVotes || 0;
  }

  dot(x) {
    let z = 0;
    for (const k in x) z += (this.w[k] || 0) * x[k];
    return z;
  }

  predict(r) {
    return sigmoid(this.dot(features(r)));
  }

  train(listings, { epochs = 60, lr = 0.15, l2 = 0.01, seed = 7 } = {}) {
    const data = listings.filter((r) => r.vote).map((r) => [features(r), r.vote > 0 ? 1 : 0]);
    this.nVotes = data.length;
    this.w = {};
    const rand = rng(seed);
    for (let e = 0; e < epochs; e++) {
      for (let i = data.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [data[i], data[j]] = [data[j], data[i]];
      }
      for (const [x, y] of data) {
        const g = sigmoid(this.dot(x)) - y;
        for (const k in x) {
          const w = this.w[k] || 0;
          this.w[k] = w - lr * (g * x[k] + (k !== "bias" ? l2 * w : 0));
        }
      }
    }
    return this;
  }

  topFeatures(n = 10) {
    const items = Object.entries(this.w).filter(([k]) => k !== "bias").sort((a, b) => b[1] - a[1]);
    return {
      likes: items.filter(([, w]) => w > 0).slice(0, n),
      dislikes: items.filter(([, w]) => w < 0).reverse().slice(0, n),
    };
  }

  toState() {
    return { weights: this.w, nVotes: this.nVotes };
  }
}

// Puntaje 0-1: mezcla del descuento con tus preferencias. Con pocos votos manda
// el descuento; a medida que votas, tus preferencias pesan más (hasta maxWeight).
export function combinedScore(disc, interest, nVotes, minVotes, maxWeight) {
  const discScore = disc == null ? 0 : Math.max(0, Math.min(1, disc / 0.4));
  if (interest == null || nVotes < minVotes) return Math.round(discScore * 1e4) / 1e4;
  const w = Math.min(maxWeight, nVotes / 50);
  return Math.round(((1 - w) * discScore + w * interest) * 1e4) / 1e4;
}
