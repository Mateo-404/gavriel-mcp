/**
 * Opciones › Ronda de llamadas › Registro del avance automático: las últimas llamadas de la ronda, qué decidió el piloto y
 * cómo terminó la llamada de verdad (ver shared/auto-round.ts). Sin teléfonos ni nombres.
 */
import { ROUND_LOG_KEY, type RoundLogEntry, judgeEntry, sanitizeLog } from '../shared/auto-round';

const list = document.getElementById('autoround-log');
const clear = document.getElementById('autoround-log-clear');
const copy = document.getElementById('autoround-log-copy');

const STOPS: Record<Exclude<RoundLogEntry['stop'], ''>, string> = {
  'no-bridge': 'no pudo leer el softphone',
  incoming: 'entró una llamada',
  'no-call': 'no vio la llamada',
  'other-call': 'se marcó otra llamada',
  cancelled: 'la llamada se canceló',
  'watch-limit': 'llamada muy larga',
  disabled: 'apagaste la ronda automática',
  replaced: 'arrancó otra llamada de la ronda',
};

const secs = (ms: number): string => `${Math.round(ms / 1000)} s`;
const ACTIONS: Record<RoundLogEntry['action'], string> = { hangup: 'cortar y seguir', next: 'seguir', stay: 'dejar en paz', none: 'nada', wait: 'esperar' };
const ENDED: Record<RoundLogEntry['endedBy'], string> = { cut: 'la cortaste vos', ended: 'terminó sola', failed: 'no conectó', open: 'seguía abierta' };
const VERDICTS: Record<RoundLogEntry['verdict'], string> = {
  unknown: 'sin señal clara',
  ringing: 'sonando',
  busy: 'ocupado',
  sit: 'número inexistente',
  human: 'una persona',
  machine: 'contestador',
  dead: 'línea muerta',
};

function row(e: RoundLogEntry): HTMLElement {
  const j = judgeEntry(e);
  const el = document.createElement('div');
  el.className = `log-row ${j.grade}`;
  const when = document.createElement('span');
  when.className = 'when';
  when.textContent = `${e.at}\n${e.mode === 'test' ? 'prueba' : 'activo'}`;
  when.style.whiteSpace = 'pre';
  const what = document.createElement('span');
  what.className = 'what';
  what.textContent =
    e.action === 'none'
      ? `No decidió nada${e.stop ? ` (dejó de mirar: ${STOPS[e.stop]})` : ''}`
      : `${e.reason} → ${ACTIONS[e.action]}${e.decisionAtMs != null ? ` (a los ${secs(e.decisionAtMs)})` : ''}`;
  const how = document.createElement('span');
  how.className = 'how';
  const heard = [`oyó: ${VERDICTS[e.verdict]}`, e.toneHz ? `tono ${e.toneHz} Hz` : 'sin tono', `voz ${secs(e.voicedMs)} (ráfaga ${secs(e.maxBurstMs)})`, e.energyMs === 0 ? 'línea en silencio' : ''].filter(Boolean);
  how.textContent = `Después: ${ENDED[e.endedBy]}${e.cause ? ` (${e.cause})` : ''} a los ${secs(e.elapsedMs)}${e.operatorSpoke ? ' · hablaste vos' : ''} · ${heard.join(' · ')}`;
  const why = document.createElement('span');
  why.className = 'why';
  why.textContent = `${j.grade === 'ok' ? '✔' : j.grade === 'dudoso' ? '?' : '✘'} ${j.why}`;
  const body = document.createElement('div');
  body.append(what, document.createElement('br'), how, document.createElement('br'), why);
  if (e.trace) {
    const trace = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Traza';
    const code = document.createElement('code');
    code.textContent = e.trace;
    trace.append(summary, code);
    body.append(trace);
  }
  el.replaceChildren(when, body);
  return el;
}

async function render(): Promise<void> {
  if (!list) return;
  const entries = sanitizeLog((await chrome.storage.local.get(ROUND_LOG_KEY))[ROUND_LOG_KEY]);
  list.replaceChildren(...entries.slice().reverse().map(row));
}

clear?.addEventListener('click', () => void chrome.storage.local.remove(ROUND_LOG_KEY));

/** Copia el registro completo (con trazas y veredictos) para pegarlo en un pedido de ayuda. Sin teléfonos ni nombres. */
copy?.addEventListener('click', async () => {
  const entries = sanitizeLog((await chrome.storage.local.get(ROUND_LOG_KEY))[ROUND_LOG_KEY]);
  const text = JSON.stringify(
    { version: chrome.runtime.getManifest().version, entries: entries.map((e) => ({ ...e, judged: judgeEntry(e) })) },
    null,
    1,
  );
  const label = copy.textContent;
  try {
    await navigator.clipboard.writeText(text);
    copy.textContent = '¡Copiado!';
  } catch {
    copy.textContent = 'No se pudo copiar';
  }
  setTimeout(() => (copy.textContent = label), 1500);
});
void render();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && ROUND_LOG_KEY in changes) void render();
});
