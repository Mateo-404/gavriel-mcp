# Auditoría de arquitectura, robustez y seguridad — gavriel-mcp

Fecha: 2026-12-06 · Alcance: `src/` (cliente, 217 tools, recursos, poller, CLI), build/CI/release,
ingeniería inversa del frontend de Gavriel y la branch `origin/gavriel-extension` (solo lectura,
no se modificó).

## 1. Resumen ejecutivo

El MCP estaba bien diseñado en lo esencial: gate `confirm`, aprobación humana por elicitation,
cola FIFO para unique constraints y manejo de respuestas truncadas. La auditoría encontró **seis
bugs de producción silenciosos**. Tres de ellos hacían que funciones enteras no funcionaran sin
dar ningún error visible: el poller, el filtro de fechas y el dashboard de pendientes. Todos
están corregidos y cubiertos por tests de regresión.

| Métrica | Antes | Después |
|---|---|---|
| Tests (bun + node) | 98 pass / 5 fail | 118 pass / 0 fail |
| Tools | 214 | 217 (+3 descubiertas) |
| `tools/list` full/all (tokens est.) | 47.644 | 44.244 (−7%) |
| `tools/list` modo `lazy` | — | 19.432 (**−59%**) |
| Snapshot del contrato | 124,6 KB | 109,8 KB, 0 cambios semánticos |
| Tools destructivas verificadas sin escritura sin aprobación | 0 (sin test) | todas (test de invariante) |
| Binario | Node SEA; darwin-x64 mal etiquetado | `bun --compile` cruzado; smoke test en cada SO |

Benchmarks crudos: `docs/bench/before.json` y `docs/bench/after.json` (`bun run bench`).

## 2. Bugs corregidos (por severidad)

| # | Severidad | Bug | Archivo |
|---|---|---|---|
| 1 | Alta | El poller nunca detectó un evento. La API devuelve `{data:[{account,…}]}` y el código leía un array plano. | `src/notifications/poller.ts` → `pending.ts` |
| 2 | Alta | `get_pending_events_dashboard` consultaba **todos** los pendientes en cada fila (`a.id` era undefined). `triage_events` consultaba `accountId=undefined`. | `dashboards.ts`, `composites.ts` |
| 3 | Alta | `isoDateTime` rechazaba toda fecha real (regex `/^d{4}-dd-ddT/`). Afectaba 17 parámetros. | `src/tools/shared.ts` |
| 4 | Media | `reorder_account_contacts` calculaba el orden seguro pero ejecutaba en otro orden, lo que provocaba conflictos 409. | `src/tools/accounts.ts` |
| 5 | Media | Una escritura con timeout o error de red relanzaba la excepción y el agente podía reintentar y duplicarla. | `src/tools/writeHelpers.ts` |
| 6 | Media | Ids `..` escapaban del recurso (`/tickets/..` → `/api/`) y salteaban el allow-list de `get`. | `writeHelpers.seg` |
| 7 | Media | Errores HTTP devueltos como datos válidos en 6 módulos de lectura. `list_interventions openOnly` devolvía siempre `[]`. | varios |
| 8 | Baja | El release darwin-x64 salía con etiqueta arm64 y pisaba al binario arm64 real. | `scripts/build-bin.mjs` |
| 9 | Baja | La autoinstalación no reconocía el mismo archivo cuando el path venía en formato corto 8.3 (`MGARIB~1`). | `src/cli/install.ts` |

## 3. Cambios de arquitectura implementados

- **Registry declarativo** (`src/tools/registry.ts`): `defineRead`, `defineWrite` y `executeWrite`.
  - El guard destructivo se deriva de `isDestructive`; ya no se puede olvidar por tool.
  - Las lecturas aplican `ensureOk`, la signal de cancelación y `fields`/`truncate` de forma uniforme.
  - Las mini-frameworks de `coreGaps`, `notifications` e `infrastructure` (con `(client as any)[m]` y el flag manual `guarded`) ahora pasan por acá.
