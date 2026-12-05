"""Lee Facebook Marketplace con un navegador automatizado (Playwright).

Usa un perfil de navegador persistente: inicias sesión una sola vez con
`python -m buscador login` y luego el buscador reutiliza esa sesión.
"""
from __future__ import annotations

import logging
import random
import time
from urllib.parse import urlencode

log = logging.getLogger(__name__)

EXTRACT_JS = """
els => els.map(a => ({
  href: a.getAttribute('href') || '',
  text: a.innerText || '',
  img: (a.querySelector('img') || {}).src || null
}))
"""


def _browser_opts(fb: dict) -> dict:
    """Opcional: usar un Chrome/Chromium ya instalado (facebook.browser_path)."""
    return {"executable_path": fb["browser_path"]} if fb.get("browser_path") else {}


class NotLoggedIn(RuntimeError):
    pass


def build_url(search: dict, city: str, cfg: dict) -> str:
    params = {"sortBy": "creation_time_descend", "exact": "false"}
    radius = cfg["location"].get("radius_km")
    if radius:
        params["radius"] = radius
    bob = cfg["currency"]["bob_per_usd"]
    # Los filtros de precio de la URL van en la moneda local (Bs).
    lo = search.get("min_price_usd", cfg.get("min_price_usd"))
    hi = search.get("max_price_usd", cfg.get("max_price_usd"))
    if lo:
        params["minPrice"] = int(lo * bob)
    if hi:
        params["maxPrice"] = int(hi * bob)
    if search.get("query"):
        params["query"] = search["query"]
        return f"https://www.facebook.com/marketplace/{city}/search/?{urlencode(params)}"
    category = search.get("category", "vehicles")
    return f"https://www.facebook.com/marketplace/{city}/{category}/?{urlencode(params)}"


class MarketplaceScraper:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.fb = cfg["facebook"]
        self._pw = None
        self._ctx = None

    def __enter__(self):
        from playwright.sync_api import sync_playwright

        self._pw = sync_playwright().start()
        self._ctx = self._pw.chromium.launch_persistent_context(
            self.fb["profile_dir"],
            headless=self.fb.get("headless", True),
            locale="es-BO",
            viewport={"width": 1366, "height": 900},
            **_browser_opts(self.fb),
        )
        return self

    def __exit__(self, *exc):
        try:
            if self._ctx:
                self._ctx.close()
        finally:
            if self._pw:
                self._pw.stop()

    def fetch(self, url: str) -> list[dict]:
        """Abre una búsqueda, baja la página y devuelve las tarjetas encontradas."""
        page = self._ctx.new_page()
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=60000)
            if "/login" in page.url or page.locator("input[name='pass']").count() > 0:
                raise NotLoggedIn("La sesión de Facebook expiró. Ejecuta: python -m buscador login")
            try:
                page.wait_for_selector("a[href*='/marketplace/item/']", timeout=20000)
            except Exception:
                log.warning("No aparecieron anuncios en %s", url)
                return []
            cards: dict[str, dict] = {}
            for _ in range(self.fb.get("scrolls", 6)):
                for c in page.eval_on_selector_all("a[href*='/marketplace/item/']", EXTRACT_JS):
                    cards[c["href"].split("?")[0]] = c
                page.mouse.wheel(0, random.randint(2500, 4000))
                time.sleep(random.uniform(1.5, 3.5))
            for c in page.eval_on_selector_all("a[href*='/marketplace/item/']", EXTRACT_JS):
                cards[c["href"].split("?")[0]] = c
            return list(cards.values())
        finally:
            page.close()


def interactive_login(cfg: dict) -> None:
    """Abre un navegador visible para que inicies sesión en Facebook."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(
            cfg["facebook"]["profile_dir"], headless=False, locale="es-BO",
            **_browser_opts(cfg["facebook"]),
        )
        page = ctx.new_page()
        page.goto("https://www.facebook.com/marketplace/")
        input("\nInicia sesión en la ventana del navegador y luego presiona Enter aquí... ")
        ctx.close()
    print("Sesión guardada en", cfg["facebook"]["profile_dir"])
