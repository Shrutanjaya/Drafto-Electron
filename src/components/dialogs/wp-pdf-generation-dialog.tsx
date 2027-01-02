"use client";

import React, { useEffect, useState, useRef } from "react";
import { useFormContext } from "react-hook-form";
import { ArrowUp, ArrowDown, OctagonAlert, AlertTriangle, CheckCircle2, Upload, ChevronRight } from "lucide-react";
import { pickFile } from "@/lib/utils/pick-file";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { DraftoProject } from "@/lib/schema";
import { wpPreflight } from "@/lib/wp/wp-preflight";
import { wpFrontMatterOrder, wpActiveCms, wpCmTitle } from "@/lib/wp/wp-actions";
import { wpAnnexureOrder, annexLabel, cmAnnexLabel, cmAnnexIndexText } from "@/lib/wp/wp-annexures";
import { resolveCourtFormat } from "@/lib/custom-court/court-format";
import { getWpFiledBy } from "@/lib/wp/wp-settings";
import { hasUsableFile, fileNameOf, refreshFileAvailability } from "@/lib/file-availability";
import { annexureDetails } from "@/lib/annexure-details";
import { useEntitlement, useExportPermission } from "@/providers/entitlement-provider";
import { generateWpPdf } from "@/lib/wp/wp-pdf";
import { getSettings } from "@/components/dialogs/settings-dialog";
import { useToast } from "@/hooks/use-toast";
import { saveAs } from "file-saver";
import { incrementGenerationCount } from "@/lib/firebase/usage-service";
import { vakalatnamaIndexTitle } from "@/lib/vakalatnama";
import { VakalatnamaExtrasControl } from "./vakalatnama-extras-control";
import { SectionTunePopover } from "@/components/custom/section-tune-popover";
import { formatFriendlyPdfError, type FriendlyPdfError } from "@/lib/pdf-error-message";
import { FIND_REVEAL_EVENT, setPendingReveal } from "@/lib/find-reveal";
import {
  PaperbookGeneratorView,
  type PaperbookItem,
  type PaperbookNote,
} from "./paperbook-generator-view";

interface WpValidationJumpTarget {
  tabId: "preliminary" | "petition" | "cms";
  section?: string;
  subSection?: string;
}

interface WpValidationItem extends WpValidationJumpTarget {
  label: string;
}

interface WpValidationResult {
  warnings: Array<{ text: string } & WpValidationJumpTarget>;
  issues: Array<{ tab: string; tabId: "preliminary" | "petition" | "cms"; items: WpValidationItem[] }>;
}

const stripHtmlText = (s: unknown) =>
  String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

