import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { chromeSetup, execLine, gpuVendor, isLinux, patchDesktop, shellSteps } from '../src/shared/hw-video';

describe('video por hardware en Chrome para Linux', () => {
  test('marca de la placa por el nombre de WebGL o lspci', () => {
    expect(gpuVendor('ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (WHL GT2), OpenGL 4.6)')).toBe('intel');
    expect(gpuVendor('ANGLE (AMD, AMD Radeon RX 6600 (radeonsi, navi23, LLVM 17), OpenGL 4.6)')).toBe('amd');
    expect(gpuVendor('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060/PCIe/SSE2, OpenGL 4.5)')).toBe('nvidia');
    expect(gpuVendor('VGA compatible controller: Advanced Micro Devices, Inc. [AMD/ATI] Renoir')).toBe('amd');
    expect(gpuVendor('llvmpipe')).toBe('other');
    expect(isLinux('Linux x86_64')).toBe(true);
    expect(isLinux('Win32')).toBe(false);
  });

  test('opciones: Vulkan + VA-API (lo que anduvo en Intel); NVIDIA suma su driver y VaapiOnNvidiaGPUs', () => {
    const intel = chromeSetup('intel');
    expect(intel.flags).toEqual(['--use-angle=vulkan', '--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan,VaapiVideoDecoder']);
    expect(intel.env).toEqual({});
    expect(chromeSetup('amd').flags).toEqual(intel.flags);
    const nv = chromeSetup('nvidia');
    expect(nv.flags[1]).toEndWith(',VaapiOnNvidiaGPUs');
    expect(nv.env.LIBVA_DRIVER_NAME).toBe('nvidia');
    expect(nv.packages).toContain('nvidia-vaapi-driver');
    expect(execLine(nv, '/usr/bin/google-chrome-stable', '%U')).toBe(
      'env LIBVA_DRIVER_NAME=nvidia NVD_BACKEND=direct /usr/bin/google-chrome-stable --use-angle=vulkan --enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan,VaapiVideoDecoder,VaapiOnNvidiaGPUs %U',
    );
  });

  test('lanzador: agrega las opciones a cada Exec y no duplica si se corre dos veces', () => {
    const desktop = '[Desktop Entry]\nName=Google Chrome\nExec=/usr/bin/google-chrome-stable %U\n[Desktop Action new-private-window]\nExec=/usr/bin/google-chrome-stable --incognito';
    const once = patchDesktop(desktop, chromeSetup('intel'));
    expect(once).toContain('Exec=/usr/bin/google-chrome-stable --use-angle=vulkan --enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan,VaapiVideoDecoder %U');
    expect(once).toContain('--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan,VaapiVideoDecoder --incognito');
    expect(patchDesktop(once, chromeSetup('intel'))).toBe(once);
    expect(once.split('\n')[1]).toBe('Name=Google Chrome');
  });

  // Corre el comando de verdad sobre una copia del lanzador del sistema (en una carpeta temporal: no toca el de este usuario)
  test.if(existsSync('/usr/share/applications/google-chrome.desktop'))('el comando para la terminal arma el lanzador igual que patchDesktop', async () => {
    const home = `${process.env.TMPDIR ?? '/tmp'}/gv-hw-${process.pid}`;
    for (const vendor of ['intel', 'nvidia'] as const) {
      const setup = chromeSetup(vendor);
      const cmd = shellSteps(setup).launcher;
      const proc = Bun.spawn(['bash', '-c', cmd], { env: { ...process.env, HOME: home } });
      expect(await proc.exited).toBe(0);
      const got = await Bun.file(`${home}/.local/share/applications/google-chrome.desktop`).text();
      const system = await Bun.file('/usr/share/applications/google-chrome.desktop').text();
      expect(got.trimEnd()).toBe(patchDesktop(system, setup).trimEnd());
      expect(got.match(/^Exec=.*--use-angle=vulkan/gm)?.length).toBe(system.match(/^Exec=/gm)?.length);
    }
    await Bun.spawn(['rm', '-rf', home]).exited;
  });
});
