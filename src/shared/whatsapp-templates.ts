/**
 * Mensajes de WhatsApp para el cliente (los del usuario, 10/12/2026), completados con los datos de la cuenta y de sus eventos.
 * Puro: lo usa content/whatsapp-picker.ts. Siempre: «Estimado/a cliente: *nombre de la cuenta*» y «Alarma de: *dirección*».
 *
 * Qué plantilla corresponde sale del tipo de evento de Gavriel (`eventsType.name`, relevado el 10/12/2026 de /events-types):
 * BUR robo · NSR/FDV sin señal · POW corte de 220 V · APG apagado · FSZ supervisión de zona · BBZ batería baja en zona
 * (sin zona: el control remoto de un usuario) · BLT sirena · LOW batería baja de la central (XT es el transmisor: control).
 * Lo que no se puede completar queda como `**` (igual que en la plantilla) y se avisa, para que nunca salga un dato inventado.
 */
import type { AccountEvent } from './account-events';

export type TemplateId = 'bur' | 'nsr' | 'pow' | 'powoff' | 'fsz' | 'lowcontrol' | 'siren' | 'off' | 'low' | 'bbz';

export interface WaTemplate {
  id: TemplateId;
  /** Nombre corto, el de los atajos del usuario. */
  label: string;
  hint: string;
}

export const WA_TEMPLATES: readonly WaTemplate[] = [
  { id: 'bur', label: 'bur', hint: 'Movimiento en zona (robo)' },
  { id: 'nsr', label: 'nsr', hint: 'No reporta señal estable' },
  { id: 'pow', label: 'pow', hint: 'Corte de energía' },
  { id: 'powoff', label: 'pow apagado', hint: 'Apagado: sin 220 V y batería agotada' },
  { id: 'fsz', label: 'supervisión', hint: 'Pérdida de comunicación con zonas' },
  { id: 'lowcontrol', label: 'lowcontrol', hint: 'Batería baja en un control' },
  { id: 'siren', label: 'sirena', hint: 'Problema en la sirena' },
  { id: 'off', label: 'apagado', hint: 'Apagado (versión corta, sin datos)' },
  { id: 'low', label: 'low', hint: 'Batería baja en la central' },
  { id: 'bbz', label: 'bbz', hint: 'Batería baja en zonas' },
];

/** Pilas de cada sensor (tabla del usuario). */
export const SENSOR_BATTERIES: Readonly<Record<string, string>> = {
  PMD85: '3 Pilas AA',
  PMD2P: '3 Pilas AAA',
  PMD1P: '3 Pilas AA',
  NV780MR: '3 Pilas AA',
  NV35MR: '2 Pilas AA',
  DCT2: '1 Pila CR2450',
  DCT10: '3 Pilas AAA',
};

/** Tipo de evento → plantilla. `null`: no hay mensaje para ese tipo. */
export function templateForEvent(e: Pick<AccountEvent, 'type' | 'code' | 'zone'> & Partial<Pick<AccountEvent, 'user'>>): TemplateId | null {
  switch (e.type) {
    case 'BUR':
      return 'bur';
    case 'NSR':
    case 'FDV':
      return 'nsr';
    case 'POW':
      return 'pow';
    case 'APG':
      return e.code === 'E308' ? 'powoff' : null; // el resto de APG son equipos GPS o reinicios programados
    case 'FSZ':
      return 'fsz';
    case 'BBZ':
      // Batería baja en zona (issue #39): es del control remoto solo si Gavriel lo asoció a un usuario y no a una zona. Sin zona
      // cargada el número del final del mensaje SIA es el de la ZONA, no el de un usuario: antes salía el mensaje del control.
      return e.user && !e.zone ? 'lowcontrol' : 'bbz';
    case 'BLT':
      return 'siren';
    case 'LOW':
      return e.code === 'XT' ? 'lowcontrol' : 'low';
    default:
      return null;
  }
}

