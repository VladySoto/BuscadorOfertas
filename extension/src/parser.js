// Convierte el texto de una tarjeta de Marketplace en datos estructurados.

export const BRANDS = {
  toyota: "toyota", nissan: "nissan", suzuki: "suzuki", mitsubishi: "mitsubishi",
  hyundai: "hyundai", kia: "kia", chevrolet: "chevrolet", chevy: "chevrolet",
  ford: "ford", volkswagen: "volkswagen", vw: "volkswagen", honda: "honda",
  mazda: "mazda", subaru: "subaru", isuzu: "isuzu", jeep: "jeep",
  renault: "renault", peugeot: "peugeot", bmw: "bmw", mercedes: "mercedes-benz",
  "mercedes benz": "mercedes-benz", benz: "mercedes-benz", audi: "audi",
  lexus: "lexus", daihatsu: "daihatsu", chery: "chery", jac: "jac",
  geely: "geely", "great wall": "great wall", changan: "changan", byd: "byd",
  dfsk: "dfsk", foton: "foton", jmc: "jmc", dongfeng: "dongfeng",
  haval: "haval", mg: "mg", volvo: "volvo", "land rover": "land rover",
  hino: "hino", fiat: "fiat", citroen: "citroen", dodge: "dodge", ram: "ram",
  gmc: "gmc", mahindra: "mahindra", ssangyong: "ssangyong", tata: "tata",
  lifan: "lifan", baic: "baic", kinglong: "kinglong", shineray: "shineray",
  jetour: "jetour", faw: "faw", zotye: "zotye", brilliance: "brilliance",
};

const BRAND_ALIASES = Object.keys(BRANDS).sort((a, b) => b.length - a.length);

const MULTIWORD_MODELS = new Set([
  "land cruiser", "grand vitara", "grand cherokee", "rav 4", "town ace", "lite ace",
  "hi ace", "corolla cross", "yaris cross", "x trail", "cr v", "hr v", "santa fe",
  "grand i10", "fj cruiser", "4 runner", "range rover", "new sentra",
]);

export const STOPWORDS = new Set([
  "de", "del", "la", "el", "en", "y", "con", "por", "para", "a", "se", "vende", "vendo",
  "auto", "autos", "venta", "remato", "oferta", "ocasion", "km", "modelo",
  "ano", "bs", "usd", "us", "precio", "buen", "estado", "lindo", "linda",
]);

const PRICE_RE =
  /(Bs\.?|BOB|\$us|\$US|US\$|USD|\$)\s?(\d[\d.,]*)|(\d[\d.,]*)\s?(Bs\.?|BOB|USD|\$us)/i;
const YEAR_RE = /\b(19[6-9]\d|20[0-3]\d)\b/;
const KM_RE = /(\d[\d.,]*)\s*(k|mil)?\s*(km|kilómetros|kilometros)\b/i;
const ITEM_ID_RE = /\/marketplace\/item\/(\d+)/;

export function normalize(s) {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9$ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseNumber(s) {
  s = (s || "").trim().replace(/[.,]+$/, "");
  if (!s) return null;
  const parts = s.split(/[.,]/);
  if (parts.length === 1) return Number(parts[0]);
  // "85.000" / "85,000" / "1.250.000" -> separadores de miles
  if (parts.slice(1).every((p) => p.length === 3)) return Number(parts.join(""));
  // "85000.50" -> decimales
  return Number(parts.slice(0, -1).join("") + "." + parts[parts.length - 1]);
}

export function parsePrice(text) {
  const m = PRICE_RE.exec(text || "");
  if (!m) return { amount: null, currency: null, raw: "" };
  const cur = (m[1] || m[4] || "").toLowerCase();
  const amount = parseNumber(m[2] || m[3] || "");
  const currency = cur.startsWith("bs") || cur === "bob" ? "BOB" : "USD";
  return { amount, currency, raw: m[0] };
}

export function toUsd(amount, currency, bobPerUsd) {
  if (amount == null) return null;
  return currency === "BOB" ? Math.round((amount / bobPerUsd) * 100) / 100 : amount;
}

export function parseMileage(text) {
  const m = KM_RE.exec(text || "");
  if (!m) return null;
  let n = parseNumber(m[1]);
  if (n == null) return null;
  if (m[2]) n *= 1000; // "120K km" / "120 mil km"
  return Math.round(n);
}

export function parseTitle(title) {
  const norm = normalize((title || "").replace(/-/g, " "));
  const ym = YEAR_RE.exec(norm);
  const year = ym ? Number(ym[1]) : null;

  let brand = null;
  let rest = "";
  for (const alias of BRAND_ALIASES) {
    const re = new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
    const m = re.exec(norm);
    if (m) {
      brand = BRANDS[alias];
      rest = norm.slice(m.index + m[0].length);
      break;
    }
  }

  let model = null;
  if (brand) {
    const tokens = rest.split(" ").filter((t) => t && !YEAR_RE.test(t) && !STOPWORDS.has(t));
    if (tokens.length) {
      const two = tokens.slice(0, 2).join(" ");
      const three = tokens.slice(0, 3).join(" ");
      model = MULTIWORD_MODELS.has(three) ? three : MULTIWORD_MODELS.has(two) ? two : tokens[0];
      model = model.replace(/ /g, ""); // "rav 4" -> "rav4"
    }
  }
  return { brand, model, year };
}

function isPriceLine(line) {
  const m = PRICE_RE.exec(line);
  return !!m && line.length <= 25 && m[0].length >= line.trim().length * 0.6;
}

// Interpreta una tarjeta (href + innerText) de Marketplace.
export function parseCard(href, text, image, bobPerUsd) {
  const m = ITEM_ID_RE.exec(href || "");
  if (!m) return null;
  const id = m[1];
  const lines = (text || "").split("\n").map((l) => l.trim()).filter(Boolean);

  let price = null, currency = null, priceRaw = "";
  let title = "", location = "", mileage = null;
  for (const ln of lines) {
    if (isPriceLine(ln)) {
      if (price == null) ({ amount: price, currency, raw: priceRaw } = parsePrice(ln));
      continue; // precios extra = precio anterior tachado
    }
    const km = parseMileage(ln);
    if (km != null && ln.length <= 30) {
      mileage = km;
      continue;
    }
    if (!title) title = ln;
    else if (!location) location = ln;
  }
  if (lines.length && /^(gratis|free)$/i.test(lines[0])) {
    price = 0; currency = "BOB"; priceRaw = lines[0];
  }

  const { brand, model, year } = parseTitle(title);
  return {
    id,
    url: `https://www.facebook.com/marketplace/item/${id}/`,
    title, priceRaw, price, currency,
    priceUsd: toUsd(price, currency, bobPerUsd),
    brand, model, year, mileageKm: mileage, location, image: image || null,
  };
}

export function locationAccepted(location, accept) {
  if (!accept || !accept.length) return true;
  const loc = normalize(location);
  return accept.some((a) => loc.includes(normalize(a)));
}
