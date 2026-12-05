"""Ciclo principal: elegir búsquedas, leer Marketplace, valorar, avisar y aprender."""
from __future__ import annotations

import logging
import random
import threading
import time
from collections import defaultdict

from .db import DB
from .learner import Learner, combined_score
from .parser import location_accepted, parse_card
from .pricing import PriceModel, discount

log = logging.getLogger(__name__)


class Engine:
    def __init__(self, cfg: dict, db: DB, notifier=None):
        self.cfg = cfg
        self.db = db
        self.notifier = notifier
        self.learner = Learner.from_state(db.get_state("learner"))
        self.lock = threading.RLock()  # el panel web y el ciclo comparten el motor

    # --- aprender qué búsquedas sirven -----------------------------------
    def choose_searches(self) -> list[dict]:
        """Muestreo de Thompson: prioriza búsquedas que dieron ofertas buenas o 👍,
        pero sigue probando las demás de vez en cuando."""
        searches = self.cfg["searches"]
        k = min(self.cfg.get("searches_per_cycle", len(searches)), len(searches))
        stats = self.db.search_stats()
        scored = []
        for s in searches:
            st = stats.get(s["name"])
            good = st["good"] if st else 0
            bad = st["bad"] if st else 0
            dull = max(0, (st["new"] if st else 0) - good) * 0.1
            scored.append((random.betavariate(good + 1, bad + dull + 1), s))
        scored.sort(key=lambda x: x[0], reverse=True)
        return [s for _, s in scored[:k]]

    # --- recolección -----------------------------------------------------
    def ingest(self, search_name: str, cards: list[dict]) -> tuple[int, list[str]]:
        bob = self.cfg["currency"]["bob_per_usd"]
        accept = self.cfg["location"].get("accept", [])
        lo, hi = self.cfg.get("min_price_usd") or 0, self.cfg.get("max_price_usd") or float("inf")
        seen, changed = 0, []
        for c in cards:
            item = parse_card(c.get("href", ""), c.get("text", ""), c.get("img"), bob)
            if not item or item.price_usd is None:
                continue
            if item.location and not location_accepted(item.location, accept):
                continue
            if not lo <= item.price_usd <= hi:
                continue
            seen += 1
            status = self.db.upsert_listing(item, search_name)
            if status in ("new", "price_drop"):
                changed.append(item.id)
        return seen, changed

    def run_cycle(self, scraper) -> dict:
        fb = self.cfg["facebook"]
        from .scraper import build_url

        per_search: dict[str, tuple[int, list[str]]] = defaultdict(lambda: (0, []))
        for search in self.choose_searches():
            for city in self.cfg["location"]["city_slugs"]:
                url = build_url(search, city, self.cfg)
                log.info("Buscando '%s' en %s", search["name"], city)
                cards = scraper.fetch(url)
                seen, changed = self.ingest(search["name"], cards)
                s0, c0 = per_search[search["name"]]
                per_search[search["name"]] = (s0 + seen, c0 + changed)
                log.info("  %d tarjetas, %d válidas, %d nuevas/rebajadas", len(cards), seen, len(changed))
                time.sleep(random.uniform(*fb["delay_seconds"]))

        self.rescore()
        threshold = self.cfg["alerts"]["min_score"]
        for name, (seen, changed) in per_search.items():
            good = sum(
                1 for i in changed
                if (r := self.db.get_listing(i)) and (r["score"] or 0) >= threshold and not r["suspicious"]
            )
            self.db.record_search_run(name, seen, len(changed), good)
        sent = self.notify_pending()
        return {"searches": len(per_search), "sent": sent}

    # --- valoración ------------------------------------------------------
    def rescore(self) -> int:
        with self.lock:
            return self._rescore()

    def _rescore(self) -> int:
        pc, lc = self.cfg["pricing"], self.cfg["learning"]
        rows = self.db.recent_listings(pc["lookback_days"])
        model = PriceModel(pc["min_samples"]).fit(r for r in rows if not r["suspicious"])
        n_votes = self.learner.n_votes
        updates = []
        for r in rows:
            fair, level, n = model.predict(r["brand"], r["model"], r["year"])
            d = discount(r["price_usd"], fair)
            suspicious = int(d is not None and d >= pc["suspicious_discount"])
            row = dict(r)
            row["discount"] = d
            interest = self.learner.predict(row) if n_votes >= lc["min_votes"] else None
            score = combined_score(None if suspicious else d, interest, n_votes,
                                   lc["min_votes"], lc["max_weight"])
            updates.append((fair, level, n, d, suspicious, interest, score, r["id"]))
        self.db.update_scores(updates)
        return len(updates)

    def is_alert(self, r) -> bool:
        a = self.cfg["alerts"]
        if r["notified"] or r["vote"] is not None or r["suspicious"]:
            return False
        if (r["score"] or 0) >= a["min_score"]:
            return True
        return r["discount"] is not None and r["discount"] >= a["min_discount"] and (
            r["interest"] is None or r["interest"] >= 0.5
        )

    def notify_pending(self, limit: int = 15) -> int:
        rows = self.db.query(
            "SELECT * FROM listings WHERE notified=0 AND vote IS NULL AND suspicious=0 "
            "ORDER BY score DESC LIMIT 200"
        )
        sent = 0
        for r in rows:
            if sent >= limit:
                break
            if not self.is_alert(r):
                continue
            if self.notifier:
                try:
                    self.notifier.send_listing(r)
                except Exception as e:
                    log.warning("No se pudo enviar a Telegram: %s", e)
                    continue
            self.db.mark_notified(r["id"])
            sent += 1
        return sent

    # --- aprendizaje por votos ------------------------------------------
    def vote(self, item_id: str, vote: int | None) -> bool:
        if self.db.set_vote(item_id, vote) is None:
            return False
        self.retrain()
        return True

    def retrain(self) -> None:
        with self.lock:
            self.learner.train(self.db.voted_listings())
            self.db.set_state("learner", self.learner.to_state())
            self._rescore()
