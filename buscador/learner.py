"""Aprende tus gustos a partir de tus votos (👍 / 👎).

Regresión logística sencilla sobre características del anuncio (marca, modelo,
año, rango de precio, kilometraje, zona, palabras del título y descuento).
Se reentrena con todos los votos cada vez que cambian: con cientos de votos
tarda milisegundos y no necesita librerías externas.
"""
from __future__ import annotations

import math
import random

from .parser import STOPWORDS, normalize


def features(r) -> dict[str, float]:
    f: dict[str, float] = {"bias": 1.0}
    if r["brand"]:
        f[f"marca={r['brand']}"] = 1.0
        if r["model"]:
            f[f"modelo={r['brand']} {r['model']}"] = 1.0
    if r["year"]:
        f[f"año={r['year'] // 5 * 5}s"] = 1.0
        f["año (más nuevo)"] = (r["year"] - 2012) / 10
    if r["price_usd"]:
        bucket = int(math.log2(max(r["price_usd"], 1000) / 1000))
        f[f"precio~{1000 * 2 ** bucket}usd"] = 1.0
    if r["mileage_km"] is not None:
        f[f"km~{min(r['mileage_km'] // 50000 * 50, 300)}k"] = 1.0
    loc = normalize(r["location"] or "")
    if "el alto" in loc:
        f["zona=el alto"] = 1.0
    elif "la paz" in loc:
        f["zona=la paz"] = 1.0
    for tok in set(normalize(r["title"] or "").split()):
        if len(tok) > 2 and not tok.isdigit() and tok not in STOPWORDS:
            f[f"palabra={tok}"] = 1.0
    d = r["discount"]
    if d is not None:
        f["descuento (más barato)"] = max(-0.5, min(0.6, d)) * 2
    return f


def _sigmoid(z: float) -> float:
    if z < -30:
        return 0.0
    if z > 30:
        return 1.0
    return 1 / (1 + math.exp(-z))


class Learner:
    def __init__(self, weights: dict[str, float] | None = None, n_votes: int = 0):
        self.w = dict(weights or {})
        self.n_votes = n_votes

    def predict(self, r) -> float:
        return _sigmoid(sum(self.w.get(k, 0.0) * v for k, v in features(r).items()))

    def train(self, rows, epochs: int = 60, lr: float = 0.15, l2: float = 0.01, seed: int = 7):
        data = [(features(r), 1.0 if r["vote"] > 0 else 0.0) for r in rows if r["vote"]]
        self.n_votes = len(data)
        self.w = {}
        rnd = random.Random(seed)
        for _ in range(epochs):
            rnd.shuffle(data)
            for x, y in data:
                p = _sigmoid(sum(self.w.get(k, 0.0) * v for k, v in x.items()))
                g = p - y
                for k, v in x.items():
                    w = self.w.get(k, 0.0)
                    self.w[k] = w - lr * (g * v + (l2 * w if k != "bias" else 0.0))
        return self

    def top_features(self, n: int = 10) -> tuple[list, list]:
        items = sorted(((k, w) for k, w in self.w.items() if k != "bias"), key=lambda kv: kv[1])
        likes = [kv for kv in reversed(items[-n:]) if kv[1] > 0]
        dislikes = [kv for kv in items[:n] if kv[1] < 0]
        return likes, dislikes

    def to_state(self) -> dict:
        return {"weights": self.w, "n_votes": self.n_votes}

    @classmethod
    def from_state(cls, state: dict | None) -> "Learner":
        state = state or {}
        return cls(state.get("weights"), state.get("n_votes", 0))


def combined_score(disc: float | None, interest: float | None, n_votes: int,
                   min_votes: int, max_weight: float) -> float:
    """Puntaje 0-1: mezcla del descuento con tus preferencias aprendidas.

    Con pocos votos manda el descuento; a medida que votas, tus preferencias
    pesan más (hasta max_weight).
    """
    disc_score = 0.0 if disc is None else max(0.0, min(1.0, disc / 0.4))
    if interest is None or n_votes < min_votes:
        return round(disc_score, 4)
    w = min(max_weight, n_votes / 50)
    return round((1 - w) * disc_score + w * interest, 4)