function validateWpProjectForPdf(project: DraftoProject): WpValidationResult {
  const fmt = resolveCourtFormat(project);
  const warnings: WpValidationResult["warnings"] = [];
  const issues: WpValidationResult["issues"] = [];

  // Filing date check (matches SC pre-check warning)
  if (project.advocate?.filingDate) {
    const fd = new Date(project.advocate.filingDate as any);
    const today = new Date();
    if (
      !isNaN(fd.getTime()) &&
      (fd.getFullYear() !== today.getFullYear() ||
        fd.getMonth() !== today.getMonth() ||
        fd.getDate() !== today.getDate())
    ) {
      const fdStr = `${String(fd.getDate()).padStart(2, "0")}.${String(fd.getMonth() + 1).padStart(2, "0")}.${fd.getFullYear()}`;
      warnings.push({
        text: `Filing Date is set to ${fdStr} (not today). Please confirm before filing.`,
        tabId: "preliminary",
        subSection: "advocate",
      });
    }
  }

  // 1. Preliminary
  const prelimItems: WpValidationItem[] = [];
  if (fmt.isCustom) {
    if (!fmt.courtName) {
      prelimItems.push({ label: "Court & Format — Court / Forum Name", tabId: "preliminary", subSection: "courtFormat" });
    }
    if (!fmt.documentType) {
      prelimItems.push({ label: "Court & Format — Document / Petition Type", tabId: "preliminary", subSection: "courtFormat" });
    }
  }
  if (!(project.petitioners || []).some((p) => p?.name?.trim())) {
    prelimItems.push({ label: `${fmt.party1} No. 1 Name`, tabId: "preliminary", subSection: "parties" });
  }
  if (!(project.respondents || []).some((r) => r?.name?.trim())) {
    prelimItems.push({ label: `${fmt.party2} No. 1 Name`, tabId: "preliminary", subSection: "parties" });
  }

  // Index Disclosures (Delhi HC only)
  if (fmt.includeIndexDisclosures) {
    const d = (project.wp as any)?.indexDisclosures || {};
    if (!String(d.mainLawPoint || "").trim()) {
      prelimItems.push({ label: "Index Disclosures — Main Law Point", tabId: "preliminary", subSection: "disclosures" });
    }
    if (d.caveatReceived && !String(d.caveatDetails || "").trim()) {
      prelimItems.push({ label: "Index Disclosures — Caveat Details", tabId: "preliminary", subSection: "disclosures" });
    }
    if (d.constitutionalValidityChallenged && !String(d.constitutionalValidityDetails || "").trim()) {
      prelimItems.push({ label: "Index Disclosures — Constitutional Validity Details", tabId: "preliminary", subSection: "disclosures" });
    }
    if (d.mpMlaInvolved && !String(d.mpMlaDetails || "").trim()) {
      prelimItems.push({ label: "Index Disclosures — MP / MLA Details", tabId: "preliminary", subSection: "disclosures" });
    }
    if (!d.hardAndSoftCopySame) {
      warnings.push({
        text: "Index Disclosure Note (ix) (hard copy & soft copy identity certificate) is not ticked.",
        tabId: "preliminary",
        subSection: "disclosures",
      });
    }
  }

  // Advocate Details (project value OR Settings default)
  const settingsFb = getWpFiledBy();
  const adv = (project.wp as any)?.advocate || {};
  const effAdvName = String(adv.name || "").trim() || settingsFb.name.trim();
  const effAdvAddr = String(adv.address || "").trim() || settingsFb.address.trim();
  if (!effAdvName) {
    prelimItems.push({ label: "Advocate Details — Advocate Name", tabId: "preliminary", subSection: "advocate" });
  }
  if (!effAdvAddr) {
    prelimItems.push({ label: "Advocate Details — Office Address", tabId: "preliminary", subSection: "advocate" });
  }
  if (!String(project.advocate?.filingPlace || "").trim()) {
    prelimItems.push({ label: "Advocate Details — Filing Place", tabId: "preliminary", subSection: "advocate" });
  }
  if (!project.advocate?.filingDate) {
    prelimItems.push({ label: "Advocate Details — Filing Date", tabId: "preliminary", subSection: "advocate" });
  }

  // Deponent Details
  const dep = project.deponent || ({} as any);
  if (!String(dep.name || "").trim()) {
    prelimItems.push({ label: "Deponent — Name", tabId: "preliminary", subSection: "deponent" });
  }
  if (!String(dep.fatherName || "").trim()) {
    prelimItems.push({ label: "Deponent — Father's / Spouse's Name", tabId: "preliminary", subSection: "deponent" });
  }
  if (!String(dep.age || "").trim()) {
    prelimItems.push({ label: "Deponent — Age", tabId: "preliminary", subSection: "deponent" });
  }
  if (!String(dep.address || "").trim()) {
    prelimItems.push({ label: "Deponent — Address", tabId: "preliminary", subSection: "deponent" });
  }
  if (prelimItems.length > 0) {
    issues.push({ tab: "Preliminary", tabId: "preliminary", items: prelimItems });
  }

  // 2. Petition
  const petItems: WpValidationItem[] = [];
  if (!stripHtmlText(project.synopsis)) {
    petItems.push({ label: "Synopsis", tabId: "petition", section: "synopsis" });
  }
  if (!(project.listOfDates || []).some((r) => String(r?.date || "").trim() || stripHtmlText(r?.event))) {
    petItems.push({ label: "List of Dates", tabId: "petition", section: "listOfDates" });
  }
  const fRows = (project.wp as any)?.factsRows || [];
  if (!fRows.some((r: any) => !r?.isHeading && stripHtmlText(r?.event)) && !stripHtmlText((project.wp as any)?.facts)) {
    petItems.push({ label: "Facts", tabId: "petition", section: "facts" });
  }
  if (!(project.grounds || []).some((g: any) => !g?.isHeading && stripHtmlText(g?.particulars))) {
    petItems.push({ label: "Grounds", tabId: "petition", section: "grounds" });
  }
  const substantiveReliefs = ((project.wp as any)?.reliefs || []).filter((r: any) => {
    const t = stripHtmlText(r?.particulars);
    return t.length > 0 && !/^pass\s+(any\s+)?such\s+other/i.test(t);
  });
  if (substantiveReliefs.length === 0) {
    petItems.push({ label: "Main Reliefs / Prayers", tabId: "petition", section: "reliefs" });
  }
  if (petItems.length > 0) {
    issues.push({ tab: "Petition", tabId: "petition", items: petItems });
  }

  // 3. Applications (Custom CMs/IAs with missing essentials)
  const cmItems: WpValidationItem[] = [];
  ((project.wp as any)?.customCms || []).forEach((cm: any, idx: number) => {
    const labelPrefix = cm?.title?.trim() || `Custom ${fmt.appShort} #${idx + 1}`;
    const targetSub = cm?.id || `custom-${idx}`;
    if (!String(cm?.title || "").trim()) {
      cmItems.push({ label: `${labelPrefix} — Application Title`, tabId: "cms", subSection: targetSub });
    }
    if (!(cm?.grounds || []).some((g: any) => stripHtmlText(g?.particulars))) {
      cmItems.push({ label: `${labelPrefix} — Grounds / Body`, tabId: "cms", subSection: targetSub });
    }
    if (!(cm?.prayers || []).some((p: any) => stripHtmlText(p?.particulars))) {
      cmItems.push({ label: `${labelPrefix} — Prayers`, tabId: "cms", subSection: targetSub });
    }
  });
  if (cmItems.length > 0) {
    issues.push({ tab: "Applications", tabId: "cms", items: cmItems });
  }

  return { warnings, issues };
}

