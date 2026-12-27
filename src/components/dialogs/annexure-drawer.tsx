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
  CheckCircle2,
  AlertTriangle,
  Search,
  FolderSearch,
  FileText,
} from "lucide-react";
import type { DraftoProject } from "@/lib/schema";
import { annexureModeOf } from "@/lib/wp/facts-mode";
import { useAnnexureNumbering } from "@/lib/annexure-numbering-context";
import { oaMaAnnexLabel } from "@/lib/oa/oa-actions";
import { pickFile, restoreFileFromPath } from "@/lib/utils/pick-file";
import { useToast } from "@/hooks/use-toast";
import { PdfPreviewModal, type PdfPreviewTarget } from "@/components/dialogs/pdf-preview-modal";
import { cn } from "@/lib/utils";

interface DrawerEntry {
  category: "main" | "application";
  groupLabel?: string;
  basePath: string;
  id: string;
  sortOrder: number;
  originalIndex: number;
  label: string;
  title: string;
  date: string;
  copyType: string;
  file?: File | null;
  filePath?: string | null;
  hasPdf: boolean;
  fileName: string;
  fileSize?: number;
  needsTypedPdf: boolean;
  typedSlotLabel: "Typed" | "Translated";
  typedFile?: File | null;
  typedFilePath?: string | null;
  hasTypedPdf: boolean;
  typedFileName: string;
  typedFileSize?: number;
  isComplete: boolean;
  isAdditionalDocument?: boolean;
  isImpugnedOrder?: boolean;
  isColly?: boolean;
}

function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extractFileInfo(file: unknown, filePath: unknown) {
  const fileObj = file instanceof File ? file : null;
  const fPath = (typeof filePath === "string" && filePath) ? filePath : ((fileObj as any)?.path || null);
  const hasPdf = !!(fileObj || fPath);
  const fileName = fileObj
    ? fileObj.name
    : fPath
      ? String(fPath).split(/[\\/]/).pop() || "PDF"
      : "";
  return { fileObj, fPath, hasPdf, fileName, fileSize: fileObj?.size };
}

function oaMaFriendlyName(ma: any, index: number): string {
  switch (ma?.kind) {
    case "delay": return "MA: Condonation of Delay";
    case "joinder": return "MA: Joining Together";
    case "exemptCopies": return "MA: Exemption from Copies";
    case "exemptTranslation": return "MA: Exemption from Translation";
    case "pt": return "Petition for Transfer";
    default: {
      const prov = (ma?.provision || "").trim();
      return prov ? `MA (${prov})` : `Custom MA #${index + 1}`;
    }
  }
}

/**
 * Master Annexure Manager: single-glance view of every annexure across the
 * active petition (strictly sorted by P/A number), typed/translated PDF slots,
 * and Application (IA / CM / MA) annexures, with Missing-PDF filter,
 * drag-and-drop attach, 1-click detach, in-app PDF Quick Preview, and folder
 * relinking.
 */
