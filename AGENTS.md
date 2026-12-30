# Gavriel MCP — contexto para agentes (OpenCode / Claude)

## Datos ficticios (REGLA OBLIGATORIA, el repo es público)

**Usar SIEMPRE datos ficticios antes de subir cualquier cosa al repo.** Vale para código, comentarios, tests, e2e, docs,
capturas, logs, mensajes de commit, issues, PRs y releases.

- Nunca copiar de Gavriel, Miguel u Odoo nombres de clientes o contactos, teléfonos, domicilios, emails, números de cuenta
  ni ids reales. Tampoco IPs, usuarios de servidores ni credenciales.
- Usar datos evidentemente inventados: `CLIENTE FICTICIO`, `CALLE FICTICIA 100`, `3492000101` (abonado que empieza con 000),
  `alguien@example.com`, `clficticio000000001`.
- Si un bug solo se reproduce con datos reales, anonimizarlos antes de escribir el test o el informe.
- Antes de cada commit, revisar `git diff --cached` buscando datos reales. Ante la duda, tratarlos como reales y reemplazarlos.
- Si ya se commiteó un dato real, no alcanza con borrarlo en otro commit: avisar al usuario y no hacer push.

## Qué es

Servidor MCP que expone la API REST de **Gavriel** (monitoreo de alarmas de
Marinozzi Sistemas de Seguridad) como tools para agentes. La API base es
`https://app.gavriel.com.ar/api` y el server hace login con
`GAVRIEL_EMAIL`/`GAVRIEL_PASSWORD` (leídas de `.env` o variables de entorno).

Implementado sobre el **MCP TypeScript SDK v2** (`@modelcontextprotocol/server`
+ `/client`, spec 2026-07-28), zod 4 y TypeScript 7. Las tools se registran
con `server.registerTool(name, config, cb)`; el gate de escrituras vive en
`src/tools/writeHelpers.ts` (`requireConfirm`).

Datos de producción: **+170.000 tickets**. Siempre acotá las consultas de
lectura con filtros y/o `limit` bajo (default 25, tope 200).

## Convención de `confirm` (CRÍTICA — no se pierde con la compactación)

Toda tool de **escritura** recibe un parámetro `confirm: boolean`
(tools nuevas: registrarlas con `defineWrite`/`defineRead` de `src/tools/registry.ts`,
que deriva el guard destructivo de `isDestructive` y aplica `ensureOk` + signal):

- `confirm` **ausente o `false`** → la tool NO ejecuta nada. Devuelve un
  preview (método, path, body) para mostrar al usuario y pedir confirmación.
- `confirm: true` → ejecuta la llamada real contra datos de producción.

Reglas:
1. **Nunca** llamar una tool de escritura con `confirm: true` sin mostrar el
   preview antes y sin que el usuario confirme explícitamente.
2. Si el usuario solo pidió "información", "preview", "qué haría", etc.,
   llamar **sin** `confirm` (o con `false`) y reportar el preview.
3. Las tools de lectura no tienen `confirm` y son seguras.
4. Cada escritura ejecutada se loguea en
   `~/.local/share/gavriel-mcp/writes.log` (JSONL). Ese log es local y
   adicional al audit log propio de Gavriel.

## Herramientas

Los nombres MCP no llevan prefijo (`create_ticket`, `list_tickets`…). En las
sesiones de opencode se exponen antepuestos con el nombre del server
(`gavriel_`): `create_ticket` → `gavriel_create_ticket`.

El inventario completo (hoy 217 tools; la fuente de verdad es
`test/tools.snapshot.json`, que regenera `bun run test:snapshot`) está en
`README.md · Tools`. Regla corta que no se pierde con la
compactación: toda tool de **escritura** lleva `confirm`, toda tool de
**lectura** no. Las batch (`bulk_*`) devuelven `{ summary:{total,ok,failed},
results:[{id,ok,status?,error?}] }`.

Catálogos (resources, cache 1 h): `gavriel://catalog/...` (estados/prioridades
de ticket, categorías, tipos de evento, protocolos, marcas, etc.). Para
resolver valores válidos de `status`/`priority`/`categoryId` en los flujos de
escritura, consultar estos catálogos antes.