const FRONT_LABELS: Record<"notice" | "urgency" | "memo", string> = {
  notice: "Notice of Motion",
  urgency: "Urgency Application",
  memo: "Memo of Parties",
};

export function WpPdfGenerationDialog({
  children,
  onGenerate,
  isPending: externalIsPending,
}: {
  children: React.ReactNode;
  onGenerate?: (opts?: { ocr?: boolean }) => void;
  isPending?: boolean;
}) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();
  const [preCheckOpen, setPreCheckOpen] = useState(false);
  const [validation, setValidation] = useState<WpValidationResult>({ warnings: [], issues: [] });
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

  const handleTriggerClick = () => {
    const result = validateWpProjectForPdf(form.getValues());
    setValidation(result);
    if (result.warnings.length > 0 || result.issues.length > 0) {
      setPreCheckOpen(true);
    } else {
      setOpen(true);
    }
  };

  useEffect(() => {
    const openFromAssistant = () => handleTriggerClick();
    window.addEventListener("drafto-open-paperbook", openFromAssistant);
    return () => window.removeEventListener("drafto-open-paperbook", openFromAssistant);
  });

  const jumpToIssue = (target: WpValidationJumpTarget) => {
    setPreCheckOpen(false);
    setPendingReveal({
      tab: target.tabId,
      section: target.section,
      subSection: target.subSection,
      path: "",
      occurrence: 0,
      isHtml: false,
      query: "",
      caseSensitive: false,
    });
    window.dispatchEvent(new CustomEvent(FIND_REVEAL_EVENT));
  };

  const { openManageSubscription } = useEntitlement();
  const activeCourtType = form.watch("courtType");
  const permission = useExportPermission(activeCourtType === "CustomCourt" ? "CustomCourt" : "WritPetitionDHC");
  const canExport = permission.allowed;

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      abortControllerRef.current?.abort();
      if (typeof window !== "undefined") {
        window.electron?.cancelOcr?.();
      }
    };
  }, []);

  // Stream live OCR & compression progress from Electron main process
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

  // Prevent closing window while generating
  useEffect(() => {
    if (!isGenerating && !isProcessingOcr) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isGenerating, isProcessingOcr]);

  // Progress timer: 0% to 90% over 60 seconds (matches SLP generator)
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isGenerating) {
      setProgress(0);
      const startTime = Date.now();
      interval = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const seconds = elapsed / 1000;
        const calculatedProgress = Math.min(90, Math.floor(seconds * 1.5));
        setProgress(calculatedProgress);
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
    for (const row of [...(values.listOfDates || []), ...(values.wp?.factsRows || [])]) {
      for (const a of row.annexures || []) {
        collect(a);
        (a.collyDocuments || []).forEach(collect);
      }
    }
    Object.values(values.wp?.uploads || {}).forEach(collect);
    (values.wp?.customCms || []).forEach((cm: any) => {
      collect(cm.signedAffidavit);
      (cm.grounds || []).forEach((g: any) => (g.annexures || []).forEach(collect));
    });
    ["stay", "lengthySynopsis", "exemptionCopies"].forEach((k) =>
      collect(values.wp?.cms?.[k]?.signedAffidavit)
    );
    refreshFileAvailability(paths).then((changed) => {
      if (changed) setAvailabilityTick((t) => t + 1);
    });
  }, [open, form]);

  const hasIssues = validation.issues.length > 0;
  const preCheckModal = (
    <Dialog open={preCheckOpen} onOpenChange={setPreCheckOpen}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            {hasIssues ? "Some mandatory fields appear to be blank" : "Note before generating PDF"}
          </DialogTitle>
          {hasIssues && (
            <DialogDescription className="text-xs">
              Click any item below to jump straight to that section, or proceed anyway (blank fields will remain blank in the output).
            </DialogDescription>
          )}
        </DialogHeader>
        <ScrollArea className="max-h-[55vh] pr-2">
          <div className="space-y-4">
            {validation.warnings.map((w, i) => (
              <button
                key={i}
                type="button"
                onClick={() => jumpToIssue(w)}
                className="w-full text-left rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100/80 p-3 dark:border-amber-800/50 dark:bg-amber-950/30 dark:hover:bg-amber-950/50 transition-colors cursor-pointer flex items-center justify-between gap-2"
                title="Click to jump to this section"
              >
                <p className="text-xs text-amber-800 dark:text-amber-200">{w.text}</p>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-amber-700/70 dark:text-amber-300/70" />
              </button>
            ))}
            {validation.issues.map(({ tab, tabId, items }) => (
              <div key={tab} className="space-y-1">
                <button
                  type="button"
                  onClick={() => jumpToIssue({ tabId })}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-foreground hover:text-primary transition-colors cursor-pointer"
                >
                  <span>{tab}</span>
                  <ChevronRight className="h-3 w-3 text-muted-foreground" />
                </button>
                <ul className="space-y-0.5 pl-2">
                  {items.map((item) => (
                    <li key={item.label}>
                      <button
                        type="button"
                        onClick={() => jumpToIssue(item)}
                        className="w-full flex items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs text-muted-foreground hover:text-primary hover:bg-muted/60 transition-colors cursor-pointer group"
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="h-1 w-1 rounded-full bg-muted-foreground/60 group-hover:bg-primary shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <ChevronRight className="h-3 w-3 shrink-0 opacity-0 group-hover:opacity-100 text-primary transition-opacity" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </ScrollArea>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setPreCheckOpen(false)}>
            Go Back and Fix
          </Button>
          <Button
            onClick={() => {
              setPreCheckOpen(false);
              setOpen(true);
            }}
          >
            Proceed Anyway
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  if (!open) {
    return (
      <>
        {React.cloneElement(children as React.ReactElement, { onClick: handleTriggerClick })}
        {preCheckModal}
      </>
    );
  }

  const syncAnnexureFile = (annexId: string, f?: File, filePath?: string, isTyped = false) => {
    const syncRows = (base: string, rows: any[]) => {
      (rows || []).forEach((row: any, ri: number) => {
        (row.annexures || []).forEach((a: any, ai: number) => {
          if (a.id === annexId) {
            if (isTyped) {
              form.setValue(`${base}.${ri}.annexures.${ai}.typedOrTranslatedFile` as any, f, { shouldDirty: true });
              form.setValue(`${base}.${ri}.annexures.${ai}.typedOrTranslatedFilePath` as any, filePath, { shouldDirty: true });
            } else {
              form.setValue(`${base}.${ri}.annexures.${ai}.file` as any, f, { shouldDirty: true });
              form.setValue(`${base}.${ri}.annexures.${ai}.filePath` as any, filePath, { shouldDirty: true });
            }
          }
        });
      });
    };
    syncRows("listOfDates", form.getValues("listOfDates"));
    syncRows("wp.factsRows", form.getValues("wp.factsRows" as any));
  };

  const syncCollyFile = (annexId: string, constituentIdx: number, f?: File, filePath?: string) => {
    const syncRows = (base: string, rows: any[]) => {
      rows.forEach((row: any, ri: number) => {
        (row.annexures || []).forEach((a: any, ai: number) => {
          if (a.id === annexId && a.collyDocuments?.[constituentIdx]) {
            form.setValue(`${base}.${ri}.annexures.${ai}.collyDocuments.${constituentIdx}.file` as any, f, { shouldDirty: true });
            form.setValue(`${base}.${ri}.annexures.${ai}.collyDocuments.${constituentIdx}.filePath` as any, filePath, { shouldDirty: true });
          }
        });
      });
    };
    syncRows("listOfDates", form.getValues("listOfDates") || []);
    syncRows("wp.factsRows", form.getValues("wp.factsRows" as any) || []);
  };

  const handlePick = async (path: string, annexId?: string, constituentIdx?: number, isTyped = false) => {
    const f = await pickFile();
    if (f) {
      if (isTyped) {
        form.setValue(`${path}.typedOrTranslatedFile` as any, f, { shouldDirty: true });
        form.setValue(`${path}.typedOrTranslatedFilePath` as any, (f as any).path, { shouldDirty: true });
      } else {
        form.setValue(`${path}.file` as any, f, { shouldDirty: true });
        form.setValue(`${path}.filePath` as any, (f as any).path, { shouldDirty: true });
      }
      if (annexId != null) {
        if (constituentIdx != null) {
          syncCollyFile(annexId, constituentIdx, f, (f as any).path);
        } else {
          syncAnnexureFile(annexId, f, (f as any).path, isTyped);
        }
      }
    }
  };

  const handleClear = (path: string, annexId?: string, constituentIdx?: number, isTyped = false) => {
    if (isTyped) {
      form.setValue(`${path}.typedOrTranslatedFile` as any, undefined, { shouldDirty: true });
      form.setValue(`${path}.typedOrTranslatedFilePath` as any, undefined, { shouldDirty: true });
    } else {
      form.setValue(`${path}.file` as any, undefined, { shouldDirty: true });
      form.setValue(`${path}.filePath` as any, undefined, { shouldDirty: true });
    }
    if (annexId != null) {
      if (constituentIdx != null) {
        syncCollyFile(annexId, constituentIdx, undefined, undefined);
      } else {
        syncAnnexureFile(annexId, undefined, undefined, isTyped);
      }
    }
  };

  const project = form.watch();
  const fmt = resolveCourtFormat(project as DraftoProject);

  // Front matter order
  const order = wpFrontMatterOrder(project as DraftoProject);
  const move = (index: number, dir: -1 | 1) => {
    const next = [...order];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    form.setValue("wp.frontMatterOrder", next, { shouldDirty: true });
  };

  // Preflight
  const issues = open ? wpPreflight(form.getValues()) : [];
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
        const list = issuesFor(t);
        list.forEach((iss) => {
          notes.push({
            text: iss.message,
            type: iss.severity === "error" ? "error" : "warning",
          });
        });
      });
    }
    return notes;
  };

  // --- SECTIONS MATCHING INDEX ORDER ---
  let sNoCounter = 1;

  // 1. INITIAL
  const initialItems: PaperbookItem[] = [];

  // Front matter (Notice, Urgency, Memo in configured order)
  order.forEach((k) => {
    initialItems.push({
      id: k,
      sNo: sNoCounter++,
      particulars: FRONT_LABELS[k],
      notes: getItemNotes("Auto-generated from case details.", k === "memo" ? "parties" : k === "notice" ? ["notice", "filing"] : k),
      status: "auto_ready",
    });
  });

  // Synopsis and List of Dates
  initialItems.push({
    id: "slod",
    sNo: sNoCounter++,
    particulars: "Synopsis and List of Dates",
    notes: getItemNotes("Auto-generated from Synopsis and LoD.", "synopsis"),
    status: "auto_frozen",
    lockedTooltip: "Synopsis and List of Dates contains auto-calculated references; cannot be replaced",
  });

  // Writ Petition
  const petitionAffVal = project.wp?.uploads?.signedAffidavit;
  const hasPetitionAff = hasUsableFile(petitionAffVal);
  const petitionAffFileName = petitionAffVal?.file?.name || fileNameOf(petitionAffVal?.filePath);

  initialItems.push({
    id: "petition",
    label: `${fmt.documentType} Affidavit`,
    sNo: sNoCounter++,
    particulars: `${fmt.documentType} & Affidavit`,
    notes: getItemNotes(
      `${fmt.documentType} auto-generated. Signed/notarized affidavit required.`,
      ["petition", "affidavit"]
    ),
    status: hasPetitionAff ? "user_uploaded" : "mandatory_missing",
    fileName: petitionAffFileName,
    onUpload: () => handlePick("wp.uploads.signedAffidavit"),
    onRemove: hasPetitionAff ? () => handleClear("wp.uploads.signedAffidavit") : undefined,
  });

  // 2. ANNEXURES
  const annexureItems: PaperbookItem[] = [];
  const annexures = open ? wpAnnexureOrder(project as DraftoProject) : [];

  // Search active annexureMode table first, falling back to the alternate table
  // so an annexure added to LoD after Facts population never gets a dead upload button.
  const isFactsAnnexMode = (project as any).wp?.annexureMode === "facts";
  const primaryRows: any[] = isFactsAnnexMode ? ((project as any).wp?.factsRows || []) : (project.listOfDates || []);
  const primaryBase = isFactsAnnexMode ? "wp.factsRows" : "listOfDates";
  const secondaryRows: any[] = isFactsAnnexMode ? (project.listOfDates || []) : ((project as any).wp?.factsRows || []);
  const secondaryBase = isFactsAnnexMode ? "listOfDates" : "wp.factsRows";
  const annexurePath = (id: string) => {
    const pIdx = primaryRows.findIndex((r: any) => (r.annexures || []).some((a: any) => a.id === id));
    if (pIdx >= 0) {
      const colIdx = (primaryRows[pIdx].annexures || []).findIndex((a: any) => a.id === id);
      return `${primaryBase}.${pIdx}.annexures.${colIdx}`;
    }
    const sIdx = secondaryRows.findIndex((r: any) => (r.annexures || []).some((a: any) => a.id === id));
    if (sIdx >= 0) {
      const colIdx = (secondaryRows[sIdx].annexures || []).findIndex((a: any) => a.id === id);
      return `${secondaryBase}.${sIdx}.annexures.${colIdx}`;
    }
    return "";
  };

  annexures.forEach(({ annex, pNumber }) => {
    const isColly = !!annex.isColly;
    const aPath = annexurePath(annex.id);
    const title = `${annexLabel(pNumber, annex, fmt.annexureSeries)}: ${annexureDetails(annex)}`;

    if (isColly) {
      const constituents = annex.collyDocuments || [];
      const hasAny = constituents.some((c: any) => hasUsableFile(c));
      const collyNotes = getItemNotes(undefined, `annex:${annex.id}`);
      if (constituents.length === 0) {
        collyNotes.push({
          text: "No constituent documents added yet on List of Dates.",
          type: "warning",
        });
      }

      annexureItems.push({
        id: `annex:${annex.id}`,
        label: title,
        sNo: sNoCounter++,
        particulars: title,
        notes: collyNotes,
        extra: constituents.length > 0 ? (
          <div className="mt-1 space-y-1 pl-2 border-l">
            {constituents.map((c: any, k: number) => {
              const cPath = `${aPath}.collyDocuments.${k}`;
              const cHas = hasUsableFile(c);
              return (
                <div key={k} className="flex items-center justify-between text-[11px]">
                  <span className="truncate max-w-[200px]">{c.title || `Document ${k + 1}`}</span>
                  <button
                    type="button"
                    onClick={() => handlePick(cPath, annex.id, k)}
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
        status: hasAny ? "user_uploaded" : "mandatory_missing",
        fileName: hasAny ? `${constituents.length} documents attached` : undefined,
      });
    } else {
      const val = annex;
      const has = hasUsableFile(val);
      const fileName = val?.file?.name || fileNameOf(val?.filePath);
      const needsSecondCopy =
        annex.copyType === "true and typed copy" || annex.copyType === "true and translated copy";

      if (needsSecondCopy) {
        const copyLabel = annex.copyType === "true and typed copy" ? "Typed" : "Translated";
        const typedVal = { file: val?.typedOrTranslatedFile, filePath: val?.typedOrTranslatedFilePath };
        const hasTyped = hasUsableFile(typedVal as any);
        const typedFileName = val?.typedOrTranslatedFile?.name || fileNameOf(val?.typedOrTranslatedFilePath);
        const translatedFirst = !!getSettings().slpTranslatedCopyFirst;

        const copyPill = (
          label: string,
          uploaded: boolean,
          fName: string | undefined,
          optionalWhenMissing: boolean,
          onClick?: () => void,
        ) => (
          <button
            key={label}
            type="button"
            onClick={onClick}
            title={
              uploaded
                ? `${label} copy: ${fName || "Attached"}. Click to replace.`
                : `Upload ${label} copy PDF`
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
            <span>{label}</span>
          </button>
        );

        const truePill = copyPill("True", has, fileName, false, aPath ? () => handlePick(aPath, annex.id, undefined, false) : undefined);
        const secondPill = copyPill(copyLabel, hasTyped, typedFileName, true, aPath ? () => handlePick(aPath, annex.id, undefined, true) : undefined);

        const combinedNotes = [
          ...getItemNotes(undefined, `annex:${annex.id}`),
          ...getItemNotes(undefined, `annex:${annex.id}:typed`),
        ];

        annexureItems.push({
          id: `annex:${annex.id}`,
          label: title,
          sNo: sNoCounter++,
          particulars: title,
          notes: combinedNotes,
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
          id: `annex:${annex.id}`,
          label: title,
          sNo: sNoCounter++,
          particulars: title,
          notes: getItemNotes(undefined, `annex:${annex.id}`),
          status: has ? "user_uploaded" : "mandatory_missing",
          fileName,
          onUpload: aPath ? () => handlePick(aPath, annex.id) : undefined,
        });
      }
    }
  });

  // 3. TAIL
  const tailItems: PaperbookItem[] = [];
  const cms = open ? wpActiveCms(project as DraftoProject) : [];
  const year = new Date().getFullYear();

  const cmAffidavitPath = (key: string) => {
    if (!key.startsWith("custom:")) return `wp.cms.${key}.signedAffidavit`;
    const id = key.slice("custom:".length);
    const idx = (project.wp?.customCms || []).findIndex((c: any) => c.id === id);
    return idx >= 0 ? `wp.customCms.${idx}.signedAffidavit` : "";
  };

  const wpCmAffidavitLabel = (title: string): string => {
    const clean = (title || "").trim();
    if (!clean) return `Affidavit for the ${fmt.appShort}`;
    const stripped = clean.replace(
      /^Application\s+(?:under\s+.*?\s+)?(?=(?:seeking|for|to|praying|condoning|directing|staying)\b)/i,
      ""
    );
    if (stripped !== clean) {
      return `Affidavit for the ${fmt.appShort} ${stripped}`;
    }
    return `Affidavit for the ${fmt.appShort} (${clean})`;
  };

  cms.forEach((cm, i) => {
    const affPath = cmAffidavitPath(cm.key);
    const affVal = !cm.key.startsWith("custom:")
      ? (project.wp?.cms as any)?.[cm.key]?.signedAffidavit
      : (project.wp?.customCms || []).find((c: any) => c.id === cm.key.slice("custom:".length))?.signedAffidavit;
    const hasAff = hasUsableFile(affVal);
    const affFileName = affVal?.file?.name || fileNameOf(affVal?.filePath);

    tailItems.push({
      id: `cm:${i}`,
      label: `${wpCmTitle(cm, project as DraftoProject)} — Affidavit`,
      sNo: sNoCounter++,
      particulars: wpCmAffidavitLabel(cm.title),
      notes: getItemNotes(
        "Application auto-generated. Signed affidavit required.",
        [`cm:${i}`, `customcm:${cm.key.replace(/^custom:/, "")}`]
      ),
      status: hasAff ? "user_uploaded" : "mandatory_missing",
      uploadLabel: "Upload Affidavit",
      fileName: affFileName,
      onUpload: affPath ? () => handlePick(affPath) : undefined,
      onRemove: hasAff && affPath ? () => handleClear(affPath) : undefined,
    });

    if (cm.key.startsWith("custom:") && cm.annexures.length > 0) {
      const customId = cm.key.slice("custom:".length);
      const customCmIdx = (project.wp?.customCms || []).findIndex((c: any) => c.id === customId);
      const customCmObj = customCmIdx >= 0 ? (project.wp?.customCms || [])[customCmIdx] : null;
      cm.annexures.forEach(({ annex, aNumber, groundId }) => {
        const gIdx = (customCmObj?.grounds || []).findIndex((g: any) => g.id === groundId);
        const aIdx = gIdx >= 0
          ? ((customCmObj?.grounds?.[gIdx]?.annexures || []) as any[]).findIndex((a: any) => a.id === annex.id)
          : -1;
        const aPath = (customCmIdx >= 0 && gIdx >= 0 && aIdx >= 0)
          ? `wp.customCms.${customCmIdx}.grounds.${gIdx}.annexures.${aIdx}`
          : "";
        const hasAnnex = hasUsableFile(annex);
        const annexFileName = annex?.file?.name || fileNameOf(annex?.filePath);
        const annexDesc = `${cmAnnexLabel(aNumber)}: ${cmAnnexIndexText(annex).replace(/\.\s*$/, "")}`;
        tailItems.push({
          id: `cmannex:${annex.id}`,
          label: annexDesc,
          sNo: sNoCounter++,
          particulars: annexDesc,
          notes: getItemNotes("Annexure attached to this CM Application.", `cmannex:${annex.id}`),
          status: hasAnnex ? "user_uploaded" : "mandatory_missing",
          fileName: annexFileName,
          onUpload: aPath ? () => handlePick(aPath) : undefined,
          onRemove: hasAnnex && aPath ? () => handleClear(aPath) : undefined,
        });
      });
    }
  });

  // Vakalatnama
  const vakVal = project.wp?.uploads?.signedVakalatnama;
  const hasVak = hasUsableFile(vakVal);
  const vakFileName = vakVal?.file?.name || fileNameOf(vakVal?.filePath);
  const vakTitle = vakalatnamaIndexTitle(
    "Vakalatnama",
    project.vakalatnamaWithBoardResolution,
    project.vakalatnamaWithAuthorityLetter
  );

  tailItems.push({
    id: "vakalatnama",
    label: vakTitle,
    sNo: sNoCounter++,
    particulars: vakTitle,
    notes: getItemNotes("Signed copy required.", "vakalatnama"),
    extra: <VakalatnamaExtrasControl pickFile={pickFile} />,
    status: hasVak ? "user_uploaded" : "mandatory_missing",
    fileName: vakFileName,
    onUpload: () => handlePick("wp.uploads.signedVakalatnama"),
    onRemove: hasVak ? () => handleClear("wp.uploads.signedVakalatnama") : undefined,
  });

  // Court Fee
  const courtFeeVal = project.wp?.uploads?.courtFee;
  const hasCourtFee = hasUsableFile(courtFeeVal);
  const courtFeeFileName = courtFeeVal?.file?.name || fileNameOf(courtFeeVal?.filePath);

  tailItems.push({
    id: "courtFee",
    label: "Court Fee (e-Court Fee receipt)",
    sNo: sNoCounter++,
    particulars: "Court Fee (e-Court Fee receipt)",
    notes: getItemNotes("e-Court Fee receipt required under High Court rules.", "courtFee"),
    status: hasCourtFee ? "user_uploaded" : "mandatory_missing",
    fileName: courtFeeFileName,
    onUpload: () => handlePick("wp.uploads.courtFee"),
    onRemove: hasCourtFee ? () => handleClear("wp.uploads.courtFee") : undefined,
  });

  // Proof of Service
  const serviceVal = project.wp?.uploads?.proofOfService;
  const hasService = hasUsableFile(serviceVal);
  const serviceFileName = serviceVal?.file?.name || fileNameOf(serviceVal?.filePath);

  tailItems.push({
    id: "proofOfService",
    label: "Proof of Service (Advance-service email / acknowledgement)",
    sNo: sNoCounter++,
    particulars: "Proof of Service (Advance-service email / acknowledgement)",
    notes: getItemNotes("Advance-service email / acknowledgement required.", "proofOfService"),
    status: hasService ? "user_uploaded" : "mandatory_missing",
    fileName: serviceFileName,
    onUpload: () => handlePick("wp.uploads.proofOfService"),
    onRemove: hasService ? () => handleClear("wp.uploads.proofOfService") : undefined,
  });

  const missingMandatoryLabels: string[] = [];
  [...initialItems, ...annexureItems, ...tailItems].forEach((it) => {
    if (it.status === "mandatory_missing") {
      missingMandatoryLabels.push(
        it.label || (typeof it.particulars === "string" ? it.particulars : `S. No. ${it.sNo}`)
      );
    }
  });

  const customOptions = order.length > 1 ? (
    <div className="space-y-1 pb-1">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Front matter order
      </p>
      <div className="flex flex-wrap gap-1.5">
        {order.map((k, i) => (
          <div
            key={k}
            className="flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs bg-muted/20"
          >
            <span>
              {i + 1}. {FRONT_LABELS[k]}
            </span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-5 w-5"
              disabled={i === 0}
              onClick={() => move(i, -1)}
            >
              <ArrowUp className="h-3 w-3" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-5 w-5"
              disabled={i === order.length - 1}
              onClick={() => move(i, 1)}
            >
              <ArrowDown className="h-3 w-3" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  ) : undefined;

  const handleGo = async () => {
    setPdfError(null);
    setIsGenerating(true);
    setProgressLabel("Starting…");
    cancelledRef.current = false;
    abortControllerRef.current = new AbortController();
    const { signal } = abortControllerRef.current;

    try {
      const result = await generateWpPdf(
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
    <>
      {React.cloneElement(children as React.ReactElement, { onClick: handleTriggerClick })}
      {preCheckModal}

      <PaperbookGeneratorView
        open={open}
        onOpenChange={setOpen}
        title="Paperbook Generator"
        description={`Assemble the ${fmt.documentType} paperbook. Upload filing documents and any signed/executed copies.`}
        sections={{
          initial: initialItems,
          annexures: annexureItems,
          tail: tailItems,
        }}
        customOptions={customOptions}
        stampsControl={
          <SectionTunePopover
            preset="paperbook"
            court="wp"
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
                ? "Writ Petitions are not included in your plan, so this paper-book cannot be generated. "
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
      />
    </>
  );
}
