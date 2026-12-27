"use client";

import React, { useRef, useState, useEffect } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import {
  Paperclip,
  Trash2,
  Plus,
  Check,
  ChevronDown,
  Eye,
  X,
} from "lucide-react";
import { PdfPreviewModal, type PdfPreviewTarget } from "@/components/dialogs/pdf-preview-modal";
import type { DraftoProject, Annexure } from "@/lib/schema";
import { annexureSchema, collyDocumentSchema } from "@/lib/schema";
import { pickFile } from "@/lib/utils/pick-file";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { isScWpFamily, isWpLikeFamily, isExistingFiling } from "@/lib/court-family";
import { factsAnnexureSentenceParts } from "@/lib/wp/wp-facts";
import { annexureRowsOf } from "@/lib/wp/facts-mode";
import { useAnnexureNumbering } from "@/lib/annexure-numbering-context";
import { FIND_REVEAL_EVENT, getPendingReveal } from "@/lib/find-reveal";

// Auto-growing textarea for Title & Custom text (re-measures on pane resize too)
const AutoGrowField = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, onInput, ...props }, ref) => {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const syncHeight = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  useEffect(() => {
    const el = innerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (!innerRef.current) return;
      const w = innerRef.current.clientWidth;
      if (w !== lastWidth) {
        lastWidth = w;
        syncHeight(innerRef.current);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <Textarea
      {...props}
      ref={(el) => {
        innerRef.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) (ref as any).current = el;
        syncHeight(el);
      }}
      rows={1}
      onInput={(e) => {
        syncHeight(e.currentTarget);
        onInput?.(e);
      }}
      className={cn("min-h-0 resize-none overflow-hidden py-1 leading-snug", className)}
    />
  );
});
AutoGrowField.displayName = "AutoGrowField";

function CollyConstituentsInline({
  lodIndex,
  annexIndex,
  rowsName = "listOfDates",
}: {
  lodIndex: number;
  annexIndex: number;
  rowsName?: string;
}) {
  const form = useFormContext<DraftoProject>();
  const base = `${rowsName}.${lodIndex}.annexures.${annexIndex}.collyDocuments`;
  const list: any[] = form.watch(base as any) || [];

  const handleAppendConstituent = () => {
    const cur = form.getValues(base as any) || [];
    form.setValue(base as any, [...cur, collyDocumentSchema.parse({})], { shouldDirty: true });
  };

  const handleRemoveConstituent = (idx: number) => {
    const cur = form.getValues(base as any) || [];
    form.setValue(base as any, cur.filter((_: any, i: number) => i !== idx), { shouldDirty: true });
  };

  const pick = async (i: number) => {
    const file = await pickFile();
    if (file) {
      form.setValue(`${base}.${i}.file` as any, file, { shouldDirty: true });
      form.setValue(`${base}.${i}.filePath` as any, (file as any).path);
    }
  };

  return (
    <div className="mt-1 ml-3 pl-2 border-l border-primary/20 space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-[9px] uppercase font-semibold tracking-wider text-muted-foreground">
          Colly Constituents (bookmarked individually)
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-4 px-1 text-[9px] text-primary"
          onClick={handleAppendConstituent}
        >
          <Plus className="mr-0.5 h-2.5 w-2.5" /> Add
        </Button>
      </div>
      {list.map((cd, i) => {
        const has = cd?.file instanceof File || !!cd?.filePath;
        return (
          <div key={cd.id || i} className="flex items-center gap-1">
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => pick(i)}
                    className={cn(
                      "rounded p-0.5 transition-colors cursor-pointer",
                      has
                        ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20"
                        : "text-muted-foreground hover:bg-muted"
                    )}
                  >
                    <Paperclip className="h-2.5 w-2.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">
                  <p>{has ? (cd?.file?.name || cd?.filePath) : "Attach constituent PDF"}</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <Input
              {...form.register(`${base}.${i}.title` as any)}
              placeholder="Constituent title / description"
              className="h-5 text-[11px] flex-1 bg-background px-1.5"
            />
            <Input
              {...form.register(`${base}.${i}.date` as any)}
              placeholder="Date"
              className="h-5 w-20 text-[11px] bg-background px-1.5"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-5 w-5 text-destructive"
              onClick={() => handleRemoveConstituent(i)}
            >
              <Trash2 className="h-2.5 w-2.5" />
            </Button>
          </div>
        );
      })}
    </div>
  );
}

interface InlineAnnexureCardProps {
  lodIndex: number;
  annexIndex: number;
  annex: Annexure;
  pNumber?: number;
  annexPrefix: string;
  rowsName: string;
  isFirst: boolean;
  isLast: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}