## Payloads de escritura confirmados contra el bundle del frontend

Estos son los shapes reales que arma el frontend (no inventados):

- Crear intervención: `POST /interventions`
  `{ assignedUserId, accountId, currentStatus: "in_progress" }`
- Bulk: `POST /interventions/bulk`
  `{ accountIds[], assignedUserId, reason, eventTypeId? }`
- Cerrar intervención: `PATCH /interventions/{id}`
  `{ currentStatus: "closed", categoryId?, resolution? }`
- Observación: `PATCH /interventions/{id}`
  `{ currentStatus: "observation", observationComment? }`
- Crear/actualizar ticket: `POST /tickets` / `PATCH /tickets/{id}`
  `{ title, description, priority, status, accountId?, categoryId?,
     assignedUserId?, resolution? }`
- Cerrar ticket: `PATCH /tickets/{id}/close` `{ resolution }`
- Actividad en ticket: `POST /activities`
  `{ ticketId, title, description?, type (MESSAGE|TASK|NOTIFICATION|REMINDER|ALERT|UPDATE), assignedUserId? }`
- Marcar evento: `PATCH /events/{id}` `{ status: "processed"|"attending"|... }`
- Mensaje helpdesk: `POST /conversations/{id}/messages` `{ body, messageType: "text" }`
- Nota de cuenta: `POST /accounts/{id}/notes`
  `{ type: "bitacora"|"temporal"|"fija", content, validFrom?, validUntil? }`

Estados de evento: `pending`, `attending`, `processed`, `self-processed`,
`cancelled`, `hidden`. Estados de intervención: `in_progress`, `waiting`,
`transferred`, `closed`, `observation`.

## Escrituras Tier 2 (payloads confirmados contra el bundle)

- Marcar conversación leída: `POST /conversations/{id}/read` `{}`
- Marcar actividad leída: `PATCH /activities/{id}/mark-as-read` `{ readAt }`
  (si no se pasa, el server usa la fecha actual)
- Marcar actividad no leída: `PATCH /activities/{id}/mark-as-unread` `{}`
- Editar actividad: `PATCH /activities/{id}`
  `{ title?, description?, type?, assignedUserId?, ticketId? }`
- Contacto de cuenta: `POST /account-contacts`
  `{ accountId, name, phone?, email?, description?, order? }`
  / `PATCH /account-contacts/{id}` (mismos campos sin accountId)
- Reordenar contactos: `reorder_account_contacts` (tool propia, no un endpoint
  único): recibe `accountId` + `orderedContactIds` y deja los `order` espaciados
  por 10 (`(i+1)*10`) para dejar lugar a inserciones futuras; simula
  colisiones transitorias y, si hay ciclo, hace un barrido temporal antes de
  fijar los valores finales. Solo PATCHea los que cambian.
- Agendar servicio: `PATCH /services/{id}/schedule`
  `{ scheduledDate, slotCount?, assignedUserId? }`
- Editar servicio: `PATCH /services/{id}`
  `{ accountId?, type?, title?, description?, priority?, assignedUserId?, categoryId? }`
- Días no laborales de técnico: `POST /users/{id}/non-working-days/range`
  `{ from (YYYY-MM-DD), to (YYYY-MM-DD), label? }`
- Día no laboral de empresa: `POST /companies/{id}/non-working-days`
  `{ date (YYYY-MM-DD), label? }`

`TIER3_PENDIENTE.md` es un inventario **histórico y desactualizado**: desde
entonces se implementaron los borrados (`delete_*`), alta/edición/reset-otp de
usuarios, bridges/conexiones/dispositivos/particiones/zonas, catálogos
(`upsert_catalog_item`, `delete_catalog_item`, event types/codes/formats,
marcas/modelos) y archivos (`link_file_to_ticket`, `delete_file`). Siguen sin
implementar `/auth/register`, `/auth/2fa/*`, facturación/órdenes y
credenciales de integración. Verificar contra `test/tools.snapshot.json`
antes de asumir que algo falta.

## Escrituras: concurrencia y robustez

