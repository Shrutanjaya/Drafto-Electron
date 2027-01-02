"use client";

import React, { useEffect, useState, useRef } from "react";
import { useFormContext } from "react-hook-form";
import { AlertTriangle, CheckCircle2, ChevronRight, Upload } from "lucide-react";
import { saveAs } from "file-saver";
import type { DraftoProject } from "@/lib/schema";
import { pickFile } from "@/lib/utils/pick-file";
import { hasUsableFile, fileNameOf, refreshFileAvailability } from "@/lib/file-availability";
import { annexureDetails } from "@/lib/annexure-details";
import { vakalatnamaIndexTitle } from "@/lib/vakalatnama";
import { getWpFiledBy } from "@/lib/wp/wp-settings";
import { getSettings } from "@/components/dialogs/settings-dialog";
import { useEntitlement, useExportPermission } from "@/providers/entitlement-provider";
import { incrementGenerationCount } from "@/lib/firebase/usage-service";
import { useToast } from "@/hooks/use-toast";
import { FIND_REVEAL_EVENT, setPendingReveal } from "@/lib/find-reveal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { VakalatnamaExtrasControl } from "./vakalatnama-extras-control";
import { SectionTunePopover } from "@/components/custom/section-tune-popover";
import { formatFriendlyPdfError, type FriendlyPdfError } from "@/lib/pdf-error-message";
import {
  PaperbookGeneratorView,
  type PaperbookItem,
} from "./paperbook-generator-view";
import {
  resolveFilingFormat,
  filingAnnexureOrder,
  effectiveIncludeCourtFee,
} from "@/lib/filing/filing-helpers";
import { isFilingOtActive } from "@/lib/filing/filing-actions";
import { generateFilingPdf } from "@/lib/filing/filing-pdf";

interface JumpTarget {
  tabId: "case" | "draft";
  section?: string;
  subSection?: string;
}

interface ValidationResult {
  warnings: Array<{ text: string } & JumpTarget>;
  issues: Array<{ tab: string; tabId: "case" | "draft"; items: Array<{ label: string } & JumpTarget> }>;
}

const stripHtml = (s: unknown) =>
  String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

function validateFilingForPdf(project: DraftoProject): ValidationResult {
  const fmt = resolveFilingFormat(project);
  const fl = project.filing;
  const warnings: ValidationResult["warnings"] = [];
  const issues: ValidationResult["issues"] = [];

  // 1. Case & Parties
  const caseItems: Array<{ label: string } & JumpTarget> = [];
  if (fmt.forumPreset === "Custom" && !fmt.courtName) {
    caseItems.push({ label: "Court / Forum Name", tabId: "case", subSection: "setup" });
  }
  if (!String(fl?.mainCaseNumber || "").trim()) {
    caseItems.push({ label: "Existing Case Number (e.g. SLP (C) No. 1234/2026)", tabId: "case", subSection: "setup" });
  }
  if (!(project.petitioners || []).some((p) => p?.name?.trim())) {
    caseItems.push({ label: `${fmt.party1} Name`, tabId: "case", subSection: "parties" });
  }
  if (!(project.respondents || []).some((r) => r?.name?.trim())) {
    caseItems.push({ label: `${fmt.party2} Name`, tabId: "case", subSection: "parties" });
  }
  if (fmt.isSc) {
    if (!String(project.advocate?.aorName || "").trim()) {
      caseItems.push({ label: "Advocate-on-Record Name", tabId: "case", subSection: "advocate" });
    }
  } else {
    const fb = getWpFiledBy();
    const adv = project.wp?.advocate || ({} as any);
    if (!String(adv.name || "").trim() && !fb.name.trim()) {
      caseItems.push({ label: "Advocate Name", tabId: "case", subSection: "advocate" });
    }
  }
  if (fmt.needsDeponent) {
    const dep = project.deponent || ({} as any);
    if (!String(dep.name || "").trim()) {
      caseItems.push({ label: "Deponent Name", tabId: "case", subSection: "deponent" });
    }
    if (!String(dep.fatherName || "").trim()) {
      caseItems.push({ label: "Deponent Father's / Spouse's Name", tabId: "case", subSection: "deponent" });
    }
    if (!String(dep.address || "").trim()) {
      caseItems.push({ label: "Deponent Address", tabId: "case", subSection: "deponent" });
    }
  }
  if (caseItems.length > 0) {
    issues.push({ tab: "Case & Parties", tabId: "case", items: caseItems });
  }

  // 2. Draft
  const draftItems: Array<{ label: string } & JumpTarget> = [];
  if (fmt.filingType === "ia" && !String(fl?.iaTitle || "").trim()) {
    draftItems.push({ label: `${fmt.appShort} Title`, tabId: "draft", section: "body" });
  }
  const hasBody = (fl?.bodyRows || []).some((r) => !r?.isHeading && stripHtml(r?.event).length > 0);
  const hasParaWise = (fl?.paraWiseRows || []).some((r) => !r?.isHeading && stripHtml(r?.event).length > 0);
  const isReplyOrRej = fmt.filingType === "counterAffidavit" || fmt.filingType === "rejoinder";
  if (isReplyOrRej) {
    if (!hasBody && !hasParaWise) {
      draftItems.push({
        label: "Submissions / Para-wise Content (empty)",
        tabId: "draft",
        section: fl?.includeStandardBody !== false ? "body" : "paraWise",
      });
    }
  } else if (!hasBody) {
    draftItems.push({ label: `${fmt.meta.shortLabel} Content (empty)`, tabId: "draft", section: "body" });
  }

  if (fmt.filingType === "ia" && !(fl?.prayers || []).some((p) => stripHtml(p?.particulars).length > 0)) {
    draftItems.push({ label: "Prayers", tabId: "draft", section: "prayers" });
  }

  if (draftItems.length > 0) {
    issues.push({ tab: "Draft", tabId: "draft", items: draftItems });
  }

  return { warnings, issues };
}

