"use client";

import React, { useMemo, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Paperclip,
  Eye,
  Upload,
  X,
  Scissors,
  CheckCircle2,
  AlertTriangle,
  Search,
  FolderSearch,
} from "lucide-react";
import type { DraftoProject } from "@/lib/schema";
import { annexureModeOf } from "@/lib/wp/facts-mode";
import { useAnnexureNumbering } from "@/lib/annexure-numbering-context";
import { pickFile, restoreFileFromPath } from "@/lib/utils/pick-file";
import { useToast } from "@/hooks/use-toast";
import { PdfPreviewModal, type PdfPreviewTarget } from "@/components/dialogs/pdf-preview-modal";
import { cn } from "@/lib/utils";

interface DrawerEntry {
  rowIndex: number;
  annexIndex: number;
  rowsPath: string;
  basePath: string;
  id: string;
  num: number | undefined;
  label: string;
  title: string;
  date: string;
  copyType: string;
  file?: File | null;
  filePath?: string | null;
  hasPdf: boolean;
  fileName: string;
  fileSize?: number;
  isAdditionalDocument?: boolean;
  isImpugnedOrder?: boolean;
}

function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Master Annexure Drawer: single-glance view of every annexure (P-1..P-N / A-1..A-N)
 * across the active petition, with Missing-PDF filter, drag-and-drop attach,
 * 1-click detach, in-app PDF Quick Preview, and launch into the PDF Bundle Splitter.
 */