export function AnnexureDrawer({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();
  const { numberMap, prefix, formatLabel } = useAnnexureNumbering();
  const [filter, setFilter] = useState<"all" | "missing" | "attached">("all");
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [relinking, setRelinking] = useState(false);
  const [dragTarget, setDragTarget] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<PdfPreviewTarget | null>(null);
  const webPickerTargetRef = useRef<{ basePath: string; slot: "main" | "typed" } | null>(null);
  const webFileInputRef = useRef<HTMLInputElement>(null);

  const entries = useMemo<DrawerEntry[]>(() => {
    void revision;
    if (!open) return [];
    const proj = form.getValues();
    const ct = proj.courtType || "SLP";
    const mainSources: Array<{ rowsPath: string; rows: any[]; groupLabel?: string }> = [];
    if (ct === "ExistingMatterFiling") {
      const fl: any = (proj as any).filing || {};
      const ft = fl.filingType || "counterAffidavit";
      const isReplyOrRejoinder = ft === "counterAffidavit" || ft === "rejoinder";
      if (!isReplyOrRejoinder || fl.includeStandardBody !== false) {
        mainSources.push({ rowsPath: "filing.bodyRows", rows: fl.bodyRows || [], groupLabel: isReplyOrRejoinder ? "Standard / Preliminary" : undefined });
      }
      if (isReplyOrRejoinder && fl.includeParaWise) {
        mainSources.push({ rowsPath: "filing.paraWiseRows", rows: fl.paraWiseRows || [], groupLabel: ft === "rejoinder" ? "Para-wise Rejoinder" : "Para-wise Reply" });
      }
      if ((ft === "writtenSubmissions" || ft === "additionalAffidavit") && fl.includeListOfDates) {
        mainSources.push({ rowsPath: "listOfDates", rows: proj.listOfDates || [], groupLabel: "List of Dates" });
      }
    } else {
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
      mainSources.push({ rowsPath, rows });
    }

    // 1. Main Petition / Filing Annexures — strictly sorted by annexure number
    const mainOut: DrawerEntry[] = [];
    let origIdx = 0;
    for (const src of mainSources) {
      src.rows.forEach((row, rIdx) => {
        (row?.annexures || []).forEach((a: any, aIdx: number) => {
          if (!a) return;
          const num = a.id ? numberMap.get(a.id) : undefined;
          const label = num !== undefined ? formatLabel(num, !!a.isColly) : `Annexure ${prefix}-?`;
          const mainInfo = extractFileInfo(a.file, a.filePath);
          const copyType = a.copyType || "true copy";
          const needsTypedPdf =
            copyType === "true and typed copy" || copyType === "true and translated copy";
          const typedSlotLabel: "Typed" | "Translated" =
            copyType === "true and translated copy" ? "Translated" : "Typed";
          const typedInfo = extractFileInfo(a.typedOrTranslatedFile, a.typedOrTranslatedFilePath);
          const isColly = !!a.isColly;
          const mainReady = isColly
            ? mainInfo.hasPdf || (Array.isArray(a.collyDocuments) && a.collyDocuments.some((c: any) => c?.file instanceof File || !!c?.filePath))
            : mainInfo.hasPdf;
          const isComplete = mainReady && (!needsTypedPdf || typedInfo.hasPdf);

          mainOut.push({
            category: "main",
            groupLabel: src.groupLabel,
            basePath: `${src.rowsPath}.${rIdx}.annexures.${aIdx}`,
            id: a.id || `main-${src.rowsPath}-${rIdx}-${aIdx}`,
            sortOrder: num !== undefined ? num : Number.MAX_SAFE_INTEGER,
            originalIndex: origIdx++,
            label,
            title: (a.title || a.particulars || "").trim() || "(Untitled annexure)",
            date: (a.date || "").trim(),
            copyType,
            file: mainInfo.fileObj,
            filePath: mainInfo.fPath,
            hasPdf: mainInfo.hasPdf,
            fileName: mainInfo.fileName,
            fileSize: mainInfo.fileSize,
            needsTypedPdf,
            typedSlotLabel,
            typedFile: typedInfo.fileObj,
            typedFilePath: typedInfo.fPath,
            hasTypedPdf: typedInfo.hasPdf,
            typedFileName: typedInfo.fileName,
            typedFileSize: typedInfo.fileSize,
            isComplete,
            isAdditionalDocument: !!a.isAdditionalDocument,
            isImpugnedOrder: !!a.isImpugnedOrder,
            isColly,
          });
        });
      });
    }

    mainOut.sort((a, b) => (a.sortOrder - b.sortOrder) || (a.originalIndex - b.originalIndex));

    // 2. Application Annexures (IAs / CMs / MAs)
    const appOut: DrawerEntry[] = [];
    let appIdx = 0;

    const pushAppAnnex = (
      basePath: string,
      a: any,
      label: string,
      groupLabel: string,
    ) => {
      if (!a) return;
      const info = extractFileInfo(a.file, a.filePath);
      appOut.push({
        category: "application",
        groupLabel,
        basePath,
        id: a.id || `app-${appIdx}`,
        sortOrder: appIdx + 1,
        originalIndex: appIdx++,
        label,
        title: (a.title || "").trim() || "(Untitled annexure)",
        date: (a.date || "").trim(),
        copyType: "true copy",
        file: info.fileObj,
        filePath: info.fPath,
        hasPdf: info.hasPdf,
        fileName: info.fileName,
        fileSize: info.fileSize,
        needsTypedPdf: false,
        typedSlotLabel: "Typed",
        hasTypedPdf: false,
        typedFileName: "",
        isComplete: info.hasPdf,
      });
    };

    if (ct === "OriginalApplicationCAT") {
      const mas: any[] = (proj.oa as any)?.mas || [];
      mas.forEach((ma, mIdx) => {
        const groupName = oaMaFriendlyName(ma, mIdx);
        let ordinal = 1;
        (ma?.body || []).forEach((b: any, bIdx: number) => {
          (b?.annexures || []).forEach((a: any, aIdx: number) => {
            pushAppAnnex(
              `oa.mas.${mIdx}.body.${bIdx}.annexures.${aIdx}`,
              a,
              oaMaAnnexLabel(ordinal++),
              groupName,
            );
          });
        });
      });
    } else if (ct === "WritPetitionDHC" || ct === "CustomCourt") {
      const customCms: any[] = (proj.wp as any)?.customCms || [];
      let aCounter = 1;
      const appTag = ct === "CustomCourt" ? "Custom IA" : "Custom CM";
      customCms.forEach((cm, cIdx) => {
        const groupName = (cm?.title || "").trim() || `${appTag} #${cIdx + 1}`;
        (cm?.grounds || []).forEach((g: any, gIdx: number) => {
          (g?.annexures || []).forEach((a: any, aIdx: number) => {
            pushAppAnnex(
              `wp.customCms.${cIdx}.grounds.${gIdx}.annexures.${aIdx}`,
              a,
              `Annexure A-${aCounter++}`,
              groupName,
            );
          });
        });
      });
    } else if (ct !== "ExistingMatterFiling") {
      // SC SLP / SC Appeal / SC WP / SC PIL — matches src/lib/actions.ts numbering
      let aCounter = 1;
      const stdIas: any = proj.standardIas || {};
      const stdSources: Array<{ key: string; label: string }> = [
        { key: "condonationOfDelay", label: "IA: Condonation of Delay" },
        { key: "condonationOfDelayInRefiling", label: "IA: Condonation of Delay in Refiling" },
        { key: "suspensionOfSentence", label: "IA: Suspension of Sentence" },
        { key: "exemptionFromSurrendering", label: "IA: Exemption from Surrendering" },
      ];
      stdSources.forEach(({ key, label }) => {
        const iaObj = stdIas[key];
        if (!iaObj?.active) return;
        (iaObj.grounds || []).forEach((g: any, gIdx: number) => {
          (g?.annexures || []).forEach((a: any, aIdx: number) => {
            pushAppAnnex(
              `standardIas.${key}.grounds.${gIdx}.annexures.${aIdx}`,
              a,
              `Annexure A-${aCounter++}`,
              label,
            );
          });
        });
      });
      (proj.customIas || []).forEach((cia: any, cIdx: number) => {
        const groupName = (cia?.title || "").trim() || `Custom IA #${cIdx + 1}`;
        (cia?.grounds || []).forEach((g: any, gIdx: number) => {
          (g?.annexures || []).forEach((a: any, aIdx: number) => {
            pushAppAnnex(
              `customIas.${cIdx}.grounds.${gIdx}.annexures.${aIdx}`,
              a,
              `Annexure A-${aCounter++}`,
              groupName,
            );
          });
        });
      });
    }

    return [...mainOut, ...appOut];
  }, [open, form, numberMap, prefix, formatLabel, revision]);

  const missingCount = entries.filter((e) => !e.isComplete).length;
  const attachedCount = entries.length - missingCount;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (filter === "missing" && e.isComplete) return false;
      if (filter === "attached" && !e.isComplete) return false;
      if (!q) return true;
      return (
        e.label.toLowerCase().includes(q) ||
        e.title.toLowerCase().includes(q) ||
        e.date.toLowerCase().includes(q) ||
        e.fileName.toLowerCase().includes(q) ||
        e.typedFileName.toLowerCase().includes(q) ||
        (e.groupLabel || "").toLowerCase().includes(q)
      );
    });
  }, [entries, filter, query]);

  const filteredMain = filtered.filter((e) => e.category === "main");
  const filteredApp = filtered.filter((e) => e.category === "application");
  const hasAppEntries = entries.some((e) => e.category === "application");

  const attachFileToEntry = (basePath: string, file: File, slot: "main" | "typed" = "main") => {
    const fileField = slot === "typed" ? `${basePath}.typedOrTranslatedFile` : `${basePath}.file`;
    const pathField = slot === "typed" ? `${basePath}.typedOrTranslatedFilePath` : `${basePath}.filePath`;
    form.setValue(fileField as any, file, { shouldDirty: true, shouldTouch: true });
    if ((file as any).path) {
      form.setValue(pathField as any, (file as any).path, { shouldDirty: true });
    }
    setRevision((r) => r + 1);
  };

  const handleAttachClick = async (basePath: string, slot: "main" | "typed" = "main") => {
    if (window.electron?.openFileDialog) {
      const file = await pickFile();
      if (file) attachFileToEntry(basePath, file, slot);
    } else {
      webPickerTargetRef.current = { basePath, slot };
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
      for (const entry of entries) {
        if ((!entry.hasPdf || (entry.filePath && !entry.file)) && entry.fileName) {
          const matchPath = byName.get(entry.fileName.toLowerCase());
          if (matchPath) {
            const restored = await restoreFileFromPath(matchPath);
            if (restored) {
              form.setValue(`${entry.basePath}.file` as any, restored, { shouldDirty: true });
              form.setValue(`${entry.basePath}.filePath` as any, matchPath, { shouldDirty: true });
              relinked++;
            }
          }
        }
        if (entry.needsTypedPdf && (!entry.hasTypedPdf || (entry.typedFilePath && !entry.typedFile)) && entry.typedFileName) {
          const matchPath = byName.get(entry.typedFileName.toLowerCase());
          if (matchPath) {
            const restored = await restoreFileFromPath(matchPath);
            if (restored) {
              form.setValue(`${entry.basePath}.typedOrTranslatedFile` as any, restored, { shouldDirty: true });
              form.setValue(`${entry.basePath}.typedOrTranslatedFilePath` as any, matchPath, { shouldDirty: true });
              relinked++;
            }
          }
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

  const handleDetach = (basePath: string, slot: "main" | "typed" = "main") => {
    const fileField = slot === "typed" ? `${basePath}.typedOrTranslatedFile` : `${basePath}.file`;
    const pathField = slot === "typed" ? `${basePath}.typedOrTranslatedFilePath` : `${basePath}.filePath`;
    form.setValue(fileField as any, undefined, { shouldDirty: true });
    form.setValue(pathField as any, undefined, { shouldDirty: true });
    setRevision((r) => r + 1);
  };

  const renderEntryCard = (entry: DrawerEntry) => {
    const mainDragKey = `${entry.basePath}:main`;
    const typedDragKey = `${entry.basePath}:typed`;
    const isMainDragOver = dragTarget === mainDragKey;
    const isTypedDragOver = dragTarget === typedDragKey;

    return (
      <div
        key={entry.basePath}
        onDragOver={(e) => {
          e.preventDefault();
          setDragTarget(mainDragKey);
        }}
        onDragLeave={() => setDragTarget((d) => (d === mainDragKey ? null : d))}
        onDrop={(e) => {
          e.preventDefault();
          setDragTarget(null);
          const file = e.dataTransfer.files?.[0];
          if (file && file.name.toLowerCase().endsWith(".pdf")) {
            attachFileToEntry(entry.basePath, file, "main");
          }
        }}
        className={cn(
          "rounded-md border px-3 py-2 text-xs transition-colors space-y-1.5",
          isMainDragOver
            ? "border-primary bg-primary/10 ring-1 ring-primary"
            : "bg-card hover:bg-muted/30",
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-semibold text-primary shrink-0">{entry.label}</span>
              {entry.groupLabel && (
                <span className="rounded bg-primary/10 border border-primary/20 px-1.5 py-0 text-[10px] font-medium text-primary">
                  {entry.groupLabel}
                </span>
              )}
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
              {entry.isColly && (
                <span className="rounded bg-indigo-500/10 border border-indigo-500/20 px-1.5 py-0 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                  Colly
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
              ) : entry.isColly ? (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  Collective annexure — constituent PDFs managed inline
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
              onClick={() => handleAttachClick(entry.basePath, "main")}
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
                onClick={() => handleDetach(entry.basePath, "main")}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        {/* Secondary Typed / Translated PDF Slot */}
        {entry.needsTypedPdf && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragTarget(typedDragKey);
            }}
            onDragLeave={(e) => {
              e.stopPropagation();
              setDragTarget((d) => (d === typedDragKey ? null : d));
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragTarget(null);
              const file = e.dataTransfer.files?.[0];
              if (file && file.name.toLowerCase().endsWith(".pdf")) {
                attachFileToEntry(entry.basePath, file, "typed");
              }
            }}
            className={cn(
              "ml-3 flex items-center justify-between gap-2 rounded border border-dashed px-2.5 py-1.5 text-[11px] transition-colors",
              isTypedDragOver
                ? "border-blue-500 bg-blue-500/10 ring-1 ring-blue-500"
                : "border-border/70 bg-muted/25",
            )}
          >
            <div className="min-w-0 flex-1 flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded bg-blue-500/10 border border-blue-500/20 px-1.5 py-0 text-[10px] font-semibold text-blue-700 dark:text-blue-300 shrink-0">
                <FileText className="h-2.5 w-2.5" />
                {entry.typedSlotLabel} Copy
              </span>
              {entry.hasTypedPdf ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium min-w-0">
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                  <span className="truncate max-w-[260px]">{entry.typedFileName}</span>
                  {entry.typedFileSize ? (
                    <span className="text-muted-foreground font-normal">
                      · {formatSize(entry.typedFileSize)}
                    </span>
                  ) : null}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  Missing {entry.typedSlotLabel.toLowerCase()} copy PDF — drop here or click Attach
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {entry.hasTypedPdf && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[11px] gap-1 cursor-pointer"
                  onClick={() =>
                    setPreviewTarget({
                      title: `${entry.label} (${entry.typedSlotLabel} Copy) — ${entry.title}`,
                      file: entry.typedFile,
                      filePath: entry.typedFilePath,
                    })
                  }
                >
                  <Eye className="h-3 w-3" />
                  Preview
                </Button>
              )}
              <Button
                type="button"
                variant={entry.hasTypedPdf ? "ghost" : "outline"}
                size="sm"
                className="h-6 px-2 text-[11px] gap-1 cursor-pointer"
                onClick={() => handleAttachClick(entry.basePath, "typed")}
              >
                <Upload className="h-3 w-3" />
                {entry.hasTypedPdf ? "Replace" : `Attach ${entry.typedSlotLabel}`}
              </Button>
              {entry.hasTypedPdf && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 text-muted-foreground hover:text-destructive cursor-pointer"
                  title={`Detach ${entry.typedSlotLabel.toLowerCase()} PDF`}
                  onClick={() => handleDetach(entry.basePath, "typed")}
                >
                  <X className="h-3 w-3" />
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    );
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
                {attachedCount}/{entries.length} ready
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
                placeholder="Filter by P/A no, title, date, application…"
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
                attachFileToEntry(webPickerTargetRef.current.basePath, file, webPickerTargetRef.current.slot);
              }
              e.target.value = "";
            }}
          />

          {/* Annexure Rows */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {filtered.length === 0 ? (
              <div className="py-16 text-center text-xs text-muted-foreground">
                {entries.length === 0
                  ? "No annexures added yet. Add annexures in List of Dates / Facts to manage PDFs here."
                  : "No annexures match this filter."}
              </div>
            ) : (
              <>
                {filteredMain.length > 0 && (
                  <div className="space-y-1.5">
                    {hasAppEntries && (
                      <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Petition Annexures ({filteredMain.length})
                      </div>
                    )}
                    {filteredMain.map(renderEntryCard)}
                  </div>
                )}

                {filteredApp.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Application Annexures — IAs / CMs / MAs ({filteredApp.length})
                    </div>
                    {filteredApp.map(renderEntryCard)}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="px-4 py-2 border-t bg-muted/20 flex items-center justify-between text-[11px] text-muted-foreground shrink-0">
            <span>Sorted strictly by annexure number. Drag &amp; drop a PDF onto any row to attach it.</span>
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
