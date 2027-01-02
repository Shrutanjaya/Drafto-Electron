"use client";

import React, { useEffect, useState, useRef } from "react";
import { useFormContext } from "react-hook-form";
import { CheckCircle2, Upload } from "lucide-react";
import { pickFile } from "@/lib/utils/pick-file";
import { getSettings } from "@/components/dialogs/settings-dialog";
import type { DraftoProject } from "@/lib/schema";
import { wpAnnexureOrder } from "@/lib/wp/wp-annexures";
import { oaMaAnnexureOrder } from "@/lib/oa/oa-actions";
import { oaPreflight } from "@/lib/oa/oa-preflight";
import { generateOaPdf } from "@/lib/oa/oa-pdf";
import { useEntitlement, useExportPermission } from "@/providers/entitlement-provider";
import { hasUsableFile, fileNameOf, refreshFileAvailability } from "@/lib/file-availability";
import { annexureDetails, cleanAnnexureTitle } from "@/lib/annexure-details";
import { vakalatnamaIndexTitle } from "@/lib/vakalatnama";
import { useToast } from "@/hooks/use-toast";
import { saveAs } from "file-saver";
import { incrementGenerationCount } from "@/lib/firebase/usage-service";
import { VakalatnamaExtrasControl } from "./vakalatnama-extras-control";
import {
  PaperbookGeneratorView,
  type PaperbookItem,
  type PaperbookNote,
} from "./paperbook-generator-view";
import { SectionTunePopover } from "@/components/custom/section-tune-popover";
import { formatFriendlyPdfError, type FriendlyPdfError } from "@/lib/pdf-error-message";

/**
 * Pre-flight + upload slots for the CAT Original Application paper-book.
 * Uses the standardized PaperbookGeneratorView layout with Initial, Annexures, and Tail sections.
 */