export function AnnexureDrawer({
  open,
  onOpenChange,
  onOpenSplitter,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenSplitter?: () => void;
}) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();
  const { numberMap, prefix } = useAnnexureNumbering();
  const [filter, setFilter] = useState<"all" | "missing" | "attached">("all");
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [relinking, setRelinking] = useState(false);
  const [dragTarget, setDragTarget] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<PdfPreviewTarget | null>(null);
  const webPickerTargetRef = useRef<string | null>(null);
  const webFileInputRef = useRef<HTMLInputElement>(null);

  const entries = useMemo<DrawerEntry[]>(() => {
    void revision;
    if (!open) return [];
    const proj = form.getValues();
    const ct = proj.courtType || "SLP";
    const mode = annexureModeOf(proj);
    const rowsPath =
      mode === "facts"
        ? ct === "OriginalApplicationCAT"
          ? "oa.factsRows"
          : "wp.factsRows"
        : "listOfDates";
    const rows: any[] =
      rowsPath === "oa.factsRows"
        ? (proj.oa as any)?.factsRows || []
        : rowsPath === "wp.factsRows"
          ? (proj.wp as any)?.factsRows || []
          : proj.listOfDates || [];

    const out: DrawerEntry[] = [];
    rows.forEach((row, rIdx) => {
      (row?.annexures || []).forEach((a: any, aIdx: number) => {
        if (!a) return;
        const num = a.id ? numberMap.get(a.id) : undefined;
        const label = num !== undefined ? `Annexure ${prefix}-${num}` : `Annexure ${prefix}-?`;
        const fileObj = a.file instanceof File ? a.file : null;
        const fPath = a.filePath || (fileObj as any)?.path || null;
        const hasPdf = !!(fileObj || fPath);
        const fileName = fileObj
          ? fileObj.name
          : fPath
            ? String(fPath).split(/[\\/]/).pop() || "PDF"
            : "";
        out.push({
          rowIndex: rIdx,
          annexIndex: aIdx,
          rowsPath,
          basePath: `${rowsPath}.${rIdx}.annexures.${aIdx}`,
          id: a.id || `${rIdx}-${aIdx}`,
          num,
          label,
          title: (a.title || a.particulars || "").trim() || "(Untitled annexure)",
          date: (a.date || "").trim(),
          copyType: a.copyType || "true copy",
          file: fileObj,
          filePath: fPath,
          hasPdf,
          fileName,
          fileSize: fileObj?.size,
          isAdditionalDocument: !!a.isAdditionalDocument,
          isImpugnedOrder: !!a.isImpugnedOrder,
        });
      });
    });
    return out;
  }, [open, form, numberMap, prefix, revision]);

  const missingCount = entries.filter((e) => !e.hasPdf).length;
  const attachedCount = entries.length - missingCount;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (filter === "missing" && e.hasPdf) return false;
      if (filter === "attached" && !e.hasPdf) return false;
      if (!q) return true;
      return (
        e.label.toLowerCase().includes(q) ||
        e.title.toLowerCase().includes(q) ||
        e.date.toLowerCase().includes(q) ||
        e.fileName.toLowerCase().includes(q)
      );
    });
  }, [entries, filter, query]);

  const attachFileToEntry = (basePath: string, file: File) => {
    form.setValue(`${basePath}.file` as any, file, { shouldDirty: true, shouldTouch: true });
    if ((file as any).path) {
      form.setValue(`${basePath}.filePath` as any, (file as any).path, { shouldDirty: true });
    }
    setRevision((r) => r + 1);
  };

  const handleAttachClick = async (basePath: string) => {
    if (window.electron?.openFileDialog) {
      const file = await pickFile();
      if (file) attachFileToEntry(basePath, file);
    } else {
      webPickerTargetRef.current = basePath;
      webFileInputRef.current?.click();
    }
  };

  const handleRelinkMissingFolder = async () => {
    if (!window.electron?.selectDirectory || !window.electron?.scanFolderPdfs) return;
    const folder = await window.electron.selectDirectory();
    if (!folder) return;
    setRelinking(true);
    try {
      const found = await window.electron.scanFolderPdfs(folder);
      const byName = new Map<string, string>();
      for (const f of found || []) {
        byName.set(f.name.toLowerCase(), f.path);
      }

      let relinked = 0;
      const missingEntries = entries.filter((e) => !e.hasPdf || (e.filePath && !e.file));
      for (const entry of missingEntries) {
        const expectedName = entry.fileName?.toLowerCase();
        if (!expectedName) continue;
        const matchPath = byName.get(expectedName);
        if (!matchPath) continue;
        const restored = await restoreFileFromPath(matchPath);
        if (restored) {
          form.setValue(`${entry.basePath}.file` as any, restored, { shouldDirty: true });
          form.setValue(`${entry.basePath}.filePath` as any, matchPath, { shouldDirty: true });
          relinked++;
        }
      }
      setRevision((r) => r + 1);
      toast({
        title: relinked > 0 ? `Relinked ${relinked} PDF${relinked === 1 ? "" : "s"}` : "No matching filenames found",
        description:
          relinked > 0
            ? `Matched and restored from ${folder}`
            : `Scanned ${found?.length || 0} PDF(s) in ${folder}.`,
      });
    } finally {
      setRelinking(false);
    }
  };

  const handleDetach = (basePath: string) => {
    form.setValue(`${basePath}.file` as any, undefined, { shouldDirty: true });
    form.setValue(`${basePath}.filePath` as any, undefined, { shouldDirty: true });
    setRevision((r) => r + 1);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-4xl w-[90vw] h-[82vh] flex flex-col p-0 gap-0 overflow-hidden">
          <DialogHeader className="px-4 py-3 border-b shrink-0 flex flex-row items-center justify-between gap-3 pr-10 space-y-0">
            <div className="flex items-center gap-2 min-w-0">
              <Paperclip className="h-4 w-4 text-primary shrink-0" />
              <DialogTitle className="text-sm font-semibold">
                Master Annexure Manager
              </DialogTitle>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {attachedCount}/{entries.length} PDFs attached
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {window.electron?.scanFolderPdfs && entries.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={relinking}
                  className="h-7 text-xs gap-1.5 cursor-pointer shrink-0"
                  title="Pick a folder on this computer to automatically relink missing annexure PDFs by filename"
                  onClick={handleRelinkMissingFolder}
                >
                  <FolderSearch className="h-3.5 w-3.5 text-primary" />
                  {relinking ? "Relinking…" : "Relink Folder…"}
                </Button>
              )}
              {onOpenSplitter && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1.5 cursor-pointer shrink-0"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenSplitter();
                  }}
                >
                  <Scissors className="h-3.5 w-3.5 text-primary" />
                  Split PDF Bundle…
                </Button>
              )}
            </div>
          </DialogHeader>

          {/* Filter & Search Bar */}
          <div className="px-4 py-2 border-b bg-muted/20 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="inline-flex items-center rounded-md border bg-background p-0.5 text-xs">
              {(
                [
                  { id: "all", label: `All (${entries.length})` },
                  { id: "missing", label: `Missing PDF (${missingCount})` },
                  { id: "attached", label: `Attached (${attachedCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    "px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer",
                    filter === tab.id
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter annexures by P-no, title, date…"
                className="h-7 w-full rounded-md border border-input bg-background pl-8 pr-2.5 text-xs outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          </div>

          <input
            ref={webFileInputRef}
            type="file"
            accept=".pdf"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file && webPickerTargetRef.current) {
                attachFileToEntry(webPickerTargetRef.current, file);
              }
              e.target.value = "";
            }}
          />

          {/* Annexure Rows */}
          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {filtered.length === 0 ? (
              <div className="py-16 text-center text-xs text-muted-foreground">
                {entries.length === 0
                  ? "No annexures added yet. Add annexures in List of Dates / Facts, or click Split PDF Bundle above."
                  : "No annexures match this filter."}
              </div>
            ) : (
              filtered.map((entry) => {
                const isDragOver = dragTarget === entry.basePath;
                return (
                  <div
                    key={entry.basePath}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragTarget(entry.basePath);
                    }}
                    onDragLeave={() => setDragTarget((d) => (d === entry.basePath ? null : d))}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragTarget(null);
                      const file = e.dataTransfer.files?.[0];
                      if (file && file.name.toLowerCase().endsWith(".pdf")) {
                        attachFileToEntry(entry.basePath, file);
                      }
                    }}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-xs transition-colors",
                      isDragOver
                        ? "border-primary bg-primary/10 ring-1 ring-primary"
                        : "bg-card hover:bg-muted/30",
                    )}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-primary shrink-0">{entry.label}</span>
                        {entry.isImpugnedOrder && (
                          <span className="rounded bg-blue-500/10 border border-blue-500/20 px-1.5 py-0 text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                            IO
                          </span>
                        )}
                        {entry.isAdditionalDocument && (
                          <span className="rounded bg-amber-500/10 border border-amber-500/20 px-1.5 py-0 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            AD
                          </span>
                        )}
                        <span className="font-medium text-foreground truncate">{entry.title}</span>
                        {entry.date && (
                          <span className="text-[11px] text-muted-foreground shrink-0">
                            dated {entry.date}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        {entry.hasPdf ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span className="truncate max-w-[320px]">{entry.fileName}</span>
                            {entry.fileSize ? (
                              <span className="text-muted-foreground font-normal">
                                · {formatSize(entry.fileSize)}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            No PDF attached — drop a .pdf here or click Attach
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {entry.hasPdf && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs gap-1 cursor-pointer"
                          title="Preview PDF inside Drafto"
                          onClick={() =>
                            setPreviewTarget({
                              title: `${entry.label} — ${entry.title}`,
                              file: entry.file,
                              filePath: entry.filePath,
                            })
                          }
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Preview
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant={entry.hasPdf ? "ghost" : "outline"}
                        size="sm"
                        className="h-7 px-2 text-xs gap-1 cursor-pointer"
                        onClick={() => handleAttachClick(entry.basePath)}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {entry.hasPdf ? "Replace" : "Attach PDF"}
                      </Button>
                      {entry.hasPdf && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive cursor-pointer"
                          title="Detach PDF"
                          onClick={() => handleDetach(entry.basePath)}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="px-4 py-2 border-t bg-muted/20 flex items-center justify-between text-[11px] text-muted-foreground shrink-0">
            <span>Tip: Drag and drop any PDF file directly onto a row to attach it.</span>
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs cursor-pointer" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <PdfPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </>
  );
}