const ACTIVE = new Set(['pending', 'attending']);
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Eventos que importan ahora: los que están sin atender o en atención; si no hay ninguno, los de las últimas 24 h.
 * Devuelve las plantillas sugeridas (en el orden del evento más nuevo) y los eventos de cada una.
 */
export function suggest(events: readonly AccountEvent[], now: number): { ids: TemplateId[]; byTemplate: Map<TemplateId, AccountEvent[]> } {
  const active = events.filter((e) => ACTIVE.has(e.status));
  const pool = active.length > 0 ? active : events.filter((e) => now - e.at < DAY_MS && e.status !== 'cancelled' && e.status !== 'hidden');
  const byTemplate = new Map<TemplateId, AccountEvent[]>();
  for (const e of [...pool].sort((a, b) => b.at - a.at)) {
    const id = templateForEvent(e);
    if (!id) continue;
    byTemplate.set(id, [...(byTemplate.get(id) ?? []), e]);
  }
  return { ids: [...byTemplate.keys()], byTemplate };
}

/** Zonas distintas de esos eventos, en orden por número. */
export function zonesOf(events: readonly AccountEvent[]): { code: string; name: string }[] {
  const seen = new Map<string, { code: string; name: string }>();
  for (const e of events) {
    // Zona sin cargar en Gavriel: el evento igual trae su número (campo de zona o final del mensaje SIA): «Zona 5»
    const zone = e.zone ?? (e.ref ? { code: e.ref, name: '' } : null);
    if (zone && !seen.has(zone.code + zone.name)) seen.set(zone.code + zone.name, zone);
  }
  return [...seen.values()].sort((a, b) => Number(a.code) - Number(b.code) || a.code.localeCompare(b.code));
}

const zoneTitle = (z: { code: string; name: string }): string => [z.code && `Zona ${z.code}`, z.name].filter(Boolean).join(': ');

/** Expresiones de cada modelo, compiladas una vez (antes se armaban dos por modelo en cada zona). */
const MODEL_RES = Object.keys(SENSOR_BATTERIES).map((m) => [m, new RegExp(`(^|[^A-Z0-9])${m}($|[^A-Z0-9])`)] as const);
const firstModel = (s: string): string | undefined => MODEL_RES.find(([, re]) => re.test(s))?.[0];

/**
 * Sensor de una zona: «Escalera (1 NV500)» → modelo «NV500»; si está en la tabla de pilas, con sus pilas. Se busca en el
 * paréntesis del nombre, en todo el nombre y en los datos del dispositivo que manda Gavriel (`device`). Si no es un modelo
 * conocido, queda el que diga el paréntesis, sin pilas (se avisa antes de copiar).
 */
export function sensorOf(zoneName: string, device = ''): { model: string; batteries: string | null } | null {
  const inside = /\(([^)]*)\)\s*$/.exec(zoneName)?.[1]?.toUpperCase() ?? '';
  const known = firstModel(inside) ?? firstModel(zoneName.toUpperCase()) ?? firstModel(device.toUpperCase());
  if (known) return { model: known, batteries: SENSOR_BATTERIES[known]! };
  const model = inside.replace(/^\d+\s+/, '').trim() || /\b([A-Z]{2,5}\d{2,4}[A-Z]{0,3})\b/.exec(device.toUpperCase())?.[1] || '';
  return model ? { model, batteries: null } : null;
}

export interface Filled {
  text: string;
  /** Datos que no se pudieron completar (quedaron como `**`): se muestran antes de copiar. */
  missing: string[];
}

const bold = (value: string): string => (value ? `*${value}*` : '**');

/** Desarmado (Gavriel «OPN»: E400/E401/E403/E407/E409). */
const isDisarm = (e: AccountEvent): boolean => e.type === 'OPN' || /^E40[01379]$/.test(e.code);
/** Ventana para contar un desarmado como «después del robo». */
const DISARM_WINDOW_MS = 2 * 60 * 60_000;

