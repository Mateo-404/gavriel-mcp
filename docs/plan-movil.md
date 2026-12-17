# Plan de mejora de Gavriel en el celular (17/12/2026)

Base: medición en el teléfono (Xiaomi, Android 16, WebView 158), lectura del código de Gavriel y de la capa móvil, y dos
investigaciones (Android/WebView/Tauri 2 y apps de monitoreo similares). Orden = lo que más le cambia el turno al operador.

## Medición de hoy
- Memoria: app ≈395 MB PSS (Native 113 MB, gráficos 120 MB) + renderer del WebView ≈270 MB.
- Fluidez: 3,4 % de cuadros con tirones; p50 15 ms, p90 25 ms, p99 34 ms (meta: p90 < 16,7 ms).
- Sesión: Gavriel guarda el token en `localStorage` (`gavriel-auth-storage`), **vence a la hora** y se renueva con cada
  pedido. «Guardar cuenta 20 días» es el **dispositivo de confianza del 2FA** (`gavriel-trustedTokens`), no la sesión.
  Con la app en segundo plano la página deja de pedir → a la hora el token vence → hay que volver a entrar.

## Fase 1 · Que la app no se muera ni desloguee (app nativa)
1. **Servicio en primer plano** («Gavriel conectado», tipo `specialUse`; `dataSync` tiene tope de 6 h en Android 15+) +
   `setRendererPriorityPolicy(IMPORTANT, false)` + exención de batería. Mantiene vivo el socket y el sondeo de Gavriel:
   el token se sigue renovando solo y llegan los avisos con la pantalla apagada. Resuelve el login «para siempre» sin
   guardar contraseñas ni pedidos nuevos.
2. **Chequeo al abrir**: si falta exención de batería, inicio automático de Xiaomi, permiso de notificaciones o de No
   molestar, un cartel con el botón que abre esa pantalla.
3. **Si igual se cerró la sesión**: autocompletar del administrador de contraseñas en el login (un toque) y, con el
   dispositivo de confianza, sin 2FA.
4. `onRenderProcessGone` → recargar (hoy queda en blanco).

## Fase 2 · Alarmas que no se pierden
5. Canal de alarma con sonido propio, `USAGE_ALARM` y salto de No molestar (con permiso del usuario).
6. Tocar un aviso navega dentro de Gavriel sin recargar (hoy `location.href` corta una llamada en curso).
7. Acciones en el aviso: «Abrir cuenta».

## Fase 3 · Llamadas cómodas
8. Barra de la ronda: botón de silencio, protección contra doble toque en «Siguiente».
9. Sensor de proximidad desde que se aprieta Llamar (pantalla apagada contra la oreja).
10. Altavoz/auricular/Bluetooth desde un botón (`setCommunicationDevice`).
11. Contacto: tocar la tarjeta **llama**; entrar/salir de la ronda pasa a un interruptor propio a la izquierda (hoy un
    toque de más saca al contacto de la ronda sin querer).
12. «Siguiente alarma» al cerrar: ir directo a la próxima cuenta más urgente (idea de Bold Manitou).

## Fase 4 · Robustez y rendimiento de la capa
13. Resumen de la cuenta: `finally` en `askSummary` (hoy un error lo deja «Cargando…» para siempre) y reintentos con tope.
14. Wake lock: el panel lo suelta al entrar a una cuenta (`mobile-panel.ts:144`); mantenerlo en toda la app.
15. «Cargar más eventos»: tope (200) y `IntersectionObserver` en lugar de recorrer todos los botones en cada pasada.
16. Contactos: actualizar filas en el lugar en vez de rehacer el panel en cada cambio de la ronda.
17. Montar solo lo de la pantalla actual (panel o cuenta), y lecturas de layout antes que escrituras.
18. Aviso de versión: cada 60 s y nunca recargar con una llamada en curso (hoy cada 3 s y corta la llamada).
19. Volver a medir: meta p90 < 16,7 ms y memoria estable en 12 h.

## Estado (17/12/2026, madrugada)
Hecho y probado en el teléfono: servicio «Gavriel conectado» (primer plano `specialUse` + CPU despierta), sin cartel de
permisos (pedido del usuario), sesión conservada tras reinstalar, barra de llamada con silencio, sin Miguel/música/precarga
en el celular. Hecho sin probar con llamada real: proximidad, freno de doble toque, canal `alarm` por volumen de alarma,
aviso que abre la cuenta sin recargar, recarga si cae el renderer. Pendiente: tocar la tarjeta = llamar (11), «siguiente
alarma» (12), montar solo la pantalla actual (17), medir 12 h (19).

**Tauri 2 (verificado en docs.rs):** `initialization_script` en Android con URL remota usa `onPageStarted`, que «no está
garantizado que corra antes que otros scripts»: la capa necesita correr antes que Gavriel (interceptar XHR/fetch, socket,
SIP). Con eso, Tauri hoy rompería la extensión. No hay plugin oficial de servicio en primer plano y Notifications no
marca Android en su tabla. Decisión: quedarse en Expo; revisar Tauri cuando ese punto cambie.

## Fase 5 · App final
20. Recién con todo lo anterior andando: decidir Tauri 2 vs. quedarse en Expo. Tauri 2 usa el mismo WebView del sistema
    (no gana fluidez) y APK mucho más chico, pero servicio en primer plano, audio, proximidad, canales de alarma y
    cookies van en Kotlin propio igual. Se construye con lo de las fases 1–3 ya probado como plugins Kotlin.

## Fuera de alcance por ahora
- Push del servidor (FCM): lo tiene que mandar Gavriel.
- Filtro de alarmas con IA, verificación por video previa (ya existe la pared de Miguel).
- Atender eventos solos al entrar (escritura nueva: espera respuesta del usuario).