- **Modelo de resultado de escritura**: además de `applied` y `applied_response_unparseable` hay
  `outcome_unknown` (con relectura del recurso) y `http_error`. Los dos últimos marcan `isError`.
- **Cliente HTTP** (`gavrielClient.ts`):
  - Refresh del JWT en segundo plano (single-flight) y `x-new-token` monotónico.
  - Circuit breaker por recurso, en vez de uno global.
  - Caché acotada por bytes (32 MB).
  - Invalidación de la caché ante `x-access-version`.
  - `postRead` para las lecturas que van por POST (antes ocupaban un slot de escritura e invalidaban la caché).
  - Los catálogos usan la caché del cliente: las escrituras los invalidan y se paginan (antes se cortaban en 200 sin aviso).
- **Realtime** (`src/realtime/socket.ts`, opt-in `GAVRIEL_REALTIME=1`):
  - Socket.IO con `join-monitoring`. Validado en vivo: 31 avisos en 45 s, cada uno resuelto a su cuenta.
  - Invalida la caché por cuenta y dispara el poller con debounce, que pasa a hacer 1 GET por ciclo en vez de hasta 21.
  - Adapta `accountOf` y la lógica de liveness de la extensión.
- **Contexto del modelo**:
  - Schema publicado compacto (sin `$schema` ni cotas ±2^53).
  - Tope global de respuesta, sin recursión.
  - Modo `lazy` con `enable_toolset` + `tools/list_changed`.
- **Dominio**: clasificación de alarmas Contact ID / `eventsType` en las notificaciones y texto del backend saneado antes de enviarlo al modelo.
- **Seguridad**:
  - Logs con permisos 0700/0600 y 5 rotaciones.
  - Redacción de secretos a cualquier profundidad en previews y elicitation.
  - Binarios compilados con `--no-compile-autoload-dotenv` y `--no-compile-autoload-bunfig`. Verificado: un `.env` plantado en el cwd no se carga.
- **CI/CD**:
  - CI: job macOS, `bun audit` bloqueante, binario + smoke en cada PR, CodeQL, actions fijadas por SHA y versión de bun leída de `packageManager`.
  - Release: tests antes de compilar, compilación cruzada desde un runner, smoke test en los 4 SO, SBOM CycloneDX, provenance e instaladores versionados con el release (antes se servían desde `main`).
- **Dependencias**: Dependabot con ecosistema `bun` y cooldown de 3 días (`minimumReleaseAge`). Se eliminaron `tsx`, `esbuild`, `postject` y `pnpm-workspace.yaml`.

## 4. Veredictos (lo que **no** conviene hacer)

- **Reescribir en otro lenguaje (Go/Rust): no.** El cuello de botella es el backend: respuestas de 360 KB a 1 MB con latencias de 1,5 a 2 s, eventos sin filtrar que tardan más de 60 s. Un proceso stdio por usuario no tiene carga de CPU que justifique cambiar de lenguaje. TypeScript con el MCP SDK v2 es la implementación de referencia del protocolo. Go solo se justifica si se arma un gateway multiusuario (ver §5).
- **Postgres o Redis dentro del MCP: no.** Sumarían operación, credenciales y superficie de ataque a un proceso local por usuario. Lo que resuelven (caché e invalidación) ya lo cubren la caché en memoria acotada y el socket realtime.
- **bun:** adoptado para todo el tooling y los binarios. El MCPB (`manifest.json`) sigue con `node dist/index.js` porque Claude Desktop trae Node. Costo: los binarios pesan unos 110 MB, contra 80–90 MB del SEA.
- **REA** (Ghidra/Hopper) sirve para binarios nativos. Gavriel es una SPA React, así que el análisis correcto es el del bundle JS (`docs/reverse-engineering.md`).

## 5. Recomendaciones para el backend de Gavriel (tercero)