export function OaPdfGenerationDialog({
  children,
}: {
  children: React.ReactNode;
}) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [ocr, setOcr] = useState(false);
  const [compress, setCompress] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("");
  const [isProcessingOcr, setIsProcessingOcr] = useState(false);
  const [pdfError, setPdfError] = useState<FriendlyPdfError | null>(null);
  const cancelledRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const { openManageSubscription } = useEntitlement();
  const permission = useExportPermission("OriginalApplicationCAT");
  const canExport = permission.allowed;

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      abortControllerRef.current?.abort();
      if (typeof window !== "undefined") {
        window.electron?.cancelOcr?.();
      }
    };
  }, []);

  // Stream live OCR & E-Filing optimization progress from Electron main process
  useEffect(() => {
    if (!isProcessingOcr || !window.electron?.onOcrProgress) return;
    const off = window.electron.onOcrProgress((p) => {
      if (p.phase === "compress") {
        setProgressLabel(`Optimizing for E-Filing: page ${p.done} of ${p.total}…`);
      } else if (p.scanned === 0) {
        setProgressLabel(`All ${p.total} pages already have selectable text — keeping sharp…`);
      } else {
        setProgressLabel(
          `Smart OCR: ${p.done} / ${p.scanned} scanned page${p.scanned === 1 ? "" : "s"} (${p.skippedVector} vector kept sharp)`
        );
      }
    });
    return () => { if (typeof off === "function") off(); };
  }, [isProcessingOcr]);

  useEffect(() => {
    if (!isGenerating && !isProcessingOcr) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isGenerating, isProcessingOcr]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    if (isGenerating) {
      setProgress(0);
      const startTime = Date.now();
      interval = setInterval(() => {
        const seconds = (Date.now() - startTime) / 1000;
        setProgress(Math.min(90, Math.floor(seconds * 1.5)));
      }, 100);
    } else {
      setProgress(0);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isGenerating]);

  const [, setAvailabilityTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const values: any = form.getValues();
    const paths: (string | undefined)[] = [];
    const collect = (entry: any) => {
      if (entry?.filePath) paths.push(entry.filePath);
      if (entry?.typedOrTranslatedFilePath) paths.push(entry.typedOrTranslatedFilePath);
    };
    for (const row of [...(values.listOfDates || []), ...(values.oa?.factsRows || [])]) {
      for (const a of row.annexures || []) {
        collect(a);
        (a.collyDocuments || []).forEach(collect);
      }
    }
    Object.values(values.oa?.uploads || {}).forEach(collect);
    (values.oa?.mas || []).forEach((ma: any) => {
      collect(ma.signedAffidavit);
      (ma.body || []).forEach((r: any) => (r.annexures || []).forEach(collect));
    });
    refreshFileAvailability(paths).then((changed) => {
      if (changed) setAvailabilityTick((t) => t + 1);
    });
  }, [open, form]);

  useEffect(() => {
    const openFromAssistant = () => setOpen(true);
    window.addEventListener("drafto-open-paperbook", openFromAssistant);
    return () => window.removeEventListener("drafto-open-paperbook", openFromAssistant);
  }, []);

  if (!open) {
    return (
      <PaperbookGeneratorView
        open={false}
        onOpenChange={setOpen}
        title="Paperbook Generator"
        sections={{ initial: [], annexures: [], tail: [] }}
        onGo={() => {}}
      >
        {children}
      </PaperbookGeneratorView>
    );
  }

  const project = form.watch();

  const handlePick = async (path: string, isTyped = false) => {
    const f = await pickFile();
    if (f) {
      if (isTyped) {
        form.setValue(`${path}.typedOrTranslatedFile` as any, f, { shouldDirty: true });
        form.setValue(`${path}.typedOrTranslatedFilePath` as any, (f as any).path, { shouldDirty: true });
      } else {
        form.setValue(`${path}.file` as any, f, { shouldDirty: true });
        form.setValue(`${path}.filePath` as any, (f as any).path, { shouldDirty: true });
      }
    }
  };

  const handleClear = (path: string, isTyped = false) => {
    if (isTyped) {
      form.setValue(`${path}.typedOrTranslatedFile` as any, undefined, { shouldDirty: true });
      form.setValue(`${path}.typedOrTranslatedFilePath` as any, undefined, { shouldDirty: true });
    } else {
      form.setValue(`${path}.file` as any, undefined, { shouldDirty: true });
      form.setValue(`${path}.filePath` as any, undefined, { shouldDirty: true });
    }
  };

  // Build the 3 sections matching buildOaIndex order exactly:
  // 1. Initial: Memo of Parties -> Synopsis and LoD -> PTs -> MAs -> OA (with Last Page)
  // 2. Annexures: Annexure A-1, A-2...
  // 3. Tail: Vakalatnama(s) -> Court Fee -> Proof of Service

  // Preflight issues for CAT OA
  const issues = open ? oaPreflight(form.getValues()) : [];
  const issuesFor = (target: string) => issues.filter((i) => i.target === target);
  const getItemNotes = (
    desc?: string,
    target?: string | string[]
  ): (string | PaperbookNote)[] => {
    const notes: (string | PaperbookNote)[] = [];
    if (desc) notes.push({ text: desc, type: "info" });
    if (target) {
      const targets = Array.isArray(target) ? target : [target];
      targets.forEach((t) => {
        issuesFor(t).forEach((iss) => {
          notes.push({
            text: iss.message,
            type: iss.severity === "error" ? "error" : "warning",
          });
        });
      });
    }
    return notes;
  };

  let sNoCounter = 1;

  // --- INITIAL ---
  const initialItems: PaperbookItem[] = [];

  // 1. Memo of Parties
  initialItems.push({
    id: "memo",
    sNo: sNoCounter++,
    particulars: "Memo of Parties",
    notes: getItemNotes("Auto-generated from case details.", "memo"),
    status: "auto_ready",
  });

  // 2. Synopsis and List of Dates
  initialItems.push({
    id: "synopsis",
    sNo: sNoCounter++,
    particulars: "Synopsis and List of Dates",
    notes: getItemNotes("Auto-generated from Synopsis and LoD.", "synopsis"),
    status: "auto_frozen",
    lockedTooltip: "Synopsis and List of Dates contains auto-calculated references; cannot be replaced",
  });

  // 3. PTs and MAs
  const masList = (project.oa?.mas || []) as any[];
  const maKindLabel = (m: any) =>
    m.kind === "pt"
      ? "Petition for Transfer, with Affidavit"
      : m.kind === "delay"
      ? "Miscellaneous Application (Condonation of Delay), with Affidavit"
      : m.kind === "joinder"
      ? "Miscellaneous Application (Joinder of Applicants), with Affidavit"
      : m.kind === "exemptCopies"
      ? "Miscellaneous Application (Exemption — Copies), with Affidavit"
      : m.kind === "exemptTranslation"
      ? "Miscellaneous Application (Exemption — Translations), with Affidavit"
      : "Miscellaneous Application, with Affidavit";

  masList.forEach((m, idx) => {
    const path = `oa.mas.${idx}.signedAffidavit`;
    const affVal = m.signedAffidavit;
    const hasAff = hasUsableFile(affVal);
    const fileName = affVal?.file?.name || fileNameOf(affVal?.filePath);

    initialItems.push({
      id: `ma:${m.id}`,
      sNo: sNoCounter++,
      particulars: maKindLabel(m),
      notes: [{ text: "Application auto-generated. Signed affidavit optional.", type: "info" }],
      status: hasAff ? "user_uploaded" : "optional_missing",
      uploadLabel: "Upload Affidavit",
      fileName,
      onUpload: () => handlePick(path),
      onRemove: hasAff ? () => handleClear(path) : undefined,
    });

    // Application-specific annexures (Annexure-A, Annexure-B, … — fresh per application).
    for (const e of oaMaAnnexureOrder(m)) {
      const aPath = `oa.mas.${idx}.body.${e.rowIdx}.annexures.${e.annexIdx}`;
      const hasAnnexFile = hasUsableFile(e.annex);
      const aFileName = e.annex?.file?.name || fileNameOf(e.annex?.filePath);
      const dated = e.annex.date?.trim() ? ` dated ${e.annex.date.trim()}` : "";
      const maAnnexId = `ma_${m.id}_annex_${e.annex.id}`;
      initialItems.push({
        id: maAnnexId,
        sNo: sNoCounter++,
        particulars: `${e.label}: A true copy of ${cleanAnnexureTitle(e.annex.title, e.annex.date, { stripCopyPrefix: true }) || "[description]"}${dated}`,
        notes: getItemNotes(undefined, maAnnexId),
        status: hasAnnexFile ? "user_uploaded" : "mandatory_missing",
        fileName: aFileName,
        onUpload: () => handlePick(aPath),
        onRemove: hasAnnexFile ? () => handleClear(aPath) : undefined,
      });
    }
  });

  // 4. Original Application + Signed Last Page(s)
  const lastPageVal = project.oa?.uploads?.signedLastPage;
  const hasLastPage = hasUsableFile(lastPageVal);
  const lastPageFileName = lastPageVal?.file?.name || fileNameOf(lastPageVal?.filePath);

  initialItems.push({
    id: "oa",
    sNo: sNoCounter++,
    particulars: "Original Application under Section 19 of the Administrative Tribunals Act, 1985",
    notes: getItemNotes("Body auto-generated from case details.", "oa"),
    status: "auto_frozen",
    lockedTooltip: "Original Application body is auto-generated; upload signed Last Page(s) below.",
  });

  initialItems.push({
    id: "oa_last_page",
    sNo: "—",
    particulars: "Last Page(s) of Original Application (Signed)",
    notes: [{ text: "Optional. Upload signed last page(s) to replace the auto-generated verification page.", type: "info" }],
    status: hasLastPage ? "user_uploaded" : "optional_missing",
    fileName: lastPageFileName,
    onUpload: () => handlePick("oa.uploads.signedLastPage"),
    onRemove: hasLastPage ? () => handleClear("oa.uploads.signedLastPage") : undefined,
  });

  // --- ANNEXURES ---
  const annexureItems: PaperbookItem[] = [];
  const orderedAnnexures = wpAnnexureOrder(project as DraftoProject);

  // Search active annexureMode table first, falling back to the alternate table
  // so every listed annexure always resolves to a valid writable form path.
  const isFactsAnnexMode = (project as any).oa?.annexureMode === "facts";
  const primaryRows: any[] = isFactsAnnexMode ? ((project as any).oa?.factsRows || []) : (project.listOfDates || []);
  const primaryBase = isFactsAnnexMode ? "oa.factsRows" : "listOfDates";
  const secondaryRows: any[] = isFactsAnnexMode ? (project.listOfDates || []) : ((project as any).oa?.factsRows || []);
  const secondaryBase = isFactsAnnexMode ? "listOfDates" : "oa.factsRows";
  const findAnnexurePath = (annexId: string) => {
    for (let i = 0; i < primaryRows.length; i++) {
      const j = (primaryRows[i].annexures || []).findIndex((a: any) => a.id === annexId);
      if (j >= 0) return `${primaryBase}.${i}.annexures.${j}`;
    }
    for (let i = 0; i < secondaryRows.length; i++) {
      const j = (secondaryRows[i].annexures || []).findIndex((a: any) => a.id === annexId);
      if (j >= 0) return `${secondaryBase}.${i}.annexures.${j}`;
    }
    return null;
  };

  orderedAnnexures.forEach((e) => {
    const path = findAnnexurePath(e.annex.id);
    const isColly = !!e.annex.isColly;
    const label = `Annexure A-${e.pNumber}${isColly ? " (Colly)" : ""}`;
    const title = `${label}: ${annexureDetails(e.annex)}`;
    const annexKey = `annex_${e.annex.id}`;
    const annexNotes = getItemNotes(undefined, annexKey);

    if (isColly) {
      const constituents = e.annex.collyDocuments || [];
      const hasAnyFile = constituents.some((c: any) => hasUsableFile(c));
      annexureItems.push({
        id: annexKey,
        sNo: sNoCounter++,
        particulars: title,
        notes:
          annexNotes.length > 0
            ? annexNotes
            : constituents.length === 0
              ? [{ text: "No constituent documents added yet on List of Dates.", type: "warning" }]
              : undefined,
        extra:
          constituents.length > 0 ? (
            <div className="mt-1 space-y-1 pl-2 border-l">
              {constituents.map((c: any, k: number) => {
                const cPath = `${path}.collyDocuments.${k}`;
                const cHas = hasUsableFile(c);
                return (
                  <div key={k} className="flex items-center justify-between text-[11px]">
                    <span className="truncate max-w-[200px]">{c.title || `Document ${k + 1}`}</span>
                    <button
                      type="button"
                      onClick={() => handlePick(cPath)}
                      className={`text-[10px] px-2 py-0.5 rounded border ${
                        cHas
                          ? "bg-green-500/10 text-green-700 border-green-500/40"
                          : "bg-red-500/10 text-red-600 border-red-500/40"
                      }`}
                    >
                      {cHas ? "Ready" : "Upload"}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : undefined,
        status: hasAnyFile ? "user_uploaded" : "mandatory_missing",
        fileName: hasAnyFile ? `${constituents.length} documents attached` : undefined,
      });
    } else {
      const val = e.annex;
      const has = hasUsableFile(val);
      const fileName = val?.file?.name || fileNameOf(val?.filePath);
      const needsSecondCopy =
        val.copyType === "true and typed copy" || val.copyType === "true and translated copy";

      if (needsSecondCopy) {
        const copyLabel = val.copyType === "true and typed copy" ? "Typed" : "Translated";
        const typedVal = { file: val?.typedOrTranslatedFile, filePath: val?.typedOrTranslatedFilePath };
        const hasTyped = hasUsableFile(typedVal as any);
        const typedFileName = val?.typedOrTranslatedFile?.name || fileNameOf(val?.typedOrTranslatedFilePath);
        const translatedFirst = !!getSettings().slpTranslatedCopyFirst;

        const copyPill = (
          pillLabel: string,
          uploaded: boolean,
          fName: string | undefined,
          optionalWhenMissing: boolean,
          onClick?: () => void,
        ) => (
          <button
            key={pillLabel}
            type="button"
            onClick={onClick}
            title={
              uploaded
                ? `${pillLabel} copy: ${fName || "Attached"}. Click to replace.`
                : `Upload ${pillLabel} copy PDF`
            }
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors border leading-tight select-none cursor-pointer ${
              uploaded
                ? "border-green-500/40 bg-green-500/10 text-green-700 dark:text-green-400 hover:bg-green-500/20"
                : optionalWhenMissing
                  ? "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400 hover:bg-amber-500/20"
                  : "border-destructive/50 bg-destructive/10 text-destructive hover:bg-destructive/20"
            }`}
          >
            {uploaded ? <CheckCircle2 className="h-2.5 w-2.5 shrink-0" /> : <Upload className="h-2.5 w-2.5 shrink-0" />}
            <span>{pillLabel}</span>
          </button>
        );

        const truePill = copyPill("True", has, fileName, false, path ? () => handlePick(path, false) : undefined);
        const secondPill = copyPill(copyLabel, hasTyped, typedFileName, true, path ? () => handlePick(path, true) : undefined);

        annexureItems.push({
          id: annexKey,
          sNo: sNoCounter++,
          particulars: title,
          notes: annexNotes.length > 0 ? annexNotes : undefined,
          status: !has ? "mandatory_missing" : !hasTyped ? "optional_missing" : "user_uploaded",
          fileName: [fileName, typedFileName].filter(Boolean).join(" | ") || undefined,
          customActions: (
            <div className="inline-flex items-center gap-1">
              {translatedFirst ? [secondPill, truePill] : [truePill, secondPill]}
            </div>
          ),
        });
      } else {
        annexureItems.push({
          id: annexKey,
          sNo: sNoCounter++,
          particulars: title,
          notes: annexNotes.length > 0 ? annexNotes : undefined,
          status: has ? "user_uploaded" : "mandatory_missing",
          fileName,
          onUpload: path ? () => handlePick(path) : undefined,
        });
      }
    }
  });

  // --- TAIL ---
  const tailItems: PaperbookItem[] = [];

  // Vakalatnama
  const vakVal = project.oa?.uploads?.signedVakalatnama;
  const hasVak = hasUsableFile(vakVal);
  const vakFileName = vakVal?.file?.name || fileNameOf(vakVal?.filePath);
  const vakTitle = vakalatnamaIndexTitle(
    "Vakalatnama(s)",
    project.vakalatnamaWithBoardResolution,
    project.vakalatnamaWithAuthorityLetter || (project.petitioners?.length ?? 0) > 1
  );

  tailItems.push({
    id: "vakalatnama",
    sNo: sNoCounter++,
    particulars: vakTitle,
    notes: getItemNotes("Auto-generated clean copy is ready. Signed copy optional.", "vakalatnama"),
    extra: <VakalatnamaExtrasControl pickFile={pickFile} />,
    status: hasVak ? "user_uploaded" : "auto_ready",
    fileName: vakFileName,
    onUpload: () => handlePick("oa.uploads.signedVakalatnama"),
    onRemove: hasVak ? () => handleClear("oa.uploads.signedVakalatnama") : undefined,
  });

  // Court Fee
  const courtFeeVal = project.oa?.uploads?.courtFee;
  const hasCourtFee = hasUsableFile(courtFeeVal);
  const courtFeeFileName = courtFeeVal?.file?.name || fileNameOf(courtFeeVal?.filePath);

  tailItems.push({
    id: "courtFee",
    sNo: sNoCounter++,
    particulars: "Court Fee (e-Court Fee receipt)",
    notes: getItemNotes("e-Court Fee receipt required under CAT Rules.", "courtFee"),
    status: hasCourtFee ? "user_uploaded" : "mandatory_missing",
    fileName: courtFeeFileName,
    onUpload: () => handlePick("oa.uploads.courtFee"),
    onRemove: hasCourtFee ? () => handleClear("oa.uploads.courtFee") : undefined,
  });

  // Proof of Service
  const serviceVal = project.oa?.uploads?.proofOfService;
  const hasService = hasUsableFile(serviceVal);
  const serviceFileName = serviceVal?.file?.name || fileNameOf(serviceVal?.filePath);

  tailItems.push({
    id: "proofOfService",
    sNo: sNoCounter++,
    particulars: "Proof of Service (Advance-service acknowledgement)",
    notes: getItemNotes("Advance-service acknowledgement required.", "proofOfService"),
    status: hasService ? "user_uploaded" : "mandatory_missing",
    fileName: serviceFileName,
    onUpload: () => handlePick("oa.uploads.proofOfService"),
    onRemove: hasService ? () => handleClear("oa.uploads.proofOfService") : undefined,
  });

  const missingMandatoryLabels: string[] = [];
  [...initialItems, ...annexureItems, ...tailItems].forEach((it) => {
    if (it.status === "mandatory_missing") {
      missingMandatoryLabels.push(
        typeof it.particulars === "string" ? it.particulars : `S. No. ${it.sNo}`
      );
    }
  });

  const handleGo = async () => {
    setPdfError(null);
    setIsGenerating(true);
    setProgressLabel("Starting…");
    cancelledRef.current = false;
    abortControllerRef.current = new AbortController();
    const { signal } = abortControllerRef.current;

    try {
      const result = await generateOaPdf(
        form.getValues(),
        (label) => setProgressLabel(label),
        signal
      );

      if (cancelledRef.current || signal.aborted) return;

      if (!result.success || !result.pdfBase64) {
        setPdfError(formatFriendlyPdfError(result.error || "Could not assemble the PDF."));
        return;
      }

      let finalPdf = result.pdfBase64;
      if (ocr && window.electron?.processOcr) {
        setIsGenerating(false);
        setIsProcessingOcr(true);
        setProgressLabel("Starting Smart Selective OCR…");
        try {
          const ocrRes = await window.electron.processOcr(finalPdf, { compress });
          if (cancelledRef.current) return;
          if (ocrRes.success && ocrRes.pdf) {
            finalPdf = ocrRes.pdf;
          } else if (ocrRes.error !== "cancelled") {
            throw new Error(ocrRes.error || "OCR failed");
          }
        } catch (e: any) {
          if (cancelledRef.current) return;
          toast({
            variant: "destructive",
            title: "OCR Failed",
            description: `${e?.message || e} — saving original PDF.`,
          });
        } finally {
          setIsProcessingOcr(false);
        }
      } else if (compress && window.electron?.compressPdf) {
        setIsGenerating(false);
        setIsProcessingOcr(true);
        setProgressLabel("Optimizing PDF for E-Filing…");
        try {
          const compRes = await window.electron.compressPdf(finalPdf);
          if (cancelledRef.current) return;
          if (compRes.success && compRes.pdf) {
            finalPdf = compRes.pdf;
          } else if (compRes.error !== "cancelled") {
            throw new Error(compRes.error || "Compression failed");
          }
        } catch (e: any) {
          if (cancelledRef.current) return;
          toast({
            variant: "destructive",
            title: "Compression Failed",
            description: `${e?.message || e} — saving uncompressed PDF.`,
          });
        } finally {
          setIsProcessingOcr(false);
        }
      }

      if (cancelledRef.current) return;

      const settings = getSettings();
      if (typeof window !== "undefined" && window.electron?.savePdf) {
        const savedPath = await window.electron.savePdf({
          fileName: result.fileName,
          content: finalPdf,
          defaultPath: (settings as any).defaultPdfPath || undefined,
        });
        if (!savedPath) {
          // User cancelled native Save dialog — do not fall back to browser download or count usage.
          return;
        }
        toast({ title: "PDF Saved", description: savedPath });
        window.electron.revealFilePath?.(savedPath);
      } else {
        const bytes = Uint8Array.from(atob(finalPdf), (c) => c.charCodeAt(0));
        saveAs(new Blob([bytes], { type: "application/pdf" }), result.fileName);
      }

      incrementGenerationCount("paperbook");
      window.dispatchEvent(
        new CustomEvent("drafto-offer-briefing", {
          detail: {
            pageByAnnexId: result.annexureFirstPages || {},
            shortBookmarksPdf: result.shortPdfBase64,
            shortBookmarksFileName: result.shortBookmarksFileName,
          },
        })
      );
      setOpen(false);
    } catch (err: any) {
      if (cancelledRef.current || err?.name === "AbortError") return;
      setPdfError(formatFriendlyPdfError(err));
    } finally {
      setIsGenerating(false);
      setIsProcessingOcr(false);
    }
  };

  const handleBack = () => {
    cancelledRef.current = true;
    abortControllerRef.current?.abort();
    window.electron?.cancelOcr?.();
    setIsGenerating(false);
    setIsProcessingOcr(false);
    setOpen(false);
  };

  return (
    <PaperbookGeneratorView
      open={open}
      onOpenChange={setOpen}
      title="Paperbook Generator"
      description="Assemble the Original Application paperbook. Upload filing documents and any signed/executed copies."
      sections={{
        initial: initialItems,
        annexures: annexureItems,
        tail: tailItems,
      }}
      stampsControl={
        <SectionTunePopover
          preset="paperbook"
          court="oa"
          buttonLabel="Stamps"
          title="Adjust page number, annexure label, and True Copy stamps"
          align="start"
        />
      }
      ocr={{
        checked: ocr,
        onChange: setOcr,
        disabled: isGenerating || isProcessingOcr || (typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)),
      }}
      compress={{
        checked: compress,
        onChange: setCompress,
        disabled: isGenerating || isProcessingOcr || (typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)),
      }}
      isGenerating={isGenerating}
      progressPercent={progress}
      progressLabel={progressLabel}
      isProcessingOcr={isProcessingOcr}
      canExport={canExport}
      exportPermissionMessage={
        !canExport ? (
          <p>
            {permission.reason === "court"
              ? "Original Applications are not included in your plan, so this paper-book cannot be generated. "
              : "Paperbook generation is disabled because your subscription isn’t active. "}
            <button
              type="button"
              className="underline"
              onClick={openManageSubscription}
            >
              {permission.reason === "court" ? "Upgrade" : "Renew"}
            </button>{" "}
            to continue.
          </p>
        ) : undefined
      }
      onBack={handleBack}
      onGo={handleGo}
      missingMandatoryLabels={missingMandatoryLabels}
      pdfError={pdfError}
      onClearError={() => setPdfError(null)}
    >
      {children}
    </PaperbookGeneratorView>
  );
}
