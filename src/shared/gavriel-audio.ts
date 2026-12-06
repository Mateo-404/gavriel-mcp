/**
 * Interruptor de audio PROPIO de Gavriel (el parlante del panel): lo guarda en `localStorage.gavriel_monitoring` junto con la
 * vista (`{ audioEnabled, viewMode }`, leído en su código el 5/12/2026). Si está apagado no suena nada aunque el silenciador de
 * la extensión deje pasar un sonido: el popup lo avisa para que no parezca una falla. Solo lectura.
 */
export const GAVRIEL_MONITORING_KEY = 'gavriel_monitoring';

/** true solo si Gavriel dice claramente que su audio está apagado (ante la duda, false: no se avisa nada). */
export function gavrielAudioOff(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string' || raw.length > 10_000) return false;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && (value as { audioEnabled?: unknown }).audioEnabled === false;
  } catch {
    return false;
  }
}
