/**
 * Plantillas de cierre de la rueda («.» en la cuenta, ver content/close-wheel.ts). Lógica pura.
 * Cada una trae el texto de la resolución, el código de la categoría y si lleva el nombre del último contacto llamado
 * («NOMBRE → texto», el mismo formato que deja Alt+Shift). La categoría se busca por código con `pickCategoryByCode`:
 * si no hay exactamente una, no se cierra nada (nunca se adivina).
 */
import { MAX_RESOLUTION } from './intervention-actions';

export interface CloseTemplate {
  /** Número que se aprieta (1 a 7). */
  n: number;
  /** Etiqueta corta de la porción de la rueda. */
  label: string;
  /** Texto de la resolución. */
  text: string;
  /** Código de la categoría de Gavriel («21», «22», «90»). */
  code: '21' | '22' | '90';
  /** Color de la categoría en Gavriel (pastilla de la rueda). */
  color: string;
  /** ¿Antepone el nombre del último contacto llamado? */
  withName: boolean;
}

const BLUE = '#5297ff';
const YELLOW = '#ffdd00';

export const CLOSE_TEMPLATES: readonly CloseTemplate[] = [
  { n: 1, label: 'WhatsApp en orden', text: 'Cliente indica mediante Whatsapp que se encuentra todo en orden.', code: '22', color: BLUE, withName: true },
  { n: 2, label: 'Error de cliente', text: 'Error de cliente, Cliente indica que se encuentra Todo en Orden, otorgó la Clave de manera Correcta.', code: '22', color: BLUE, withName: true },
  { n: 3, label: 'Todo en orden receptora', text: 'Se encuentra Todo en Orden en Receptora.', code: '90', color: YELLOW, withName: false },
  { n: 4, label: '2 rondas + WhatsApp', text: 'Ante 2 Rondas de Llamados. Notifiqué al cliente mediante Whatsapp.', code: '21', color: BLUE, withName: false },
  { n: 5, label: 'Llama al titular', text: 'Cliente va a comunicarse con el Titular de la Cuenta. Otorga la clave bien.', code: '21', color: BLUE, withName: true },
  { n: 6, label: 'Va a corroborar', text: 'Cliente va a Corroborar. Otorga la Clave Bien.', code: '21', color: BLUE, withName: true },
  { n: 7, label: 'Restaura comunicación', text: 'Dispositivo Restaura la Comunicación Correctamente.', code: '90', color: YELLOW, withName: false },
];

export const templateByNumber = (n: number): CloseTemplate | null => CLOSE_TEMPLATES.find((t) => t.n === n) ?? null;

/** «NOMBRE → texto» (o solo el texto). null si lleva nombre y no hay, o si pasa del tope de Gavriel. */
export function buildResolution(template: CloseTemplate, name: string | null): string | null {
  const who = (name ?? '').replace(/\s+/g, ' ').trim();
  if (template.withName && who === '') return null;
  const text = template.withName ? `${who} → ${template.text}` : template.text;
  return text.length > MAX_RESOLUTION ? null : text;
}
