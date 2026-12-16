/**
 * Ajustes › Video por hardware: prueba el decodificador de este Chrome y, en Linux, muestra los comandos para activarlo según
 * la placa (shared/hw-video.ts). La prueba de acá guarda el resultado en el localStorage de la página de opciones; la de la
 * pestaña de Gavriel hace la suya (otro origen) la primera vez que se abre una cámara.
 */
import { probeHardwareDecode } from '../shared/hw-probe';
import { chromeSetup, gpuVendor, isLinux, shellSteps, type GpuVendor } from '../shared/hw-video';

const $ = (id: string): HTMLElement | null => document.getElementById(id);
const VENDOR_NAME: Readonly<Record<GpuVendor, string>> = { intel: 'Intel', amd: 'AMD', nvidia: 'NVIDIA', other: 'otra (se usan las opciones de Intel/AMD)' };

function renderer(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return info && gl ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  } catch {
    return '';
  }
}

async function run(): Promise<void> {
  const state = $('hw-state');
  const howto = $('hw-howto');
  if (!state || !howto) return;
  state.textContent = 'Probando…';
  const result = await probeHardwareDecode();
  const linux = isLinux(navigator.userAgent);
  if (result === 'ok') {
    state.textContent = '✔ Este Chrome decodifica el video con la placa.';
    howto.hidden = true;
    return;
  }
  state.textContent =
    result === 'unsupported'
      ? 'Este navegador no puede decodificar video con WebCodecs: se usa el video de Gavriel.'
      : `✘ Este Chrome decodifica con el procesador.${linux ? ' Se puede activar la placa con los pasos de abajo.' : ''}`;
  howto.hidden = !linux || result === 'unsupported';
  if (howto.hidden) return;
  const vendor = gpuVendor(renderer());
  const steps = shellSteps(chromeSetup(vendor));
  for (const [id, text] of [['hw-vendor', VENDOR_NAME[vendor]], ['hw-install', steps.install], ['hw-launcher', steps.launcher], ['hw-undo', steps.undo]] as const) {
    const el = $(id);
    if (el) el.textContent = text;
  }
}

document.addEventListener('click', (e) => {
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (target?.id === 'hw-retry') void run();
  const copy = target?.dataset.copy;
  if (copy) {
    const text = $(copy)?.textContent ?? '';
    void navigator.clipboard.writeText(text).then(() => {
      target.textContent = 'Copiado ✓';
      setTimeout(() => (target.textContent = 'Copiar'), 1500);
    });
  }
});

void run();
