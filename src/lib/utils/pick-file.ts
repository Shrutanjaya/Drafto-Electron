/**
 * Creates a lightweight lazy File handle backed by a known disk path.
 * Uses 0 bytes of RAM at project-open time (`instanceof File` is true, `.name`
 * and `.path` are populated immediately) and only reads bytes from Electron IPC
 * when `.arrayBuffer()` is actually called (PDF preview or Paperbook generation).
 */
export function createLazyDiskFile(filePath: string, fileName?: string): File {
  const name = fileName || filePath.split(/[\\/]/).pop() || "document.pdf";
  const ext = name.split(".").pop()?.toLowerCase() || "";
  const mime =
    ext === "png" ? "image/png" :
    ext === "jpg" || ext === "jpeg" ? "image/jpeg" :
    "application/pdf";

  const file = new File([], name, { type: mime });
  Object.defineProperty(file, "path", { value: filePath, writable: false, configurable: true });
  Object.defineProperty(file, "__draftoLazy", { value: true, enumerable: false });

  let pendingBuf: Promise<ArrayBuffer> | null = null;
  file.arrayBuffer = async () => {
    if (!pendingBuf) {
      pendingBuf = (async () => {
        if (!window.electron?.readFileByPath) {
          throw new Error("Electron file reader is unavailable.");
        }
        const result = await window.electron.readFileByPath(filePath);
        if (!result?.data) {
          throw new Error(`Could not read file from disk: ${filePath}`);
        }
        const bin = atob(result.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes.buffer;
      })().catch((err) => {
        pendingBuf = null; // allow retry on transient disk/OneDrive hiccup
        throw err;
      });
    }
    return pendingBuf;
  };

  return file;
}

export function isLazyDiskFile(file: unknown): file is File {
  return file instanceof File && Boolean((file as any).__draftoLazy);
}

/**
 * Converts a lazy disk File into a real byte-backed File (required before
 * appending to FormData, because FormData clones the underlying Blob handle
 * without JS method overrides). Non-lazy Files are returned unchanged.
 */
export async function materializeLazyFile(file: File): Promise<File> {
  if (!isLazyDiskFile(file)) return file;
  const buf = await file.arrayBuffer();
  const real = new File([buf], file.name, { type: file.type || "application/pdf" });
  const fp = (file as any).path;
  if (fp) {
    Object.defineProperty(real, "path", { value: fp, writable: false, configurable: true });
  }
  return real;
}

/**
 * Reads an existing file from a known path on disk and returns a real File object.
 * Used when restoring saved file paths from a .drafto project.
 */
export async function restoreFileFromPath(filePath: string): Promise<File | null> {
  if (!window.electron?.readFileByPath) return null;
  try {
    const result = await window.electron.readFileByPath(filePath);
    if (!result) return null;
    const bytes = Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0));
    const file = new File([bytes], result.name, { type: result.type });
    Object.defineProperty(file, "path", { value: result.path, writable: false });
    return file;
  } catch {
    return null;
  }
}

/**
 * Opens a native Electron file picker and returns a real File object,
 * or null if the user cancelled or not in Electron.
 */
export async function pickFile(): Promise<File | null> {
  if (!window.electron?.openFileDialog) return null;
  const result = await window.electron.openFileDialog();
  if (!result) return null;
  const bytes = Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0));
  const file = new File([bytes], result.name, { type: result.type });
  // Attach the native path so downstream code can access it via (file as any).path
  Object.defineProperty(file, "path", { value: result.path, writable: false });
  return file;
}
