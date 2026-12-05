import random

import pytest

from buscador.db import DB
from buscador.engine import Engine
from buscador.config import DEFAULTS
from buscador.learner import Learner, combined_score
from buscador.parser import location_accepted, parse_card, parse_number, parse_price, parse_title
from buscador.pricing import PriceModel, discount


# --- parser ---------------------------------------------------------------
@pytest.mark.parametrize("s,expected", [
    ("85.000", 85000), ("85,000", 85000), ("1.250.000", 1250000), ("12500", 12500), ("99,5", 99.5),
])
def test_parse_number(s, expected):
    assert parse_number(s) == expected


@pytest.mark.parametrize("text,amount,cur", [
    ("Bs85.000", 85000, "BOB"), ("BOB 120,000", 120000, "BOB"), ("$12,500", 12500, "USD"),
    ("12.500 $us", 12500, "USD"), ("US$9,999", 9999, "USD"),
])
def test_parse_price(text, amount, cur):
    a, c, _ = parse_price(text)
    assert (a, c) == (amount, cur)


@pytest.mark.parametrize("title,brand,model,year", [
    ("2015 Toyota Corolla XLi", "toyota", "corolla", 2015),
    ("2008 Toyota Land Cruiser Prado", "toyota", "landcruiser", 2008),
    ("Vendo Suzuki Grand Vitara 2012 4x4", "suzuki", "grandvitara", 2012),
    ("2019 Nissan X-Trail", "nissan", "xtrail", 2019),
    ("2010 VW Gol", "volkswagen", "gol", 2010),
    ("Vagoneta en venta", None, None, None),
])
def test_parse_title(title, brand, model, year):
    assert parse_title(title) == (brand, model, year)


def test_parse_card_vehicle():
    text = "Bs104.400\nBs110.000\n2016 Toyota Rav4\nEl Alto, Bolivia\n85K km"
    item = parse_card("/marketplace/item/123456789/?ref=search", text, "http://img", 6.96)
    assert item.id == "123456789"
    assert item.price == 104400 and item.currency == "BOB"
    assert item.price_usd == pytest.approx(15000, rel=1e-3)
    assert (item.brand, item.model, item.year) == ("toyota", "rav4", 2016)
    assert item.location == "El Alto, Bolivia"
    assert item.mileage_km == 85000


def test_location_filter():
    assert location_accepted("El Alto, Bolivia", ["la paz", "el alto"])
    assert location_accepted("La Paz, Bolivia", ["la paz", "el alto"])
    assert not location_accepted("Cochabamba, Bolivia", ["la paz", "el alto"])


# --- precios --------------------------------------------------------------
def _rows(n=40, seed=1):
    rnd = random.Random(seed)
    rows = []
    for i in range(n):
        year = rnd.randint(2008, 2020)
        price = 9000 * 1.08 ** (year - 2008) * rnd.uniform(0.9, 1.1)
        rows.append({"brand": "toyota", "model": "corolla", "year": year, "price_usd": price,
                     "suspicious": 0})
    rows.append({"brand": "toyota", "model": "corolla", "year": 2015, "price_usd": 300,
                 "suspicious": 0})  # precio falso: debe ignorarse
    return rows


def test_price_model_learns_depreciation():
    m = PriceModel(min_samples=5).fit(_rows())
    old, _, _ = m.predict("toyota", "corolla", 2009)
    new, level, n = m.predict("toyota", "corolla", 2019)
    assert new > old * 1.6
    assert level in ("modelo", "modelo+año") and n >= 5
    fair, _, _ = m.predict("toyota", "corolla", 2014)
    expected = 9000 * 1.08 ** 6
    assert fair == pytest.approx(expected, rel=0.15)


def test_price_model_falls_back_to_brand():
    m = PriceModel(min_samples=5).fit(_rows())
    fair, level, _ = m.predict("toyota", "hilux", 2015)
    assert level == "marca" and fair > 0
    assert m.predict("kia", "rio", 2015) == (None, None, 0)


def test_discount():
    assert discount(8000, 10000) == pytest.approx(0.2)
    assert discount(None, 10000) is None