function InlineAnnexureCard({
  lodIndex,
  annexIndex,
  annex,
  pNumber,
  annexPrefix,
  rowsName,
  isFirst,
  isLast,
  onMoveUp,
  onMoveDown,
  onRemove,
}: InlineAnnexureCardProps) {
  const form = useFormContext<DraftoProject>();
  const { series, formatShort } = useAnnexureNumbering();
  const courtType = useWatch({ control: form.control, name: "courtType" }) as string | undefined;
  const filingForum = useWatch({ control: form.control, name: "filing.forumPreset" as any }) as string | undefined;
  const isWpLike = isWpLikeFamily(courtType);
  const isOa = courtType === "OriginalApplicationCAT";
  const isScWp = isScWpFamily(courtType);
  const isFiling = isExistingFiling(courtType);

  const showIoCheckbox = isWpLike || isOa || isScWp;
  const showAdCheckbox = !isWpLike && !isOa && !isScWp && !isFiling;
  const showCollyCheckbox = isWpLike || (isFiling && (filingForum === "DHC" || filingForum === "Custom"));

  // Blank annexures start in editable state; filled ones collapse to compact 1-line summary
  const startedBlankRef = useRef<boolean>(!annex.title || !annex.title.trim());
  const [isEditing, setIsEditing] = useState<boolean>(() => startedBlankRef.current);
  const [showCollySection, setShowCollySection] = useState(
    () => Boolean(annex.isColly)
  );

  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typedFileInputRef = useRef<HTMLInputElement | null>(null);

  const basePath = `${rowsName}.${lodIndex}.annexures.${annexIndex}`;

  // Auto-focus description when a brand-new blank annexure card opens
  useEffect(() => {
    if (startedBlankRef.current && isEditing) {
      startedBlankRef.current = false;
      setTimeout(() => titleInputRef.current?.focus(), 0);
    }
  }, [isEditing]);

  // If Find & Replace targets a field inside this annexure, auto-open into edit mode
  useEffect(() => {
    const applyPending = () => {
      const p = getPendingReveal();
      if (p?.path && p.path.startsWith(basePath)) {
        setIsEditing(true);
      }
    };
    window.addEventListener(FIND_REVEAL_EVENT, applyPending);
    applyPending();
    return () => window.removeEventListener(FIND_REVEAL_EVENT, applyPending);
  }, [basePath]);

  const fileVal = form.watch(`${basePath}.file` as any);
  const filePathVal = form.watch(`${basePath}.filePath` as any);
  const typedFileVal = form.watch(`${basePath}.typedOrTranslatedFile` as any);
  const typedFilePathVal = form.watch(`${basePath}.typedOrTranslatedFilePath` as any);
  const copyTypeVal = (form.watch(`${basePath}.copyType` as any) as string) || "true copy";

  const hasTrue =
    copyTypeVal === "true copy" ||
    copyTypeVal === "true and typed copy" ||
    copyTypeVal === "true and translated copy";
  const hasTyped = copyTypeVal === "typed copy" || copyTypeVal === "true and typed copy";
  const hasTranslated =
    copyTypeVal === "translated copy" || copyTypeVal === "true and translated copy";
  const showTypedUpload = hasTrue && (hasTyped || hasTranslated);

  const setCopyType = (next: string) => {
    form.setValue(`${basePath}.copyType` as any, next, { shouldDirty: true, shouldTouch: true });
  };

  const togglePill = (pill: "true" | "typed" | "translated") => {
    const curMainFile = form.getValues(`${basePath}.file` as any);
    const curMainPath = form.getValues(`${basePath}.filePath` as any);
    const curTypedFile = form.getValues(`${basePath}.typedOrTranslatedFile` as any);
    const curTypedPath = form.getValues(`${basePath}.typedOrTranslatedFilePath` as any);

    if (pill === "true") {
      if (hasTrue) {
        if (hasTyped || hasTranslated) {
          // Switching from paired (True + Typed/Translated) -> single Typed/Translated:
          // promote the secondary Typed/Translated PDF into the primary slot and clear the secondary slot
          // so the surviving pill displays its own PDF and no orphaned second PDF lingers.
          setCopyType(hasTyped ? "typed copy" : "translated copy");
          form.setValue(`${basePath}.file` as any, curTypedFile ?? null, { shouldDirty: true });
          form.setValue(`${basePath}.filePath` as any, curTypedPath || "", { shouldDirty: true });
          form.setValue(`${basePath}.typedOrTranslatedFile` as any, null, { shouldDirty: true });
          form.setValue(`${basePath}.typedOrTranslatedFilePath` as any, "", { shouldDirty: true });
        }
        // Cannot turn off the sole active pill
      } else {
        if (hasTyped || hasTranslated) {
          // Switching from single Typed/Translated -> paired (True + Typed/Translated):
          // move the existing Typed/Translated PDF from main into the secondary slot so it stays
          // attached to Typed/Translated while the newly added True pill starts empty.
          setCopyType(hasTyped ? "true and typed copy" : "true and translated copy");
          if (curMainFile instanceof File || curMainPath) {
            form.setValue(`${basePath}.typedOrTranslatedFile` as any, curMainFile ?? null, { shouldDirty: true });
            form.setValue(`${basePath}.typedOrTranslatedFilePath` as any, curMainPath || "", { shouldDirty: true });
            form.setValue(`${basePath}.file` as any, null, { shouldDirty: true });
            form.setValue(`${basePath}.filePath` as any, "", { shouldDirty: true });
          }
        } else {
          setCopyType("true copy");
        }
      }
    } else if (pill === "typed") {
      if (hasTyped) {
        if (hasTrue) {
          // Paired (True + Typed) -> True only: clear secondary Typed slot cleanly
          setCopyType("true copy");
          form.setValue(`${basePath}.typedOrTranslatedFile` as any, null, { shouldDirty: true });
          form.setValue(`${basePath}.typedOrTranslatedFilePath` as any, "", { shouldDirty: true });
        }
      } else {
        setCopyType(hasTrue ? "true and typed copy" : "typed copy");
      }
    } else {
      if (hasTranslated) {
        if (hasTrue) {
          // Paired (True + Translated) -> True only: clear secondary Translated slot cleanly
          setCopyType("true copy");
          form.setValue(`${basePath}.typedOrTranslatedFile` as any, null, { shouldDirty: true });
          form.setValue(`${basePath}.typedOrTranslatedFilePath` as any, "", { shouldDirty: true });
        }
      } else {
        setCopyType(hasTrue ? "true and translated copy" : "translated copy");
      }
    }
  };

  const hasMainFile = fileVal instanceof File || !!filePathVal;
  const mainFileName = fileVal instanceof File ? fileVal.name : (filePathVal ? String(filePathVal).split(/[\\/]/).pop() : "");

  const hasTypedFile = typedFileVal instanceof File || !!typedFilePathVal;
  const typedFileName = typedFileVal instanceof File ? typedFileVal.name : (typedFilePathVal ? String(typedFilePathVal).split(/[\\/]/).pop() : "");

  const handlePickMain = async () => {
    if (window.electron?.openFileDialog) {
      const file = await pickFile();
      if (file) {
        form.setValue(`${basePath}.file` as any, file, { shouldDirty: true, shouldTouch: true });
        form.setValue(`${basePath}.filePath` as any, (file as any).path, { shouldDirty: true });
      }
    } else {
      fileInputRef.current?.click();
    }
  };

  const handlePickTyped = async () => {
    if (window.electron?.openFileDialog) {
      const file = await pickFile();
      if (file) {
        form.setValue(`${basePath}.typedOrTranslatedFile` as any, file, { shouldDirty: true, shouldTouch: true });
        form.setValue(`${basePath}.typedOrTranslatedFilePath` as any, (file as any).path, { shouldDirty: true });
      }
    } else {
      typedFileInputRef.current?.click();
    }
  };

  const [isDraggingPdf, setIsDraggingPdf] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PdfPreviewTarget | null>(null);

  const handleDropPdf = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingPdf(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.name.toLowerCase().endsWith(".pdf")) {
      form.setValue(`${basePath}.file` as any, file, { shouldDirty: true, shouldTouch: true });
      if ((file as any).path) {
        form.setValue(`${basePath}.filePath` as any, (file as any).path, { shouldDirty: true });
      }
    }
  };

  const handleDetachMain = (e: React.MouseEvent) => {
    e.stopPropagation();
    form.setValue(`${basePath}.file` as any, null, { shouldDirty: true });
    form.setValue(`${basePath}.filePath` as any, "", { shouldDirty: true });
  };

  const handleDetachTyped = (e: React.MouseEvent) => {
    e.stopPropagation();
    form.setValue(`${basePath}.typedOrTranslatedFile` as any, null, { shouldDirty: true });
    form.setValue(`${basePath}.typedOrTranslatedFilePath` as any, "", { shouldDirty: true });
  };

  const isAdChecked = !!form.watch(`${basePath}.isAdditionalDocument` as any);
  const isIoChecked = !!form.watch(`${basePath}.isImpugnedOrder` as any);
  const isCollyChecked = !!form.watch(`${basePath}.isColly` as any);
  const typedSlotLabel = hasTranslated ? "Translated" : "Typed";

  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape") return;
    if (e.defaultPrevented) return;
    e.stopPropagation();
    const cur = form.getValues(basePath as any) || {};
    const hasContent =
      Boolean((cur.title || "").trim()) ||
      Boolean(cur.file instanceof File || cur.filePath) ||
      Boolean(cur.typedOrTranslatedFile instanceof File || cur.typedOrTranslatedFilePath) ||
      Boolean((cur.customText || "").trim()) ||
      Boolean(Array.isArray(cur.collyDocuments) && cur.collyDocuments.length > 0);
    if (!hasContent) {
      onRemove();
    } else {
      setIsEditing(false);
    }
  };

  // Render the formatted sentence parts for the collapsed preview card
  const sentenceParts = pNumber !== undefined
    ? factsAnnexureSentenceParts(pNumber, annex, series)
    : { label: `Annexure ${annexPrefix}-?`, rest: ` is a ${annex.copyType || "true copy"} of ${annex.title || "[description]"}` };

  // ── 1. ULTRA-COMPACT COLLAPSED 1-LINE SUMMARY (click to edit) ───────────────
  if (!isEditing) {
    return (
      <>
      <TooltipProvider delayDuration={200}>
      <div
        onClick={() => setIsEditing(true)}
        onDragOver={(e) => { e.preventDefault(); setIsDraggingPdf(true); }}
        onDragLeave={() => setIsDraggingPdf(false)}
        onDrop={handleDropPdf}
        data-testid={`annex-summary-${annexIndex}`}
        className={cn(
          "group/annex-preview relative flex items-start justify-between gap-1 px-1.5 py-0.5 rounded border transition-colors text-[11px] leading-snug select-text cursor-pointer",
          isDraggingPdf
            ? "border-primary bg-primary/10 ring-1 ring-primary"
            : "bg-muted/30 hover:bg-muted/60 border-border/40 hover:border-border/70"
        )}
        title="Click to edit, or drop a PDF here to attach"
      >
        <div className="flex-1 min-w-0 text-[11px] leading-snug">
          <span className="font-semibold text-primary">
            {sentenceParts.label}
          </span>
          <span className="text-neutral-600 dark:text-neutral-400 font-normal">
            {sentenceParts.rest}
          </span>

          {/* Compact green paperclip + preview (no fixed filename pill!) */}
          <span className="inline-flex items-center gap-0.5 ml-1.5 align-middle">
            {hasMainFile ? (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center justify-center h-4 w-4 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                      <Paperclip className="h-2.5 w-2.5" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    <p>{mainFileName}</p>
                  </TooltipContent>
                </Tooltip>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreviewTarget({
                      title: `${sentenceParts.label} — ${annex.title || mainFileName}`,
                      file: fileVal instanceof File ? fileVal : null,
                      filePath: filePathVal || null,
                    });
                  }}
                  title={`Preview ${mainFileName}`}
                  className="inline-flex items-center justify-center h-4 w-4 rounded text-muted-foreground hover:text-primary hover:bg-muted cursor-pointer"
                >
                  <Eye className="h-2.5 w-2.5" />
                </button>
              </>
            ) : !annex.isColly ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex items-center justify-center h-4 w-4 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                    <Paperclip className="h-2.5 w-2.5 opacity-60" />
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top">
                  <p>No PDF attached — click to edit or drop a PDF here</p>
                </TooltipContent>
              </Tooltip>
            ) : null}

            {/* Secondary Typed/Translated compact icon when paired */}
            {showTypedUpload && (
              hasTypedFile ? (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex items-center justify-center h-4 px-1 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 text-[9px] font-semibold gap-0.5">
                        <Paperclip className="h-2.5 w-2.5" />
                        <span>{hasTranslated ? "Tr" : "Ty"}</span>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top">
                      <p>{typedSlotLabel} copy: {typedFileName}</p>
                    </TooltipContent>
                  </Tooltip>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPreviewTarget({
                        title: `${sentenceParts.label} (${typedSlotLabel} Copy) — ${annex.title || typedFileName}`,
                        file: typedFileVal instanceof File ? typedFileVal : null,
                        filePath: typedFilePathVal || null,
                      });
                    }}
                    title={`Preview ${typedSlotLabel.toLowerCase()} copy: ${typedFileName}`}
                    className="inline-flex items-center justify-center h-4 w-4 rounded text-muted-foreground hover:text-primary hover:bg-muted cursor-pointer"
                  >
                    <Eye className="h-2.5 w-2.5" />
                  </button>
                </>
              ) : (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center justify-center h-4 px-1 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/25 text-[9px] font-medium">
                      {hasTranslated ? "Tr?" : "Ty?"}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    <p>No {typedSlotLabel.toLowerCase()} copy PDF attached</p>
                  </TooltipContent>
                </Tooltip>
              )
            )}
          </span>

          {/* Micro AD / IO / Colly Badges */}
          {annex.isAdditionalDocument && (
            <span className="inline-flex items-center text-[9px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-500/10 px-1 py-0 rounded border border-amber-500/20 ml-1 align-middle">
              AD
            </span>
          )}
          {annex.isImpugnedOrder && (
            <span className="inline-flex items-center text-[9px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-500/10 px-1 py-0 rounded border border-blue-500/20 ml-1 align-middle">
              IO
            </span>
          )}
          {annex.isColly && (
            <span className="inline-flex items-center text-[9px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-500/10 px-1 py-0 rounded border border-indigo-500/20 ml-1 align-middle">
              Colly
            </span>
          )}
        </div>
      </div>
      </TooltipProvider>
      <PdfPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
      </>
    );
  }

  // ── 2. NATURAL-SENTENCE EXPANDED EDIT CARD ──────────────────────────────────
  // Order: [AD/IO] [A-1] is a [True 📎👁×] [Typed] [Translated] copy of [Description] dated [Date] [Optional text]
  const { ref: titleRegisterRef, ...titleRegisterRest } = form.register(`${basePath}.title` as any);

  const renderCopyPill = (
    pill: "true" | "typed" | "translated",
    label: string,
    active: boolean,
    slot: "main" | "typed"
  ) => {
    const isMainSlot = slot === "main";
    const attached = isMainSlot ? hasMainFile : hasTypedFile;
    const fname = isMainSlot ? mainFileName : typedFileName;
    const onPick = isMainSlot ? handlePickMain : handlePickTyped;
    const onDetach = isMainSlot ? handleDetachMain : handleDetachTyped;
    const onPreview = () =>
      setPreviewTarget({
        title: isMainSlot
          ? `${sentenceParts.label} — ${annex.title || fname}`
          : `${sentenceParts.label} (${label} Copy) — ${annex.title || fname}`,
        file: (isMainSlot ? fileVal : typedFileVal) instanceof File ? (isMainSlot ? fileVal : typedFileVal) : null,
        filePath: (isMainSlot ? filePathVal : typedFilePathVal) || null,
      });

    return (
      <div
        key={pill}
        data-testid={`copy-pill-${pill}`}
        className={cn(
          "inline-flex items-center h-6 rounded border text-[11px] transition-colors overflow-hidden shrink-0",
          active
            ? "border-primary/45 bg-primary/10 text-primary font-medium"
            : "border-border/70 bg-background text-muted-foreground hover:text-foreground hover:bg-muted/60"
        )}
      >
        <button
          type="button"
          aria-pressed={active}
          onClick={() => togglePill(pill)}
          className="px-1.5 h-full inline-flex items-center cursor-pointer"
          title={active ? `Remove "${label}"` : `Include "${label}"`}
        >
          {label}
        </button>

        {active && (
          <>
            <span className="w-px h-3 bg-primary/25" />
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onPick}
                  data-testid={`copy-pill-${pill}-clip`}
                  className={cn(
                    "px-1 h-full inline-flex items-center justify-center transition-colors cursor-pointer",
                    attached
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25"
                      : "text-muted-foreground hover:text-primary hover:bg-primary/10"
                  )}
                >
                  <Paperclip className="h-3 w-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">
                <p>{attached ? `${fname} (click to replace)` : `Attach ${label} Copy PDF`}</p>
              </TooltipContent>
            </Tooltip>

            {attached && (
              <>
                <button
                  type="button"
                  onClick={onPreview}
                  title={`Preview ${fname}`}
                  className="px-1 h-full inline-flex items-center justify-center text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
                >
                  <Eye className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={onDetach}
                  title={`Detach ${fname}`}
                  className="px-1 h-full inline-flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <>
    <TooltipProvider delayDuration={200}>
    <div
      onKeyDown={handleCardKeyDown}
      onDragOver={(e) => { e.preventDefault(); setIsDraggingPdf(true); }}
      onDragLeave={() => setIsDraggingPdf(false)}
      onDrop={handleDropPdf}
      data-testid={`annex-card-edit-${annexIndex}`}
      className={cn(
        "group/annex relative rounded-md border bg-card px-2 py-1.5 shadow-xs transition-all focus-within:border-primary/60",
        isDraggingPdf ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-primary/40"
      )}
    >
      <input
        type="file"
        accept=".pdf"
        ref={fileInputRef}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            form.setValue(`${basePath}.file` as any, file, { shouldDirty: true, shouldTouch: true });
            if ((file as any).path) {
              form.setValue(`${basePath}.filePath` as any, (file as any).path, { shouldDirty: true });
            }
          }
        }}
      />
      <input
        type="file"
        accept=".pdf"
        ref={typedFileInputRef}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            form.setValue(`${basePath}.typedOrTranslatedFile` as any, file, { shouldDirty: true, shouldTouch: true });
            if ((file as any).path) {
              form.setValue(`${basePath}.typedOrTranslatedFilePath` as any, (file as any).path, { shouldDirty: true });
            }
          }
        }}
      />

      {/* Natural Sentence Flow */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {showAdCheckbox && (
          <Tooltip>
            <TooltipTrigger asChild>
              <label className="inline-flex items-center gap-1 cursor-pointer text-[10px] font-medium text-muted-foreground hover:text-foreground shrink-0">
                <Checkbox
                  checked={isAdChecked}
                  onCheckedChange={(checked) =>
                    form.setValue(`${basePath}.isAdditionalDocument` as any, !!checked, { shouldDirty: true })
                  }
                  className="h-3.5 w-3.5"
                />
                <span>AD</span>
              </label>
            </TooltipTrigger>
            <TooltipContent side="top">
              <p>Additional Document — not before the court below (sorts to end)</p>
            </TooltipContent>
          </Tooltip>
        )}

        {showIoCheckbox && (
          <Tooltip>
            <TooltipTrigger asChild>
              <label className="inline-flex items-center gap-1 cursor-pointer text-[10px] font-medium text-muted-foreground hover:text-foreground shrink-0">
                <Checkbox
                  checked={isIoChecked}
                  onCheckedChange={(checked) =>
                    form.setValue(`${basePath}.isImpugnedOrder` as any, !!checked, { shouldDirty: true })
                  }
                  className="h-3.5 w-3.5"
                />
                <span>IO</span>
              </label>
            </TooltipTrigger>
            <TooltipContent side="top">
              <p>Impugned Order — sorts to front as {formatShort(1)}</p>
            </TooltipContent>
          </Tooltip>
        )}

        <span className="inline-flex items-center font-semibold text-primary px-1.5 py-0.5 rounded bg-primary/10 text-[10px] leading-none whitespace-nowrap shrink-0">
          {pNumber !== undefined ? formatShort(pNumber) : `${annexPrefix}-—`}
        </span>

        <span className="text-muted-foreground text-[11px] shrink-0">is a</span>

        {/* Multi-select Copy-Type Pills with embedded Clip + Preview + Detach */}
        <div className="inline-flex flex-wrap items-center gap-1 shrink-0">
          {renderCopyPill("true", "True", hasTrue, "main")}
          {renderCopyPill("typed", "Typed", hasTyped, hasTrue ? "typed" : "main")}
          {renderCopyPill("translated", "Translated", hasTranslated, hasTrue ? "typed" : "main")}
        </div>

        <span className="text-muted-foreground text-[11px] shrink-0">copy of</span>

        <div className="flex-1 min-w-[160px]">
          <AutoGrowField
            {...titleRegisterRest}
            ref={(el) => {
              titleRegisterRef(el);
              titleInputRef.current = el;
            }}
            placeholder="e.g. FIR No. 1/2026"
            className="text-[11px] min-h-[24px] py-0.5 px-1.5 bg-background border-input/80 font-normal"
          />
        </div>

        <span className="text-muted-foreground text-[11px] shrink-0">dated</span>

        <Input
          {...form.register(`${basePath}.date` as any)}
          placeholder="dd.mm.yyyy"
          className="h-6 w-[86px] shrink-0 text-[11px] px-1.5 bg-background border-input/80"
        />

        <div className="flex-1 min-w-[110px]">
          <AutoGrowField
            {...form.register(`${basePath}.customText` as any)}
            placeholder="Optional text"
            className="text-[11px] min-h-[24px] py-0.5 px-1.5 bg-background border-input/60 text-muted-foreground"
          />
        </div>
      </div>

      {/* Quiet Footer Micro-Bar: Colly (WP), Reorder, Done, Delete */}
      <div className="mt-1.5 pt-1 border-t border-border/40 flex items-center justify-between gap-1.5 text-[10px]">
        <div className="flex items-center gap-2">
          {(!isFirst || !isLast) && (
            <div className="inline-flex items-center gap-0.5">
              <button
                type="button"
                disabled={isFirst}
                onClick={onMoveUp}
                title="Move annexure up"
                className={cn(
                  "h-5 px-1 rounded border border-border/60 text-[9px] text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-25 cursor-pointer",
                  isFirst && "pointer-events-none"
                )}
              >
                ▲
              </button>
              <button
                type="button"
                disabled={isLast}
                onClick={onMoveDown}
                title="Move annexure down"
                className={cn(
                  "h-5 px-1 rounded border border-border/60 text-[9px] text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-25 cursor-pointer",
                  isLast && "pointer-events-none"
                )}
              >
                ▼
              </button>
            </div>
          )}
          {showCollyCheckbox && (
            <label className="inline-flex items-center gap-1 cursor-pointer text-[10px] text-muted-foreground hover:text-foreground">
              <Checkbox
                checked={isCollyChecked}
                onCheckedChange={(checked) => {
                  form.setValue(`${basePath}.isColly` as any, !!checked, { shouldDirty: true });
                  setShowCollySection(!!checked);
                }}
                className="h-3 w-3"
              />
              <span>Colly</span>
            </label>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setIsEditing(false)}
            className="inline-flex items-center gap-0.5 h-5 px-2 rounded border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-medium transition-colors cursor-pointer"
            title="Done editing (Esc)"
          >
            <Check className="h-2.5 w-2.5 stroke-[2.5]" />
            <span>Done</span>
          </button>

          <button
            type="button"
            onClick={onRemove}
            className="inline-flex items-center justify-center h-5 w-5 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
            title="Delete annexure"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Colly Sub-Documents */}
      {showCollyCheckbox && showCollySection && (
        <CollyConstituentsInline lodIndex={lodIndex} annexIndex={annexIndex} rowsName={rowsName} />
      )}
    </div>
    </TooltipProvider>
    <PdfPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </>
  );
}