/** ¿Desarmaron la alarma después del primer disparo (y dentro de las 2 h siguientes)? */
export function disarmedAfter(burs: readonly AccountEvent[], all: readonly AccountEvent[]): boolean {
  const times = burs.map((e) => e.at).filter((t) => t > 0);
  if (times.length === 0) return false;
  const first = Math.min(...times);
  return all.some((e) => isDisarm(e) && e.at >= first && e.at <= first + DISARM_WINDOW_MS);
}

/**
 * `events`: los eventos que motivan esta plantilla (zonas, usuario). `all`: todos los de la cuenta (para saber, en «bur»,
 * si la desarmaron después del disparo: la línea «Estado: Desactivación inmediata» va solo en ese caso).
 */
export function fillTemplate(id: TemplateId, data: { name: string; address: string; events: readonly AccountEvent[]; all?: readonly AccountEvent[] }): Filled {
  const missing: string[] = [];
  const name = data.name.replace(/\s+/g, ' ').trim();
  const address = data.address.replace(/\s+/g, ' ').trim();
  if (!name) missing.push('nombre de la cuenta');
  if (!address && id !== 'off' && id !== 'lowcontrol') missing.push('dirección');
  const zones = zonesOf(data.events);
  const needZones = id === 'bur' || id === 'fsz' || id === 'bbz';
  if (needZones && zones.length === 0) missing.push('zonas');
  const head = (greeting: string): string => `${greeting}: ${bold(name)}\nAlarma de: ${bold(address)}`;

  let text: string;
  switch (id) {
    case 'bur': {
      // una zona por línea, como las escribe el operador
      const list = zones.length > 0 ? zones.map((z) => `* ${bold(zoneTitle(z))}`).join('\n') : '* **';
      // «Desactivación inmediata» solo si la desarmaron después del disparo
      const state = disarmedAfter(data.events, data.all ?? data.events) ? '\n\n* 🔐 Estado: *Desactivación inmediata*' : '';
      text = `${head('Estimado/a cliente')}\n\nDesde el Centro de Monitoreo le informamos que se ha detectado movimiento en el sensor de la/s zona/s:\n\n${list}${state}\n\nLe solicitamos, por favor, *verificar si en el lugar se encuentra todo en orden.*\n\nEste mensaje tiene carácter informativo. *Queda usted notificado.* En caso de registrarse un nuevo evento en secuencia, se procederá de inmediato con el despacho de un móvil policial. 🚔🚨\n\nSaludos cordiales,\n\n*Centro de Monitoreo* 🛡️`;
      break;
    }
    case 'nsr':
      text = `${head('Estimado/a cliente')}\n\nDesde el *Centro de Monitoreo* le informamos que *la alarma no está reportando señal de manera estable al sistema.* ⚠️\nLe solicitamos verificar si el equipo funciona correctamente.\n\n📡 *Envío de señales de prueba:*\nPara controlar que el sistema restablezca la comunicación, debe *mantener presionados ambos botones durante aproximadamente 3 segundos* y repetir el procedimiento *2 veces por cada evento.*\n\n• 🚔 *Policía/Pánico:* Botones [1] y [3]\n• 🏥 *Médica:* Botones [4] y [6]\n• 🔥 *Incendio:* Botones [7] y [9]\n\nLe solicitamos, por favor, *comunicarse con la empresa* en caso de requerir más información.\n\nEste mensaje tiene carácter informativo.\n*Queda usted notificado.*\n\nSaludos cordiales,\n*Centro de Monitoreo* 🛡️`;
      break;
    case 'pow':
      text = `${head('Estimado/a cliente')}\n\nDesde el *Centro de Monitoreo* le informamos que su sistema de alarma registra un *corte en el suministro de energía eléctrica.* 🔌❌\n\nLe solicitamos verificar si se ha activado alguna protección eléctrica (*térmica o disyuntor*) ⚡, o si el corte se debe a una interrupción programada.\n_En caso de requerir más detalles, le recomendamos comunicarse con la empresa._\n\nEste mensaje tiene carácter informativo.\n*Queda usted notificado.*\n\nSaludos cordiales,\n*Centro de Monitoreo* 🛡️`;
      break;
    case 'powoff':
      text = `${head('Estimado cliente')}\n\nNos comunicamos desde el Centro de Monitoreo 🛡️ para informarle que la alarma reporta un *apagado del sistema* ⚠️ por *falta de suministro de energía eléctrica 🔌 y batería agotada 🔋*.\n\nDeberían verificar que se encuentre todo en orden en el lugar.\nLe pedimos por favor se comunique con la empresa para brindarle más información en caso que la requiera.\n\nMensaje de carácter informativo.\nQueda usted notificado.\n\nSaludos.\nEquipo de Monitoreo 🛡️`;
      break;
    case 'fsz': {
      const list = zones.length > 0 ? zones.map((z) => `- ${bold(zoneTitle(z))} - U Pilas TT`).join('\n') : '- ** - U Pilas TT';
      text = `${head('Estimado cliente')}\n\nNos comunicamos desde el Centro de Monitoreo 🛡️ para informarle que reportamos *pérdida de comunicación* ⚠️ con las siguientes zonas de la alarma:\n\n${list}\n\nEste evento se genera por diferentes causas, siendo un problema de señal inalámbrica 📡 o batería baja 🔋 los más recurrentes.\n\nDeberá probar las zonas mencionadas mediante una prueba de disparo. Tiene que activar el sistema de alarma completo y pasar delante de las zonas para tratar de activarlas. Una vez que se disparen o no detecten el movimiento, desactive el sistema e infórmenos el resultado por este medio.\n\nSi no detectan movimiento, deberá cambiarle las pilas a los sensores 🔋. Posterior al cambio, deberá volver a probar los sensores como lo realizó en un principio y comprobar si ya están operativos. Si luego de esto continúan incomunicados, elevaremos el problema a Servicio Técnico.\n\nPor otra parte, si no desea realizar las pruebas y el cambio de pilas, puede solicitar el servicio técnico.\nLa hora técnica tiene un costo de $35.000 + IVA y los insumos (pilas) un valor de $1.500 + IVA c/u.\n\nMensaje de carácter informativo.\nQueda usted notificado.\n\nCentro de Monitoreo 🛡️`;
      break;
    }
    case 'lowcontrol': {
      const users = [...new Set(data.events.map((e) => e.ref).filter(Boolean))];
      if (users.length === 0) missing.push('número de usuario del control');
      text = `Estimado cliente: ${bold(name)}\n\nNos comunicamos desde el Centro de Monitoreo 🛡️ para informarle que la alarma reporta *batería baja* 🔋 en el control del Usuario N° ${bold(users.join(', '))}. Deberán *reemplazar las baterías* o *acercar el control al negocio en horario de atención*.\n\nLe pedimos por favor se comunique con la empresa para brindarle más información en caso que la requiera.\n\nMensaje de carácter informativo.\nQueda usted notificado.\n\n*Centro de Monitoreo* 🛡️`;
      break;
    }
    case 'siren':
      text = `${head('Estimado cliente')}\n\nMe comunico desde el Centro de Monitoreo 🛡️ para informarle que la alarma reporta *problema en la sirena* ⚠️🔊.\n\nLe solicitamos que pruebe la alarma y escuche, al momento de la detección de movimiento, si la sirena suena normalmente 🔊. Es de suma importancia constatar el problema, ya que en caso de eventos en el domicilio la sirena disuasiva no sonará y el sistema perderá seguridad.\n\nEstamos disponibles 24 hs en caso de que quiera realizar las pruebas con asesoría telefónica.\n\nAguardamos respuesta. Muchas gracias.\n\nMensaje de carácter informativo.\nQueda usted notificado.\n\nSaludos.\n*Centro de Monitoreo* 🛡️`;
      break;
    case 'off':
      text = `Estimado cliente: ${bold(name)}\nNos comunicamos desde el centro de monitoreo para informarle que la alarma reporta un apagado del sistema por falta de suministro de energía eléctrica y batería agotada, deberían verificar que se encuentre todo en orden en el lugar. Le pedimos por favor se comunique con la empresa para brindarle más información en caso que la requiera.\n\nMensaje de carácter informativo.\nQueda usted notificado.\nSaludos.`;
      break;
    case 'low':
      text = `${head('Estimado/a cliente')}\n\nDesde nuestro Centro de Monitoreo 🛡️, nos comunicamos para informarle que su sistema de alarma ha reportado *batería baja en la central* 🔋. Esto suele ocurrir luego de cortes de energía 🔌, ya que la batería puede no conservar la carga suficiente para mantener operativo el sistema, lo que podría afectar su funcionamiento y provocar *pérdida de comunicación con nuestro centro de monitoreo* ⚠️.\n\nLe recordamos que, en caso de incomunicación, no podremos asumir responsabilidad por posibles perjuicios en el domicilio hasta tanto se reemplace la batería y el sistema vuelva a estar en condiciones óptimas.\n\nPara resolver esta situación, usted tiene dos opciones:\n\n1. Adquirir la batería por su cuenta y realizar el reemplazo con asistencia remota.\n2. Solicitar nuestro servicio técnico, el cual incluye el reemplazo de la batería y un chequeo general del sistema.\n\nAdjuntamos a este mensaje el presupuesto correspondiente: $80.000 + IVA 💰\nSi desea avanzar con el servicio, una vez abonado nos envía el comprobante y luego derivamos su solicitud al área técnica, quienes se pondrán en contacto para coordinar día y horario.\n\nMensaje de carácter informativo.\nQueda usted notificado.\n\nSaludos cordiales.\nCentro de Monitoreo 🛡️`;
      break;
    case 'bbz': {
      const unknown: string[] = [];
      const deviceOfZone = (code: string): string => data.events.find((e) => (e.zone?.code ?? e.ref) === code && e.device)?.device ?? '';
      const list =
        zones.length > 0
          ? zones
              .map((z) => {
                const sensor = sensorOf(z.name, deviceOfZone(z.code));
                if (!sensor?.batteries) unknown.push(`${z.code ? `zona ${z.code}` : 'una zona'}${sensor ? ` (${sensor.model})` : ''}`);
                const place = z.name.replace(/\s*\([^)]*\)\s*$/, '').trim() || `Zona ${z.code}`;
                return `* ${bold(`${z.code ? `Zona ${z.code}: ` : ''}${place}`)} (${sensor?.model ?? 'Tipo de Sensor'}) - (${sensor?.batteries ?? 'PILAS'})`;
              })
              .join('\n')
          : '* ** (Tipo de Sensor) - (PILAS)';
      if (unknown.length > 0) missing.push(`pilas del sensor de ${unknown.join(', ')}: no está en la tabla`);
      const table = Object.entries(SENSOR_BATTERIES)
        .map(([model, batteries], i) => `${i + 1}. *${model}* → *${batteries}*`)
        .join('\n');
      text = `${head('Estimado cliente')}\n\nNos comunicamos desde el Centro de Monitoreo 🛡️ para informarle que reportamos *batería baja* 🔋 en las siguientes zonas de la alarma:\n\n${list}\n\nDeberá cambiarle las pilas a los sensores. A continuación, le dejamos el detalle de las pilas que lleva cada sensor. Posterior al cambio, deberá probar los sensores para comprobar si ya están operativos.\n\nPor otra parte, si no desea realizar las pruebas y el cambio de pilas, puede solicitar el servicio técnico. En caso de solicitarlo, se cobrará la mano de obra correspondiente, cuyo valor deberá ser consultado previamente.\n\nAguardamos comentarios.\nQueda usted notificado.\n\nSaludos cordiales.\nCentro de Monitoreo 🛡️\n\n${table}`;
      break;
    }
  }
  return { text, missing };
}
