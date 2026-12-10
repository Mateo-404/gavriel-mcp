/** Constante de compilación: true solo en los builds de desarrollo (`GV_DEV=1`, ver build.ts y dev-reload.ts). */
declare const __GV_DEV__: boolean;
/** Selector de carpetas del navegador (File System Access): solo Chromium; en Firefox no existe. */
interface Window {
  showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
}
