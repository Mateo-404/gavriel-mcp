# Informe de optimización (3/12/2026, v0.58.0)

Método: el de la skill de la comunidad «performance-optimization» (addyosmani/agent-skills): medir → identificar → arreglar una cosa → volver a medir → proteger. Lo neutral se revierte. Como checklist de reglas para extensiones MV3 se usó la guía de la comunidad `pproenca/dot-skills` («chrome-extension», 67 reglas en 12 categorías; 231 estrellas, MIT). Ninguna skill se instaló: se leyeron como texto. Los números de impacto que traen esas guías (90 %, 100-500 ms…) son afirmaciones suyas, no medidas nuestras.

## 1. Lo medido

| Qué | Resultado |
|---|---|
| Panel en reposo, 30 s (v0.57.0) | 6 pasadas del observador, 3,0 ms en total, la más lenta 1,3 ms (v0.24.0: 9 pasadas, 36 ms, 21 ms) |
| Con pruebas de clics (v0.57.1) | 12 pasadas, 19,4 ms, la más lenta 14,5 ms (reacomodo al ocultar el menú) |
| `buildIndex` con 1.844 cuentas | ≈5 ms (ahora perezoso: se arma en un momento ocioso o en la primera búsqueda) |
| Empaquetar / desempaquetar / JSON del índice | 0,2 / 0,3 / 0,8 ms (≈420 KB) |
| Cierre rápido | `/open` ≈5 KB por cuenta (antes la lista completa, hasta 5,3 MB) |

Tamaños de `dist/` (crudo / gzip): `main.js` 125.356 / 45.420 · `mute.js` 31.995 / 12.168 · `options.js` 32.479 / 12.332 · `bridge.js` 23.852 / 7.043 · `background.js` 22.405 / 8.901 · `shortcuts.css` 33.113 / 7.052.
`main.js` pasó de 98 KB (v0.46.0) a 125 KB: es lo que más creció (cierre rápido, selección por tipos, ocultar panel, cartelito).

## 2. Contra la guía MV3 (lo que ya cumple)

- **Inyección específica:** los 4 content scripts solo en `https://app.gavriel.com.ar/*`; `document_start` únicamente donde hace falta (puente y red), el resto `document_idle`. El reproductor se inyecta por `chrome.scripting` solo en las pestañas de música.
- **Un solo `MutationObserver`** compartido por todos los suscriptores, agrupado, apagado con la pestaña oculta, e ignora lo que dibuja la propia extensión.
- **Service worker sin estado en variables:** `storage.session` para el enrutador de medios; sin `setInterval` en el fondo.
- **Red:** `declarativeNetRequest` (caché, tipografías, push) en vez de `webRequest`; un solo host.
- **Contexto invalidado:** `alive()` y `guard()` en todos los manejadores.
- **Storage:** el índice va en una sola operación (datos compactos + meta chica); las otras pestañas escuchan solo la meta.

## 3. Lo que se hizo en esta ronda

- Armado perezoso de las filas del índice (v0.57.1): sin tirones de 5 ms durante el armado.
- Botón de ocultar sin observador propio, sin selectores `:has()` sobre `<html>` (v0.57.0).
- Cartelito de observación (v0.58.0): lectura liviana por cuenta, caché de 45 s, pedidos repetidos unidos, nunca antes de 400 ms de mouse quieto.

## 4. Candidatos, por prioridad

1. **Tope de tamaño automático (HECHO en v0.58.1: `scripts/verify-budget.ts`, corre en cada `bun run build` de producción y lo hace fallar; tope ≈12 % sobre lo medido, p. ej. `main.js` 51 KB gzip y JS total 110 KB). Para subirlo: medir, anotar en `docs/perf-baseline.md` y cambiar el tope en el mismo commit.** Texto original: `main.js` crece versión a versión. Un test/gate que falle si `main.js` pasa de un presupuesto (p. ej. 50 KB gzip) o el total de JS de 150 KB gzip; usa `scripts/measure.ts`. Es el paso «proteger» del método. Presupuesto sugerido por la skill: JS inicial < 200 KB gzip (hoy ≈85 KB de content + fondo: bien).
2. **Medir antes de tocar: `:has()` del CSS** (barra de avisos, franja). Antes dio ruido (5,70 vs 5,47 ms). Solo cambiar si una grabación con la página llena muestra diferencia.
3. **Partir `main.js` por función (descartado otra vez).** La compilación cuesta ≈4 ms por pestaña; partirlo vuelve asíncronas piezas que disparan llamadas. Revisar solo si pasa de ≈160 KB.
4. **`permissions`:** hay `declarativeContent` (acción desactivada fuera de Gavriel) y `notifications`: están usados. Nada que quitar.
5. **Listeners:** 76 `addEventListener` contra 13 `removeEventListener` en `content/`. Son de vida de la página (el script vive lo que la pestaña); lo nuevo con ajuste prendido/apagado sí se desengancha (`setEnabled`). No hay fuga a corregir.
6. **No hacer:** Worker para el índice (5 ms una vez al día, y el CSP de la página puede bloquearlo), más caché, más paralelismo en el cierre rápido (el tope de 5/3 es para no castigar el servidor), AOT (el TS ya se compila a JS antes de empaquetar y Chrome cachea el código compilado).

## 5. Qué mejoraría Gavriel (con lo que ya hace la extensión)

- Menos peso en el panel: ya se cachean estáticos y se bloquean las notificaciones push; el índice evita buscar cuenta por cuenta.
- Menos clics en la operación: cierre rápido con confirmación, selección por varios tipos, motivo de observación sin entrar a la cuenta.
- Pendiente de medir en vivo: cierre rápido real (necesita una cuenta que elija el usuario) y la ronda automática en modo Prueba.