- `src/gavrielClient.ts` ejecuta escrituras (post/patch/delete) bajo un
  **semáforo** de `GAVRIEL_MCP_WRITE_CONCURRENCY` (default 5) en vuelo, y una
  **cola FIFO por prefijo** para recursos con unique constraints del backend
  (`/account-contacts`: el campo `order` rompe con escrituras hermanas en
  paralelo). Los GET quedan concurrentes sin límite. Esto permite lanzar un
  grupo de PATCH de reordenamiento en paralelo sin conflictos 409 desde el
  cliente (ver `reorder_account_contacts`).
- **Reintento automático solo en GET** (429/5xx con backoff). Repetir una
  escritura tras un 5xx puede duplicarla si el backend la aplicó antes de
  fallar la respuesta; por eso las escrituras no se reintentan.
- **Anti-tormenta de login**: tras un login exitoso, un `401` en los próximos
  15 s lanza error claro en vez de re-loginear en loop (evita bloqueo de
  cuenta).
- El backend de Gavriel falla de forma **intermitente** (a veces devuelve un
  body truncado con HTTP 200). El cliente detecta esto: devuelve
  `writeStatus: "applied_response_unparseable"`, loguea el body crudo en
  `~/.local/share/gavriel-mcp/writes.log` y re-lee el recurso para verificar
  el estado real. Ante este `writeStatus`, **no asumir fallo ni éxito**: leer
  el `verifiedState` devuelto o re-consultar el recurso.
- Tras una escritura, los endpoints con path de acción
  (`mark-as-read`, `mark-as-unread`) re-leen el recurso **padre**.

## Verificación

- `bun run selfcheck`: suite rápida offline (preview sin ejecutar,
  `applied_response_unparseable`, re-lectura a padre, 4xx genuinos,
  serialización de la cola, whitelist de `get`, gate de roles
  readonly/full, orden de resolución de
  secretos keyring/env/legacy, reintentos/backoff de gavrielClient en
  401/429/5xx y errores de red). Todo en verde = invariantes core OK (el
  conteo de checks crece con el tiempo; no hardcodear el número acá).
- `bun run regression`: comparación tool vs endpoint crudo contra el backend
  real (muestra fija de datos). Compara estructura estable (ignora orden de
  arrays, `updatedAt` y celdas horarias de drift), no el JSON exacto. Necesita
  el `.env` y conexión a `app.gavriel.com.ar`.
- CI (`.github/workflows/ci.yml`): typecheck + build + selfcheck en cada push
  y PR. No corre `regression` (necesita credenciales y red) ni pega contra
  `app.gavriel.com.ar` de ninguna forma.
- Package manager y runtime de desarrollo: **bun** (campo `packageManager` en
  `package.json` fija la versión; CI la lee con `bun-version-file`). Instalar con
  `bun install --frozen-lockfile`; no regenerar `bun.lock` a mano. `bunfig.toml`
  fija un cooldown de 3 días para versiones nuevas (`minimumReleaseAge`).
- `bun run test`: typecheck + `bun test` (incluye `contract` = snapshot de
  tools/list y `destructive-guard` = ninguna tool destructiva escribe sin
  aprobación) + `test:node` (login-retry, que necesita `node --test`).
- `bun run bench`: costo de contexto de tools/list por toolset/rol (offline).
- `bun run build:bin && bun run smoke:bin`: binario compilado + smoke por stdio.

## Bridge transformation rules (QuecLink GL320MG)

Los bridges transforman los códigos del protocolo antes de almacenarlos. Conocer
las reglas es necesario para crear event codes correctos:

| Sección protocolo | Bridge transforma | Ejemplo | Almacenado |
|-------------------|-------------------|---------|------------|
| 3.3.4 event reports | GT → E | GTSTT → ESTT | `Exxx` |
| 3.3.4 restores | GT → R | GTEPF → REPF | `Rxxx` |
| 3.3.1-3.3.3, 3.4 | Sin transform | GTFRI → GTFRI | `GTxxx` |

**Regla:** eventos de la sección 3.3.4 usan prefijo **E**, restauraciones
usan **R**, el resto mantiene **GT**. La regla es del bridge, no del backend.
Otros formatos pueden tener reglas diferentes — verificar con eventos reales
antes de crear codes para un formato nuevo.

