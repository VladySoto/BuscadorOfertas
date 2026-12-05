"""Panel web local para revisar ofertas, votar y ver qué aprendió el sistema."""
from __future__ import annotations

from flask import Flask, abort, redirect, render_template_string, request, url_for

PAGE = """
<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Buscador de Ofertas</title>
<style>
 :root { --bg:#f6f7f9; --card:#fff; --ink:#1d2430; --muted:#6b7380; --line:#e3e6ea;
         --good:#127a3e; --bad:#b3261e; --accent:#1f5fbf; }
 * { box-sizing:border-box } body { margin:0; font:15px/1.45 system-ui, sans-serif; background:var(--bg); color:var(--ink) }
 header { background:var(--card); border-bottom:1px solid var(--line); padding:12px 20px; display:flex; gap:20px; align-items:center; flex-wrap:wrap }
 header h1 { font-size:18px; margin:0 } header a { color:var(--accent); text-decoration:none }
 header a.on { font-weight:600; text-decoration:underline }
 main { max-width:1200px; margin:0 auto; padding:20px }
 .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(270px,1fr)); gap:16px }
 .card { background:var(--card); border:1px solid var(--line); border-radius:10px; overflow:hidden; display:flex; flex-direction:column }
 .card img { width:100%; height:170px; object-fit:cover; background:#ddd }
 .body { padding:12px; flex:1; display:flex; flex-direction:column; gap:4px }
 .title { font-weight:600 } .muted { color:var(--muted); font-size:13px }
 .price { font-size:18px; font-weight:700 } .good { color:var(--good) } .bad { color:var(--bad) }
 .score { display:inline-block; padding:1px 8px; border-radius:20px; background:#e8eefb; color:var(--accent); font-weight:600; font-size:13px }
 .votes { display:flex; gap:8px; margin-top:auto; padding-top:8px }
 .votes form { flex:1 } .votes button { width:100%; padding:8px; border:1px solid var(--line); background:#fff; border-radius:8px; cursor:pointer; font-size:14px }
 .votes button.sel-1 { background:#e4f4ea; border-color:var(--good) } .votes button.sel--1 { background:#fbe7e5; border-color:var(--bad) }
 table { border-collapse:collapse; width:100%; background:var(--card); margin-bottom:24px } th,td { border-bottom:1px solid var(--line); padding:6px 10px; text-align:left; font-size:14px }
 th { background:#eef0f3 } td.num { text-align:left; font-variant-numeric:tabular-nums }
 .row { display:grid; grid-template-columns:1fr 1fr; gap:20px } @media (max-width:800px){ .row{grid-template-columns:1fr} }
 .pill { background:#fff3cd; padding:1px 6px; border-radius:6px; font-size:12px }
</style></head><body>
<header>
 <h1>🚗 Buscador de Ofertas</h1>
 <a href="{{ url_for('index', view='ofertas') }}" class="{{ 'on' if view=='ofertas' }}">Ofertas</a>
 <a href="{{ url_for('index', view='sin_votar') }}" class="{{ 'on' if view=='sin_votar' }}">Sin votar</a>
 <a href="{{ url_for('index', view='nuevos') }}" class="{{ 'on' if view=='nuevos' }}">Más recientes</a>
 <a href="{{ url_for('index', view='me_gustan') }}" class="{{ 'on' if view=='me_gustan' }}">👍 Me gustan</a>
 <a href="{{ url_for('stats') }}" class="{{ 'on' if view=='stats' }}">Qué aprendió</a>
 <span class="muted">{{ total }} anuncios · {{ n_votes }} votos</span>
</header>
<main>
{% if view == 'stats' %}
 <div class="row">
  <div><h3>Lo que te gusta</h3><table><tr><th>Característica</th><th>Peso</th></tr>
   {% for k, w in likes %}<tr><td>{{ k }}</td><td class="num good">+{{ '%.2f'|format(w) }}</td></tr>{% else %}<tr><td colspan=2 class="muted">Vota al menos {{ min_votes }} anuncios.</td></tr>{% endfor %}</table></div>
  <div><h3>Lo que no te gusta</h3><table><tr><th>Característica</th><th>Peso</th></tr>
   {% for k, w in dislikes %}<tr><td>{{ k }}</td><td class="num bad">{{ '%.2f'|format(w) }}</td></tr>{% else %}<tr><td colspan=2 class="muted">—</td></tr>{% endfor %}</table></div>
 </div>
 <h3>Búsquedas (las mejores se ejecutan más seguido)</h3>
 <table><tr><th>Búsqueda</th><th>Ejecuciones</th><th>Vistos</th><th>Nuevos</th><th>Buenos</th><th>👎</th></tr>
 {% for s in searches %}<tr><td>{{ s.name }}</td><td class="num">{{ s.runs }}</td><td class="num">{{ s.seen }}</td><td class="num">{{ s.new }}</td><td class="num good">{{ s.good }}</td><td class="num bad">{{ s.bad }}</td></tr>{% endfor %}</table>
 <h3>Precios de referencia por modelo (USD)</h3>
 <table><tr><th>Marca</th><th>Modelo</th><th>Anuncios</th><th>Años</th><th>Mediana</th><th>Mín</th><th>Máx</th></tr>
 {% for m in models %}<tr><td>{{ m.brand }}</td><td>{{ m.model }}</td><td class="num">{{ m.n }}</td><td>{{ m.y0 }}–{{ m.y1 }}</td><td class="num">${{ '{:,.0f}'.format(m.med) }}</td><td class="num">${{ '{:,.0f}'.format(m.lo) }}</td><td class="num">${{ '{:,.0f}'.format(m.hi) }}</td></tr>{% endfor %}</table>
{% else %}
 <div class="grid">
 {% for r in rows %}
  <div class="card">
   <a href="{{ r.url }}" target="_blank" rel="noopener">{% if r.image %}<img src="{{ r.image }}" loading="lazy" referrerpolicy="no-referrer" alt="">{% else %}<img alt="">{% endif %}</a>
   <div class="body">
    <a class="title" href="{{ r.url }}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">{{ r.title or 'Sin título' }}</a>
    <div class="price">{{ r.price_raw }}{% if r.currency == 'BOB' %} <span class="muted">≈ ${{ '{:,.0f}'.format(r.price_usd or 0) }}</span>{% endif %}
      {% if r.prev_price_usd and r.price_usd < r.prev_price_usd %}<span class="pill">⬇️ antes ${{ '{:,.0f}'.format(r.prev_price_usd) }}</span>{% endif %}</div>
    {% if r.fair_price %}<div class="muted">Justo ≈ ${{ '{:,.0f}'.format(r.fair_price) }} ({{ r.fair_level }}, {{ r.fair_n }})
      → <b class="{{ 'good' if (r.discount or 0) >= 0 else 'bad' }}">{{ '%+.0f'|format((r.discount or 0)*100) }}%</b></div>
    {% else %}<div class="muted">Sin referencia de precio aún</div>{% endif %}
    {% if r.suspicious %}<div class="bad" style="font-size:13px">⚠️ Precio sospechosamente bajo</div>{% endif %}
    <div class="muted">{{ r.year or '' }}{% if r.mileage_km %} · {{ '{:,}'.format(r.mileage_km) }} km{% endif %} · {{ r.location }}</div>
    <div><span class="score">⭐ {{ '%.0f'|format((r.score or 0)*100) }}</span>
      {% if r.interest is not none %}<span class="muted">🧠 {{ '%.0f'|format(r.interest*100) }}%</span>{% endif %}</div>
    <div class="votes">
     <form method="post" action="{{ url_for('vote', item_id=r.id) }}"><input type="hidden" name="v" value="{{ 0 if r.vote == 1 else 1 }}"><input type="hidden" name="next" value="{{ request.full_path }}"><button class="sel-{{ r.vote }}" {% if r.vote == 1 %}style="background:#e4f4ea;border-color:#127a3e"{% endif %}>👍 Me interesa</button></form>
     <form method="post" action="{{ url_for('vote', item_id=r.id) }}"><input type="hidden" name="v" value="{{ 0 if r.vote == -1 else -1 }}"><input type="hidden" name="next" value="{{ request.full_path }}"><button {% if r.vote == -1 %}style="background:#fbe7e5;border-color:#b3261e"{% endif %}>👎 No</button></form>
    </div>
   </div>
  </div>
 {% else %}<p class="muted">Todavía no hay anuncios aquí. Deja corriendo <code>python -m buscador run</code>.</p>{% endfor %}
 </div>
{% endif %}
</main></body></html>
"""