export function FilingPdfGenerationDialog({ children }: { children: React.ReactNode }) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();
  const { openManageSubscription } = useEntitlement();
  const permission = useExportPermission("ExistingMatterFiling");
  const canExport = permission.allowed;

  const [preCheckOpen, setPreCheckOpen] = useState(false);
  const [validation, setValidation] = useState<ValidationResult>({ warnings: [], issues: [] });
  const [open, setOpen] = useState(false);
  const [ocr, setOcr] = useState(false);
  const [compress, setCompress] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("");
  const [isProcessingOcr, setIsProcessingOcr] = useState(false);
  const [pdfError, setPdfError] = useState<FriendlyPdfError | null>(null);
  const [, setAvailabilityTick] = useState(0);
  const cancelledRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const handleTriggerClick = () => {
    const res = validateFilingForPdf(form.getValues());
    setValidation(res);
    if (res.warnings.length > 0 || res.issues.length > 0) setPreCheckOpen(true);
    else setOpen(true);
  };

  useEffect(() => {
    const openFromAssistant = () => handleTriggerClick();
    window.addEventListener("drafto-open-paperbook", openFromAssistant);
    return () => window.removeEventListener("drafto-open-paperbook", openFromAssistant);
  });

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      abortControllerRef.current?.abort();
      if (typeof window !== "undefined") window.electron?.cancelOcr?.();
    };
  }, []);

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
    return () => {
      if (typeof off === "function") off();
    };
  }, [isProcessingOcr]);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isGenerating) {
      setProgress(0);
      const startTime = Date.now();
      interval = setInterval(() => {
        const seconds = (Date.now() - startTime) / 1000;
        setProgress(Math.min(90, Math.floor(seconds * 1.8)));
      }, 100);
    } else {
      setProgress(0);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isGenerating]);

  useEffect(() => {
    if (!open) return;
    const v: any = form.getValues();
    const paths: (string | undefined)[] = [];
    const collect = (entry: any) => {
      if (entry?.filePath) paths.push(entry.filePath);
      if (entry?.typedOrTranslatedFilePath) paths.push(entry.typedOrTranslatedFilePath);
    };
    for (const row of [
      ...(v.filing?.bodyRows || []),
      ...(v.filing?.paraWiseRows || []),
      ...(v.listOfDates || []),
    ]) {
      for (const a of row?.annexures || []) {
        collect(a);
        (a.collyDocuments || []).forEach(collect);
      }
    }
    (v.filing?.authorities || []).forEach(collect);
    Object.values(v.filing?.uploads || {}).forEach(collect);
    refreshFileAvailability(paths).then((changed) => {
      if (changed) setAvailabilityTick((t) => t + 1);
    });
  }, [open, form]);

  const jumpToIssue = (target: JumpTarget) => {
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

  const preCheckModal = (
    <Dialog open={preCheckOpen} onOpenChange={setPreCheckOpen}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            Some fields appear to be blank
          </DialogTitle>
          <DialogDescription className="text-xs">
            Click any item below to jump straight to that section, or proceed anyway.
          </DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[55vh] pr-2">
          <div className="space-y-4">
            {validation.issues.map(({ tab, tabId, items }) => (
              <div key={tab} className="space-y-1">
                <button
                  type="button"
                  onClick={() => jumpToIssue({ tabId })}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-foreground hover:text-primary cursor-pointer"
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
                        <span className="truncate">{item.label}</span>
                        <ChevronRight className="h-3 w-3 shrink-0 opacity-0 group-hover:opacity-100 text-primary" />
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

  const project = form.watch() as DraftoProject;
  const fmt = resolveFilingFormat(project);
  const uploads = project.filing?.uploads || ({} as any);

  const handlePick = async (path: string, isTyped = false) => {
    const f = await pickFile();
    if (!f) return;
    if (isTyped) {
      form.setValue(`${path}.typedOrTranslatedFile` as any, f, { shouldDirty: true });
      form.setValue(`${path}.typedOrTranslatedFilePath` as any, (f as any).path, { shouldDirty: true });
    } else {
      form.setValue(`${path}.file` as any, f, { shouldDirty: true });
      form.setValue(`${path}.filePath` as any, (f as any).path, { shouldDirty: true });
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

  // Locate form path for any annexure across bodyRows, paraWiseRows, listOfDates
  const findAnnexPath = (annexId: string): string => {
    const pools: Array<[string, any[]]> = [
      ["filing.bodyRows", project.filing?.bodyRows || []],
      ["filing.paraWiseRows", project.filing?.paraWiseRows || []],
      ["listOfDates", project.listOfDates || []],
    ];
    for (const [base, rows] of pools) {
      for (let ri = 0; ri < rows.length; ri++) {
        const ai = (rows[ri]?.annexures || []).findIndex((a: any) => a?.id === annexId);
        if (ai >= 0) return `${base}.${ri}.annexures.${ai}`;
      }
    }
    return "";
  };

  let sNo = 1;
  const initialItems: PaperbookItem[] = [];

  // Index
  initialItems.push({
    id: "index",
    sNo: sNo++,
    particulars: "Index",
    notes: [{ text: "Auto-generated with live page numbers and clickable links.", type: "info" }],
    status: "auto_frozen",
    lockedTooltip: "Index is auto-generated from final pagination.",
  });

  // Main Filing (or uploaded signed/notarised copy)
  const hasSignedMain = hasUsableFile(uploads.signedMain);
  const signedMainName = uploads.signedMain?.file?.name || fileNameOf(uploads.signedMain?.filePath);
  initialItems.push({
    id: "main",
    label: fmt.mainTitle,
    sNo: sNo++,
    particulars: fmt.mainTitle,
    notes: [
      {
        text: fmt.meta.isSwornAffidavitItself
          ? "Auto-generated from your draft. Upload signed/notarised PDF to replace the clean copy."
          : fmt.filingType === "ia"
            ? "Application auto-generated. Upload signed copy if replacing the whole application."
            : "Written Submissions auto-generated with counsel signature block.",
        type: "info",
      },
    ],
    status: hasSignedMain ? "user_uploaded" : fmt.meta.isSwornAffidavitItself ? "optional_missing" : "auto_ready",
    uploadLabel: fmt.meta.isSwornAffidavitItself ? "Upload Signed" : "Replace PDF",
    fileName: signedMainName,
    onUpload: () => handlePick("filing.uploads.signedMain"),
    onRemove: hasSignedMain ? () => handleClear("filing.uploads.signedMain") : undefined,
  });

  // Supporting Affidavit for IA
  if (fmt.filingType === "ia" && !hasSignedMain) {
    const hasSignedAff = hasUsableFile(uploads.signedAffidavit);
    const affName = uploads.signedAffidavit?.file?.name || fileNameOf(uploads.signedAffidavit?.filePath);
    initialItems.push({
      id: "affidavit",
      label: `Affidavit for ${fmt.appShort}`,
      sNo: sNo++,
      particulars: `Affidavit in support of ${fmt.appShort}`,
      notes: [
        {
          text: "Clean affidavit auto-generated. Upload signed/notarised affidavit to replace it.",
          type: "info",
        },
      ],
      status: hasSignedAff ? "user_uploaded" : "optional_missing",
      uploadLabel: "Upload Signed Affidavit",
      fileName: affName,
      onUpload: () => handlePick("filing.uploads.signedAffidavit"),
      onRemove: hasSignedAff ? () => handleClear("filing.uploads.signedAffidavit") : undefined,
    });
  }

  // Annexures
  const annexureItems: PaperbookItem[] = [];
  const translatedFirst = !!getSettings().slpTranslatedCopyFirst;
  for (const entry of filingAnnexureOrder(project)) {
    const { annex, label } = entry;
    const aPath = findAnnexPath(annex.id);
    const title = `${label}: ${annexureDetails(annex)}`;
    const hasMain = hasUsableFile(annex);
    const mainName = annex?.file?.name || fileNameOf(annex?.filePath);
    const collyDocs: any[] = annex.isColly && Array.isArray(annex.collyDocuments) ? annex.collyDocuments : [];
    const needsSecond =
      annex.copyType === "true and typed copy" || annex.copyType === "true and translated copy";

    if (collyDocs.length > 0 && aPath) {
      const collyMissing = collyDocs.some((d) => !hasUsableFile(d));
      annexureItems.push({
        id: `annex:${annex.id}`,
        label: title,
        sNo: sNo++,
        particulars: title,
        status: collyMissing ? "mandatory_missing" : "user_uploaded",
        fileName: collyDocs.map((d, i) => d?.file?.name || fileNameOf(d?.filePath) || `Doc ${i + 1}`).join(" | "),
        customActions: (
          <div className="inline-flex flex-wrap items-center gap-1 justify-end">
            {collyDocs.map((d, ci) => {
              const ok = hasUsableFile(d);
              const fn = d?.file?.name || fileNameOf(d?.filePath);
              const short = d?.title?.trim() ? d.title.trim().slice(0, 14) : `Doc ${ci + 1}`;
              return (
                <button
                  key={d?.id || ci}
                  type="button"
                  onClick={() => handlePick(`${aPath}.collyDocuments.${ci}`, false)}
                  title={ok ? `${d?.title || `Doc ${ci + 1}`}: ${fn || "Attached"}` : `Upload PDF for ${d?.title || `Doc ${ci + 1}`}`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer ${
                    ok
                      ? "border-green-500/40 bg-green-500/10 text-green-700 dark:text-green-400"
                      : "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                  }`}
                >
                  {ok ? <CheckCircle2 className="h-2.5 w-2.5" /> : <Upload className="h-2.5 w-2.5" />}
                  <span>{short}</span>
                </button>
              );
            })}
          </div>
        ),
      });
    } else if (needsSecond) {
      const copyLabel = annex.copyType === "true and translated copy" ? "Translated" : "Typed";
      const typedObj = {
        file: annex.typedOrTranslatedFile,
        filePath: annex.typedOrTranslatedFilePath,
      };
      const hasTyped = hasUsableFile(typedObj as any);
      const typedName =
        annex.typedOrTranslatedFile?.name || fileNameOf(annex.typedOrTranslatedFilePath);

      const pill = (
        lbl: string,
        ok: boolean,
        fName: string | undefined,
        onClick?: () => void
      ) => (
        <button
          key={lbl}
          type="button"
          onClick={onClick}
          title={ok ? `${lbl}: ${fName || "Attached"}` : `Upload ${lbl} PDF`}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer ${
            ok
              ? "border-green-500/40 bg-green-500/10 text-green-700 dark:text-green-400"
              : "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400"
          }`}
        >
          {ok ? <CheckCircle2 className="h-2.5 w-2.5" /> : <Upload className="h-2.5 w-2.5" />}
          <span>{lbl}</span>
        </button>
      );

      const truePill = pill("True", hasMain, mainName, aPath ? () => handlePick(aPath, false) : undefined);
      const secPill = pill(copyLabel, hasTyped, typedName, aPath ? () => handlePick(aPath, true) : undefined);

      annexureItems.push({
        id: `annex:${annex.id}`,
        label: title,
        sNo: sNo++,
        particulars: title,
        status: !hasMain ? "mandatory_missing" : !hasTyped ? "optional_missing" : "user_uploaded",
        fileName: [mainName, typedName].filter(Boolean).join(" | ") || undefined,
        customActions: (
          <div className="inline-flex items-center gap-1">
            {translatedFirst ? [secPill, truePill] : [truePill, secPill]}
          </div>
        ),
      });
    } else {
      annexureItems.push({
        id: `annex:${annex.id}`,
        label: title,
        sNo: sNo++,
        particulars: title,
        status: hasMain ? "user_uploaded" : "mandatory_missing",
        fileName: mainName,
        onUpload: aPath ? () => handlePick(aPath, false) : undefined,
        onRemove: hasMain && aPath ? () => handleClear(aPath, false) : undefined,
      });
    }
  }

  // Tail: Authorities (for Written Submissions), OT IA, Proof of Service, Vakalatnama, Court Fee
  const tailItems: PaperbookItem[] = [];

  if (fmt.filingType === "writtenSubmissions" && project.filing?.includeAuthorities) {
    (project.filing.authorities || []).forEach((auth, idx) => {
      if (!auth?.citation?.trim() && !auth?.file && !auth?.filePath) return;
      const hasAuth = hasUsableFile(auth);
      const authName = auth?.file?.name || fileNameOf(auth?.filePath);
      tailItems.push({
        id: `auth:${auth.id}`,
        label: `Authority ${idx + 1}: ${auth.citation || "Judgment"}`,
        sNo: sNo++,
        particulars: `Authority ${idx + 1}: ${auth.citation || "Judgment"}`,
        notes: [{ text: "Judgment PDF included in Compilation of Authorities.", type: "info" }],
        status: hasAuth ? "user_uploaded" : "optional_missing",
        fileName: authName,
        onUpload: () => handlePick(`filing.authorities.${idx}`),
        onRemove: hasAuth ? () => handleClear(`filing.authorities.${idx}`) : undefined,
      });
    });
  }

  if (isFilingOtActive(project)) {
    const hasOtAff = hasUsableFile(uploads.otSignedAffidavit);
    const otAffName =
      uploads.otSignedAffidavit?.file?.name || fileNameOf(uploads.otSignedAffidavit?.filePath);
    tailItems.push({
      id: "otia",
      label: `Affidavit — ${fmt.appShort} for Exemption from Official Translation`,
      sNo: sNo++,
      particulars: `${fmt.appNoPrefix}: Exemption from Official Translation & Affidavit`,
      notes: [
        {
          text: "Auto-triggered because translated annexures are attached. Upload signed affidavit if desired.",
          type: "info",
        },
      ],
      status: hasOtAff ? "user_uploaded" : "auto_ready",
      uploadLabel: "Upload Signed Affidavit",
      fileName: otAffName,
      onUpload: () => handlePick("filing.uploads.otSignedAffidavit"),
      onRemove: hasOtAff ? () => handleClear("filing.uploads.otSignedAffidavit") : undefined,
    });
  }

  // Proof of Service
  const hasPos = hasUsableFile(uploads.proofOfService);
  const posName = uploads.proofOfService?.file?.name || fileNameOf(uploads.proofOfService?.filePath);
  tailItems.push({
    id: "proofOfService",
    label: "Proof of Service",
    sNo: sNo++,
    particulars: "Proof of Service (Advance-service email / receipt)",
    notes: [
      {
        text: hasPos
          ? "Uploaded Proof of Service will be appended."
          : "If not uploaded, Index reserves 1 page for physical insertion.",
        type: "info",
      },
    ],
    status: hasPos ? "user_uploaded" : "optional_missing",
    fileName: posName,
    onUpload: () => handlePick("filing.uploads.proofOfService"),
    onRemove: hasPos ? () => handleClear("filing.uploads.proofOfService") : undefined,
  });

  // Vakalatnama (optional toggle + signed upload)
  const includeVak = Boolean(project.filing?.includeVakalatnama);
  const hasVak = hasUsableFile(uploads.signedVakalatnama);
  const vakName =
    uploads.signedVakalatnama?.file?.name || fileNameOf(uploads.signedVakalatnama?.filePath);
  if (includeVak || hasVak) {
    const vakTitle = vakalatnamaIndexTitle(
      "Vakalatnama",
      project.vakalatnamaWithBoardResolution,
      project.vakalatnamaWithAuthorityLetter
    );
    tailItems.push({
      id: "vakalatnama",
      label: vakTitle,
      sNo: sNo++,
      particulars: vakTitle,
      notes: [
        {
          text: "Clean Vakalatnama auto-generated for filing party, or upload signed copy.",
          type: "info",
        },
      ],
      extra: <VakalatnamaExtrasControl pickFile={pickFile} />,
      status: hasVak ? "user_uploaded" : "optional_missing",
      uploadLabel: "Upload Signed",
      fileName: vakName,
      onUpload: () => handlePick("filing.uploads.signedVakalatnama"),
      onRemove: hasVak ? () => handleClear("filing.uploads.signedVakalatnama") : undefined,
    });
  }

  // Court Fee (default ON for IA; optional toggle for Counter/Rejoinder/Additional/WS)
  const includeCourtFee = effectiveIncludeCourtFee(project);
  const hasCf = hasUsableFile(uploads.courtFee);
  const cfName = uploads.courtFee?.file?.name || fileNameOf(uploads.courtFee?.filePath);
  if (includeCourtFee) {
    tailItems.push({
      id: "courtFee",
      label: "Court Fee Receipt",
      sNo: sNo++,
      particulars: "Court Fee Receipt",
      notes: [
        {
          text: fmt.filingType === "ia"
            ? "Court fee receipt for the Application (Index reserves 1 page if omitted)."
            : "Court fee / stamp receipt (Index reserves 1 page if omitted).",
          type: "info",
        },
      ],
      status: hasCf ? "user_uploaded" : "optional_missing",
      fileName: cfName,
      onUpload: () => handlePick("filing.uploads.courtFee"),
      onRemove: hasCf ? () => handleClear("filing.uploads.courtFee") : undefined,
    });
  }

  const missingMandatoryLabels: string[] = [];
  [...initialItems, ...annexureItems, ...tailItems].forEach((it) => {
    if (it.status === "mandatory_missing") {
      missingMandatoryLabels.push(
        it.label || (typeof it.particulars === "string" ? it.particulars : `S. No. ${it.sNo}`)
      );
    }
  });

  const customOptions = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pb-1 text-xs">
      <label className="inline-flex items-center gap-1.5 cursor-pointer">
        <Checkbox
          checked={includeVak}
          onCheckedChange={(c) =>
            form.setValue("filing.includeVakalatnama" as any, !!c, { shouldDirty: true })
          }
        />
        <span>Include Vakalatnama ({fmt.filingPartyLabel})</span>
      </label>
      <label className="inline-flex items-center gap-1.5 cursor-pointer">
        <Checkbox
          checked={includeCourtFee}
          onCheckedChange={(c) =>
            form.setValue("filing.includeCourtFee" as any, !!c, { shouldDirty: true })
          }
        />
        <span>Include Court Fee</span>
      </label>
    </div>
  );

  const handleGo = async () => {
    setPdfError(null);
    setIsGenerating(true);
    setProgressLabel("Starting…");
    cancelledRef.current = false;
    abortControllerRef.current = new AbortController();
    const { signal } = abortControllerRef.current;

    try {
      const result = await generateFilingPdf(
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
          if (ocrRes.success && ocrRes.pdf) finalPdf = ocrRes.pdf;
          else if (ocrRes.error !== "cancelled") throw new Error(ocrRes.error || "OCR failed");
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
          if (compRes.success && compRes.pdf) finalPdf = compRes.pdf;
          else if (compRes.error !== "cancelled") throw new Error(compRes.error || "Compression failed");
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
        title={
          <span className="inline-flex items-center gap-2">
            <span>Filing Paperbook Generator</span>
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
              Beta
            </span>
          </span>
        }
        description={(() => {
          const parts = ["paginated Index", "annexures", "Proof of Service"];
          if (includeVak || hasVak) parts.push("Vakalatnama");
          if (includeCourtFee) parts.push("Court Fee");
          const joined =
            parts.length > 1
              ? `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`
              : parts[0];
          return `Assemble your ${fmt.meta.shortLabel} paperbook with ${joined}.`;
        })()}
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
          disabled:
            isGenerating ||
            isProcessingOcr ||
            (typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)),
        }}
        compress={{
          checked: compress,
          onChange: setCompress,
          disabled:
            isGenerating ||
            isProcessingOcr ||
            (typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)),
        }}
        isGenerating={isGenerating}
        progressPercent={progress}
        progressLabel={progressLabel}
        isProcessingOcr={isProcessingOcr}
        canExport={canExport}
        exportPermissionMessage={
          !canExport ? (
            <p>
              Paperbook generation is disabled because your subscription isn’t active.{" "}
              <button type="button" className="underline" onClick={openManageSubscription}>
                Renew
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
