import { ipcInvoke } from "./index";

export interface ConvertResult {
  success: boolean;
  pdfBase64?: string;
  error?: string;
  cached?: boolean;
}

export interface BatchConvertItem {
  key: string;
  label?: string;
  docxBuffer?: Uint8Array;
  docxBase64?: string;
}

export interface BatchConvertProgress {
  batchId: string;
  key: string;
  label?: string;
  completed: number;
  total: number;
  cached?: boolean;
}

export interface BatchConvertResult {
  success: boolean;
  results: Record<string, ConvertResult>;
  error?: string;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}

/**
 * Convert a single DOCX buffer to PDF via the Electron main process.
 */
export async function convertDocxToPdf(docxBuffer: Uint8Array): Promise<ConvertResult> {
  const docxBase64 = uint8ToBase64(docxBuffer);
  return ipcInvoke<ConvertResult>("convert-docx-to-pdf", { docxBase64 });
}

/**
 * Convert multiple DOCX documents to PDF in a SINGLE batched Word / LibreOffice
 * session (with per-document SHA-256 cache hits and live progress callbacks).
 */
export async function convertDocxBatchToPdf(
  items: BatchConvertItem[],
  onProgress?: (progress: BatchConvertProgress) => void,
): Promise<BatchConvertResult> {
  if (!items.length) {
    return { success: true, results: {} };
  }

  const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const payloadItems = items.map((it) => ({
    key: it.key,
    label: it.label,
    docxBase64: it.docxBase64 ?? (it.docxBuffer ? uint8ToBase64(it.docxBuffer) : ""),
  }));

  let dispose: (() => void) | undefined;
  const el = typeof window !== "undefined" ? (window as any).electron : null;
  if (onProgress && typeof el?.onPdfConvertProgress === "function") {
    dispose = el.onPdfConvertProgress((ev: BatchConvertProgress) => {
      if (ev && ev.batchId === batchId) {
        try { onProgress(ev); } catch { /* ignore listener errors */ }
      }
    });
  }

  try {
    return await ipcInvoke<BatchConvertResult>("convert-docx-batch-to-pdf", {
      batchId,
      items: payloadItems,
    });
  } finally {
    try { dispose?.(); } catch { /* ignore */ }
  }
}
