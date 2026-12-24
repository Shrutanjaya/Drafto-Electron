"use client";

import React, { useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import { PDFDocument } from "pdf-lib";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Scissors, Upload, Plus, Trash2, Loader2, FileText } from "lucide-react";
import { annexureSchema, type DraftoProject } from "@/lib/schema";
import { annexureModeOf } from "@/lib/wp/facts-mode";
import { pickFile, restoreFileFromPath } from "@/lib/utils/pick-file";
import { useToast } from "@/hooks/use-toast";

interface SplitSlice {
  id: string;
  startPage: number;
  endPage: number;
  title: string;
  date: string;
}

/**
 * First-class "Split PDF Bundle into Annexures" modal:
 * Lets an advocate drop a single 100-page WhatsApp/client bundle PDF, define
 * page ranges + titles/dates, slice every range deterministically (via Electron
 * `pdf-split.js` on disk OR in-browser `pdf-lib`), and immediately create
 * matching List of Dates / Facts rows with each sliced PDF attached!
 */
export function PdfBundleSplitterDialog({
  open,
  onOpenChange,
  projectFilePath,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectFilePath?: string | null;
}) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();
  const webFileInputRef = useRef<HTMLInputElement>(null);

  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [sourcePath, setSourcePath] = useState<string | null>(null);
  const [totalPages, setTotalPages] = useState<number>(0);
  const [slices, setSlices] = useState<SplitSlice[]>([]);
  const [splitting, setSplitting] = useState(false);

  const loadSourcePdf = async (file: File, diskPath?: string | null) => {
    try {
      const bytes = await file.arrayBuffer();
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const count = doc.getPageCount();
      setSourceFile(file);
      setSourcePath(diskPath || (file as any).path || null);
      setTotalPages(count);
      setSlices([
        {
          id: `slice_${Date.now()}`,
          startPage: 1,
          endPage: Math.min(count, Math.max(1, Math.min(5, count))),
          title: "",
          date: "",
        },
      ]);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Could not read PDF",
        description: err?.message || "Please choose a valid PDF file.",
      });
    }
  };

  const handleBrowse = async () => {
    if (window.electron?.openFileDialog) {
      const file = await pickFile();
      if (file) await loadSourcePdf(file, (file as any).path);
    } else {
      webFileInputRef.current?.click();
    }
  };

  const addNextSlice = () => {
    const lastEnd = slices.length > 0 ? slices[slices.length - 1].endPage : 0;
    const nextStart = Math.min(totalPages, lastEnd + 1);
    setSlices((prev) => [
      ...prev,
      {
        id: `slice_${Date.now()}_${prev.length}`,
        startPage: nextStart,
        endPage: totalPages,
        title: "",
        date: "",
      },
    ]);
  };

  const updateSlice = (id: string, patch: Partial<SplitSlice>) => {
    setSlices((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const removeSlice = (id: string) => {
    setSlices((prev) => prev.filter((s) => s.id !== id));
  };

  const handleSplitAndAttach = async () => {
    if (!sourceFile || slices.length === 0) return;
    setSplitting(true);
    try {
      const validSlices = slices.filter((s) => s.startPage >= 1 && s.endPage >= s.startPage && s.endPage <= totalPages);
      if (validSlices.length === 0) {
        toast({ variant: "destructive", title: "Invalid page ranges", description: `Enter valid page numbers between 1 and ${totalPages}.` });
        return;
      }

      const produced: { slice: SplitSlice; file: File; filePath?: string }[] = [];

      // Prefer deterministic Electron disk split (saves cleanly into <project>-annexures/)
      if (sourcePath && window.electron?.aiSplitDocuments) {
        const res = await window.electron.aiSplitDocuments({
          projectPath: projectFilePath || undefined,
          documents: validSlices.map((s, idx) => ({
            id: s.id,
            sourcePath,
            startPage: s.startPage,
            endPage: s.endPage,
            title: s.title.trim() || `Annexure-${idx + 1}`,
          })),
        });
        if (!res?.ok) throw new Error(res?.error || "Split failed");
        for (const r of res.results || []) {
          const sl = validSlices.find((s) => s.id === r.id);
          if (!sl || !r.ok || !r.filePath) continue;
          const restored = await restoreFileFromPath(r.filePath);
          if (restored) {
            produced.push({ slice: sl, file: restored, filePath: r.filePath });
          }
        }
      } else {
        // Pure client-side pdf-lib split (works in browser / unsaved sessions)
        const srcBytes = await sourceFile.arrayBuffer();
        const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
        for (let i = 0; i < validSlices.length; i++) {
          const sl = validSlices[i];
          const outDoc = await PDFDocument.create();
          const indices: number[] = [];
          for (let p = sl.startPage - 1; p <= sl.endPage - 1; p++) indices.push(p);
          const copied = await outDoc.copyPages(srcDoc, indices);
          copied.forEach((p) => outDoc.addPage(p));
          const outBytes = await outDoc.save();
          const safeTitle = (sl.title.trim() || `Annexure_${i + 1}`).replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 50);
          const file = new File([outBytes.buffer as ArrayBuffer], `${String(i + 1).padStart(2, "0")}-${safeTitle}.pdf`, {
            type: "application/pdf",
          });
          produced.push({ slice: sl, file });
        }
      }

      if (produced.length === 0) {
        throw new Error("No annexure PDFs were produced.");
      }

      // Append rows with attached annexures to active annexure table (LoD or Facts)
      const proj = form.getValues();
      const ct = proj.courtType || "SLP";
      const mode = annexureModeOf(proj);
      const targetPath =
        mode === "facts"
          ? ct === "OriginalApplicationCAT"
            ? "oa.factsRows"
            : "wp.factsRows"
          : "listOfDates";
      const existing: any[] = (form.getValues(targetPath as any) as any[]) || [];
      const newRows = produced.map(({ slice, file, filePath }, idx) => {
        const annex = annexureSchema.parse({
          title: slice.title.trim() || `Document (pp. ${slice.startPage}-${slice.endPage})`,
          date: slice.date.trim(),
          file,
          filePath,
        });
        return {
          id: `split_${Date.now()}_${idx}`,
          date: slice.date.trim(),
          event: slice.title.trim() ? `<p>${slice.title.trim()}</p>` : "",
          annexures: [annex],
        };
      });

      // Drop a single blank starter row if the table only had one empty placeholder row
      const cleanedExisting =
        existing.length === 1 &&
        !String(existing[0]?.date ?? "").trim() &&
        !String(existing[0]?.event ?? "").replace(/<[^>]+>/g, "").trim() &&
        (!existing[0]?.annexures || existing[0].annexures.length === 0)
          ? []
          : existing;

      form.setValue(targetPath as any, [...cleanedExisting, ...newRows] as any, { shouldDirty: true });
      window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: targetPath } }));

      toast({
        title: `Split & attached ${produced.length} annexure${produced.length === 1 ? "" : "s"}`,
        description: `Added to ${targetPath === "listOfDates" ? "List of Dates" : "Facts"} with PDFs attached.`,
      });
      onOpenChange(false);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Bundle split failed",
        description: err?.message || String(err),
      });
    } finally {
      setSplitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-4 py-3 border-b shrink-0">
          <DialogTitle className="text-sm font-semibold flex items-center gap-2">
            <Scissors className="h-4 w-4 text-primary" />
            Split PDF Bundle into Annexures
          </DialogTitle>
          <DialogDescription className="text-xs">
            Slice a combined PDF bundle into separate annexure PDFs and attach them directly to your List of Dates.
          </DialogDescription>
        </DialogHeader>

        <input
          ref={webFileInputRef}
          type="file"
          accept=".pdf"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) await loadSourcePdf(f);
            e.target.value = "";
          }}
        />

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {!sourceFile ? (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={async (e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f && f.name.toLowerCase().endsWith(".pdf")) await loadSourcePdf(f);
              }}
              onClick={handleBrowse}
              className="cursor-pointer rounded-lg border-2 border-dashed border-muted-foreground/30 bg-muted/20 hover:border-primary/50 hover:bg-muted/40 p-8 text-center transition-colors"
            >
              <Upload className="h-7 w-7 text-muted-foreground mx-auto mb-2" />
              <p className="text-xs font-medium">
                Drop a combined PDF bundle here, or <span className="text-primary underline">browse</span>
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                Source PDF is never modified — sliced files are saved cleanly alongside your project.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-primary shrink-0" />
                  <span className="font-medium truncate">{sourceFile.name}</span>
                  <span className="rounded bg-background border px-1.5 py-0.5 text-[11px] text-muted-foreground shrink-0">
                    {totalPages} pages
                  </span>
                </div>
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs cursor-pointer shrink-0" onClick={handleBrowse}>
                  Change PDF
                </Button>
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-[64px_64px_100px_1fr_28px] gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <span>From pg</span>
                  <span>To pg</span>
                  <span>Date</span>
                  <span>Annexure Title</span>
                  <span />
                </div>
                {slices.map((s) => (
                  <div key={s.id} className="grid grid-cols-[64px_64px_100px_1fr_28px] gap-1.5 items-center">
                    <Input
                      type="number"
                      min={1}
                      max={totalPages}
                      value={s.startPage}
                      onChange={(e) => updateSlice(s.id, { startPage: Math.max(1, parseInt(e.target.value || "1", 10)) })}
                      className="h-7 text-xs px-2"
                    />
                    <Input
                      type="number"
                      min={1}
                      max={totalPages}
                      value={s.endPage}
                      onChange={(e) => updateSlice(s.id, { endPage: Math.min(totalPages, parseInt(e.target.value || "1", 10)) })}
                      className="h-7 text-xs px-2"
                    />
                    <Input
                      value={s.date}
                      onChange={(e) => updateSlice(s.id, { date: e.target.value })}
                      placeholder="dd.mm.yyyy"
                      className="h-7 text-xs px-2"
                    />
                    <Input
                      value={s.title}
                      onChange={(e) => updateSlice(s.id, { title: e.target.value })}
                      placeholder="e.g. Termination Order"
                      className="h-7 text-xs px-2"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive cursor-pointer"
                      onClick={() => removeSlice(s.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1 cursor-pointer" onClick={addNextSlice}>
                  <Plus className="h-3.5 w-3.5" /> Add Slice Range
                </Button>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="px-4 py-2.5 border-t shrink-0">
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs cursor-pointer" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-8 text-xs gap-1.5 cursor-pointer"
            disabled={!sourceFile || slices.length === 0 || splitting}
            onClick={handleSplitAndAttach}
          >
            {splitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scissors className="h-3.5 w-3.5" />}
            Split &amp; Attach {slices.length > 0 ? `(${slices.length})` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