## Configuración (variables de entorno)

La tabla completa de variables vive en `README.md · Configuración`. Nota
operativa:

- `GAVRIEL_MCP_ROLE`: `readonly` | `lite` (lectura + escrituras core: tickets,
  intervenciones, conversaciones) | `full` (default del server; el
  `manifest.json` de MCPB defaultea a `readonly` a propósito: el bundle para
  Claude Desktop arranca con el mínimo privilegio y se sube a mano).
- `GAVRIEL_PROFILE`: perfil del CLI (`gavriel login`) a usar; sin
  `GAVRIEL_EMAIL` se usa el perfil activo. Perfiles en `GAVRIEL_CONFIG_DIR`
  (default `~/.config/gavriel`), sin secretos.
- `GAVRIEL_ALLOW_PLAINTEXT=1`: permite guardar el trusted token en texto plano
  cuando no hay almacén seguro (Windows usa DPAPI, Linux libsecret).
- `GAVRIEL_ALLOW_CUSTOM_API_BASE=1`: necesario (en el entorno real, no en
  `.env`) para apuntar `GAVRIEL_API_BASE` a un host que no sea el de Gavriel.
- `GAVRIEL_POLL_SEC`: poller opt-in de eventos pendientes (mín. 30 s; emite
  notificaciones de log y `resources/updated`).
  Lee `accounts-with-pending-events` (envelope `{data}` con la cuenta anidada en
  `item.account`: usar `parsePendingAccounts`/`flattenPendingAccount` de
  `src/notifications/pending.ts`, nunca `item.id`) y clasifica alarmas (Contact ID / `eventsType.name`).
- `GAVRIEL_REALTIME=1`: abre el Socket.IO de monitoreo (`src/realtime/socket.ts`,
  protocolo en `docs/reverse-engineering.md`): invalida el cache por evento y
  dispara el poller con debounce; tras reconectar vacía el cache. Probar con
  `bun scripts/realtime-probe.mjs 45` (solo lectura).
- `GAVRIEL_MCP_MAX_RESPONSE_CHARS` (default 150000): tope global por respuesta.
- `GAVRIEL_MCP_TOOLSETS=lazy`: `core` + meta-tool `enable_toolset` (carga grupos bajo demanda).
- `GAVRIEL_CLAUDE_DESKTOP_CONFIG`: ruta alternativa del JSON de Claude Desktop
  para `gavriel mcp install` (tests).
- `GAVRIEL_MCP_TOOLSETS`: lista separada por comas (default `all`) de grupos de módulos: core, notifications, video, telephony, infrastructure, coreGaps, composites. Nombre desconocido = error al arrancar.
- `GAVRIEL_MCP_DESTRUCTIVE_APPROVAL`: `elicitation` (**default**) | `off`. Con
  `elicitation`, las tools destructivas piden **aprobación humana por
  elicitation** (form con boolean) además del `confirm`. El conjunto cubre
  `delete_*`, `bulk_*`, `restart_*`, `toggle_*`, `cleanup_*`,
  `send_conversation_message`, las campañas de notificación, `create_user` /
  `update_user` / `reset_user_otp`, `notify_barrio`, el mantenimiento de zonas y
  las actualizaciones de bridge/conexión/empresa (ver `src/tools/*`). Si el
  cliente no soporta elicitation o el usuario rechaza, no se ejecuta (falla
  cerrado); `off` lo desactiva explícitamente. Nota: `ctx.mcpReq.elicitInput` está deprecado en la spec
  2026-07-28 (usa `inputRequired`) pero sigue funcional en clientes 2025-era.

## CLI `gavriel`

`dist/cli.js` (bin `gavriel`, y binario `bun build --compile` `gavriel-<plat>-<arch>`): `login`,
`renew`, `logout`, `whoami`, `doctor [--online]`, `profile`, `totp`,
`menu` (TUI), `install`/`uninstall` (autoinstalación del binario: carpeta de usuario,
PATH de usuario sin admin, registro del MCP), `mcp install|uninstall|serve` y consultas
rápidas (`tickets`, `events pending`, `accounts`). Código en `src/cli.ts` y `src/cli/*.ts`.
**Un solo ejecutable es CLI + servidor MCP**: `gavriel mcp serve` arranca el servidor
(`src/serve.ts`, que también usa `src/index.ts` = bin `gavriel-mcp`).

