/**
 * Video por hardware (WebCodecs) en Chrome para Linux.
 *
 * Medido el 16/12/2026 en Linux con Intel UHD 620 (VA-API iHD 24.1, Chrome 159, X11): con el backend OpenGL que Chrome usa por
 * defecto, el decodificador VA-API arranca pero falla al convertir los cuadros («Decoding error»), con cualquier H.264. Con
 * ANGLE sobre Vulkan + `VaapiVideoDecoder` decodifica bien. `AcceleratedVideoDecodeLinuxGL`, `ZeroCopyGL`, `--use-gl=egl` y
 * `--ignore-gpu-blocklist` no alcanzan. NVIDIA necesita además el driver `nvidia-vaapi-driver`, `LIBVA_DRIVER_NAME=nvidia` y
 * `VaapiOnNvidiaGPUs` (Chrome bloquea VA-API en NVIDIA). En Windows el hardware va por D3D11 y no hace falta nada.
 * La extensión no puede cambiar cómo arranca Chrome: esto arma las instrucciones (Ajustes › Video) y el lanzador
 * (scripts/chrome-hw-video.ts). Si igual falla, el video pasa solo a software.
 */

export type GpuVendor = 'intel' | 'amd' | 'nvidia' | 'other';

/** La marca de la placa a partir del nombre que da WebGL («ANGLE (Intel, Mesa Intel(R) UHD Graphics 620…)») o lspci. */
export function gpuVendor(renderer: string): GpuVendor {
  const r = renderer.toLowerCase();
  if (/nvidia|geforce|quadro|rtx|gtx/.test(r)) return 'nvidia';
  if (/\bamd\b|radeon|ati technologies|advanced micro devices/.test(r)) return 'amd';
  if (/intel/.test(r)) return 'intel';
  return 'other';
}

export const isLinux = (platform: string): boolean => /linux/i.test(platform) && !/android|cros/i.test(platform);

export interface ChromeSetup {
  /** Opciones de inicio de Chrome. */
  flags: string[];
  /** Variables de entorno para el proceso de Chrome. */
  env: Record<string, string>;
  /** Paquetes del sistema que tienen que estar instalados (Ubuntu/Debian). */
  packages: string[];
}

const FEATURES = ['Vulkan', 'VulkanFromANGLE', 'DefaultANGLEVulkan', 'VaapiVideoDecoder'];

/** Lo que necesita Chrome en Linux para decodificar por hardware con esa placa. */
export function chromeSetup(vendor: GpuVendor): ChromeSetup {
  const features = vendor === 'nvidia' ? [...FEATURES, 'VaapiOnNvidiaGPUs'] : FEATURES;
  return {
    flags: ['--use-angle=vulkan', `--enable-features=${features.join(',')}`],
    env: vendor === 'nvidia' ? { LIBVA_DRIVER_NAME: 'nvidia', NVD_BACKEND: 'direct' } : {},
    packages:
      vendor === 'nvidia'
        ? ['nvidia-vaapi-driver', 'vainfo']
        : vendor === 'amd'
          ? ['mesa-va-drivers', 'mesa-vulkan-drivers', 'vainfo']
          : vendor === 'intel'
            ? ['intel-media-va-driver', 'mesa-vulkan-drivers', 'vainfo']
            : ['vainfo'],
  };
}

/** La línea `Exec=` del lanzador: `env VAR=… /usr/bin/google-chrome-stable <opciones> <resto>`. */
export function execLine(setup: ChromeSetup, binary: string, rest: string): string {
  const env = Object.entries(setup.env).map(([k, v]) => `${k}=${v}`);
  return [...(env.length ? ['env', ...env] : []), binary, ...setup.flags, rest].filter(Boolean).join(' ');
}

/**
 * Copia del lanzador del sistema con las opciones agregadas a cada `Exec=` (la ventana normal, la nueva y la de incógnito).
 * Las líneas que ya traen `--use-angle` quedan como están (no duplica si se corre dos veces).
 */
export function patchDesktop(desktop: string, setup: ChromeSetup): string {
  return desktop
    .split('\n')
    .map((line) => {
      const m = /^Exec=(\S+)(.*)$/.exec(line);
      if (!m || line.includes('--use-angle')) return line;
      return `Exec=${execLine(setup, m[1]!, m[2]!.trim())}`;
    })
    .join('\n');
}

/** Clave del resultado de la prueba del decodificador: cambia con el navegador o la placa (se vuelve a probar sola). */
export const probeKey = (userAgent: string, renderer: string): string => `${userAgent.replace(/\s+/g, ' ').slice(0, 160)}|${renderer.slice(0, 120)}`;

const SYSTEM_DESKTOP = '/usr/share/applications/google-chrome.desktop';
const USER_DESKTOP = '~/.local/share/applications/google-chrome.desktop';

/**
 * Comandos para pegar en una terminal: instala lo que falta y deja un lanzador propio de Chrome (el del sistema no se toca;
 * para volver atrás alcanza con borrar ese archivo). Hace falta cerrar Chrome del todo y abrirlo de nuevo.
 */
export function shellSteps(setup: ChromeSetup): { install: string; launcher: string; undo: string } {
  const prefix = execLine(setup, '\\1', '').trimEnd();
  return {
    install: `sudo apt install -y ${setup.packages.join(' ')}`,
    // \1 es el ejecutable original; las líneas que ya tienen --use-angle quedan como están
    launcher: `mkdir -p ~/.local/share/applications && sed -E '/--use-angle/!s#^Exec=([^ ]+)#Exec=${prefix}#' ${SYSTEM_DESKTOP} > ${USER_DESKTOP}`,
    undo: `rm ${USER_DESKTOP}`,
  };
}
