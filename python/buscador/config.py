"""Carga de configuración (config.yaml) con valores por defecto."""
from __future__ import annotations

import copy
import os
from pathlib import Path

import yaml

DEFAULTS: dict = {
    "data_dir": "data",
    "facebook": {
        # Carpeta del perfil de navegador donde queda guardada tu sesión.
        "profile_dir": "data/fb_profile",
        "headless": True,
        "scrolls": 6,              # cuántas veces baja la página por búsqueda
        "delay_seconds": [6, 15],  # pausa aleatoria entre búsquedas
    },
    "location": {
        # Segmento de ciudad en la URL de Marketplace (ver README).
        "city_slugs": ["lapaz"],
        "radius_km": 40,
        # Solo se guardan anuncios cuya ubicación contenga alguno de estos textos
        # (vacío = aceptar todo).
        "accept": ["la paz", "el alto"],
    },
    "currency": {
        "bob_per_usd": 6.96,
    },
    "searches": [
        {"name": "vehiculos (categoría)", "category": "vehicles"},
        {"name": "toyota", "query": "toyota"},
        {"name": "vagoneta", "query": "vagoneta"},
        {"name": "camioneta", "query": "camioneta"},
    ],
    "min_price_usd": 1500,        # por debajo suele ser precio falso / repuestos
    "max_price_usd": 150000,
    "searches_per_cycle": 4,      # cuántas búsquedas se eligen por ciclo
    "cycle_minutes": [20, 40],    # pausa aleatoria entre ciclos
    "pricing": {
        "min_samples": 5,         # anuncios comparables mínimos para fijar precio justo
        "lookback_days": 120,
        "suspicious_discount": 0.6,  # más barato que esto = probablemente precio falso
    },
    "learning": {
        "min_votes": 8,           # votos antes de usar tus preferencias
        "max_weight": 0.7,        # peso máximo de tus preferencias en el puntaje
    },
    "alerts": {
        "min_score": 0.45,        # puntaje mínimo (0-1) para avisar
        "min_discount": 0.12,     # o descuento mínimo vs precio justo
    },
    "telegram": {
        "enabled": True,          # se activa solo si hay bot_token y chat_id
        "bot_token": "",
        "chat_id": "",
    },
    "web": {
        "enabled": True,
        "host": "127.0.0.1",
        "port": 8000,
    },
}


def _merge(base: dict, override: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def load_config(path: str | os.PathLike | None = None) -> dict:
    path = Path(path or os.environ.get("BUSCADOR_CONFIG", "config.yaml"))
    user = {}
    if path.exists():
        with open(path, encoding="utf-8") as f:
            user = yaml.safe_load(f) or {}
    cfg = _merge(DEFAULTS, user)
    # Secretos también por variables de entorno.
    tg = cfg["telegram"]
    tg["bot_token"] = os.environ.get("TELEGRAM_BOT_TOKEN", tg["bot_token"])
    tg["chat_id"] = str(os.environ.get("TELEGRAM_CHAT_ID", tg["chat_id"]))
    tg["enabled"] = bool(tg["enabled"] and tg["bot_token"] and tg["chat_id"])
    Path(cfg["data_dir"]).mkdir(parents=True, exist_ok=True)
    return cfg
