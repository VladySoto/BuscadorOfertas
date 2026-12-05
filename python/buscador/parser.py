"""Convierte el texto de una tarjeta de Marketplace en datos estructurados."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

BRANDS = {
    "toyota": "toyota", "nissan": "nissan", "suzuki": "suzuki", "mitsubishi": "mitsubishi",
    "hyundai": "hyundai", "kia": "kia", "chevrolet": "chevrolet", "chevy": "chevrolet",
    "ford": "ford", "volkswagen": "volkswagen", "vw": "volkswagen", "honda": "honda",
    "mazda": "mazda", "subaru": "subaru", "isuzu": "isuzu", "jeep": "jeep",
    "renault": "renault", "peugeot": "peugeot", "bmw": "bmw", "mercedes": "mercedes-benz",
    "mercedes-benz": "mercedes-benz", "benz": "mercedes-benz", "audi": "audi",
    "lexus": "lexus", "daihatsu": "daihatsu", "chery": "chery", "jac": "jac",
    "geely": "geely", "great wall": "great wall", "changan": "changan", "byd": "byd",
    "dfsk": "dfsk", "foton": "foton", "jmc": "jmc", "dongfeng": "dongfeng",
    "haval": "haval", "mg": "mg", "volvo": "volvo", "land rover": "land rover",
    "hino": "hino", "fiat": "fiat", "citroen": "citroen", "dodge": "dodge", "ram": "ram",
    "gmc": "gmc", "mahindra": "mahindra", "ssangyong": "ssangyong", "tata": "tata",
    "lifan": "lifan", "baic": "baic", "kinglong": "kinglong", "shineray": "shineray",
    "jetour": "jetour", "faw": "faw", "zotye": "zotye", "brilliance": "brilliance",
}

MULTIWORD_MODELS = [
    "land cruiser", "grand vitara", "grand cherokee", "rav 4", "town ace", "lite ace",
    "hi ace", "corolla cross", "yaris cross", "x trail", "cr v", "hr v", "santa fe",
    "grand i10", "great wall", "fj cruiser", "4 runner", "range rover", "new sentra",
]

STOPWORDS = {
    "de", "del", "la", "el", "en", "y", "con", "por", "para", "a", "se", "vende", "vendo",
    "auto", "autos", "venta", "remato", "oferta", "ocasion", "ocasión", "km", "modelo",
    "año", "ano", "bs", "usd", "us", "precio", "buen", "estado", "lindo", "linda",
}

PRICE_RE = re.compile(
    r"(?P<cur1>Bs\.?|BOB|\$us|\$US|US\$|USD|\$)\s?(?P<num1>\d[\d.,]*)"
    r"|(?P<num2>\d[\d.,]*)\s?(?P<cur2>Bs\.?|BOB|USD|\$us)",
    re.IGNORECASE,
)
YEAR_RE = re.compile(r"\b(19[6-9]\d|20[0-3]\d)\b")
KM_RE = re.compile(r"(\d[\d.,]*)\s*(k|mil)?\s*(km|kilómetros|kilometros)\b", re.IGNORECASE)
ITEM_ID_RE = re.compile(r"/marketplace/item/(\d+)")


@dataclass
class Listing:
    id: str
    url: str
    title: str = ""
    price_raw: str = ""
    price: float | None = None
    currency: str | None = None
    price_usd: float | None = None
    brand: str | None = None
    model: str | None = None
    year: int | None = None
    mileage_km: int | None = None
    location: str = ""
    image: str | None = None
    extra: list[str] = field(default_factory=list)


def strip_accents(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def normalize(s: str) -> str:
    s = strip_accents(s.lower())
    s = re.sub(r"[^a-z0-9$ ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def parse_number(s: str) -> float | None:
    s = s.strip().rstrip(".,")
    if not s:
        return None
    parts = re.split(r"[.,]", s)
    if len(parts) == 1:
        return float(parts[0])
    # "85.000" / "85,000" / "1.250.000" -> separadores de miles
    if all(len(p) == 3 for p in parts[1:]):
        return float("".join(parts))
    # "85000.50" -> decimales
    return float("".join(parts[:-1]) + "." + parts[-1])


def parse_price(text: str) -> tuple[float | None, str | None, str]:
    """Devuelve (monto, moneda 'BOB'/'USD', texto original) del primer precio encontrado."""
    m = PRICE_RE.search(text)
    if not m:
        return None, None, ""
    cur = (m.group("cur1") or m.group("cur2") or "").lower()
    num = parse_number(m.group("num1") or m.group("num2") or "")
    currency = "BOB" if cur.startswith("bs") or cur == "bob" else "USD"
    return num, currency, m.group(0)


def to_usd(amount: float | None, currency: str | None, bob_per_usd: float) -> float | None:
    if amount is None:
        return None
    return round(amount / bob_per_usd, 2) if currency == "BOB" else float(amount)


def parse_mileage(text: str) -> int | None:
    m = KM_RE.search(text)
    if not m:
        return None
    n = parse_number(m.group(1))
    if n is None:
        return None
    if m.group(2):  # "120K km" / "120 mil km"
        n *= 1000
    return int(n)


def parse_title(title: str) -> tuple[str | None, str | None, int | None]:
    """Extrae (marca, modelo, año) de un título tipo '2015 Toyota Corolla XLi'."""
    norm = normalize(title.replace("-", " "))
    year_m = YEAR_RE.search(norm)
    year = int(year_m.group(1)) if year_m else None

    brand = None
    rest = ""
    # Buscar primero marcas de dos palabras.
    for alias in sorted(BRANDS, key=len, reverse=True):
        m = re.search(rf"\b{re.escape(alias.replace('-', ' '))}\b", norm)
        if m:
            brand = BRANDS[alias]
            rest = norm[m.end():]
            break

    model = None
    if brand:
        tokens = [t for t in rest.split() if not YEAR_RE.fullmatch(t) and t not in STOPWORDS]
        if tokens:
            two = " ".join(tokens[:2])
            three = " ".join(tokens[:3])
            if three in MULTIWORD_MODELS:
                model = three
            elif two in MULTIWORD_MODELS:
                model = two
            else:
                model = tokens[0]
            model = model.replace(" ", "")  # "rav 4" -> "rav4", "land cruiser" -> "landcruiser"
    return brand, model, year


def _is_price_line(line: str) -> bool:
    m = PRICE_RE.search(line)
    return bool(m) and len(line) <= 25 and len(m.group(0)) >= len(line.strip()) * 0.6


def parse_card(href: str, text: str, image: str | None, bob_per_usd: float) -> Listing | None:
    """Interpreta una tarjeta de Marketplace (href + innerText)."""
    m = ITEM_ID_RE.search(href or "")
    if not m:
        return None
    item_id = m.group(1)
    url = f"https://www.facebook.com/marketplace/item/{item_id}/"
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]

    price, currency, price_raw = None, None, ""
    title, location = "", ""
    mileage = None
    others: list[str] = []
    for ln in lines:
        if _is_price_line(ln):
            if price is None:
                price, currency, price_raw = parse_price(ln)
            continue  # precios extra = precio anterior tachado
        km = parse_mileage(ln)
        if km is not None and len(ln) <= 30:
            mileage = km
            continue
        if not title:
            title = ln
        elif not location:
            location = ln
        else:
            others.append(ln)

    if lines and ("gratis" in lines[0].lower() or "free" == lines[0].lower()):
        price, currency, price_raw = 0.0, "BOB", lines[0]

    brand, model, year = parse_title(title)
    return Listing(
        id=item_id, url=url, title=title, price_raw=price_raw, price=price,
        currency=currency, price_usd=to_usd(price, currency, bob_per_usd),
        brand=brand, model=model, year=year, mileage_km=mileage,
        location=location, image=image, extra=others,
    )


def location_accepted(location: str, accept: list[str]) -> bool:
    if not accept:
        return True
    loc = normalize(location)
    return any(normalize(a) in loc for a in accept)