# --- aprendizaje ----------------------------------------------------------
def _listing(brand, model, price, vote=None, title=None):
    return {"brand": brand, "model": model, "year": 2014, "price_usd": price, "mileage_km": 90000,
            "location": "La Paz, Bolivia", "title": title or f"2014 {brand} {model}",
            "discount": 0.1, "vote": vote}


def test_learner_learns_preferences():
    votes = [_listing("toyota", "rav4", 15000, 1) for _ in range(6)]
    votes += [_listing("suzuki", "alto", 6000, -1) for _ in range(6)]
    lr = Learner().train(votes)
    assert lr.predict(_listing("toyota", "rav4", 15500)) > 0.75
    assert lr.predict(_listing("suzuki", "alto", 6100)) < 0.25
    likes, dislikes = lr.top_features(5)
    assert any("rav4" in k or "toyota" in k for k, _ in likes)


def test_combined_score_weights_votes_over_time():
    assert combined_score(0.2, 0.9, 0, 8, 0.7) == pytest.approx(0.5)
    assert combined_score(0.2, 0.9, 100, 8, 0.7) > 0.7


# --- motor de punta a punta (sin Facebook) --------------------------------
def test_engine_end_to_end(tmp_path):
    cfg = {**DEFAULTS, "searches_per_cycle": 2}
    db = DB(tmp_path / "t.db")
    sent = []

    class FakeNotifier:
        def send_listing(self, r):
            sent.append(r["id"])

    eng = Engine(cfg, db, FakeNotifier())
    rnd = random.Random(3)
    cards = []
    for i in range(30):
        year = rnd.randint(2010, 2018)
        usd = 12000 * 1.07 ** (year - 2010) * rnd.uniform(0.95, 1.05)
        cards.append({"href": f"/marketplace/item/{1000 + i}/",
                      "text": f"${usd:,.0f}\n{year} Toyota Corolla\nLa Paz, Bolivia\n100K km"})
    # Una ganga clara y un precio falso.
    cards.append({"href": "/marketplace/item/9001/",
                  "text": "$11,000\n2016 Toyota Corolla\nEl Alto, Bolivia"})
    cards.append({"href": "/marketplace/item/9002/",
                  "text": "$2,000\n2017 Toyota Corolla\nLa Paz, Bolivia"})
    # Fuera de zona: debe descartarse.
    cards.append({"href": "/marketplace/item/9003/",
                  "text": "$9,000\n2016 Toyota Corolla\nSanta Cruz, Bolivia"})

    seen, changed = eng.ingest("toyota", cards)
    assert seen == 32 and "9003" not in changed
    eng.rescore()
    eng.notify_pending()
    deal = db.get_listing("9001")
    assert deal["discount"] > 0.2 and "9001" in sent
    assert db.get_listing("9002")["suspicious"] == 1 and "9002" not in sent

    # Rebaja de precio: vuelve a avisar.
    eng.ingest("toyota", [{"href": "/marketplace/item/9001/",
                           "text": "$10,000\n2016 Toyota Corolla\nEl Alto, Bolivia"}])
    assert db.get_listing("9001")["prev_price_usd"] == 11000
    sent.clear()
    eng.rescore()
    eng.notify_pending()
    assert "9001" in sent

    # Votos -> aprende y acredita a la búsqueda.
    for i in range(10):
        eng.vote(str(1000 + i), 1 if i % 2 else -1)
    assert eng.learner.n_votes == 10
    assert db.get_listing("1001")["interest"] is not None
    st = db.search_stats()["toyota"]
    assert st["good"] == 5 and st["bad"] == 5
    assert len(eng.choose_searches()) == 2


def test_web_panel(tmp_path):
    from buscador.web import create_app
    db = DB(tmp_path / "w.db")
    eng = Engine({**DEFAULTS}, db)
    eng.ingest("x", [{"href": "/marketplace/item/1/", "text": "$9,000\n2015 Kia Rio\nLa Paz, Bolivia"}])
    eng.rescore()
    c = create_app(eng).test_client()
    assert c.get("/?view=nuevos").status_code == 200
    assert b"Kia Rio" in c.get("/?view=nuevos").data
    assert c.post("/vote/1", data={"v": "1", "next": "/"}).status_code == 302
    assert db.get_listing("1")["vote"] == 1
    assert c.get("/stats").status_code == 200
