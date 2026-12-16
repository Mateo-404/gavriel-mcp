import { describe, expect, test } from 'bun:test';
import { parseFaces } from '../src/content/fonts';
import { MAX_RULES, RULE_ID_BASE, buildRules, syncSoundRules, type BlockRule } from '../src/shared/sound-rules';

interface Rule {
  action: { type: string; redirect?: { extensionPath: string }; responseHeaders?: { header: string; operation: string; value?: string }[] };
  condition: { urlFilter?: string; regexFilter?: string; initiatorDomains: string[]; requestDomains?: string[]; resourceTypes?: string[] };
}
const load = (name: string): Promise<Rule[]> => Bun.file(`static/rules/${name}.json`).json() as Promise<Rule[]>;

describe('caché de archivos con hash', () => {
  test('un año sin revalidar, solo para /assets/ con hash pedidos por Gavriel', async () => {
    const [rule] = await load('cache');
    expect(rule!.action.responseHeaders!.find((h) => h.header === 'cache-control')!.value).toBe('public, max-age=31536000, immutable');
    expect(rule!.condition.initiatorDomains).toEqual(['app.gavriel.com.ar']);
    const re = new RegExp(rule!.condition.regexFilter!);
    for (const ok of ['index-DUW2J6iO.js', 'index-DshRvVl_.css', 'primeicons-DsZ1W7-Z.woff2']) expect(re.test(`https://app.gavriel.com.ar/assets/${ok}`)).toBe(true);
    for (const no of [
      'https://app.gavriel.com.ar/',
      'https://app.gavriel.com.ar/sounds/alarm.mp3',
      'https://app.gavriel.com.ar/api/events/accounts-with-pending-events',
      'https://app.gavriel.com.ar/assets/logo.png',
      'https://app.gavriel.com.ar/assets/index-DUW2J6iO.js?x=1',
      'https://otro.com/assets/index-DUW2J6iO.js',
      'https://app.gavriel.com.ar.evil.com/assets/index-DUW2J6iO.js',
    ]) {
      expect(re.test(no)).toBe(false);
    }
  });
});

describe('tipografías y push', () => {
  test('el CSS de Geist de Google se bloquea solo desde Gavriel (incluidos los tipos de precarga)', async () => {
    const [rule] = await load('fonts');
    expect(rule!.action).toEqual({ type: 'redirect', redirect: { extensionPath: '/fonts/empty.css' } });
    expect(await Bun.file('static/fonts/empty.css').exists()).toBe(true);
    expect(rule!.condition.urlFilter).toContain('fonts.googleapis.com/css2?family=Geist');
    expect(rule!.condition.initiatorDomains).toEqual(['app.gavriel.com.ar']);
    expect(rule!.condition.resourceTypes).toEqual(['stylesheet', 'xmlhttprequest', 'other', 'font']);
  });

  test('parseFaces lee cada @font-face (familia, archivo y descriptores)', async () => {
    const css = await Bun.file('static/fonts/gavriel-fonts.css').text();
    const faces = parseFaces(css);
    expect(faces).toHaveLength(css.match(/@font-face/g)!.length);
    expect(faces[1]).toMatchObject({ family: 'Geist', file: 'geist-latin.woff2', descriptors: { weight: '400', style: 'normal', display: 'swap' } });
    expect(faces[1]!.descriptors.unicodeRange).toStartWith('U+0000-00FF');
    expect(new Set(faces.map((f) => f.family))).toEqual(new Set(['Geist', 'Geist Mono']));
  });

  test('push: bloquea Firebase solo cuando lo pide Gavriel', async () => {
    const rules = await load('push');
    expect(rules).toHaveLength(1);
    expect(rules[0]!.action.type).toBe('block');
    expect(rules[0]!.condition.initiatorDomains).toEqual(['app.gavriel.com.ar']);
  });
});

describe('cabeceras de seguridad (Gavriel no las manda)', () => {
  test('solo sobre las respuestas de Gavriel: cuadros, scripts y estilos; nunca CSP ni quitar cabeceras', async () => {
    const rules = await load('security');
    for (const r of rules) {
      expect(r.action.type).toBe('modifyHeaders');
      expect(r.condition.requestDomains).toEqual(['app.gavriel.com.ar']);
      for (const h of r.action.responseHeaders ?? []) expect(h.operation).toBe('set');
    }
    const page = rules[0]!.action.responseHeaders!.map((h) => [h.header, h.value]);
    expect(page).toEqual([['x-frame-options', 'SAMEORIGIN'], ['x-content-type-options', 'nosniff'], ['referrer-policy', 'strict-origin-when-cross-origin']]);
    expect(rules.flatMap((r) => r.action.responseHeaders ?? []).some((h) => /content-security-policy/i.test(h.header))).toBe(false);
  });
});

describe('sonidos silenciados', () => {
  test('una regla por sonido, solo sobre Gavriel; sin lista o apagado ninguna', () => {
    const rules = buildRules(['alarm', 'beep'], true);
    expect(rules.map((r) => r.id)).toEqual([RULE_ID_BASE, RULE_ID_BASE + 1]);
    expect(rules[0]!.condition.urlFilter).toBe('||app.gavriel.com.ar/sounds/alarm.');
    expect(rules[0]!.condition.initiatorDomains).toEqual(['app.gavriel.com.ar']);
    expect(buildRules(['alarm'], false)).toEqual([]);
    expect(buildRules([], true)).toEqual([]);
  });

  test('descarta nombres raros y repetidos, y nunca pasa del máximo', () => {
    expect(buildRules(['Alarm', 'alarm', '../etc', 'a/b', '', 'x'.repeat(41)], true)).toHaveLength(1);
    expect(buildRules(Array.from({ length: 80 }, (_, i) => `s${i}`), true)).toHaveLength(MAX_RULES);
  });

  test('syncSoundRules quita las propias y agrega las nuevas (o limpia si está apagado)', async () => {
    const calls: { removeRuleIds: number[]; addRules: BlockRule[] }[] = [];
    const api = { updateDynamicRules: async (o: { removeRuleIds: number[]; addRules: BlockRule[] }) => void calls.push(o) };
    expect(await syncSoundRules(api, ['siren'], true)).toBe(1);
    expect(calls[0]!.removeRuleIds).toHaveLength(MAX_RULES);
    await syncSoundRules(api, ['siren'], false);
    expect(calls[1]!.addRules).toEqual([]);
  });
});

test('los sonidos reemplazados se bloquean siempre (no se descarga el original); con el silenciador apagado, solo ellos', () => {
  const names = (rules: BlockRule[]): string[] => rules.map((r) => /sounds\/([\w.-]+?)\./.exec(r.condition.urlFilter)![1]!).sort();
  expect(names(buildRules(['alarm'], true, ['siren']))).toEqual(['alarm', 'siren']);
  expect(names(buildRules(['alarm'], false, ['siren']))).toEqual(['siren']);
  expect(names(buildRules(['alarm'], true, ['alarm']))).toEqual(['alarm']); // sin duplicar
});
