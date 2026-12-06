import type { GavrielClient } from "../gavrielClient.js";
import type { McpServer } from "@modelcontextprotocol/server";
import type { Role } from "../tools/roles.js";
import { ensureOk } from "../tools/shared.js";

const TTL_MS = 60 * 60 * 1000; // 1h

const CATALOGS = [
  { path: "/events-types", name: "Tipos de evento" },
  { path: "/events-codes", name: "Códigos de evento" },
  { path: "/events-formats", name: "Formatos de evento" },
  { path: "/protocols", name: "Protocolos" },
  { path: "/intervention-categories", name: "Categorías de intervención" },
  { path: "/device-brands", name: "Marcas de dispositivos" },
  { path: "/device-brands/active", name: "Marcas activas de dispositivos" },
  { path: "/device-models", name: "Modelos de dispositivos" },
  { path: "/device-connection-types", name: "Tipos de conexión de dispositivo" },
  { path: "/device-connection-types/active", name: "Tipos de conexión activos" },
  { path: "/device-taxonomies", name: "Taxonomías de dispositivo" },
  { path: "/states", name: "Provincias / estados" },
  { path: "/cities", name: "Ciudades" },
  { path: "/jurisdictions", name: "Jurisdicciones" },
  { path: "/zones", name: "Zonas" },
  { path: "/tickets/status-options", name: "Opciones de estado de ticket" },
  { path: "/tickets/priority-options", name: "Opciones de prioridad de ticket" },
  { path: "/ticket-categories", name: "Categorías de ticket" },
  { path: "/activities/type-options", name: "Tipos de actividad" },
  { path: "/events-types/gavriel-intervention", name: "Tipos de evento de intervención Gavriel" },
  { path: "/companies/type/technical", name: "Empresas técnicas" },
] as const;

const PAGE_SIZE = 200;
const MAX_PAGES = 25; // tope de seguridad: 5000 ítems por catálogo

// Cache: vive en GavrielClient (get con ttl). Así las escrituras de catálogo
// (upsert_catalog_item, create_event_type, …) lo invalidan por prefijo y el
// single-flight de lecturas concurrentes es el mismo que el del resto de tools.
// Pagina hasta agotar: antes se cortaba en limit=200 sin avisar (ciudades, códigos).
export async function fetchCatalog(client: GavrielClient, path: string): Promise<unknown> {
  const first = ensureOk(await client.get(path, { limit: PAGE_SIZE, page: 1 }, { ttl: TTL_MS }), `catálogo ${path}`);
  if (Array.isArray(first)) return first;
  const env = first as { data?: unknown[]; meta?: { pagination?: { pages?: number; totalPages?: number } } };
  const pages = Math.min(env.meta?.pagination?.pages ?? env.meta?.pagination?.totalPages ?? 1, MAX_PAGES);
  if (!Array.isArray(env.data) || pages <= 1) return first;
  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, i) =>
      client.get(path, { limit: PAGE_SIZE, page: i + 2 }, { ttl: TTL_MS }).then((r) => ensureOk<{ data?: unknown[] }>(r, `catálogo ${path}`).data ?? []),
    ),
  );
  return { ...env, data: [...env.data, ...rest.flat()] };
}

function compactEventsTypes(data: unknown): unknown {
  const items = Array.isArray(data) ? data : (data as { data?: unknown[] })?.data ?? [];
  return items.map((t: Record<string, unknown>) => ({
    id: t.id,
    name: t.name,
    title: t.title,
    eventCount: Array.isArray(t.eventsCodes) ? t.eventsCodes.length : 0,
  }));
}

export function registerCatalogResources(server: McpServer, client: GavrielClient, _role: Role): void {
  for (const { path, name } of CATALOGS) {
    const uri = `gavriel://catalog${path}`;
    const isEventsTypes = path === "/events-types";

    server.registerResource(
      name,
      uri,
      {
        description: isEventsTypes
          ? `Catálogo ${name} de Gavriel (compacto: id/name/title/eventCount). Cacheado 1 hora.`
          : `Catálogo ${name} de Gavriel (GET ${path}). Cacheado 1 hora.`,
        mimeType: "application/json",
      },
      async () => {
        const raw = await fetchCatalog(client, path);
        const data = isEventsTypes ? compactEventsTypes(raw) : raw;
        // Si falla, la excepción se propaga: el cliente recibe un error JSON-RPC con la causa.
        return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data) }] };
      },
    );
  }
}
