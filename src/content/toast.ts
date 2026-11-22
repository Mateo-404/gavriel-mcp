/**
 * Aviso breve de la extensión (abajo, 1,8 s): lo usan los atajos, la ronda, copiar el último contacto, etc. Un solo elemento
 * `.gv-toast` que se reutiliza; si la página lo saca del documento (React puede reemplazar el <body>), se vuelve a poner.
 */
export const TOAST_MS = 1800;

export function createToast(doc: Document = document, hideMs = TOAST_MS): (message: string) => void {
  let el: HTMLDivElement | undefined;
  let timer: number | undefined;
  return (message) => {
    if (!el) {
      el = doc.createElement('div');
      el.className = 'gv-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
    }
    if (!el.isConnected) doc.body.appendChild(el);
    el.textContent = message;
    el.classList.add('gv-show');
    clearTimeout(timer);
    timer = window.setTimeout(() => el?.classList.remove('gv-show'), hideMs);
  };
}
