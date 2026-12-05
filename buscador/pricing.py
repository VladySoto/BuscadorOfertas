"""Aprende el precio justo de cada auto a partir de todos los anuncios vistos.

Jerarquía (de más precisa a más general):
  1. Misma marca + modelo + año: mediana.
  2. Misma marca + modelo: regresión log(precio) ~ año (captura depreciación).
  3. Misma marca: regresión log(precio) ~ año.
Cada nivel exige un mínimo de anuncios comparables; si no hay suficientes,
el anuncio queda "sin referencia" hasta que el sistema vea más.
"""
from __future__ import annotations

import math
import statistics
from collections import defaultdict
from dataclasses import dataclass

BASE_YEAR = 2015


@dataclass
class Fit:
    a: float          # log(precio) en BASE_YEAR
    b: float          # cambio de log(precio) por año
    n: int
    median: float

    def predict(self, year: int | None) -> float:
        if year is None:
            return self.median
        return math.exp(self.a + self.b * (year - BASE_YEAR))


def _mad_filter(values: list[float], k: float = 3.0) -> list[float]:
    """Quita valores atípicos (precios falsos, repuestos, errores de tipeo)."""
    if len(values) < 4:
        return values
    med = statistics.median(values)
    mad = statistics.median(abs(v - med) for v in values) or 1e-9
    return [v for v in values if abs(v - med) / mad <= k]


def _fit(points: list[tuple[int | None, float]], min_samples: int) -> Fit | None:
    if len(points) < min_samples:
        return None
    logs = [math.log(p) for _, p in points]
    keep = set(_mad_filter(logs))
    points = [(y, p) for (y, p), lp in zip(points, logs) if lp in keep]
    if len(points) < min_samples:
        return None
    median = statistics.median(p for _, p in points)
    with_year = [(y, math.log(p)) for y, p in points if y is not None]
    years = {y for y, _ in with_year}
    if len(with_year) >= min_samples and len(years) >= 2:
        mx = statistics.fmean(y for y, _ in with_year)
        my = statistics.fmean(lp for _, lp in with_year)
        sxx = sum((y - mx) ** 2 for y, _ in with_year)
        sxy = sum((y - mx) * (lp - my) for y, lp in with_year)
        b = sxy / sxx if sxx else 0.0
        b = max(0.0, min(0.25, b))  # un auto más nuevo no vale menos; tope 25%/año
        a = my + b * (BASE_YEAR - mx)
    else:
        b = 0.0
        a = math.log(median)
    return Fit(a=a, b=b, n=len(points), median=median)


class PriceModel:
    def __init__(self, min_samples: int = 5):
        self.min_samples = min_samples
        self.exact: dict[tuple, tuple[float, int]] = {}
        self.by_model: dict[tuple, Fit] = {}
        self.by_brand: dict[str, Fit] = {}

    def fit(self, rows) -> "PriceModel":
        """rows: iterable de dicts/Rows con brand, model, year, price_usd, suspicious."""
        exact = defaultdict(list)
        model = defaultdict(list)
        brand = defaultdict(list)
        for r in rows:
            p = r["price_usd"]
            if not p or p <= 0 or not r["brand"]:
                continue
            brand[r["brand"]].append((r["year"], p))
            if r["model"]:
                model[(r["brand"], r["model"])].append((r["year"], p))
                if r["year"]:
                    exact[(r["brand"], r["model"], r["year"])].append(p)
        for k, prices in exact.items():
            prices = _mad_filter(prices)
            if len(prices) >= self.min_samples:
                self.exact[k] = (statistics.median(prices), len(prices))
        for k, pts in model.items():
            f = _fit(pts, self.min_samples)
            if f:
                self.by_model[k] = f
        for k, pts in brand.items():
            f = _fit(pts, self.min_samples)
            if f:
                self.by_brand[k] = f
        return self

    def predict(self, brand, model, year) -> tuple[float | None, str | None, int]:
        """Devuelve (precio_justo_usd, nivel, n_comparables)."""
        if brand and model and year and (brand, model, year) in self.exact:
            med, n = self.exact[(brand, model, year)]
            return med, "modelo+año", n
        if brand and model and (brand, model) in self.by_model:
            f = self.by_model[(brand, model)]
            return f.predict(year), "modelo", f.n
        if brand and brand in self.by_brand:
            f = self.by_brand[brand]
            return f.predict(year), "marca", f.n
        return None, None, 0


def discount(price: float | None, fair: float | None) -> float | None:
    """Fracción por debajo del precio justo (0.2 = 20% más barato)."""
    if not price or not fair:
        return None
    return round(1 - price / fair, 4)
