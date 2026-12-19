// Precio justo para cualquier producto: compara con anuncios de título parecido.
//
// Cada título se convierte en palabras clave ("iphone", "13", "128gb"...). Las
// palabras raras pesan más que las comunes (IDF). Para cada anuncio se buscan los
// más parecidos (similitud coseno) y su mediana de precio es el precio justo.

import { normalize } from "./parser.js";
import { median } from "./pricing.js";

const FILLER = new Set([
  "de", "del", "la", "el", "los", "las", "en", "y", "o", "con", "sin", "por", "para", "a", "al",
  "se", "un", "una", "vende", "vendo", "venta", "remato", "remate", "oferta", "ocasion", "precio",
  "negociable", "barato", "barata", "excelente", "impecable", "buen", "buena", "estado", "como",
  "lindo", "linda", "bs", "usd", "us", "solo", "super", "full", "liquido", "liquidacion", "todo",
  "incluye", "mas", "muy", "the", "and", "for", "with",
  // relleno típico de publicaciones en grupos
  "urgente", "viaje", "funciona", "perfecto", "perfectamente", "efectivo", "entrega", "entregas",
  "envio", "envios", "delivery", "zona", "interesados", "interesado", "inbox", "info",
  "whatsapp", "wsp", "cel", "llamar", "escribir", "detalles", "garantia", "nada", "todo", "esta",
  "estan", "tiene", "trae", "mi", "mis", "su", "sus", "es", "que", "por", "pero", "ya", "hoy",
]);

export function keywords(title) {
  const norm = normalize(title)
    // "128 gb" -> "128gb", "55 pulgadas" -> "55pulgadas"
    .replace(/\b(\d+)\s(gb|tb|mb|mah|w|hp|cc|pulgadas|pulg|kg|lt|l)\b/g, "$1$2");
  const out = new Set();
  for (const t of norm.split(" ")) {
    if (t.length >= 2 && !FILLER.has(t)) out.add(t);
    else if (/^\d$/.test(t)) out.add(t); // "iphone 8", "ps 5"
  }
  return [...out];
}

export class SimilarityModel {
  constructor({ minSamples = 5, minSim = 0.5, k = 12 } = {}) {
    Object.assign(this, { minSamples, minSim, k });
  }

  // listings: [{id, title, priceUsd}]
  fit(listings) {
    this.docs = listings.filter((r) => r.priceUsd > 0 && r.title).map((r) => ({
      id: r.id, price: r.priceUsd, kw: keywords(r.title),
    }));
    const df = new Map();
    for (const d of this.docs) for (const t of d.kw) df.set(t, (df.get(t) || 0) + 1);
    const n = this.docs.length;
    // Palabras que aparecen en un solo anuncio no sirven para comparar
    // ("urgente remato por viaje…"): se ignoran.
    this.idf = new Map([...df].filter(([, c]) => c >= 2)
      .map(([t, c]) => [t, Math.log((n + 1) / (c + 1)) + 1]));
    for (const d of this.docs) d.kw = d.kw.filter((t) => this.idf.has(t));
    this.index = new Map();
    for (const d of this.docs) {
      d.norm = Math.sqrt(d.kw.reduce((s, t) => s + this.idf.get(t) ** 2, 0)) || 1;
      for (const t of d.kw) {
        if (!this.index.has(t)) this.index.set(t, []);
        this.index.get(t).push(d);
      }
    }
    return this;
  }

  // Devuelve { fair, level, n } usando los anuncios más parecidos (sin contar el mismo).
  predict(r) {
    const empty = { fair: null, level: null, n: 0 };
    if (!r.title || !this.docs?.length) return empty;
    const kw = keywords(r.title).filter((t) => this.idf.has(t));
    if (!kw.length) return empty;
    const myNorm = Math.sqrt(kw.reduce((s, t) => s + this.idf.get(t) ** 2, 0));
    const dot = new Map();
    for (const t of kw) {
      const w = this.idf.get(t) ** 2;
      for (const d of this.index.get(t)) {
        if (d.id === r.id) continue;
        dot.set(d, (dot.get(d) || 0) + w);
      }
    }
    const near = [...dot]
      .map(([d, s]) => [d, s / (d.norm * myNorm)])
      .filter(([, sim]) => sim >= this.minSim)
      .sort((a, b) => b[1] - a[1])
      .slice(0, this.k);
    if (near.length < this.minSamples) return empty;
    // Quitar precios atípicos (en escala logarítmica).
    const logs = near.map(([d]) => Math.log(d.price));
    const med = median(logs);
    const mad = median(logs.map((v) => Math.abs(v - med))) || 1e-9;
    const kept = near.filter((_, i) => Math.abs(logs[i] - med) / mad <= 3);
    if (kept.length < this.minSamples) return empty;
    return { fair: median(kept.map(([d]) => d.price)), level: "similares", n: kept.length };
  }
}
