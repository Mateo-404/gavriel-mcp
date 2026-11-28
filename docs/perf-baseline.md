# Línea de base de rendimiento

Se genera con `bun run build && bun run scripts/measure.ts`. En el navegador: poner `data-gv-perfon` en `<html>` (consola de la
página) y leer `data-gv-perf` (pasadas del observador del DOM, ms totales y la más lenta).

## Antes (v0.20.0, 331 tests en 46 archivos)
| archivo | crudo | gzip |
|---|---:|---:|
| background.js | 14.539 | 5.652 |
| content/bridge.js | 13.170 | 3.293 |
| content/main.js | 64.537 | 23.006 |
| content/music.js | 6.563 | 2.547 |
| content/mute.js | 16.844 | 6.675 |
| content/shortcuts.css | 18.069 | 5.061 |
| options/options.js | 13.238 | 4.912 |
| popup/popup.js | 6.750 | 2.640 |
| **TOTAL (js + css)** | **172.018** | **58.305** |

Tests: 331 pass en 46 archivos, ~3,2 s (con arranque).

## Después (v0.23.1, 282 tests en 39 archivos)
| archivo | crudo | gzip |
|---|---:|---:|
| background.js | 12.582 | 5.157 |
| content/bridge.js | 11.872 | 3.101 |
| content/main.js | 64.794 | 23.530 |
| content/music.js | 6.631 | 2.588 |
| content/mute.js | 17.123 | 6.810 |
| content/shortcuts.css (minificado) | 13.005 | 3.307 |
| options/options.js | 11.070 | 4.614 |
| popup/popup.js | 5.452 | 2.438 |
| **TOTAL (js + css)** | **158.407** | **55.430** |

- Total: −8 % crudo (172.018 → 158.407) y −5 % gzip (58.305 → 55.430). Sale del CSS minificado (−28 % el de shortcuts), del fondo sin
  diagnóstico de depuración (−2 KB) y de los ajustes declarativos (`options.js` −2 KB, `bridge.js` −1,3 KB).
- `main.js` quedó igual (64,5 → 64,8 KB): el trabajo nuevo (índice, ronda, Ctrl+Espacio, cartel de llamada entrante) compensó lo que se sacó
  del orquestador. La meta de 55 KB no se alcanzó; el camino es partir lo que solo se usa en «Cuentas» (desplegable e índice) a un script aparte.
- Tests: 331 → 282 (−15 %) y de 46 a 39 archivos. La meta de ~150 no se alcanzó: lo que queda es lógica pura y los puentes de seguridad.

## Medido en el navegador (v0.24.0, Chrome del usuario, 18/11/2026)
- Panel de monitoreo en reposo (~30 s): **9 pasadas, 36 ms en total (≈4 ms cada una), la más lenta 21 ms**.
- Lista de cuentas escribiendo en el buscador: 10 pasadas, 10 ms en total, la más lenta 5 ms.
- Índice: leyó lo guardado (1.844 cuentas) sin pedir nada; el desplegable responde al instante.
- No hay medición «antes» en el navegador (la v0.20 no tenía el contador), así que estos números son la referencia de aquí en adelante.

## Después de la auditoría (v0.46.0, 396 tests en 53 archivos, 22/11/2026)
| archivo | crudo | gzip |
|---|---:|---:|
| background.js | 22.315 | 8.933 |
| content/bridge.js | 23.657 | 7.048 |
| content/main.js | 98.124 | 36.330 |
| content/music.js | 7.755 | 3.143 |
| content/mute.js | 28.169 | 11.103 |
| content/shortcuts.css (minificado) | 22.940 | 5.277 |
| options/options.js | 31.792 | 12.159 |
| popup/popup.js | 15.109 | 6.116 |
| **TOTAL (js + css, con fuentes CSS y opciones)** | **270.417** | **95.903** |

- El total no es comparable con las tablas de arriba: ahora incluye `options.css`, `popup.css` y las hojas de tipografías. Entre v0.23.1 y hoy se
  sumaron funciones grandes (ronda automática, medidor de voz, mascota, estilo Comodidad, buscador de ajustes, índice con reintentos), por eso
  `main.js` pasó de 64,8 a 98,1 KB (36,3 KB con gzip) y `mute.js` de 17,1 a 28,2 KB.
- Tipografías del paquete (`dist/fonts`): 412 KB → 269 KB al sacar el alfabeto latino extendido de Atkinson, Inter y Plex (el español entra
  entero en `latin`; los caracteres de otras lenguas caen a la tipografía de respaldo). La hoja de Geist, la de Gavriel, no se tocó.
- **No se hizo la carga diferida, y ahora hay números que lo justifican** (V8, compilación sin ejecutar, mediana de 40): `main.js` 3,89 ms,
  `mute.js` 1,09 ms, `bridge.js` 0,62 ms, `background.js` 0,79 ms, `music.js` 0,29 ms. Se paga una vez por pestaña; partirlo ahorraría ~2 ms a cambio de
  volver asíncronas la mascota, el reproductor, la ronda y el índice. Tampoco valen la pena cargar las fuentes de `bridge.js` por `<link>` (~0,2 ms) ni
  partir el CSS. El selector `:not(.gv-mascot *)` de «sin animaciones» tarda 5,70 ms contra 5,47 ms del simple en recalcular estilos (363 elementos en el
  panel, 40 mediciones): ruido, no se cambia.
- Cambios de ejecución de esta ronda (se miden con `data-gv-perfon`, que ahora separa las pasadas por suscriptor: `indicadores`, `cuenta`, `clave`):
  lo que dibuja la extensión ya no despierta al observador (mascota, reproductor, buscador, ronda), cada suscriptor corre solo en su pantalla y con
  su propio respaldo, las búsquedas de colgar/atender/cerrar intervención se hacen una sola vez por pasada y la mascota no tiene reloj con la
  pestaña oculta.

## Pendiente de medir en el navegador
- Pasadas del observador por minuto y ms por pasada (`data-gv-perfon` / `data-gv-perf`) en el panel con eventos entrando, con la mascota prendida y
  apagada: es la prueba de que filtrar las mutaciones propias (4.2) ayuda y no rompe repintados.
- Tamaño de `chrome.storage.local` del índice (formato compacto) y de los avisos `onChanged` entre pestañas.
- ~~Costo de arranque de `main.js`~~: medido (3,9 ms de compilación por pestaña); la carga diferida no se justifica.
