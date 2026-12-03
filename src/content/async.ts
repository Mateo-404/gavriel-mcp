/** Esperas y ayudas chicas que comparten las acciones sobre la pantalla de Gavriel. */

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Sondea `read` cada 50 ms hasta que devuelva algo o pasen `ms`; null si nunca apareció. */
export async function waitFor<T>(read: () => T | null | undefined, ms: number): Promise<T | null> {
  for (let waited = 0; waited < ms; waited += 50) {
    const value = read();
    if (value) return value;
    await sleep(50);
  }
  return read() ?? null;
}

/** Radix Tabs activa la pestaña con mousedown/foco, no con click. */
export function activateTab(tab: HTMLElement): void {
  tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  tab.focus({ preventScroll: true });
}
