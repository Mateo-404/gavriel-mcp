/**
 * Plantillas de cierre de la rueda («.» en la cuenta, ver content/close-wheel.ts). Lógica pura.
 * Cada una trae el texto de la resolución, el código de la categoría y si lleva el nombre del último contacto llamado
 * («NOMBRE → texto», el mismo formato que deja Alt+Shift). La categoría se busca por código con `pickCategoryByCode`:
 * si no hay exactamente una, no se cierra nada (nunca se adivina).
 *
 * Los nombres cortos son los de los atajos de Text Blaze del operador (carpeta «Gavriel»), para que la rueda use el mismo
 * vocabulario que ya conoce y no haya que releer: cada porción dice lo justo, y el texto completo se ve al apuntarla.
 */
import { MAX_RESOLUTION } from './intervention-actions';

export interface CloseTemplate {
  /** Número (1 a 10; la 10 se aprieta con 0). */
  n: number;
  /** Etiqueta corta de la porción de la rueda. */
  label: string;
  /** Texto de la resolución. */
  text: string;
  /** Código de la categoría de Gavriel («21», «22», «90»). */
  code: CategoryCode;
  /** Color de su categoría (CATEGORY_COLOR): lo que se ve de la rueda de un vistazo. */
  color: string;
  /** Letra alternativa al número: la de su atajo de Text Blaze (.e, .r, .w, .b…). */
  key?: string;
  /** ¿Antepone el nombre del último contacto llamado? */
  withName: boolean;
}

export type CategoryCode = '21' | '22' | '90';

/** Nombre corto de cada categoría, para la porción (el código solo no dice nada de un vistazo). */
export const CATEGORY_SHORT: Readonly<Record<CategoryCode, string>> = { '21': 'No confirmada', '22': 'Falsa alerta', '90': 'Falla técnica' };

/**
 * Un color por categoría, de la paleta Okabe-Ito (2008), pensada para que se distingan también con daltonismo
 * (deuteranopia y protanopia, el 8 % de los hombres): verde azulado, celeste y naranja. Sin rojo contra verde y sin dos azules
 * parecidos (antes 21 y 22 eran el mismo azul). Sobre el fondo oscuro de la tarjeta (#171717) los tres pasan el contraste 4,5:1 de
 * WCAG. El color no va solo: cada porción también dice el código y el nombre de la categoría. Un test lo comprueba.
 */
export const CATEGORY_COLOR: Readonly<Record<CategoryCode, string>> = { '22': '#009e73', '21': '#56b4e9', '90': '#e69f00' };
const G = CATEGORY_COLOR['22'];
const B = CATEGORY_COLOR['21'];
const O = CATEGORY_COLOR['90'];

export const CLOSE_TEMPLATES: readonly CloseTemplate[] = [
  // 1 a 3: los números de sus atajos de Text Blaze (.1 .2 .3); el resto, agrupado por categoría (la 22 junta, la 21, la 90).
  // `key`: la letra de su atajo de Text Blaze (.e error, .w whatsapp, .b titular, .r receptora, rst restaura: como «r» ya es de receptora, «s»)
  { n: 1, label: 'Cliente todo ok', text: 'Cliente indica que se encuentra Todo en Orden, otorgó la Clave de manera Correcta.', code: '22', color: G, withName: true },
  { n: 2, label: '2 rondas de llamados', text: 'Ante 2 Rondas de Llamados. Notifiqué al cliente mediante Whatsapp.', code: '21', color: B, withName: false },
  { n: 3, label: 'Va a corroborar', text: 'Cliente va a Corroborar. Otorga la Clave Bien.', code: '21', color: B, withName: true },
  { n: 4, label: 'Error de cliente', text: 'Error de cliente, Cliente indica que se encuentra Todo en Orden, otorgó la Clave de manera Correcta.', code: '22', color: G, withName: true, key: 'e' },
  { n: 5, label: 'Todo ok por WhatsApp', text: 'Cliente indica mediante Whatsapp que se encuentra todo en orden.', code: '22', color: G, withName: true, key: 'm' }, // «sms» (la w pasó a «Notificado», su .w de Text Blaze)
  { n: 6, label: 'Llama al titular', text: 'Cliente va a comunicarse con el Titular de la Cuenta. Otorga la clave bien.', code: '21', color: B, withName: true, key: 'b' },
  { n: 7, label: 'Receptora ok', text: 'Se encuentra Todo en Orden en Receptora.', code: '90', color: O, withName: false, key: 'r' },
  { n: 8, label: 'Restaura comunicación', text: 'Dispositivo Restaura la Comunicación Correctamente.', code: '90', color: O, withName: false, key: 's' },
  // 9 y 0 (11/12/2026): sus atajos .v1 y .w de Text Blaze; «0» es la décima
  { n: 9, label: 'Video sin anomalías', text: 'No se detectaron anomalías durante el proceso de verificación de video.', code: '22', color: G, withName: false, key: 'v' },
  { n: 10, label: 'Notificado por WhatsApp', text: 'Cliente Notificado mediante WhatsApp.', code: '21', color: B, withName: false, key: 'w' },
];

/** Tecla que se ve y se aprieta: 1 a 9, y 0 para la décima. */
export const keyOf = (t: CloseTemplate): string => String(t.n % 10);

/** Por su número o por la letra de su atajo (sin distinguir mayúsculas). */
export const templateByKey = (key: string): CloseTemplate | null => {
  const k = key.toLowerCase();
  return CLOSE_TEMPLATES.find((t) => keyOf(t) === k || t.key === k) ?? null;
};

export const templateByNumber = (n: number): CloseTemplate | null => CLOSE_TEMPLATES.find((t) => t.n === (n === 0 ? 10 : n)) ?? null;

/** «NOMBRE → texto» (o solo el texto). null si lleva nombre y no hay, o si pasa del tope de Gavriel. */
export function buildResolution(template: CloseTemplate, name: string | null): string | null {
  const who = (name ?? '').replace(/\s+/g, ' ').trim();
  if (template.withName && who === '') return null;
  const text = template.withName ? `${who} → ${template.text}` : template.text;
  return text.length > MAX_RESOLUTION ? null : text;
}
