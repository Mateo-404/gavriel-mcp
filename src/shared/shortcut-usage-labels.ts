/** Nombres legibles del uso de atajos: solo los usa Ajustes (aparte para no sumar peso al script de Gavriel). */
import { type Usage, sanitizeUsage } from './shortcut-usage';

/** Nombre legible de cada comando (lo que se ve en Ajustes). */
export const USAGE_LABELS: Readonly<Record<string, string>> = {
  arrow: 'Flechas',
  'arrow:letter': 'H J K L',
  enter: 'Enter (abrir evento)',
  escape: 'Esc',
  ctrlEnter: 'Ctrl+Enter',
  hangup: 'Alt+Q (cortar)',
  roundNext: 'Alt+Enter (ronda)',
  altDigit: 'Alt+1…9',
  filter: 'Filtros',
  copyClient: 'Alt+C (copiar cliente)',
  copyLastContact: 'Alt+Shift (copiar nombre)',
  mute: 'Alt+M (micrófono)',
  media: 'Ctrl+Espacio (música)',
  closeWheel: '«.» rueda de cierre',
  whatsapp: '«,» WhatsApp',
  help: '«?» atajos',
  focusSearch: '«/» buscador',
  'leader:goto': 'G (ir a)',
  nextTab: 'T (pestañas)',
  'copyClient:key': 'C (copiar cliente)',
  'copyLastContact:key': 'N (copiar nombre)',
  'dialDigit:key': '1…9 (abrir o llamar)',
  dialDigit: 'Números en el marcador',
  altHold: 'Mantener Alt',
  'leader:altDigit': 'Espacio 1…9',
  'leader:copyClient': 'Espacio C',
  'leader:copyLastContact': 'Espacio N',
  'leader:whatsapp': 'Espacio W',
  'leader:closeWheel': 'Espacio X',
  'leader:filter': 'Espacio F 1…9',
};

/** Ordenado de más a menos usado, con su nombre legible. */
export function usageRows(usage: Usage): { label: string; count: number }[] {
  return Object.entries(sanitizeUsage(usage))
    .map(([k, count]) => ({ label: USAGE_LABELS[k] ?? k, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