VIEWS = {
    "ofertas": "suspicious=0 AND fair_price IS NOT NULL ORDER BY score DESC",
    "sin_votar": "vote IS NULL AND suspicious=0 ORDER BY score DESC",
    "nuevos": "1=1 ORDER BY first_seen DESC",
    "me_gustan": "vote=1 ORDER BY voted_at DESC",
}


def create_app(engine) -> Flask:
    app = Flask(__name__)
    db = engine.db

    def common():
        return {
            "total": db.query("SELECT COUNT(*) n FROM listings")[0]["n"],
            "n_votes": db.query("SELECT COUNT(*) n FROM listings WHERE vote IS NOT NULL")[0]["n"],
        }

    @app.get("/")
    def index():
        view = request.args.get("view", "ofertas")
        if view not in VIEWS:
            abort(404)
        rows = db.query(f"SELECT * FROM listings WHERE {VIEWS[view]} LIMIT 120")
        return render_template_string(PAGE, view=view, rows=rows, **common())

    @app.post("/vote/<item_id>")
    def vote(item_id):
        v = int(request.form.get("v", 0))
        if v not in (-1, 0, 1) or not engine.vote(item_id, v or None):
            abort(400)
        nxt = request.form.get("next") or url_for("index")
        return redirect(nxt if nxt.startswith("/") else url_for("index"))

    @app.get("/stats")
    def stats():
        likes, dislikes = engine.learner.top_features(15)
        models = db.query(
            """SELECT brand, model, COUNT(*) n, MIN(year) y0, MAX(year) y1, MIN(price_usd) lo,
               MAX(price_usd) hi, AVG(price_usd) med FROM listings
               WHERE brand IS NOT NULL AND model IS NOT NULL AND suspicious=0
               GROUP BY brand, model HAVING n >= 3 ORDER BY n DESC LIMIT 60"""
        )
        # Mediana real en Python (SQLite no la tiene).
        out = []
        for m in models:
            prices = sorted(r["price_usd"] for r in db.query(
                "SELECT price_usd FROM listings WHERE brand=? AND model=? AND suspicious=0",
                (m["brand"], m["model"])))
            d = dict(m)
            d["med"] = prices[len(prices) // 2]
            out.append(d)
        searches = sorted(db.search_stats().values(), key=lambda s: -s["good"])
        return render_template_string(
            PAGE, view="stats", likes=likes, dislikes=dislikes, models=out, searches=searches,
            min_votes=engine.cfg["learning"]["min_votes"], **common(),
        )

    return app
