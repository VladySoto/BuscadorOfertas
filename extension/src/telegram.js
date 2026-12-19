// Avisos por Telegram con botones 👍 / 👎.

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = (v) => (v ? "$" + Math.round(v).toLocaleString("en-US") : "?");
// Muestra un monto (guardado en USD) en la moneda del anuncio.
const local = (usd, r, bob) =>
  r.currency === "BOB" && usd ? "Bs" + Math.round(usd * bob).toLocaleString("en-US") : money(usd);

export function formatListing(r, bob = 6.96) {
  const lines = [`<b>${esc(r.title || "Sin título")}</b>`];
  let price = esc(r.priceRaw);
  if (r.currency === "BOB") price += ` (≈ ${money(r.priceUsd)} USD)`;
  if (r.prevPriceUsd && r.priceUsd < r.prevPriceUsd) price += ` ⬇️ antes ${local(r.prevPriceUsd, r, bob)}`;
  lines.push(`💰 ${price}`);
  if (r.fairPrice) {
    const d = Math.round((r.discount || 0) * 100);
    lines.push(`📊 Precio justo ≈ ${local(r.fairPrice, r, bob)} (${r.fairLevel}, ${r.fairN} comparables) → ` +
      `<b>${d >= 0 ? "+" : ""}${d}%</b> ${d >= 0 ? "más barato" : "más caro"}`);
  }
  const det = [r.year, r.mileageKm ? `${r.mileageKm.toLocaleString("en-US")} km` : null, esc(r.location)]
    .filter(Boolean);
  if (det.length) lines.push("📍 " + det.join(" · "));
  if (r.source === "grupo") {
    lines.push(`👥 Grupo: ${esc(r.group)}${r.author ? ` · ${esc(r.author)}` : ""}`);
    const extra = (r.description || "").split("\n").slice(1).join(" ").trim();
    if (extra) lines.push(`<i>${esc(extra.slice(0, 220))}${extra.length > 220 ? "…" : ""}</i>`);
  }
  if (r.interest != null) lines.push(`🧠 Te gustaría: ${Math.round(r.interest * 100)}%`);
  lines.push(`⭐ Puntaje: ${Math.round((r.score || 0) * 100)}/100`);
  lines.push(r.url);
  return lines.join("\n");
}

function keyboard(id, vote) {
  return JSON.stringify({
    inline_keyboard: [[
      { text: vote === 1 ? "✅ Me interesa" : "👍 Me interesa", callback_data: `v:${id}:1` },
      { text: vote === -1 ? "✅ No me interesa" : "👎 No", callback_data: `v:${id}:-1` },
    ]],
  });
}

export class Telegram {
  constructor(token, chatId) {
    this.base = `https://api.telegram.org/bot${token}`;
    this.chatId = String(chatId);
  }

  async call(method, params) {
    const resp = await fetch(`${this.base}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    const data = await resp.json();
    if (!data.ok) throw new Error(`Telegram ${method}: ${data.description || resp.status}`);
    return data.result;
  }

  async sendListing(r, bob) {
    const text = formatListing(r, bob);
    const reply_markup = keyboard(r.id, r.vote);
    if (r.image && text.length <= 1000) {
      try {
        return await this.call("sendPhoto", {
          chat_id: this.chatId, photo: r.image, caption: text, parse_mode: "HTML", reply_markup,
        });
      } catch (_) { /* la imagen de FB puede haber expirado: enviar texto */ }
    }
    return this.call("sendMessage", {
      chat_id: this.chatId, text, parse_mode: "HTML", reply_markup, disable_web_page_preview: true,
    });
  }

  sendText(text) {
    return this.call("sendMessage", { chat_id: this.chatId, text });
  }

  // Lee los botones presionados. Devuelve { offset, votes: [[id, voto]] }.
  async pollVotes(offset) {
    const updates = await this.call("getUpdates", {
      offset, timeout: 0, allowed_updates: ["callback_query"],
    });
    const votes = [];
    for (const u of updates) {
      offset = Math.max(offset, u.update_id + 1);
      const cq = u.callback_query;
      if (!cq) continue;
      const chat = String(cq.message?.chat?.id ?? "");
      if (chat !== this.chatId) continue; // solo votos de tu chat
      const m = /^v:(\d+):(-?1)$/.exec(cq.data || "");
      if (!m) continue;
      const vote = Number(m[2]);
      votes.push([m[1], vote]);
      try {
        await this.call("answerCallbackQuery", { callback_query_id: cq.id, text: "¡Anotado! Aprendiendo de tu voto." });
        await this.call("editMessageReplyMarkup", {
          chat_id: chat, message_id: cq.message.message_id, reply_markup: keyboard(m[1], vote),
        });
      } catch (_) { /* no es grave */ }
    }
    return { offset, votes };
  }
}
