# 🚗 Buscador de Ofertas — extensión de Chrome

Extensión de Chrome que busca **autos o cualquier producto** (celulares, laptops,
consolas, muebles…) en **Facebook Marketplace y en grupos de compra-venta (La Paz / El Alto)**
cada cierto tiempo, **aprende cuánto vale cada auto** y **aprende qué te gusta con
tus votos 👍 / 👎**. Avisa con notificaciones en la computadora y, si quieres, por
Telegram.

Funciona con tu sesión normal de Facebook y tu propia conexión, como si estuvieras
navegando tú. No hay que instalar Python ni usar la terminal.

## Instalación (5 minutos)

1. Descarga el proyecto: en GitHub, **Code → Download ZIP**, y descomprímelo.
2. En Chrome abre `chrome://extensions`.
3. Activa **Modo de desarrollador** (arriba a la derecha).
4. Presiona **Cargar descomprimida** y elige la carpeta **`extension`**.
5. Se abre la página de **Ajustes**. Revisa la ciudad (ver abajo) y guarda.
6. Asegúrate de tener la sesión de Facebook abierta en Chrome.
7. Fija el ícono 🔍 en la barra de Chrome y presiona **Buscar ahora**.

> También funciona en Edge, Brave y Opera (todos usan el mismo motor que Chrome).

## Cómo se usa

- **Busca sola** cada 20 a 40 minutos mientras Chrome esté abierto. Abre Marketplace
  en una ventana minimizada, lee los anuncios y la cierra.
- **Ícono de la extensión**: cuántas ofertas nuevas hay, buscar ahora, pausar.
- **Panel** (botón «Ver ofertas»):
  - *Ofertas*: ordenadas por puntaje.
  - *Sin votar*: aquí enseñas al sistema con 👍 / 👎.
  - *Qué aprendió*: tus gustos, las búsquedas que mejor funcionan y los precios de
    referencia por modelo.
- **Notificaciones** con botones 👍 / 👎. Al hacer clic se abre el anuncio.

## Cómo aprende

| Qué aprende | Cómo |
|---|---|
| **Precio justo (autos)** | Compara cada auto con los anuncios de la misma *marca + modelo + año*. Si hay pocos, estima con la depreciación del modelo por año y, si no, la de la marca. |
| **Precio justo (otros productos)** | Compara con los anuncios de **título parecido** (p. ej. «iPhone 13 128GB» con otros «iPhone 13 128GB», no con «iPhone 13 Pro»). Las palabras poco comunes, como el modelo o la capacidad, pesan más. En ambos casos descarta precios falsos o atípicos. |
| **Tus gustos** | Cada voto reentrena un modelo con la búsqueda, marca, modelo, año, rango de precio, km, zona, palabras del título y descuento. Después de 8 votos empieza a usar tus gustos; mientras más votas, más pesan frente al precio. |
| **Qué búsquedas sirven** | Cada búsqueda lleva cuenta de las ofertas buenas y 👍 que trajo. Las mejores se ejecutan más seguido y las demás se siguen probando de vez en cuando. |

También detecta **rebajas de precio** y no avisa de precios **sospechosamente bajos**
(más de 60% bajo el precio justo, casi siempre son falsos).

## Grupos de compra-venta

En **Ajustes → Grupos de compra-venta**:

1. Presiona **Traer mis grupos de Facebook** y toca los grupos de compra-venta que quieres vigilar
   (tienes que ser miembro), o pega el enlace de un grupo y presiona **Agregar**.
2. Guarda.

En cada ciclo la extensión abre los grupos (los que dan mejores resultados más seguido), lee las
publicaciones más recientes y se queda con las que **coinciden con tus búsquedas** y **dicen un
precio** («3.500 Bs», «$us 8.500», «precio 3500»…). Ignora los «busco / compro / necesito» y los
comentarios. Las publicaciones de grupos se comparan con las de Marketplace para el precio justo, y en
el panel puedes filtrar «Solo grupos».

## Sin que tengas que estar pendiente

- Las ofertas te llegan solas: **notificación en la computadora** y, si configuras Telegram, **al celular**,
  con botones 👍 / 👎 para seguir enseñándole.
- La extensión sigue trabajando aunque **cierres las ventanas de Chrome**: queda en segundo plano (ícono
  junto al reloj en Windows). Para que funcione:
  - En Chrome: **Configuración → Sistema → «Seguir ejecutando aplicaciones en segundo plano cuando se
    cierre Google Chrome»** activado.
  - La computadora debe estar **encendida y sin suspenderse**. En Windows: Configuración → Sistema →
    Inicio/apagado → Suspender: «Nunca» (al menos cuando está enchufada).
  - Tu sesión de Facebook debe seguir abierta. Si se cierra, te llega un aviso.

## Agregar búsquedas

En **Ajustes → Búsquedas** presiona **+ Agregar búsqueda** y llena:

- **Qué buscar**: lo mismo que escribirías en Marketplace (`iphone 13`, `ps5`, `laptop`, `refrigerador`…).
- **Tipo**: *Auto* u *Otro producto*.
- **Precio mín. / máx. (Bs)**: el mínimo es importante para descartar precios falsos
  (Bs 1) y accesorios (fundas, cargadores). Por ejemplo, para `iphone 13` pon un mínimo de Bs 1.500.

Mientras más específica sea la búsqueda, mejor el precio justo: `iphone 13` funciona
mejor que `celular`. En el panel puedes filtrar las ofertas por búsqueda.

## Configurar la ciudad

En Ajustes, «Ciudad en la URL de Marketplace» es lo que aparece después de
`/marketplace/` en la dirección cuando eliges La Paz como ubicación en Marketplace
(puede ser `lapaz` o un número). Con un radio de 40 km se cubren La Paz y El Alto,
y «Solo zonas que contengan» descarta anuncios de otras ciudades.

## Telegram (opcional)

1. En Telegram habla con **@BotFather** → `/newbot` → copia el token.
2. Escríbele cualquier mensaje a tu bot.
3. En Ajustes pega el token, presiona **Detectar mi chat** y luego **Enviar prueba**.

Los botones 👍 / 👎 de Telegram también enseñan al sistema (mientras Chrome esté abierto).

## Avisos importantes

- Solo busca **mientras la computadora está encendida** (con Chrome abierto o en segundo plano).
- En los grupos solo se ven las publicaciones que Facebook te muestra como miembro; las que no dicen
  precio («precio por interno») no se pueden comparar y se omiten.
- Facebook no permite el acceso automatizado en sus términos. La extensión usa
  pausas al azar y pocas búsquedas por ciclo; no bajes de 15 minutos entre ciclos.
- Si Facebook cambia el diseño de la página, quizá haya que ajustar
  `extension/src/parser.js`.
- Todo se guarda **solo en tu navegador** (nada se envía a otro servidor, salvo los
  avisos a tu propio bot de Telegram).

## Para desarrolladores

```
extension/
  manifest.json
  src/background.js   service worker: programa ciclos, abre Marketplace, avisa
  src/engine.js       lógica: búsquedas, ingesta, puntajes, votos (sin Chrome)
  src/parser.js       precio (Bs / $us), marca, modelo, año, km y zona
  src/pricing.js      modelo de precio justo
  src/learner.js      aprendizaje de tus votos
  src/telegram.js     avisos y votos por Telegram
  src/groups.js       publicaciones de grupos: precio en el texto, coincidencias, descartes
  src/similar.js      precio justo por anuncios parecidos
  pages/              panel, ajustes y popup
tests/                pruebas: npm test  (Node 18+)
python/               versión anterior en Python (scraper con Playwright + panel Flask)
```
