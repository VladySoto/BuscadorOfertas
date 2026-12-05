"""Línea de comandos.

  python -m buscador login     # inicia sesión en Facebook (una sola vez)
  python -m buscador run       # busca ofertas sin parar (+ panel web + Telegram)
  python -m buscador once      # un solo ciclo de búsqueda
  python -m buscador web       # solo el panel web
  python -m buscador test-telegram
"""
from __future__ import annotations

import argparse
import logging
import random
import threading
import time
from pathlib import Path

from .config import load_config
from .db import DB
from .engine import Engine

log = logging.getLogger("buscador")


def _setup(args):
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S",
    )
    cfg = load_config(args.config)
    db = DB(Path(cfg["data_dir"]) / "buscador.db")
    notifier = None
    if cfg["telegram"]["enabled"]:
        from .notifier import Telegram
        notifier = Telegram(cfg["telegram"]["bot_token"], cfg["telegram"]["chat_id"])
    return cfg, db, Engine(cfg, db, notifier)


def _start_web(engine: Engine) -> None:
    from .web import create_app
    w = engine.cfg["web"]
    app = create_app(engine)
    t = threading.Thread(
        target=lambda: app.run(host=w["host"], port=w["port"], use_reloader=False), daemon=True
    )
    t.start()
    log.info("Panel web en http://%s:%s", w["host"], w["port"])


def _wait_and_listen(engine: Engine, seconds: float) -> None:
    """Espera hasta el próximo ciclo atendiendo los votos de Telegram."""
    end = time.time() + seconds
    tg = engine.notifier
    offset = engine.db.get_state("tg_offset", 0)
    while (left := end - time.time()) > 0:
        if not tg:
            time.sleep(min(left, 30))
            continue
        try:
            offset, votes = tg.poll_votes(offset, timeout=int(min(25, max(1, left))))
            engine.db.set_state("tg_offset", offset)
            for item_id, v in votes:
                engine.vote(item_id, v)
                log.info("Voto %+d en %s (total votos: %d)", v, item_id, engine.learner.n_votes)
        except Exception as e:
            log.warning("Error leyendo Telegram: %s", e)
            time.sleep(min(left, 15))


def cmd_run(cfg, db, engine, once=False):
    from .scraper import MarketplaceScraper, NotLoggedIn

    if cfg["web"]["enabled"] and not once:
        _start_web(engine)
    while True:
        try:
            with MarketplaceScraper(cfg) as scraper:
                result = engine.run_cycle(scraper)
            log.info("Ciclo listo: %d búsquedas, %d avisos enviados", result["searches"], result["sent"])
        except NotLoggedIn as e:
            log.error(str(e))
            if engine.notifier:
                try:
                    engine.notifier.send_text(f"⚠️ {e}")
                except Exception:
                    pass
            if once:
                return
            _wait_and_listen(engine, 3600)
            continue
        except Exception:
            log.exception("Error en el ciclo; se reintenta en el próximo")
        if once:
            return
        wait = random.uniform(*cfg["cycle_minutes"]) * 60
        log.info("Próximo ciclo en %.0f min", wait / 60)
        _wait_and_listen(engine, wait)


def main(argv=None):
    p = argparse.ArgumentParser(prog="buscador", description="Buscador de ofertas de autos en Marketplace")
    p.add_argument("command", choices=["login", "run", "once", "web", "rescore", "test-telegram"])
    p.add_argument("-c", "--config", default=None, help="ruta a config.yaml")
    p.add_argument("-v", "--verbose", action="store_true")
    args = p.parse_args(argv)
    cfg, db, engine = _setup(args)

    if args.command == "login":
        from .scraper import interactive_login
        interactive_login(cfg)
    elif args.command in ("run", "once"):
        cmd_run(cfg, db, engine, once=args.command == "once")
    elif args.command == "web":
        from .web import create_app
        create_app(engine).run(host=cfg["web"]["host"], port=cfg["web"]["port"])
    elif args.command == "rescore":
        engine.retrain()
        print("Puntajes recalculados.")
    elif args.command == "test-telegram":
        if not engine.notifier:
            raise SystemExit("Configura telegram.bot_token y telegram.chat_id en config.yaml")
        engine.notifier.send_text("✅ Buscador de Ofertas conectado.")
        print("Mensaje enviado.")


if __name__ == "__main__":
    main()