Clientes MCP (`src/cli/clients.ts` = rutas y formatos; `src/cli/mcpInstall.ts` = E/S):
Claude Desktop (`mcpServers` en JSON), Codex (`[mcp_servers.<n>]` en `~/.codex/config.toml`,
edición textual de tablas sin tocar el resto), OpenCode (`mcp.<n>` = `{type:"local", command:[…],
environment, enabled}` en `~/.config/opencode/opencode.json`) y Claude Code (solo imprime
`claude mcp add`). Siempre backup `.bak-<ts>` + escritura atómica; nunca se escriben secretos
(solo `GAVRIEL_PROFILE`/rol/toolsets). Overrides de ruta: `GAVRIEL_CLAUDE_DESKTOP_CONFIG`,
`GAVRIEL_CODEX_CONFIG`, `GAVRIEL_OPENCODE_CONFIG`, `CODEX_HOME`.

Instalación: `src/cli/install.ts` (copia el propio ejecutable con rename atómico; en Windows un
`.exe` en uso se renombra a `.old`), PATH de usuario en Windows por registro crudo
(`HKCU\Environment\Path` como `REG_EXPAND_SZ`, conserva `%VARS%`, avisa con `WM_SETTINGCHANGE`);
en Unix solo informa. `scripts/install.mjs` (desde el código: compila, genera el binario y ejecuta
`gavriel install`), `scripts/install.ps1` / `install.sh` (descargan de la release y verifican
SHA-256). Variables: `GAVRIEL_INSTALL_DIR`, `GAVRIEL_REGISTER`, `GAVRIEL_BASE_URL`.
Runtime/gestor: bun (desarrollo, CI, binarios con `bun build --compile`,
cross-compile desde un runner). Los binarios se compilan con
`--no-compile-autoload-dotenv` y `--no-compile-autoload-bunfig`: **nunca** quitar
esos flags (un `.env` plantado en el cwd podría redirigir credenciales). El
MCPB (`manifest.json`) sigue usando `node dist/index.js` porque Claude Desktop trae Node.
Reglas: `login` autentica **antes** de persistir password/perfil; no pisa un
perfil de otro email sin `--profile`; `--limit` 1..200; `--role`/`--toolsets`/
`--api-base` se validan; salida 0 ok, 1 error (130 con Ctrl-C), 2 uso
incorrecto. Stdin por pipe funciona (`printf 'mail\npass\n' | gavriel login`).

## Reglas de proyecto

1. No hardcodear credenciales/JWT en código, tests, README ni este archivo.
   Los secretos van al **keyring del sistema** (`secret-tool`, paquete
   `libsecret-tools`) con `service gavriel-mcp account password` y
   `... account trusted_device_token`. Fallbacks en orden: variables de
   entorno (`GAVRIEL_PASSWORD` / `GAVRIEL_TRUSTED_DEVICE_TOKEN`), y por
   último el archivo legacy `~/.secrets/gavriel-password` (chmod 600) con
   warning explícito (ver `src/secrets.ts`). El `.env` del proyecto
   (gitignoreado) es un fallback de ejecución local.
2. No hacer commit/push salvo pedido explícito.
3. El log de debug va a **stderr** (`console.error`), nunca a stdout (stdio
   usa stdout para JSON-RPC).
4. No inventar campos de payload: si un endpoint de escritura no está
   confirmado contra el bundle, marcarlo como pendiente en vez de adivinar.
5. El gate `confirm` es el control técnico de escrituras (además del log
   local): ninguna tool de escritura se ejecuta sin `confirm: true`.
6. Roles (`GAVRIEL_MCP_ROLE`): `readonly` expone solo lectura (+ `get` y
   `audit_logs`); `lite` suma las escrituras core; `full` (default) expone
   todas, con `confirm` vigente.
   Rol y `confirm` son capas distintas: rol = disponibilidad de tools,
   confirm = aprobación. Roles no sustituye al usuario/permission del
   backend de Gavriel (defensa en profundidad).
