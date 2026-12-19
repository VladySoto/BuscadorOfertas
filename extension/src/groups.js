// Publicaciones de grupos de compra-venta de Facebook.
//
// A diferencia de Marketplace, en un grupo cada publicación es texto libre:
// "Vendo iPhone 13 128gb, batería 90%, precio 3.500 Bs, entrega en El Alto".
// Aquí se saca el título, el precio y la descripción, y se decide a qué
// búsqueda corresponde.

import { normalize, parseNumber, parseTitle, toUsd } from "./parser.js";

// Precio con moneda: "Bs 3.500", "3500bs", "$us 8.500", "8500 dólares", "1.200 bolivianos".
// El número termina en dígito ("2014," no cuenta) y la moneda de atrás no puede ir
// seguida de otro número ("2014, $us 15.500" -> el precio es 15.500, no 2014).
const MONEY_RE = new RegExp(
  "(?:^|[^\\w$])(bs\\.?|bob|\\$us|us\\$|usd|\\$)\\s?(\\d(?:[\\d.,]*\\d)?)" +
  "|(\\d(?:[\\d.,]*\\d)?)\\s?(bs\\b\\.?|bob\\b|\\$us|usd\\b|\\$|bolivianos\\b|d[oó]lares\\b)(?!\\s?\\d)",
  "gi",
);
// Precio sin moneda: "precio 3500", "precio: 8.500", "a solo 2500".
const PRICE_WORD_RE = /\b(?:precio|valor|costo|a solo|solo a|a tan solo)\s*[:=]?\s*(\d[\d.,]{2,})(?!\s*(?:gb|tb|mb|km|mah|cc|w\b|%|pulg))/i;

// Publicaciones de quien quiere comprar o alquilar, no vender.
const WANTED_RE = /^\s*(busco|buscamos|compro|compramos|necesito|necesitamos|se busca|alguien (?:que )?(?:venda|tenga))\b/i;

// Líneas de la interfaz de Facebook que no son parte de la publicación.
const UI_LINE_RE = new RegExp(
  "^(me gusta|comentar|compartir|enviar|enviar mensaje|responder|seguir|unirte|unirse|" +
  "ver m[aá]s|ver menos|ver traducci[oó]n|escribe un comentario.*|escribe una respuesta.*|" +
  "todas las reacciones:?|m[aá]s relevantes|\\d+ comentarios?|\\d+ veces compartido|" +
  "like|comment|share|send|see more|see translation|write a comment.*|" +
  "publicaci[oó]n destacada|nuevo miembro|administrador|moderador|colaborador destacado|" +
  "\\d+\\s?(?:min|h|d|sem|a|m|s)|ahora|justo ahora|ayer.*|hace .*|[·•]|\\d+)$",
  "i",
);

export function isWantedAd(text) {
  return WANTED_RE.test(text || "");
}

// Primer precio que aparezca en el texto, con moneda o con la palabra "precio".
// `defaultCurrency` se usa cuando no dice la moneda (autos en $us, lo demás en Bs).
export function parsePostPrice(text, defaultCurrency = "BOB") {
  text = text || "";
  MONEY_RE.lastIndex = 0;
  let m;
  while ((m = MONEY_RE.exec(text))) {
    const cur = (m[1] || m[4] || "").toLowerCase();
    const amount = parseNumber(m[2] || m[3]);
    if (!amount) continue;
    const currency = cur.startsWith("bs") || cur === "bob" || cur.startsWith("boliv") ? "BOB" : "USD";
    return { amount, currency, raw: m[0].trim() };
  }
  const w = PRICE_WORD_RE.exec(text);
  if (w) {
    const amount = parseNumber(w[1]);
    if (amount) return { amount, currency: defaultCurrency, raw: w[0].trim() };
  }
  return { amount: null, currency: null, raw: "" };
}

// Quita autor, horas, botones y contadores; deja solo el texto de la publicación.
export function cleanPostLines(text, author = "", group = "") {
  const skip = new Set([normalize(author), normalize(group)].filter(Boolean));
  return (text || "")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l && !/^[\p{P}\p{S}\s]+$/u.test(l) && !UI_LINE_RE.test(l) && !skip.has(normalize(l)));
}

