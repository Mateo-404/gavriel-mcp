/**
 * Mensajes de WhatsApp listos para pegar («,» dentro de una cuenta). Una ventana con las 10 plantillas del usuario: arriba las
 * que corresponden a los eventos de la cuenta (marcadas «Sugerido», con las zonas ya puestas), a la derecha el texto completo
 * tal como se va a pegar. 1–9 y 0, un clic o Enter copian al portapapeles y cierran; ↑↓ recorren; Esc o «,» cierran sin copiar.
 *
 * Solo lee: el nombre y la dirección de la cuenta y sus eventos vienen de lo que ya pidió la página (data-store.ts). Nunca
 * manda nada: el usuario pega y envía en WhatsApp.
 */
import type { AccountEvent } from '../shared/account-events';
import { type TemplateId, WA_TEMPLATES, fillTemplate, suggest } from '../shared/whatsapp-templates';
import { renderWa } from '../shared/wa-format';
import { isEditable } from './page';
import { MOBILE_QUERY } from './mobile-panel';

export const PICKER_CLASS = 'gv-wa';

export interface WhatsappDeps {
  accountId: () => string | null;
  account: (id: string) => { name: string; address: string } | null;
  events: (id: string) => readonly AccountEvent[];
  copy: (text: string) => Promise<boolean>;
  toast: (text: string) => void;
  now?: () => number;
  doc?: Document;
}

export interface WhatsappPicker {
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  /** Teclas mientras está abierta: devuelve true si la usó (y ya la consumió). */
  onKey: (event: KeyboardEvent) => boolean;
  setEnabled: (on: boolean) => void;
}

/** Copiar al portapapeles desde el content script; si la API no está o la rechaza, el método viejo con un textarea. */
export async function copyText(text: string, doc: Document = document): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = doc.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    doc.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = doc.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

