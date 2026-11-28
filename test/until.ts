/**
 * Espera a que se cumpla una condición (revisándola cada 10 ms, hasta `maxMs`) en vez de dormir un tiempo fijo: no depende de
 * la carga de la máquina. Devuelve si se cumplió. Para comprobar que algo NO pasa sí hace falta dormir un rato fijo.
 */
export async function until(ok: () => boolean, maxMs = 2000): Promise<boolean> {
  const started = Date.now();
  while (!ok()) {
    if (Date.now() - started >= maxMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return true;
}
