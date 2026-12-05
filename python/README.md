# Versión Python (alternativa)

> La versión principal ahora es la extensión de Chrome (ver README en la raíz). Esta versión sirve si quieres correrlo en un servidor o PC sin Chrome abierto. Ejecuta los comandos desde esta carpeta `python/`.

Busca autos en Facebook Marketplace sin parar, **aprende cuánto vale cada auto**
y **aprende qué te gusta a partir de tus votos**. Te avisa por Telegram y tiene
un panel web para revisar las ofertas.

## Cómo aprende

| Qué aprende | Cómo |
|---|---|
| **Precio justo** | Con cada anuncio que ve arma una referencia por *marca + modelo + año*. Si hay pocos datos, usa una regresión por año del modelo (aprende la depreciación) y, si no, la de la marca. Descarta precios atípicos o falsos. |
| **Tus gustos** | Cada 👍 / 👎 (en Telegram o en el panel) reentrena un modelo con marca, modelo, año, rango de precio, kilometraje, zona, palabras del título y descuento. Con pocos votos manda el descuento; mientras más votas, más pesan tus preferencias. |
| **Qué búsquedas sirven** | Cada búsqueda lleva cuenta de cuántas ofertas buenas y 👍 trajo. Las mejores se ejecutan más seguido, y las demás se siguen probando de vez en cuando (muestreo de Thompson). |

También detecta **rebajas de precio** en anuncios que ya vio y te vuelve a avisar.

## Instalación (en tu computadora)

Requiere Python 3.10 o superior.

```bash
git clone https://github.com/VladySoto/BuscadorOfertas.git
cd BuscadorOfertas
python -m venv .venv
# Windows: .venv\Scripts\activate    Linux/Mac: source .venv/bin/activate
pip install -r requirements.txt
python -m playwright install chromium
cp config.example.yaml config.yaml     # en Windows: copy config.example.yaml config.yaml
```

## Uso

```bash
python -m buscador login          # 1. abre un navegador: inicia sesión en Facebook y presiona Enter
python -m buscador test-telegram  # 2. (opcional) verifica el bot de Telegram
python -m buscador run            # 3. busca sin parar + panel en http://127.0.0.1:8000
```

Otros comandos:

- `python -m buscador once` — un solo ciclo de búsqueda.
- `python -m buscador web` — solo el panel web.
- `python -m buscador rescore` — recalcula precios y puntajes.

### Primeros días

1. Déjalo correr: el precio justo necesita al menos 5 anuncios parecidos por modelo.
2. Vota 👍 / 👎 en Telegram o en el panel (vista **Sin votar**). Después de 8 votos
   empieza a usar tus preferencias.
3. Revisa **Qué aprendió** en el panel para ver tus gustos, las mejores búsquedas
   y los precios de referencia por modelo.

## Configurar la ciudad

En `config.yaml`, `location.city_slugs` es lo que aparece en la URL de Marketplace
después de `/marketplace/` cuando eliges La Paz como ubicación (puede ser `lapaz`
o un número). Con `radius_km: 40` se cubren La Paz y El Alto, y `accept` filtra
los anuncios de otras ciudades.

## Avisos importantes

- **Facebook no tiene una API pública para Marketplace.** Este programa lee la página con
  tu sesión, como lo harías tú. Facebook prohíbe el acceso automatizado en sus términos,
  así que úsalo para uso personal y con moderación (las pausas aleatorias ya vienen
  configuradas). Si haces búsquedas muy seguidas, Facebook puede pedir verificación o
  bloquear la cuenta temporalmente.
- Si Facebook cambia el diseño de la página, puede que haya que ajustar `buscador/parser.py`.
- Los "precios sospechosos" (más de 60% por debajo del precio justo) no se avisan:
  suelen ser anuncios con precio falso para atraer clics.
- Tus datos quedan en `data/` (base SQLite y sesión del navegador). No los subas a GitHub.

## Estructura

```
buscador/
  scraper.py   navegador automatizado (Playwright) y URLs de búsqueda
  parser.py    precio (Bs / $us), marca, modelo, año, km y zona
  pricing.py   modelo de precio justo
  learner.py   aprendizaje de tus votos
  engine.py    ciclo: elegir búsquedas → leer → valorar → avisar
  notifier.py  Telegram con botones 👍 / 👎
  web.py       panel web
  db.py        SQLite
tests/         pruebas (python -m pytest)
```
