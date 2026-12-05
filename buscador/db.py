"""Almacenamiento en SQLite."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path

from .parser import Listing

SCHEMA = """
CREATE TABLE IF NOT EXISTS listings (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    title TEXT,
    price_raw TEXT,
    price REAL,
    currency TEXT,
    price_usd REAL,
    prev_price_usd REAL,
    brand TEXT,
    model TEXT,
    year INTEGER,
    mileage_km INTEGER,
    location TEXT,
    image TEXT,
    search TEXT,
    first_seen REAL,
    last_seen REAL,
    times_seen INTEGER DEFAULT 1,
    fair_price REAL,
    fair_level TEXT,
    fair_n INTEGER,
    discount REAL,
    suspicious INTEGER DEFAULT 0,
    interest REAL,
    score REAL,
    notified INTEGER DEFAULT 0,
    vote INTEGER,
    voted_at REAL
);
CREATE INDEX IF NOT EXISTS idx_listings_bm ON listings(brand, model);
CREATE INDEX IF NOT EXISTS idx_listings_score ON listings(score);
CREATE TABLE IF NOT EXISTS price_history (
    listing_id TEXT, ts REAL, price_usd REAL
);
CREATE TABLE IF NOT EXISTS search_stats (
    name TEXT PRIMARY KEY,
    runs INTEGER DEFAULT 0,
    seen INTEGER DEFAULT 0,
    new INTEGER DEFAULT 0,
    good INTEGER DEFAULT 0,
    bad INTEGER DEFAULT 0,
    last_run REAL
);
CREATE TABLE IF NOT EXISTS state (
    key TEXT PRIMARY KEY, value TEXT
);
"""


class DB:
    def __init__(self, path: str | Path):
        self.path = str(path)
        self._lock = threading.RLock()
        self.conn = sqlite3.connect(self.path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.executescript(SCHEMA)
        self.conn.commit()

    # --- utilidades -------------------------------------------------------
    def execute(self, sql: str, params=()):
        with self._lock:
            cur = self.conn.execute(sql, params)
            self.conn.commit()
            return cur

    def query(self, sql: str, params=()) -> list[sqlite3.Row]:
        with self._lock:
            return self.conn.execute(sql, params).fetchall()

    def get_state(self, key: str, default=None):
        rows = self.query("SELECT value FROM state WHERE key=?", (key,))
        return json.loads(rows[0]["value"]) if rows else default

    def set_state(self, key: str, value) -> None:
        self.execute(
            "INSERT INTO state(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, json.dumps(value)),
        )

    # --- anuncios ---------------------------------------------------------
    def upsert_listing(self, item: Listing, search: str) -> str:
        """Guarda un anuncio. Devuelve 'new', 'price_drop', 'price_up' o 'seen'."""
        now = time.time()
        with self._lock:
            row = self.conn.execute(
                "SELECT price_usd FROM listings WHERE id=?", (item.id,)
            ).fetchone()
            if row is None:
                self.conn.execute(
                    """INSERT INTO listings(id, url, title, price_raw, price, currency, price_usd,
                       brand, model, year, mileage_km, location, image, search, first_seen, last_seen)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (item.id, item.url, item.title, item.price_raw, item.price, item.currency,
                     item.price_usd, item.brand, item.model, item.year, item.mileage_km,
                     item.location, item.image, search, now, now),
                )
                self.conn.execute(
                    "INSERT INTO price_history VALUES(?,?,?)", (item.id, now, item.price_usd)
                )
                self.conn.commit()
                return "new"

            old = row["price_usd"]
            status = "seen"
            if item.price_usd is not None and old is not None and abs(item.price_usd - old) > 1:
                status = "price_drop" if item.price_usd < old else "price_up"
                self.conn.execute(
                    "INSERT INTO price_history VALUES(?,?,?)", (item.id, now, item.price_usd)
                )
            self.conn.execute(
                """UPDATE listings SET last_seen=?, times_seen=times_seen+1, title=?, price_raw=?,
                   price=?, currency=?, price_usd=?, image=COALESCE(?, image),
                   prev_price_usd=CASE WHEN ? != 'seen' THEN price_usd ELSE prev_price_usd END,
                   notified=CASE WHEN ?='price_drop' THEN 0 ELSE notified END
                   WHERE id=?""",
                (now, item.title, item.price_raw, item.price, item.currency, item.price_usd,
                 item.image, status, status, item.id),
            )
            self.conn.commit()
            return status

    def get_listing(self, item_id: str):
        rows = self.query("SELECT * FROM listings WHERE id=?", (item_id,))
        return rows[0] if rows else None

    def recent_listings(self, days: float) -> list[sqlite3.Row]:
        since = time.time() - days * 86400
        return self.query("SELECT * FROM listings WHERE last_seen >= ?", (since,))

    def update_scores(self, rows: list[tuple]) -> None:
        """rows: (fair_price, fair_level, fair_n, discount, suspicious, interest, score, id)"""
        with self._lock:
            self.conn.executemany(
                """UPDATE listings SET fair_price=?, fair_level=?, fair_n=?, discount=?,
                   suspicious=?, interest=?, score=? WHERE id=?""",
                rows,
            )
            self.conn.commit()

    def set_vote(self, item_id: str, vote: int | None) -> sqlite3.Row | None:
        row = self.get_listing(item_id)
        if row is None:
            return None
        prev = row["vote"]
        self.execute(
            "UPDATE listings SET vote=?, voted_at=? WHERE id=?",
            (vote, time.time() if vote is not None else None, item_id),
        )
        # Acreditar/descontar a la búsqueda que encontró el anuncio.
        if row["search"]:
            self.ensure_search(row["search"])
            for v, sign in ((prev, -1), (vote, 1)):
                if v == 1:
                    self.execute("UPDATE search_stats SET good=MAX(0, good+?) WHERE name=?",
                                 (sign, row["search"]))
                elif v == -1:
                    self.execute("UPDATE search_stats SET bad=MAX(0, bad+?) WHERE name=?",
                                 (sign, row["search"]))
        return self.get_listing(item_id)

    def voted_listings(self) -> list[sqlite3.Row]:
        return self.query("SELECT * FROM listings WHERE vote IS NOT NULL")

    def mark_notified(self, item_id: str) -> None:
        self.execute("UPDATE listings SET notified=1 WHERE id=?", (item_id,))

    # --- estadísticas de búsquedas ---------------------------------------
    def ensure_search(self, name: str) -> None:
        self.execute("INSERT OR IGNORE INTO search_stats(name) VALUES(?)", (name,))

    def record_search_run(self, name: str, seen: int, new: int, good: int) -> None:
        self.ensure_search(name)
        self.execute(
            """UPDATE search_stats SET runs=runs+1, seen=seen+?, new=new+?, good=good+?,
               last_run=? WHERE name=?""",
            (seen, new, good, time.time(), name),
        )

    def search_stats(self) -> dict[str, sqlite3.Row]:
        return {r["name"]: r for r in self.query("SELECT * FROM search_stats")}