export function createWhatsappPicker(deps: WhatsappDeps): WhatsappPicker {
  const doc = deps.doc ?? document;
  const now = deps.now ?? Date.now;
  let enabled = true;
  let root: HTMLElement | null = null;
  let items: { id: TemplateId; suggested: boolean; text: string; missing: string[]; label: string; hint: string }[] = [];
  let index = 0;
  let restoreFocus: HTMLElement | null = null;

  const close = (): void => {
    root?.remove();
    root = null;
    items = [];
    restoreFocus?.focus?.({ preventScroll: true });
    restoreFocus = null;
  };

  const render = (): void => {
    if (!root) return;
    const list = root.querySelector('.gv-wa-list')!;
    const preview = root.querySelector<HTMLElement>('.gv-wa-preview')!;
    const warn = root.querySelector('.gv-wa-warn') as HTMLElement;
    for (const [i, row] of [...list.querySelectorAll<HTMLElement>('.gv-wa-item')].entries()) {
      const on = i === index;
      row.classList.toggle('is-active', on);
      row.setAttribute('aria-selected', String(on));
      if (on) row.scrollIntoView?.({ block: 'nearest' });
    }
    const item = items[index];
    renderWa(preview, item?.text ?? ''); // se ve como en WhatsApp; se copia el texto con sus símbolos
    warn.hidden = !item || item.missing.length === 0;
    warn.textContent = item && item.missing.length > 0 ? `Falta completar: ${item.missing.join(', ')} (quedó como **)` : '';
  };

  const choose = async (i: number): Promise<void> => {
    const item = items[i];
    if (!item) return;
    const ok = await deps.copy(item.text);
    close();
    // En el celular además se abre el menú Compartir del sistema (WhatsApp con el texto listo); enviarlo lo hace la persona
    if (matchMedia(MOBILE_QUERY).matches && typeof navigator.share === 'function') void navigator.share({ text: item.text }).catch(() => {});
    deps.toast(ok ? `Copiado: ${item.label}${item.missing.length > 0 ? ' · revisá los **' : ''}` : 'No se pudo copiar el mensaje');
  };

  const open = (): void => {
    if (!enabled) return;
    if (root) return close();
    const id = deps.accountId();
    if (!id) return;
    const account = deps.account(id);
    const events = deps.events(id);
    const { ids, byTemplate } = suggest(events, now());
    const order = [...ids, ...WA_TEMPLATES.map((t) => t.id).filter((t) => !ids.includes(t))];
    items = order.map((tid) => {
      const meta = WA_TEMPLATES.find((t) => t.id === tid)!;
      const filled = fillTemplate(tid, { name: account?.name ?? '', address: account?.address ?? '', events: byTemplate.get(tid) ?? [], all: events });
      return { id: tid, suggested: ids.includes(tid), label: meta.label, hint: meta.hint, ...filled };
    });
    index = 0;
    restoreFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;

    root = doc.createElement('div');
    root.className = PICKER_CLASS;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Mensajes de WhatsApp');
    const box = doc.createElement('div');
    box.className = 'gv-wa-box';
    const head = doc.createElement('div');
    head.className = 'gv-wa-head';
    const title = doc.createElement('strong');
    title.textContent = 'Mensaje para WhatsApp';
    const sub = doc.createElement('span');
    sub.textContent = account?.name ? `${account.name}` : 'Cuenta sin datos todavía';
    const help = doc.createElement('span');
    help.className = 'gv-wa-help';
    help.textContent = '1–0 o Enter copia · ↑↓ · Esc';
    head.append(title, sub, help);

    const list = doc.createElement('div');
    list.className = 'gv-wa-list';
    list.setAttribute('role', 'listbox');
    let sectionDone = false;
    items.forEach((item, i) => {
      if (i === 0 && item.suggested) list.append(Object.assign(doc.createElement('div'), { className: 'gv-wa-sec', textContent: 'Sugeridos por los eventos' }));
      if (!item.suggested && !sectionDone && items[0]?.suggested) {
        sectionDone = true;
        list.append(Object.assign(doc.createElement('div'), { className: 'gv-wa-sec', textContent: 'Otros' }));
      }
      const row = doc.createElement('button');
      row.type = 'button';
      row.className = 'gv-wa-item';
      row.setAttribute('role', 'option');
      const key = doc.createElement('kbd');
      key.textContent = i < 9 ? String(i + 1) : i === 9 ? '0' : '';
      const label = doc.createElement('span');
      label.className = 'gv-wa-label';
      label.textContent = item.label;
      const hint = doc.createElement('small');
      hint.textContent = item.missing.length > 0 && item.suggested ? `${item.hint} · falta dato` : item.hint;
      row.append(key, label, hint);
      row.addEventListener('mouseenter', () => {
        index = i;
        render();
      });
      row.addEventListener('click', () => void choose(i));
      list.append(row);
    });

    const side = doc.createElement('div');
    side.className = 'gv-wa-side';
    const warn = doc.createElement('div');
    warn.className = 'gv-wa-warn';
    warn.hidden = true;
    const preview = doc.createElement('div');
    preview.className = 'gv-wa-preview';
    side.append(warn, preview);

    const body = doc.createElement('div');
    body.className = 'gv-wa-body';
    body.append(list, side);
    box.append(head, body);
    root.append(box);
    root.addEventListener('mousedown', (e) => {
      if (e.target === root) close(); // clic afuera
    });
    doc.body.append(root);
    render();
  };

  const onKey = (event: KeyboardEvent): boolean => {
    if (!root) return false;
    const consume = (): true => {
      event.preventDefault();
      event.stopImmediatePropagation();
      return true;
    };
    if (event.ctrlKey || event.altKey || event.metaKey) return false;
    if (event.key === 'Escape' || (event.key === ',' && event.code === 'Comma')) {
      close();
      return consume();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      index = (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      render();
      return consume();
    }
    if (event.key === 'Enter') {
      void choose(index);
      return consume();
    }
    if (/^[0-9]$/.test(event.key) && !isEditable(event.target)) {
      const i = event.key === '0' ? 9 : Number(event.key) - 1;
      if (items[i]) void choose(i);
      return consume(); // mientras está abierta ningún dígito llega a marcar
    }
    return false;
  };

  return {
    open,
    close,
    isOpen: () => root !== null,
    onKey,
    setEnabled(on) {
      enabled = on;
      if (!on) close();
    },
  };
}
