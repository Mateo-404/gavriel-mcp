# Gavriel Tools (extensión de Chrome para app.gavriel.com.ar)

El usuario es operador de monitoreo de alarmas y escribe en español: responder en español, directo y sin relleno.

## Estado del trabajo de arquitectura y optimización
Se ejecutó lo que pedía **`docs/GUIA-OPTIMIZACION.md`** (versiones 0.20.1 a 0.24.0): línea de base y `scripts/measure.ts`, verificación del paquete en el build,
puente único entre mundos (`shared/page-rpc.ts`), `shortcuts.ts` dividido (`page`, `badges`, `music-feature`, `index-feature`, `settings-sync`),
ajustes declarativos (`SWITCH_DEFAULTS`), índice compacto con Web Lock, CSS minificado, fondo sin depuración y tests consolidados (331 → 282).
La arquitectura vigente está en el README (sección «Arquitectura») y los números en `docs/perf-baseline.md`.

**Pendiente** (lo que no se pudo cerrar sin el navegador del usuario o no alcanzó la meta):
1. Medir en vivo, con la extensión recargada, las pasadas del observador (`data-gv-perfon` → `data-gv-perf`, ahora separadas por suscriptor: `indicadores`, `cuenta`, `clave`) y el tamaño del índice guardado. Con la mascota prendida y apagada.
2. ~~4.2 de la guía~~ (hecho en v0.45.0: `OWN` en `runtime.ts` incluye mascota, reproductor, buscador y ronda). Falta confirmarlo con la medición en vivo.
3. `main.js` está en ~98 KB (36 KB con gzip; meta histórica 55 KB, hoy fuera de alcance por las funciones nuevas). **No se hizo la carga diferida** (partir mascota, reproductor, ronda automática e índice): obliga a volver asíncronas esas piezas y no se puede verificar sin recargar la extensión en el Chrome del usuario. Decidir con la medición del punto 1 (costo de arranque en una pestaña fría). Los tests son 396 en 53 archivos (la meta de ~150 está abandonada: lo que queda es lógica pura y puentes de seguridad). Tests con esperas reales que conviene pasar a relojes inyectados: `bundle-smoke` (400 ms), `dialog-confirm`, `media-bar`, `auto-round-pilot` y `fonts-links`.
4. Probar con una llamada entrante real el cartel de cuenta (el número se lee de forma defensiva de la sesión SIP).
5. **Ronda automática** (v0.39.0, `shared/auto-round.ts`, `content/auto-round.ts`, `content/voice-meter.ts`; botón «Manual / Automático» en la barra de la ronda): por defecto **Manual**. Regla de oro: solo actúa con señales de certeza y NO interpreta la voz del otro lado (persona/contestador se confundían y dio por atendida una llamada que no lo estaba); solo cuenta que hable el operador. Falta verlo con llamadas reales en modo **Prueba** (registro en Opciones › Ronda de llamadas, con veredicto ✔/?/✘) antes de usar **Automático**. No verificado: que la troncal FXO deje pasar al navegador los tonos de ocupado/llamada con la cadencia UIT-T de Argentina, y la línea muerta (silencio total 25 s). Probarlo únicamente con el teléfono propio del usuario (pedírselo, no va en el repo) desde el marcador.

## Reglas permanentes
- **Bun primero, si no pnpm.** Nunca npm ni yarn.
- **Token de Gavriel:** solo lo usan `src/content/gavriel-api.ts` (`GET` a rutas de lectura del índice: lista de cuentas, contactos de una cuenta y, desde la v0.48.0, el listado paginado `/api/account-contacts?page=&limit=` con parámetros numéricos; si no es de fiar se vuelve a pedir por cuenta) y `src/content/gavriel-actions.ts` (el cierre rápido de cuentas seleccionadas), en memoria del mundo MAIN. Nunca se guarda, no cruza al mundo aislado y no se lee ni se loguea en ningún otro lado.
- **Escrituras en la API de Gavriel (autorizadas por el usuario el 28/11/2026 solo para el cierre rápido):** únicamente las cuatro operaciones de `shared/intervention-actions.ts` (`validateAction`, lista cerrada: leer categorías, `POST /interventions/bulk-transition` a `in_progress`, leer intervenciones de una cuenta, `PATCH /interventions/<id>` a `closed`), máximo 20 cuentas, solo con el ajuste `closeSelected` prendido (apagado por defecto), nunca sin la ventana de confirmación. Cualquier otra escritura (p. ej. `/interventions/bulk`) necesita un OK nuevo del usuario. **Nunca probar estas escrituras contra cuentas de clientes:** el primer ensayo en vivo lo hace el usuario con una cuenta que él elija.
- **Cuentas y llamadas:** no hacer llamadas reales ni cambiar el estado de una cuenta (abrir una puede dejarla «en intervención»). El único teléfono de prueba es el del usuario (pedírselo, no va en el repo), solo desde el marcador y pidiendo confirmación. Nunca contactos de clientes. Privacidad de los datos de clientes.
- **Git:** no hacer push sin permiso; darle al usuario `git push origin gavriel-extension`. Un commit por fase, con el trailer `Co-Authored-By` del modelo que lo hace.
- **Edición:** heredoc, `sed` y `node -e` rompen barras y comillas: usar Write y Edit. Sin Python.
- **Verificación en vivo:** el usuario recarga la extensión y se prueba en su Chrome con claude-in-chrome en solo lectura; las herramientas de red no muestran los pedidos propios de la extensión (el estado del índice queda en `<html data-gv-index>`).
- **Servidor SSH** (`usuario@servidor-interno`, clave en el agente de Bitwarden, `ssh.exe` de Windows): el usuario pidió **no depender** de él. No usarlo salvo que lo pida.