// ── STANDALONE ADD ANNEXURE BUTTON UNDER DATE CELL ────────────────────────────
export interface AddAnnexureButtonProps {
  lodIndex: number;
  rowsName?: string;
  annexureNumberingMap: Map<string, number>;
  annexPrefix: string;
}

export function AddAnnexureButton({
  lodIndex,
  rowsName = "listOfDates",
  annexureNumberingMap,
  annexPrefix,
}: AddAnnexureButtonProps) {
  const form = useFormContext<DraftoProject>();
  const { formatShort } = useAnnexureNumbering();
  const rowAnnexures: any[] = form.watch(`${rowsName}.${lodIndex}.annexures` as any) || [];
  const hasAnnexures = rowAnnexures.length > 0;

  // Clone options from across all active annexure-bearing rows of the project
  const cloneOptions = (() => {
    const activeRows = annexureRowsOf(form.getValues());
    const fallbackRows = form.getValues(rowsName as "listOfDates") ?? [];
    const pool = activeRows.length > 0 ? activeRows : fallbackRows;
    return pool
      .flatMap((lod: any) => lod?.annexures ?? [])
      .filter((a: any) => a?.id && annexureNumberingMap.has(a.id))
      .map((a: any) => ({
        id: a.id,
        pNumber: annexureNumberingMap.get(a.id)!,
        title: a.title,
      }))
      .sort((a: any, b: any) => a.pNumber - b.pNumber);
  })();

  const handleClone = (sourceId: string) => {
    const activeRows = annexureRowsOf(form.getValues());
    const fallbackRows = form.getValues(rowsName as "listOfDates") ?? [];
    const pool = activeRows.length > 0 ? activeRows : fallbackRows;
    const source = pool.flatMap((lod: any) => lod?.annexures ?? []).find((a: any) => a?.id === sourceId);
    if (!source) return;
    const cur = form.getValues(`${rowsName}.${lodIndex}.annexures` as any) || [];
    const cloned = {
      id: `annex_${Math.random()}`,
      isAdditionalDocument: source.isAdditionalDocument,
      copyType: source.copyType,
      title: source.title,
      date: source.date,
      customText: source.customText,
      isImpugnedOrder: source.isImpugnedOrder,
      isColly: source.isColly,
      collyDocuments: source.collyDocuments || [],
    };
    form.setValue(`${rowsName}.${lodIndex}.annexures` as any, [...cur, cloned], {
      shouldDirty: true,
      shouldTouch: true,
    });
  };

  const handleAddBlank = () => {
    const cur = form.getValues(`${rowsName}.${lodIndex}.annexures` as any) || [];
    const parentDateRaw = form.getValues(`${rowsName}.${lodIndex}.date` as any);
    const parentDate = typeof parentDateRaw === "string" ? parentDateRaw.trim() : "";
    const blank = annexureSchema.parse(parentDate ? { date: parentDate } : {});
    form.setValue(`${rowsName}.${lodIndex}.annexures` as any, [...cur, blank], {
      shouldDirty: true,
      shouldTouch: true,
    });
  };

  return (
    <div className={cn(
      "flex items-center justify-center pt-0.5",
      !hasAnnexures ? "opacity-75 hover:opacity-100 transition-opacity" : "opacity-90 hover:opacity-100"
    )}>
      {cloneOptions.length === 0 ? (
        <button
          type="button"
          onClick={handleAddBlank}
          className="inline-flex items-center gap-0.5 text-[10px] text-foreground/75 dark:text-slate-300 border border-border/70 bg-background/80 hover:text-primary hover:border-primary/40 hover:bg-accent/50 transition-colors py-0.5 px-1.5 rounded font-medium whitespace-nowrap"
          title="Add Annexure"
        >
          <Plus className="h-2.5 w-2.5" />
          <span>Annex</span>
        </button>
      ) : (
        <div className="inline-flex items-center rounded border border-border/80 bg-background/90 hover:bg-background text-[10px] text-foreground/75 dark:text-slate-300 transition-colors overflow-hidden h-5">
          <button
            type="button"
            onClick={handleAddBlank}
            className="inline-flex items-center gap-0.5 px-1.5 h-full hover:text-primary hover:bg-accent/50 transition-colors whitespace-nowrap font-medium"
            title="Add a new blank annexure"
          >
            <Plus className="h-2.5 w-2.5" />
            <span>Annex</span>
          </button>

          <span className="w-px h-2.5 bg-border/70" />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="px-1 h-full hover:text-primary hover:bg-accent/50 transition-colors flex items-center"
                title="Clone an annexure from this project"
                aria-label="Clone an annexure from this project"
              >
                <ChevronDown className="h-2.5 w-2.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-56 overflow-y-auto max-w-xs">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase text-muted-foreground tracking-wider border-b">
                Clone from project
              </div>
              {cloneOptions.map((opt) => (
                <DropdownMenuItem
                  key={opt.id}
                  onClick={() => handleClone(opt.id)}
                  className="text-xs"
                >
                  <span className="font-semibold mr-1.5 text-primary">
                    {formatShort(opt.pNumber) || `${annexPrefix}-${opt.pNumber}`}
                  </span>
                  <span className="truncate">{opt.title || "(Untitled)"}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}

// ── INLINE ANNEXURES STRIP (Rendered below Particulars) ────────────────────────
export interface InlineAnnexuresStripProps {
  lodIndex: number;
  rowsName?: string;
  annexureNumberingMap: Map<string, number>;
  annexPrefix: string;
}

export function InlineAnnexuresStrip({
  lodIndex,
  rowsName = "listOfDates",
  annexureNumberingMap,
  annexPrefix,
}: InlineAnnexuresStripProps) {
  const form = useFormContext<DraftoProject>();
  const rowAnnexures: any[] = form.watch(`${rowsName}.${lodIndex}.annexures` as any) || [];

  if (!Array.isArray(rowAnnexures) || rowAnnexures.length === 0) return null;

  const handleMove = (from: number, to: number) => {
    const cur = [...(form.getValues(`${rowsName}.${lodIndex}.annexures` as any) || [])];
    if (from < 0 || to < 0 || from >= cur.length || to >= cur.length) return;
    const item = cur.splice(from, 1)[0];
    cur.splice(to, 0, item);
    form.setValue(`${rowsName}.${lodIndex}.annexures` as any, cur, { shouldDirty: true, shouldTouch: true });
  };

  const handleRemove = (idx: number) => {
    const cur = [...(form.getValues(`${rowsName}.${lodIndex}.annexures` as any) || [])];
    cur.splice(idx, 1);
    form.setValue(`${rowsName}.${lodIndex}.annexures` as any, cur, { shouldDirty: true, shouldTouch: true });
  };

  return (
    <div className="mt-1 space-y-1 pt-0.5 border-t border-border/30 select-text">
      {rowAnnexures.map((annex: any, annexIdx: number) => {
        const pNumber = annex.id ? annexureNumberingMap.get(annex.id) : undefined;
        return (
          <InlineAnnexureCard
            key={annex.id || annexIdx}
            lodIndex={lodIndex}
            annexIndex={annexIdx}
            annex={annex}
            pNumber={pNumber}
            annexPrefix={annexPrefix}
            rowsName={rowsName}
            isFirst={annexIdx === 0}
            isLast={annexIdx === rowAnnexures.length - 1}
            onMoveUp={() => handleMove(annexIdx, annexIdx - 1)}
            onMoveDown={() => handleMove(annexIdx, annexIdx + 1)}
            onRemove={() => handleRemove(annexIdx)}
          />
        );
      })}
    </div>
  );
}
