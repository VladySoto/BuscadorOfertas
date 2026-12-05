"""Avisos por Telegram con botones 👍 / 👎 para enseñarle al sistema."""
from __future__ import annotations

import html
import json
import logging

import requests

log = logging.getLogger(__name__)


def format_listing(r) -> str:
    def money(v):
        return f"${v:,.0f}" if v else "?"

    lines = [f"<b>{html.escape(r['title'] or 'Sin título')}</b>"]
    price = html.escape(r["price_raw"] or "")
    if r["currency"] == "BOB":
        price += f" (≈ {money(r['price_usd'])} USD)"
    if r["prev_price_usd"] and r["price_usd"] and r["price_usd"] < r["prev_price_usd"]:
        price += f" ⬇️ antes {money(r['prev_price_usd'])}"
    lines.append(f"💰 {price}")
    if r["fair_price"]:
        d = (r["discount"] or 0) * 100
        lines.append(
            f"📊 Precio justo ≈ {money(r['fair_price'])} ({r['fair_level']}, {r['fair_n']} comparables)"
            f" → <b>{d:+.0f}%</b> {'más barato' if d >= 0 else 'más caro'}"
        )
    details = []
    if r["year"]:
        details.append(str(r["year"]))
    if r["mileage_km"]:
        details.append(f"{r['mileage_km']:,} km")
    if r["location"]:
        details.append(html.escape(r["location"]))
    if details:
        lines.append("🚗 " + " · ".join(details))
    if r["interest"] is not None:
        lines.append(f"🧠 Te gustaría: {r['interest'] * 100:.0f}%")
    lines.append(f"⭐ Puntaje: {(r['score'] or 0) * 100:.0f}/100")
    lines.append(r["url"])
    return "\n".join(lines)


class Telegram:
    def __init__(self, token: str, chat_id: str):
        self.base = f"https://api.telegram.org/bot{token}"
        self.chat_id = str(chat_id)

    def _call(self, method: str, _http_timeout: float = 30, **params):
        resp = requests.post(f"{self.base}/{method}", data=params, timeout=_http_timeout)
        data = resp.json()
        if not data.get("ok"):
            raise RuntimeError(f"Telegram {method}: {data}")
        return data["result"]

    @staticmethod
    def _keyboard(item_id: str, vote: int | None = None) -> str:
        like = "✅ Me interesa" if vote == 1 else "👍 Me interesa"
        dislike = "✅ No me interesa" if vote == -1 else "👎 No"
        return json.dumps({"inline_keyboard": [[
            {"text": like, "callback_data": f"v:{item_id}:1"},
            {"text": dislike, "callback_data": f"v:{item_id}:-1"},
        ]]})

    def send_listing(self, r) -> None:
        text = format_listing(r)
        kb = self._keyboard(r["id"], r["vote"])
        if r["image"] and len(text) <= 1000:
            try:
                self._call("sendPhoto", chat_id=self.chat_id, photo=r["image"], caption=text,
                           parse_mode="HTML", reply_markup=kb)
                return
            except Exception as e:  # la imagen de FB puede haber expirado
                log.debug("sendPhoto falló, envío texto: %s", e)
        self._call("sendMessage", chat_id=self.chat_id, text=text, parse_mode="HTML",
                   reply_markup=kb, disable_web_page_preview="true")

    def send_text(self, text: str) -> None:
        self._call("sendMessage", chat_id=self.chat_id, text=text)

    def poll_votes(self, offset: int, timeout: int = 20) -> tuple[int, list[tuple[str, int]]]:
        """Lee los botones presionados. Devuelve (nuevo_offset, [(id, voto)])."""
        updates = self._call(
            "getUpdates", _http_timeout=timeout + 10, offset=offset, timeout=timeout,
            allowed_updates=json.dumps(["callback_query"]),
        )
        votes = []
        for u in updates:
            offset = max(offset, u["update_id"] + 1)
            cq = u.get("callback_query")
            if not cq:
                continue
            chat = str(cq.get("message", {}).get("chat", {}).get("id", ""))
            if chat != self.chat_id:
                continue  # solo aceptar votos de tu chat
            try:
                _, item_id, v = cq["data"].split(":")
                vote = int(v)
            except (KeyError, ValueError):
                continue
            votes.append((item_id, vote))
            try:
                self._call("answerCallbackQuery", callback_query_id=cq["id"],
                           text="¡Anotado! Aprendiendo de tu voto.")
                self._call("editMessageReplyMarkup", chat_id=chat,
                           message_id=cq["message"]["message_id"],
                           reply_markup=self._keyboard(item_id, vote))
            except Exception as e:
                log.debug("No se pudo actualizar el mensaje: %s", e)
        return offset, votes
