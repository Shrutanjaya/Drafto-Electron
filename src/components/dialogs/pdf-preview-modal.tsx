"use client";

import React, { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ExternalLink, FileText, Loader2 } from "lucide-react";
import { PDFDocument } from "pdf-lib";

export interface PdfPreviewTarget {
  title: string;
  file?: File | null;
  filePath?: string | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * In-app PDF Quick Preview modal so advocates can read/verify annexure pages
 * without leaving Drafto for Adobe Acrobat.
 */
export function PdfPreviewModal({
  target,
  onClose,
}: {
  target: PdfPreviewTarget | null;
  onClose: () => void;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ pages: number | null; size: number | null }>({ pages: null, size: null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) {
      setBlobUrl(null);
      setMeta({ pages: null, size: null });
      setError(null);
      return;
    }

    let revoked = false;
    let url: string | null = null;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        let bytes: Uint8Array | null = null;
        if (target.file instanceof File) {
          bytes = new Uint8Array(await target.file.arrayBuffer());
        } else if (target.filePath && window.electron?.readFileByPath) {
          const res = await window.electron.readFileByPath(target.filePath);
          if (res?.data) {
            const bin = atob(res.data);
            bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          }
        }
        if (!bytes || bytes.length === 0) {
          if (!revoked) setError("Could not read this PDF file from disk.");
          return;
        }
        let pageCount: number | null = null;
        try {
          const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
          pageCount = pdfDoc.getPageCount();
        } catch {
          pageCount = null;
        }
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
        url = URL.createObjectURL(blob);
        if (!revoked) {
          setBlobUrl(url);
          setMeta({ pages: pageCount, size: bytes.byteLength });
        }
      } catch (e: any) {
        if (!revoked) setError(e?.message || "Failed to preview PDF.");
      } finally {
        if (!revoked) setLoading(false);
      }
    };

    void load();

    return () => {
      revoked = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [target]);

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-5xl w-[92vw] h-[88vh] flex flex-col p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-4 py-2.5 border-b flex flex-row items-center justify-between gap-3 pr-10 shrink-0 space-y-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="h-4 w-4 text-primary shrink-0" />
            <DialogTitle className="text-sm font-semibold truncate">
              {target?.title || "PDF Preview"}
            </DialogTitle>
            {(meta.pages !== null || meta.size !== null) && (
              <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground shrink-0">
                {[meta.pages !== null ? `${meta.pages} pp` : null, meta.size !== null ? formatBytes(meta.size) : null]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </div>
          {target?.filePath && window.electron?.revealFilePath && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs gap-1.5 shrink-0 cursor-pointer"
              onClick={() => window.electron?.revealFilePath?.(target.filePath!)}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Reveal on Disk
            </Button>
          )}
        </DialogHeader>
        <div className="flex-1 min-h-0 bg-muted/30 flex items-center justify-center">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              Loading PDF preview…
            </div>
          ) : error ? (
            <p className="text-xs text-destructive px-4 text-center">{error}</p>
          ) : blobUrl ? (
            <iframe
              src={blobUrl}
              title={target?.title || "PDF Preview"}
              className="w-full h-full border-0"
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
