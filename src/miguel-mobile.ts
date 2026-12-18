/**
 * Celular (app gavriel-mobile): lo que en Chrome hace el fondo con Miguel corre acá, en la página, contra el intermediario
 * nativo de la app (127.0.0.1, MiguelProxy.kt), que pone la clave y solo deja leer. Los mensajes y puertos los lleva el
 * reemplazo de chrome.runtime de la app dentro de la misma página. Sin el intermediario (Chrome de escritorio) no hace nada.
 */
import { installMiguelServer, useMobileProxy } from './miguel-server';
import { asRecord } from './shared/schema';

const proxy = asRecord((globalThis as { __gvMiguel?: unknown }).__gvMiguel);
const bases = Array.isArray(proxy?.bases) ? proxy.bases.filter((b): b is string => typeof b === 'string' && /^http:\/\/127\.0\.0\.1:\d+$/.test(b)) : [];
if (proxy && proxy.ready === true && typeof proxy.secret === 'string' && bases.length) {
  useMobileProxy({ bases, secret: proxy.secret });
  installMiguelServer();
}
