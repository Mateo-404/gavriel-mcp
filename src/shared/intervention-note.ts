/**
 * Resolución de una intervención para mostrarla en los eventos de la cuenta (ver content/intervention-notes.ts).
 * Los eventos que baja Gavriel traen el id de la intervención pero no su resolución: sale de `GET /api/interventions/<id>`
 * (solo lectura, autorizado por el usuario el 10/12/2026). El mundo de la página recorta la respuesta con `trimIntervention`
 * antes de pasarla al mundo aislado: la intervención completa trae la cuenta, sus zonas y datos de los usuarios.
 */
import { isRecord } from './schema';

/** Ids de Gavriel (cuid): letras minúsculas y dígitos. */
export const INTERVENTION_ID = /^c[a-z0-9]{20,32}$/;
/** Cómo lo muestra la tarjeta del evento: «[cmxc1ww2rwu85qk5oh0ql7jap]». */
export const INTERVENTION_ID_TEXT = /^\[(c[a-z0-9]{20,32})\]$/;
export const interventionPath = (id: string): string => `/api/interventions/${id}`;

export interface InterventionNote {
  closed: boolean;
  resolution: string;
  closedBy: string;
  category: string;
  /** Color de la categoría tal como lo guarda Gavriel («5bdea3» o «#5bdea3»), validado. */
  color: string | null;
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const name = (user: unknown): string => (isRecord(user) ? text(user.username, 80) : '');

/** Solo lo que se muestra: nada de la cuenta, zonas, correos ni ids de usuarios. */
export function trimIntervention(body: unknown): InterventionNote | null {
  if (!isRecord(body) || typeof body.id !== 'string') return null;
  const category = isRecord(body.category) ? body.category : {};
  const color = text(category.color, 7).replace(/^#/, '');
  return {
    closed: body.currentStatus === 'closed',
    resolution: text(body.resolution, 400),
    closedBy: name(body.closedUser) || name(body.assignedUser),
    category: text(category.name, 120),
    color: /^[0-9a-f]{6}$/i.test(color) ? `#${color}` : null,
  };
}

/** Valida lo que llega del otro mundo (la misma forma que arma `trimIntervention`). */
export function parseNote(value: unknown): InterventionNote | null {
  if (!isRecord(value) || typeof value.closed !== 'boolean') return null;
  const color = typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color) ? value.color : null;
  return { closed: value.closed, resolution: text(value.resolution, 400), closedBy: text(value.closedBy, 80), category: text(value.category, 120), color };
}

/** «.», «-» o vacía no dicen nada: se muestra «sin resolución» para que se note que la cerraron sin texto. */
export const isBlankResolution = (resolution: string): boolean => !/[\p{L}\p{N}]/u.test(resolution);