Son para proponer al proveedor; el MCP no puede implementarlas.

1. **Índices y paginación por cursor**: `/events` sin filtros llegó a superar los 60 s. Paginar por `(createdAt, id)` con índice compuesto evita el `OFFSET` sobre más de 170.000 tickets y eventos.
2. **Proyecciones (`?fields=`) y compresión**: `/accounts/{id}` pesa unos 360 KB y `/cloud-devices-inventory` unos 966 KB. Con `fields` y `Content-Encoding: br/gzip` deberían bajar a un orden de magnitud menos.
3. **Redis para Socket.IO** (adapter pub/sub) y caché de catálogos, si corren varias réplicas. Los avisos `events-update` (~1/s) hoy provocan re-fetch de 92 KB por cliente conectado, unos 2,5 MB/min.
4. **Payload en los avisos del socket**: `new-event` no trae contenido y obliga a releer `accounts-with-pending-events`. Mandar un delta (`{accountId, eventId, code}`) elimina ese GET.
5. **Respuestas truncadas con HTTP 200** (bug conocido): el MCP lo mitiga con `applied_response_unparseable`, pero el origen está en el backend.
6. **`/events-codes` responde 500** y `limit>100` devuelve 400 (documentado en `composites.ts`).
7. **Un gateway propio con Postgres** se justifica solo si muchos agentes u operadores consultan a la vez. En ese caso conviene un servicio (Go o TS) con una sola conexión al socket, caché compartida en Redis, auditoría en Postgres y el MCP por Streamable HTTP. No hace falta para el uso actual.

## 6. Skills recomendadas (find-skills, instalada en `.agents/skills/`)

| Skill | Instalaciones | Para qué |
|---|---|---|
| `anthropics/skills@mcp-builder` | 153K | Guía oficial de diseño de servidores MCP (evals de tools). |
| `getsentry/skills@security-review` | 26K | Revisión de seguridad de diffs. |
| `wshobson/agents@typescript-advanced-types` | 105K | Tipado de la spec del registry (eliminar los `any`). |
| `bun.sh@Bun` | 3,7K | Skill oficial de Bun (compile, test, bunfig). |

Instalar con `npx skills add <owner/repo@skill>`. Descartadas: skills de "anti-detect browser" y similares, que aparecen arriba por cantidad de instalaciones pero no son pertinentes y conllevan riesgo.

## 7. Pendiente (no hecho en esta pasada, con motivo)

- **Migrar al registry las ~150 tools escritas a mano.** Hoy entran por el registry las mini-frameworks y las tools nuevas. El resto ya pasa el test de invariante destructiva y el `ensureOk` agregado. Conviene migrarlas por módulo, con el snapshot como contrato: es mecánico, pero son unas 4.000 líneas.
- **Escrituras de `/access-admin`**: requieren `expectedVersion` (concurrencia optimista con 409). Se hacen aparte, con tests de conflicto.
- **Composite `quick_close_accounts`** (de la extensión): orquesta escrituras destructivas en lote. Necesita diseño de aprobación propio.
- **CLI**: tipar las opciones por subcomando (hoy hay un único `OPTIONS` plano) y unificar la salida (`process.exit`, `exitCode` y errores tipados).
- **Firma de binarios** (Authenticode y notarización de macOS): requiere certificados de la organización.
- **`structuredContent` duplicado en `text`**: medir por cliente antes de quitarlo (hay un test que lo fija como diseño).
- **Descripciones de tools**: son unos 38 KB. Reescribirlas con evals (mcp-builder) es el siguiente gran ahorro de contexto después de `lazy`.

## 8. Cómo verificar

```powershell
bun install --frozen-lockfile; bun run build; bun run selfcheck; bun run test
bun run bench
bun run build:bin; bun run smoke:bin
bun scripts/realtime-probe.mjs 45   # solo lectura, necesita credenciales
```
