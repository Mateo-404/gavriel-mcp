# Ingeniería inversa del frontend de Gavriel (2026-12-06)

Fuente: bundle público `app.gavriel.com.ar/assets/index-*.js` (5,2 MB minificado,
sin source maps publicados) + 3 chunks lazy de reportes ciudadanos. Extracción
estática con regex sobre llamadas `Ge.get/post/patch/put/delete(...)` (axios).
Nada se ejecutó. Script de extracción: no versionado (scratchpad), re-ejecutable.

## Resultado

- 320 combinaciones método+ruta en el bundle. El diff textual marcó 90 como ausentes,
  pero varias ya estaban cubiertas por tools con secciones templadas (`${a.section}`):
  `emergency-notices`, `safe-walk`, `notify-barrio/preview` (get_event_extras),
  `raw-frames`, `account-number-overlaps` (connections), miembros de partición,
  `activities/{id}/soft-delete|restore` (set_activity_deleted), grupos `history`.
- Realmente nuevas e incorporadas (lectura): `get_my_scope` (/me/access|accounts|companies),
  `get_access_admin` (5 vistas de /access-admin), `get_account_community` — ver `src/tools/discovered.ts`.
- Excluidas a propósito:
  - `/accounts/{id}/secrets`, `/integration-credentials*`, `/companies/{id}/integration-credentials*`: exponen secretos.
  - `/auth/2fa/*`, `/auth/password-reset/*`, `/auth/verify-phone/*`, `/notifications/me/push-tokens*`: identidad o dispositivos del usuario, sin uso agéntico.
  - `/video/playback/sessions*`, `/video/playback/talk|imou-live|download`: sesiones de streaming con estado.
  - `/files/upload*`, `/upload`, `/activities/upload-file`: multipart, fuera de MCP.
  - `/orders*`, `/orders-products/*`: facturación (pendiente según AGENTS.md).
  - Escrituras de `/access-admin/*`: requieren `expectedVersion` (concurrencia optimista); quedan para una iteración con tests propios.

## Payloads confirmados (citados del bundle)

| Endpoint | Shape |
|---|---|
| `GET /access-admin/matrix` | sin params |
| `GET /access-admin/history` | `params {page, limit}` |
| `GET /access-admin/users/{id}/access` | — |
| `GET /access-admin/users/{id}/accounts/{accountId}/explanation` | — |
| `GET /access-admin/groups/{id}/users` | — |
| `PUT /access-admin/permissions` | `{expectedVersion, changes}` (409 si la versión cambió) |
| `GET /me/access`, `GET /me/accounts {search,limit,page}`, `GET /me/companies {type:"technical"}` | — |
| `GET/PATCH /accounts/{id}/community` | PATCH `{enabledButtons[]}` o `{isCommunity}` |
| `POST /accounts/{id}/community/owners` | `{email}` |
| `GET /accounts/{id}/contacts` | `params {page, limit}` |
| `GET /connections/{id}/raw-frames`, `/account-number-overlaps` | — |
| `GET /events/{id}/emergency-notices`, `/notify-barrio/preview`, `/safe-walk` (404 = sin recorrido) | — |
| `GET /intervention-categories/active` | — |
| `PATCH /activities/{id}/soft-delete`, `/restore` | sin body |
| `POST /partitions/{id}/contacts` `{contactId}`, `/users` `{userId}` | — |

## Interceptores HTTP del frontend

- Cada respuesta trae `x-new-token` (token rotativo) y `x-token-expires-at`.
- `x-access-version`: si cambia respecto del último visto, el frontend recarga
  `/me/access` (permisos). El MCP lo usa para invalidar su caché de permisos.
- 403 **no** implica sesión vencida (solo 401 con authState inválido).

## Socket.IO (realtime)

- URL: origen de la API con `https→wss` (`wss://app.gavriel.com.ar`), namespace raíz.
  Namespace aparte `/conversations` para helpdesk.
- Auth: `io(url, { auth: cb => cb({ token: jwt }), transports: ["websocket","polling"] })`.
- Suscripciones (emit): `join-monitoring` / `leave-monitoring`,
  `join-events {accountId?}` / `leave-events`, `join-technician-tracking {companyId}`.
- Eventos (on): `new-event`, `pending-events-update`, `intervention-update`,
  `account-update`, `connection-update`, `bridge-update`, `events-update`,
  `event-status-update`, `emergency:summary-changed`, `notification:new`,
  `notification:unread-count`; en `/conversations`: `conversation-message`,
  `conversation-updated`, `conversations-list-changed`.
- Tras reconectar, el frontend invalida sus queries (puede haber perdido eventos).

## Sobre REA

REA (github.com/morluto/rea) automatiza Ghidra/Hopper para binarios nativos.
Gavriel es una SPA React: el análisis correcto es el bundle JS (este documento).
No se instaló.
