/**
 * Presupuesto de tamaño: corre en cada `bun run build` y lo hace fallar si un archivo (o el total de JS) pasa su tope en gzip.
 * Los topes están ~12 % por encima de lo medido el 3/12/2026 (v0.58.0, ver docs/INFORME-OPTIMIZACION.md): sirven para que un
 * crecimiento no pase desapercibido, no para trabar el trabajo normal. Si una función nueva lo justifica, se mide, se anota en
 * docs/perf-baseline.md y se sube el tope acá en el mismo cambio.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const KB = 1024;
/** Tope de gzip por archivo, en bytes (ruta relativa a `dist/`). */
export const FILE_BUDGET: Record<string, number> = {
  'content/main.js': 100 * KB, // 96,1 KB con la clave en el encabezado y las mejoras de UX del celular; 94,5 KB con la barra de la ronda en el celular (contacto, descripción, detener y siguiente) y los contactos tocables; 92,5 KB con los gestos del panel por secciones, la clave en Datos y el pin del mapa; 90,2 KB con la cuenta en lugares (Contactos · Eventos · Cuenta en un nivel); 88,3 KB en la rama mobile con la cuenta rediseñada (encabezado con contactos, barra única, Más); 86,5 KB en la rama mobile (panel en el celular y deslizar para cerrar); 83,6 KB en v0.114.0 con la pasada de terser (95,8 sin ella); 93,5 KB en v0.112.0 (video de todas las marcas de Miguel en la pared); 90,8 KB en v0.105.0 (video de Miguel en todas las cuentas, candado por eventos, pared sin cuadros vacíos y en filas justificadas); 88,2 KB en v0.103.0 (bitácora rediseñada, candado de armado); 84,x KB en v0.101.1 (pared de cámaras, SSE, tareas de la bitácora); 82,1 KB en v0.100.5 (salud del panel en la pestaña Miguel: 220 V, batería, red, SIM, ISUP, fallas y sabotaje); 80,6 KB en v0.100.4 (íconos de la pestaña y de las secciones); 80,3 KB en v0.100.0 (cámaras de Miguel en la grilla de Gavriel); 76,6 KB en v0.99.0 (Miguel: pestaña en la cuenta, cámaras en vivo y mensajería); 70,5 KB en v0.96.0 (todo con el teclado: modo pistas y Tab; ronda con Shift+clic); 68,3 KB en v0.95.0 (Meet y Discord); 66,6 KB en v0.94.0 (atajos propios de teclado y mouse, silencio de la ronda); 64,3 KB en v0.89.0 (Alt+Q, tecla líder, «?», uso de atajos); medido 45,4 KB; 51,8 KB en v0.75.0 (rueda de cierre); 53,8 KB en v0.79.0 (aviso de versión nueva); 55,1 KB en v0.80.0 (resolución en los eventos); 61,0 KB con los 10 mensajes de WhatsApp (≈7 KB son el texto de los mensajes)
  'content/mute.js': 19.5 * KB, // 11,9 KB en v0.58; 14,4 KB en v0.68 (ronda: voz por llamada) + llamada de la ronda desde cualquier pantalla; 18,4 KB en v0.80.0 (recorte de eventos e intervenciones)
  'content/bridge.js': 9 * KB, // 6,9 KB; 8,0 KB en v0.70.7 (tipografías por FontFace: el service worker de Gavriel ya no ve URL chrome-extension://)
  'content/music.js': 4 * KB, // 3,1 KB
  'background.js': 12 * KB, // 11,4 KB en v0.114.0 con la pasada de terser; 20,1 KB en v0.114.0 (foto de espera, conexión que sigue viva 20 s, SPS/PPS en los cuadros clave); 19,4 KB en v0.112.0 (rutas de video de todas las marcas); 18,5 KB en v0.111.0 (video H.264 de Miguel: demultiplexor MPEG-TS); 17,0 KB en v0.103.0 con el cliente de recarga de desarrollo (SSE, copia vencida, caché en sesión); 15,7 KB en v0.100.5 (la ruta /network del panel); 15,1 KB en v0.99.0 (Miguel: pedidos con la clave y video MJPEG); 12,1 KB en v0.95.0 (ruteo de Meet y Discord); 8,7 KB; 11,1 KB en v0.78.0 (comprobación de versión nueva: updater + update-check)
  'options/options.js': 28 * KB, // 26,2 KB en v0.100.5; 25,5 KB en v0.99.0 (Ajustes › Miguel); 23,1 KB en v0.96.0 (catálogo con el modo pistas); 21,7 KB en v0.94.0 (personalizar atajos: trae la tabla de teclas para avisar choques); 18,2 KB en v0.90.0 (Espacio G, «/», pestañas); 17,1 KB en v0.86.0 (catálogo de atajos más largo); 12,0 KB; 16,5 KB en v0.78.0 (actualizador: updater + fs-dir + update-ui)
  'content/shortcuts.css': 20 * KB, // 18,0 KB con la cuenta más calma y la clave arriba; 16,5 KB con la página Cuenta al estilo de los eventos y Silenciar en la llamada; 15,2 KB con la cuenta en tres lugares (Contactos · Eventos · Cuenta); 14,1 KB con la cuenta rediseñada para el celular; 13,1 KB en la rama mobile (panel en el celular y rueda como hoja inferior); 12,1 KB en v0.103.0 (hoja de la bitácora, candado); 11,0 KB en v0.100.0 (mensajería nativa); 9,9 KB en v0.99.0 (Miguel); 8,0 KB (con la rueda de cierre); 8,8 KB en v0.80.0 (WhatsApp y resoluciones)
};
/** Tope del total de JS (todo `dist/`), en bytes. Medido ≈ 97 KB; 117,3 KB en v0.78.0. */
export const TOTAL_JS_BUDGET = 160 * KB; // 154,0 KB con silencio en la barra y el servicio del turno; 152,5 KB con la barra de la ronda del celular; 149,1 KB con la página «Cuenta» del celular (resumen del caché); 145,5 KB en la rama mobile (panel y cuenta para el celular); 139,2 KB en v0.114.0 con la pasada de terser; v0.112.0 video de todas las marcas; 178,0 KB en v0.111.0 (video H.264 de Miguel por WebCodecs); 175,3 KB en v0.105.0 con el build de desarrollo; v0.103.0 bitácora y candado; 168,7 KB en v0.102.0 (bitácora sin pérdidas, copia vencida al instante); 165,2 KB en v0.100.5 (salud del panel en la pestaña Miguel); 162,8 KB en v0.100.4; 162,2 KB en v0.100.0; 157,5 KB en v0.99.0 (Miguel); 146,0 KB en v0.96.0 (todo con el teclado); 143,5 KB en v0.95.0 (Meet y Discord, con content/voice.js); 139,2 KB en v0.94.0 (atajos propios); 127,4 KB en v0.80.0; 131,1 KB en v0.88.0 (Alt+Q, tecla líder, «?»)

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const kb = (bytes: number): string => `${(bytes / KB).toFixed(1)} KB`;

/** Lista de problemas (vacía = dentro del presupuesto). Un archivo del presupuesto que no existe también es un problema. */
export function verifyBudget(dist = 'dist', gz: (data: Uint8Array) => number = (d) => gzipSync(d).length): string[] {
  const problems: string[] = [];
  for (const [file, limit] of Object.entries(FILE_BUDGET)) {
    const path = join(dist, file);
    if (!existsSync(path)) {
      problems.push(`falta ${file} (está en el presupuesto de tamaño)`);
      continue;
    }
    const size = gz(readFileSync(path));
    if (size > limit) problems.push(`${file} pesa ${kb(size)} en gzip y el tope es ${kb(limit)}`);
  }
  if (existsSync(dist)) {
    const total = walk(dist)
      .filter((f) => f.endsWith('.js') && !f.endsWith('miguel-mobile.js')) // solo lo carga la app del celular, nunca Chrome
      .reduce((sum, f) => sum + gz(readFileSync(f)), 0);
    if (total > TOTAL_JS_BUDGET) problems.push(`el JS total pesa ${kb(total)} en gzip y el tope es ${kb(TOTAL_JS_BUDGET)}`);
  }
  return problems;
}
