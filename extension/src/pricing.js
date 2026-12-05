// Aprende el precio justo de cada auto a partir de todos los anuncios vistos.
//
// Jerarquía (de más precisa a más general):
//   1. Misma marca + modelo + año: mediana.
//   2. Misma marca + modelo: regresión log(precio) ~ año (aprende la depreciación).
//   3. Misma marca: regresión log(precio) ~ año.
// Cada nivel exige un mínimo de anuncios comparables.

const BASE_YEAR = 2015;

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (!n) return null;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;

// Quita valores atípicos (precios falsos, repuestos, errores de tipeo).
function madKeep(values, k = 3) {
  if (values.length < 4) return values.map(() => true);
  const med = median(values);
  const mad = median(values.map((v) => Math.abs(v - med))) || 1e-9;
  return values.map((v) => Math.abs(v - med) / mad <= k);
}

function fit(points, minSamples) {
  if (points.length < minSamples) return null;
  const keep = madKeep(points.map(([, p]) => Math.log(p)));
  points = points.filter((_, i) => keep[i]);
  if (points.length < minSamples) return null;
  const med = median(points.map(([, p]) => p));
  const withYear = points.filter(([y]) => y).map(([y, p]) => [y, Math.log(p)]);
  const years = new Set(withYear.map(([y]) => y));
  let a, b;
  if (withYear.length >= minSamples && years.size >= 2) {
    const mx = mean(withYear.map(([y]) => y));
    const my = mean(withYear.map(([, lp]) => lp));
    let sxx = 0, sxy = 0;
    for (const [y, lp] of withYear) {
      sxx += (y - mx) ** 2;
      sxy += (y - mx) * (lp - my);
    }
    b = sxx ? sxy / sxx : 0;
    b = Math.max(0, Math.min(0.25, b)); // un auto más nuevo no vale menos; tope 25%/año
    a = my + b * (BASE_YEAR - mx);
  } else {
    b = 0;
    a = Math.log(med);
  }
  return {
    n: points.length,
    predict: (year) => (year ? Math.exp(a + b * (year - BASE_YEAR)) : med),
  };
}

export class PriceModel {
  constructor(minSamples = 5) {
    this.minSamples = minSamples;
    this.exact = new Map();
    this.byModel = new Map();
    this.byBrand = new Map();
  }

  fit(listings) {
    const exact = new Map(), model = new Map(), brand = new Map();
    const push = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));
    for (const r of listings) {
      const p = r.priceUsd;
      if (!p || p <= 0 || !r.brand) continue;
      push(brand, r.brand, [r.year, p]);
      if (r.model) {
        push(model, `${r.brand}|${r.model}`, [r.year, p]);
        if (r.year) push(exact, `${r.brand}|${r.model}|${r.year}`, p);
      }
    }
    for (const [k, prices] of exact) {
      const keep = madKeep(prices);
      const kept = prices.filter((_, i) => keep[i]);
      if (kept.length >= this.minSamples) this.exact.set(k, [median(kept), kept.length]);
    }
    for (const [k, pts] of model) {
      const f = fit(pts, this.minSamples);
      if (f) this.byModel.set(k, f);
    }
    for (const [k, pts] of brand) {
      const f = fit(pts, this.minSamples);
      if (f) this.byBrand.set(k, f);
    }
    return this;
  }

  // Devuelve { fair, level, n }.
  predict(brand, model, year) {
    const ek = `${brand}|${model}|${year}`;
    if (brand && model && year && this.exact.has(ek)) {
      const [fair, n] = this.exact.get(ek);
      return { fair, level: "modelo+año", n };
    }
    const mk = `${brand}|${model}`;
    if (brand && model && this.byModel.has(mk)) {
      const f = this.byModel.get(mk);
      return { fair: f.predict(year), level: "modelo", n: f.n };
    }
    if (brand && this.byBrand.has(brand)) {
      const f = this.byBrand.get(brand);
      return { fair: f.predict(year), level: "marca", n: f.n };
    }
    return { fair: null, level: null, n: 0 };
  }
}

// Fracción por debajo del precio justo (0.2 = 20% más barato).
export function discount(price, fair) {
  if (!price || !fair) return null;
  return Math.round((1 - price / fair) * 10000) / 10000;
}