const KEEP_SHORT = new Set(["4x4", "ps4", "ps5", "tv", "pc"]);

// ¿La publicación corresponde a esta búsqueda? Deben aparecer todas sus palabras.
export function matchesSearch(text, search) {
  if (!search || !search.query) return false;
  const hay = ` ${normalize(text).replace(/(\d)\s(gb|tb)\b/g, "$1$2")} `;
  const words = normalize(search.query).replace(/(\d)\s(gb|tb)\b/g, "$1$2").split(" ")
    .filter((w) => w.length >= 2 || /\d/.test(w) || KEEP_SHORT.has(w));
  if (!words.length) return false;
  // Coincidencia por palabra completa, permitiendo plural simple ("laptop" ~ "laptops").
  return words.every((w) => new RegExp(`[^a-z0-9]${w.replace(/[$]/g, "\\$")}(es|s)?[^a-z0-9]`).test(hay));
}

export function normalizeGroup(input) {
  const s = String(input || "").trim();
  const m = /groups\/([^/?#\s]+)/i.exec(s);
  const slug = m ? m[1] : /^[\w.-]+$/.test(s) ? s : null;
  return slug && !["feed", "joins", "discover", "search"].includes(slug.toLowerCase()) ? slug : null;
}

export function groupFeedUrl(slug) {
  return `https://www.facebook.com/groups/${encodeURIComponent(slug)}/?sorting_setting=CHRONOLOGICAL`;
}

function hashText(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// Convierte una publicación extraída de la página en un anuncio.
// post: { postId, href, text, author, img, itemId }
export function parsePost(post, { kind = "otro", bob = 6.96, group = {} } = {}) {
  const lines = cleanPostLines(post.text, post.author, group.name);
  if (!lines.length) return null;
  const body = lines.join("\n");
  const { amount, currency, raw } = parsePostPrice(body, kind === "auto" ? "USD" : "BOB");

  // Título: la primera línea que no sea solo el precio.
  let title = lines.find((l) => l.replace(raw, "").replace(/[^\p{L}\p{N}]/gu, "").length >= 3) || lines[0];
  // Publicaciones largas: cortar en la primera pausa ("…por viaje, todo funciona…").
  if (title.length > 60) {
    const cut = title.slice(20).search(/[,.;!?]\s/);
    if (cut >= 0) title = title.slice(0, 20 + cut);
  }
  if (title.length > 90) title = title.slice(0, 87).replace(/\s+\S*$/, "") + "…";

  // Las publicaciones "en venta" de un grupo enlazan al artículo de Marketplace:
  // usar ese id evita duplicados si también aparece en Marketplace.
  let id, url;
  if (post.itemId) {
    id = post.itemId;
    url = `https://www.facebook.com/marketplace/item/${post.itemId}/`;
  } else if (post.postId) {
    id = `g:${post.postId}`;
    url = post.href || `https://www.facebook.com/groups/${group.slug}/posts/${post.postId}/`;
  } else {
    id = `g:${group.slug}:${hashText(normalize(body).slice(0, 300))}`;
    url = post.href || groupFeedUrl(group.slug);
  }

  const { brand, model, year } = kind === "auto"
    ? parseTitle(body.slice(0, 200))
    : { brand: null, model: null, year: null };
  return {
    id, url, title,
    description: body.slice(0, 600),
    priceRaw: raw, price: amount, currency,
    priceUsd: toUsd(amount, currency, bob),
    brand, model, year, mileageKm: null,
    location: "", image: post.img || null,
    source: "grupo", group: group.name || group.slug, groupSlug: group.slug,
    author: post.author || "",
  };
}

// Se ejecuta DENTRO de la página del grupo (chrome.scripting): baja por el feed,
// abre los "Ver más" y devuelve las publicaciones visibles.
export async function extractGroupPosts(scrolls) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (location.pathname.includes("/login") || document.querySelector("input[name='pass']")) {
    return { loggedOut: true, posts: [] };
  }
  for (let i = 0; i < 40 && !document.querySelector("[role='article']"); i++) await wait(500);

  const ID_RES = [
    /\/groups\/[^/]+\/(?:posts|permalink)\/(\d+)/,
    /[?&](?:story_fbid|multi_permalinks)=(\w+)/,
    /\/posts\/(pfbid\w+)/,
  ];
  const topArticles = () => [...document.querySelectorAll("[role='article']")]
    .filter((a) => !a.parentElement || !a.parentElement.closest("[role='article']"));

  const posts = new Map();
  const read = async (art) => {
    // Los comentarios también son [role=article] dentro de la publicación: ocultarlos
    // mientras se lee, para no tomar el precio de un comentario.
    const nested = [...art.querySelectorAll("[role='article']")];
    const prev = nested.map((n) => n.style.display);
    nested.forEach((n) => { n.style.display = "none"; });
    try { await readOne(art); } finally { nested.forEach((n, i) => { n.style.display = prev[i]; }); }
  };
  const readOne = async (art) => {
    // Expandir "Ver más" para leer la publicación completa.
    for (const b of art.querySelectorAll("[role='button']")) {
      if (b.closest("[role='article']") !== art) continue;
      if (/^(ver más|see more)$/i.test((b.innerText || "").trim())) { b.click(); await wait(150); }
    }
    let postId = null, href = null, itemId = null;
    const scan = () => {
      for (const a of art.querySelectorAll("a[href]")) {
        if (a.closest("[role='article']") !== art) continue; // enlaces de comentarios
        const h = a.getAttribute("href") || "";
        const item = /\/marketplace\/item\/(\d+)/.exec(h);
        if (item) itemId = itemId || item[1];
        for (const re of ID_RES) {
          const m = re.exec(h);
          if (m && !postId) { postId = m[1]; href = new URL(h, location.origin).href.split("?")[0]; }
        }
      }
    };
    scan();
    if (!postId) {
      // Facebook completa el enlace de la hora recién al pasar el mouse.
      for (const a of art.querySelectorAll("a[href='#'], a[href^='?'], a[role='link']")) {
        a.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        a.dispatchEvent(new FocusEvent("focus"));
      }
      await wait(250);
      scan();
    }
    const author = (art.querySelector("h2, h3, h4, strong") || {}).innerText || "";
    const img = [...art.querySelectorAll("img")].find((i) => (i.naturalWidth || i.width) >= 120);
    const text = (art.innerText || "").slice(0, 3000);
    const key = postId || itemId || text.slice(0, 200);
    if (text.trim()) posts.set(key, { postId, href, itemId, author: author.trim(), text, img: img ? img.src : null });
  };

  const done = new Set();
  for (let i = 0; i <= scrolls; i++) {
    for (const art of topArticles()) {
      if (done.has(art)) continue;
      done.add(art);
      await read(art);
    }
    if (i < scrolls) {
      window.scrollBy(0, 2500 + Math.random() * 1500);
      await wait(1800 + Math.random() * 2000);
    }
  }
  const groupName = document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*[|·]\s*Facebook\s*$/i, "").trim().replace(/^facebook$/i, "");
  return { loggedOut: false, groupName, posts: [...posts.values()] };
}

// Se ejecuta DENTRO de facebook.com/groups/joins: lista tus grupos.
export async function extractMyGroups(scrolls) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (location.pathname.includes("/login") || document.querySelector("input[name='pass']")) {
    return { loggedOut: true, groups: [] };
  }
  await wait(2500);
  const groups = new Map();
  const skip = new Set(["feed", "joins", "discover", "create", "search", "notifications", "category"]);
  for (let i = 0; i <= scrolls; i++) {
    for (const a of document.querySelectorAll("a[href*='/groups/']")) {
      const m = /\/groups\/([^/?#]+)\/?(?:[?#]|$)/.exec(a.getAttribute("href") || "");
      const name = (a.innerText || "").split("\n")[0].trim();
      if (m && !skip.has(m[1]) && name && name.length > 1 && !groups.has(m[1])) groups.set(m[1], name);
    }
    window.scrollBy(0, 3000);
    await wait(1500);
  }
  return { loggedOut: false, groups: [...groups].map(([slug, name]) => ({ slug, name })) };
}
