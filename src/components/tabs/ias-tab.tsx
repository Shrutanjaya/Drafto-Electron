
"use client";

import { useFieldArray, useFormContext, useWatch } from "react-hook-form";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import type { DraftoProject, Annexure } from "@/lib/schema";
import { customIaSchema } from "@/lib/schema";
import { useCalculatedValues } from "@/hooks/use-calculated-values";
import { Checkbox } from "../ui/checkbox";
import { useEffect, useMemo, useRef, useState } from "react";
import { IaGroundTable } from "../custom/ia-ground-table";
import { Button } from "../ui/button";
import { Plus, Paperclip, Trash2, Eye } from "lucide-react";
import { cn } from "@/lib/utils";
import { withSilentFormUpdate } from "@/lib/dirty-guard";
import { fileNameOf } from "@/lib/file-availability";
import { useCanEdit } from "@/providers/entitlement-provider";
import { PdfPreviewModal, type PdfPreviewTarget } from "@/components/dialogs/pdf-preview-modal";
import { RadioGroup, RadioGroupItem } from "../ui/radio-group";
import { Textarea } from "../ui/textarea";
import { AamTable } from "../custom/aam-table";
import { PetitionPaneWorkspace, type WorkspaceSectionDef } from "@/components/custom/petition-pane-workspace";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from "@/components/ui/tooltip";
import { standardIaList } from "@/lib/ia-list";
import { formatAnnexureNumbersWithRanges } from "@/lib/ia-list-utils";
import { DateInput } from "../custom/date-input";
import { pickFile } from "@/lib/utils/pick-file";
import { format } from "date-fns";
import { annexurePrefix, isAppeal } from "@/lib/court-family";
import { countParties } from "@/lib/party-grammar";
import {
  ApplicationSheet,
  ApplicationHeader,
  ApplicationClauseBlock,
  ApplicationPrayerBlock,
  ApplicationInputCard,
} from "../custom/application-sheet";
import {
  getIaCommonOpening,
  IA_COMMON_CLOSING,
  getIaCommonClosing,
  IA_PRAYER_LEAD,
  IA_PRAYER_TAIL,
  getIaLeadIn,
  getIaPrayer,
  buildImpugnedOrderText,
  CUSTOM_IA_PARA2_LEAD,
  type IaPreviewOpts,
} from "@/lib/ia-preview";

function StandardBlock({ startNum, paras }: { startNum?: number; paras: string[] }) {
  return <ApplicationClauseBlock startNum={startNum} paras={paras} />;
}

// The prayer paragraph (numbered) with its indented hanging sub-prayers (a), (b).
function StandardPrayerBlock({ id, num, opts }: { id: string; num?: number; opts?: IaPreviewOpts }) {
  const prayer = getIaPrayer(id, opts);
  return (
    <ApplicationPrayerBlock
      num={num}
      lead={IA_PRAYER_LEAD}
      prayers={[...(prayer ? [prayer] : []), IA_PRAYER_TAIL]}
    />
  );
}

// ─── CC receipt uploader (extracted to avoid hooks-in-render violation) ───────
function CcReceiptField({ control }: { control: any }) {
  const form = useFormContext<DraftoProject>();
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const [previewTarget, setPreviewTarget] = useState<PdfPreviewTarget | null>(null);
  const receiptFilePath = useWatch({
    control,
    name: "standardIas.exemptionCertifiedCopy.receiptFilePath" as any,
  }) as string | undefined;

  return (
    <>
    <FormField
      control={control}
      name="standardIas.exemptionCertifiedCopy.receiptFile"
      render={({ field }) => {
        const fileObj = field.value instanceof File ? (field.value as File) : null;
        const hasReceiptFile = Boolean(fileObj || receiptFilePath);
        const receiptName = fileObj?.name || fileNameOf(receiptFilePath) || "Receipt PDF";
        const setReceipt = (file: File | undefined) => {
          field.onChange(file ?? null);
          form.setValue(
            "standardIas.exemptionCertifiedCopy.receiptFilePath" as any,
            file ? ((file as any).path ?? "") : "",
            { shouldDirty: true }
          );
        };
        const handleReceiptClick = async () => {
          if (typeof window !== 'undefined' && (window as any).electron?.openFileDialog) {
            const file = await pickFile();
            if (file) setReceipt(file);
          } else {
            receiptInputRef.current?.click();
          }
        };
        return (
          <FormItem>
            <FormControl>
              <div className="inline-flex items-center gap-0.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={handleReceiptClick}
                      className={cn(
                        "h-6 w-6 inline-flex items-center justify-center rounded border transition-colors cursor-pointer",
                        hasReceiptFile
                          ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25"
                          : "border-input bg-background text-muted-foreground hover:text-foreground hover:bg-muted"
                      )}
                    >
                      <Paperclip className="h-3.5 w-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{hasReceiptFile ? `${receiptName} (click to replace)` : 'Attach Certified Copy Receipt PDF'}</p>
                  </TooltipContent>
                </Tooltip>
                {hasReceiptFile && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewTarget({
                          title: `Certified Copy Receipt — ${receiptName}`,
                          file: fileObj,
                          filePath: receiptFilePath || null,
                        })
                      }
                      title={`Preview ${receiptName}`}
                      className="h-5 w-5 inline-flex items-center justify-center rounded text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15 cursor-pointer"
                    >
                      <Eye className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      data-testid="cc-receipt-detach"
                      onClick={() => setReceipt(undefined)}
                      title="Detach receipt PDF"
                      className="h-5 w-5 inline-flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>
            </FormControl>
            <Input
              type="file"
              accept=".pdf"
              ref={receiptInputRef}
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) setReceipt(picked);
                e.target.value = "";
              }}
            />
          </FormItem>
        );
      }}
    />
    <PdfPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────
export function IasTab() {
  const form = useFormContext<DraftoProject>();
  const canEdit = useCanEdit();
  const {
    delay,
    limitationDays,
    maxCondonableDays,
    hasOuterLimit,
    provisionName,
    isBeyondMaxDelay,
  } = useCalculatedValues();

  const { fields: customIaFields, append: appendCustomIa, remove: removeCustomIa } = useFieldArray({
    control: form.control,
    name: "customIas",
    keyName: "_rhfId",
  });

  const caseType = useWatch({ control: form.control, name: "caseType" });
  const listOfDates = useWatch({ control: form.control, name: 'listOfDates' });
  const wpFactsRows = useWatch({ control: form.control, name: 'wp.factsRows' as any });
  const wpAnnexureMode = useWatch({ control: form.control, name: 'wp.annexureMode' as any });
  const activeAnnexureRows = useMemo(
    () => (wpAnnexureMode === "facts" && Array.isArray(wpFactsRows) && wpFactsRows.length > 0 ? wpFactsRows : listOfDates || []),
    [wpAnnexureMode, wpFactsRows, listOfDates]
  );
  const impugnedOrders = useWatch({ control: form.control, name: 'impugnedOrders' });
  // Previews here must show the same annexure letter the documents will carry:
  // A-series for a statutory appeal, P-series everywhere else.
  const iasCourtType = useWatch({ control: form.control, name: 'courtType' });
  const annexPrefix = annexurePrefix(iasCourtType);
  const hasAppliedForCC = useWatch({ control: form.control, name: "standardIas.exemptionCertifiedCopy.hasApplied" });
  const ccReceiptDate = useWatch({ control: form.control, name: "standardIas.exemptionCertifiedCopy.receiptDate" });
  const ccReason = useWatch({ control: form.control, name: "standardIas.exemptionCertifiedCopy.reasonForNotApplying" });
  const delayActive = useWatch({ control: form.control, name: "standardIas.condonationOfDelay.active" });
  const delayRefilingActive = useWatch({ control: form.control, name: "standardIas.condonationOfDelayInRefiling.active" });
  const delayRefilingDays = useWatch({ control: form.control, name: "standardIas.condonationOfDelayInRefiling.delayDays" });
  const ccActive = useWatch({ control: form.control, name: "standardIas.exemptionCertifiedCopy.active" });
  const surrenderActive = useWatch({ control: form.control, name: "standardIas.exemptionFromSurrendering.active" });
  const otActive = useWatch({ control: form.control, name: "standardIas.exemptionOfficialTranslation.active" });
  const adActive = useWatch({ control: form.control, name: "standardIas.additionalDocuments" });
  const otReason = useWatch({ control: form.control, name: "standardIas.exemptionOfficialTranslation.reason" });
  const otUserReason = useWatch({ control: form.control, name: "standardIas.exemptionOfficialTranslation.userReason" });
  const delayGrounds = useWatch({ control: form.control, name: "standardIas.condonationOfDelay.grounds" });
  const adGrounds = useWatch({ control: form.control, name: "standardIas.additionalDocumentsGrounds" });

  const isCriminal = caseType === "Criminal";
  const isAppealProject = isAppeal(iasCourtType);
  const watchedPetitioners = useWatch({ control: form.control, name: "petitioners" });
  const watchedRespondents = useWatch({ control: form.control, name: "respondents" });
  const multiPet = countParties(watchedPetitioners) > 1;
  const multiRes = countParties(watchedRespondents) > 1;
  // Previews name the document they accompany, matching the generator.
  const iaDocShort = isAppealProject ? "Appeal" : "SLP";
  const iaDocLong = isAppealProject ? "Appeal" : "Special Leave Petition";
  const partyNoun = isAppealProject ? "Appellant" : "Petitioner";
  const partyLabel = multiPet ? `${partyNoun}s` : partyNoun;
  const commonClosing = getIaCommonClosing(partyNoun, multiPet, multiRes);
  const suspensionActive = useWatch({ control: form.control, name: "standardIas.suspensionOfSentence.active" });

  const rawRefilingDays = delayRefilingDays !== undefined && delayRefilingDays !== null ? String(delayRefilingDays).trim() : "";
  const cleanedRefilingDays = rawRefilingDays.replace(/\s*days?$/i, "").trim();
  const delayRefilingDisplay = (cleanedRefilingDays && cleanedRefilingDays !== "0") ? cleanedRefilingDays : "__";

  // Delay IA is "ready" (green) only once the user has supplied at least one
  // non-blank ground. AD/OT grounds are optional, so those stay green when active.
  const delayHasGround = (delayGrounds || []).some((g: any) => (g?.particulars || "").trim() !== "");
  // Number of AD grounds rows — each is numbered (para 3, 4, 5…) after the
  // lead-in, shifting the closing paragraphs' serial numbers in the preview.
  // Counts every row (not just non-blank) so the gray paras below stay in sync
  // with the row labels in the grounds table as the user adds/removes rows.
  const adGroundsCount = (adGrounds || []).length;

  // Titles by id from the canonical list.
  const titleFor = (id: string) => standardIaList.find(s => s.id === id)?.title || "";

  const watchedCustomIas = useWatch({ control: form.control, name: "customIas" }) || [];
  const [autoOpenSignal, setAutoOpenSignal] = useState<{ id: string; seq: number } | null>(null);
  const autoOpenSeqRef = useRef(0);

  // Auto-open newly appended custom IA pane
  const prevCustomIaCountRef = useRef(customIaFields.length);
  useEffect(() => {
    if (customIaFields.length > prevCustomIaCountRef.current && customIaFields.length > 0) {
      const newestId = customIaFields[customIaFields.length - 1].id;
      autoOpenSeqRef.current += 1;
      setAutoOpenSignal({ id: newestId, seq: autoOpenSeqRef.current });
    }
    prevCustomIaCountRef.current = customIaFields.length;
  }, [customIaFields]);

  // Auto-sync active flags from computed values (silent — derived from other fields,
  // so opening the Applications tab never falsely marks an unmodified petition Unsaved)
  useEffect(() => {
    const shouldBeActive = delay > 0;
    if (shouldBeActive !== form.getValues("standardIas.condonationOfDelay.active")) {
      withSilentFormUpdate(() => form.setValue("standardIas.condonationOfDelay.active", shouldBeActive, { shouldDirty: false }));
    }
  }, [delay, form]);

  useEffect(() => {
    if (delay > 0) {
      const current = form.getValues("standardIas.condonationOfDelay.delayDays");
      if (delay !== current) {
        withSilentFormUpdate(() => form.setValue("standardIas.condonationOfDelay.delayDays", delay, { shouldDirty: false }));
      }
    }
  }, [delay, form]);

  useEffect(() => {
    const hasTranslated = (activeAnnexureRows || []).some((lod: any) =>
      (lod.annexures || []).some((a: any) => a.copyType === 'translated copy' || a.copyType === 'true and translated copy')
    );
    if (hasTranslated !== form.getValues("standardIas.exemptionOfficialTranslation.active")) {
      withSilentFormUpdate(() => form.setValue("standardIas.exemptionOfficialTranslation.active", hasTranslated, { shouldDirty: false }));
    }
  }, [activeAnnexureRows, form]);

  useEffect(() => {
    const hasAdditional = (activeAnnexureRows || []).some((lod: any) =>
      (lod.annexures || []).some((a: any) => a.isAdditionalDocument)
    );
    if (hasAdditional !== form.getValues("standardIas.additionalDocuments")) {
      withSilentFormUpdate(() => form.setValue("standardIas.additionalDocuments", hasAdditional, { shouldDirty: false }));
    }
  }, [activeAnnexureRows, form]);

  const annexureNumberingMap = useMemo(() => {
    const map = new Map<string, number>();
    const allAnnexures: Annexure[] = (activeAnnexureRows || []).flatMap((lod: any) => lod.annexures || []);
    const nonAd = allAnnexures.filter(a => !a.isAdditionalDocument);
    const ad = allAnnexures.filter(a => a.isAdditionalDocument);
    let counter = 1;
    nonAd.forEach(a => map.set(a.id, counter++));
    ad.forEach(a => map.set(a.id, counter++));
    return map;
  }, [activeAnnexureRows]);

  useEffect(() => {
    const allAnnexures: Annexure[] = (activeAnnexureRows || []).flatMap((lod: any) => lod.annexures || []);
    const translatedNums = allAnnexures
      .filter(a => a.copyType === 'translated copy' || a.copyType === 'true and translated copy')
      .map(a => annexureNumberingMap.get(a.id))
      .filter((n): n is number => typeof n === 'number');
    const newReason = formatAnnexureNumbersWithRanges(translatedNums, annexPrefix);
    if (newReason !== form.getValues('standardIas.exemptionOfficialTranslation.reason')) {
      withSilentFormUpdate(() => form.setValue('standardIas.exemptionOfficialTranslation.reason', newReason, { shouldDirty: false }));
    }
  }, [activeAnnexureRows, annexureNumberingMap, annexPrefix, form]);

  // AD count + range for previews
  const adCount = useMemo(() =>
    (activeAnnexureRows || []).flatMap((lod: any) => lod.annexures || []).filter((a: any) => a.isAdditionalDocument).length,
  [activeAnnexureRows]);

  const adRange = useMemo(() => {
    const nums = (activeAnnexureRows || []).flatMap((lod: any) => lod.annexures || [])
      .filter((a: any) => a.isAdditionalDocument)
      .map((a: any) => annexureNumberingMap.get(a.id))
      .filter((n: any): n is number => typeof n === "number")
      .sort((a: number, b: number) => a - b);
    if (nums.length === 0) return "";
    return nums.length === 1 ? `Annexure ${annexPrefix}-${nums[0]}` : `Annexures ${annexPrefix}-${nums[0]} to ${annexPrefix}-${nums[nums.length - 1]}`;
  }, [activeAnnexureRows, annexureNumberingMap, annexPrefix]);

  // Extracted impugned-order text, mirrored from the docx, so Para 1 and the
  // prayer clauses show the real order details rather than "the Impugned Order(s)".
  const ioText = useMemo(() => buildImpugnedOrderText(impugnedOrders as any), [impugnedOrders]);

  // The Additional Documents annexure list, built exactly as the docx renders it,
  // so the preview shows the live list (gray) instead of a placeholder sentence.
  const adAnnexureEntries = useMemo(() => {
    const allAnnexures: Annexure[] = (activeAnnexureRows || []).flatMap((lod: any) => lod.annexures || []);
    return allAnnexures
      .filter(a => a.isAdditionalDocument)
      .map(a => {
        const pNumber = annexureNumberingMap.get(a.id);
        let t = `Annexure ${annexPrefix}-${pNumber ?? "_"} (pp.___ to ___) is a ${a.copyType || "[description]"} of`;
        if (a.title) t += ` ${a.title}`;
        if (a.date) t += ` dated ${a.date}`;
        if ((a as any).customText) t += ` ${(a as any).customText}`;
        return t.trimEnd().match(/[.!?]$/) ? t.trimEnd() : t.trimEnd() + ".";
      });
  }, [activeAnnexureRows, annexureNumberingMap, annexPrefix]);

  const ccReceiptDateStr = ccReceiptDate ? format(new Date(ccReceiptDate as any), "dd.MM.yyyy") : "";
  const ccOpts: IaPreviewOpts = { ccApplied: hasAppliedForCC as any, ccReceiptDate: ccReceiptDateStr, ccReason: ccReason as string, io: ioText, docNoun: iaDocShort, partyNoun, multiPet, multiRes };

  const sections = useMemo<WorkspaceSectionDef<string>[]>(() => {
    const list: WorkspaceSectionDef<string>[] = [
      {
        id: "cc",
        label: "Certified Copy",
        active: !!ccActive,
        included: !!ccActive,
        mayurSection: "ia:cc",
      },
      {
        id: "delay",
        label: "Delay",
        active: delay > 0 && delayHasGround,
        included: delay > 0,
        locked: delay <= 0,
        lockedReason: "Condonation of Delay: not applicable — petition is within limitation (no delay).",
        mayurSection: "ia:delay",
      },
      {
        id: "delayRefiling",
        label: "Refiling Delay",
        active: !!delayRefilingActive && Boolean(cleanedRefilingDays && cleanedRefilingDays !== "0"),
        included: !!delayRefilingActive,
        mayurSection: "ia:delayRefiling",
      },
      {
        id: "ot",
        label: "Translation",
        active: !!otActive,
        included: !!otActive,
        locked: !otActive,
        lockedReason: "Exemption from Official Translation: appears automatically when an annexure is marked as a Translated Copy.",
        mayurSection: "ia:ot",
      },
      {
        id: "ad",
        label: "Addl. Docs",
        active: !!adActive,
        included: !!adActive,
        locked: !adActive,
        lockedReason: "Additional Documents: appears automatically when an annexure is marked as an Additional Document (AD).",
        mayurSection: "ia:ad",
      },
      {
        id: "surrender",
        label: "Surrender",
        active: !!surrenderActive,
        included: !!surrenderActive,
        locked: !isCriminal,
        lockedReason: "Exemption from Surrendering: applies only to Criminal matters.",
        mayurSection: "ia:surrender",
      },
    ];
    if (isAppealProject) {
      list.push({
        id: "susp",
        label: "Suspension",
        active: !!suspensionActive,
        included: !!suspensionActive,
        locked: !isCriminal,
        lockedReason: "Suspension of Sentence: applies only to Criminal Appeals.",
        mayurSection: "ia:susp",
      });
    }
    customIaFields.forEach((field, index) => {
      const title = String((watchedCustomIas[index] as any)?.title || "").trim();
      list.push({
        id: field.id,
        label: title || `Custom IA ${index + 1}`,
        active: true,
        included: true,
        mayurSection: `ia:custom:${index}` as any,
        mayurLabel: title || `Custom IA #${index + 1}`,
      });
    });
    return list;
  }, [
    ccActive,
    delay,
    delayHasGround,
    delayRefilingActive,
    cleanedRefilingDays,
    otActive,
    adActive,
    surrenderActive,
    suspensionActive,
    isCriminal,
    isAppealProject,
    customIaFields,
    watchedCustomIas,
  ]);

  const defaultOpen = useMemo<string[]>(() => {
    const firstIncluded = sections.find((s) => !s.locked && s.included);
    if (firstIncluded) return [firstIncluded.id];
    const firstUnlocked = sections.find((s) => !s.locked);
    return firstUnlocked ? [firstUnlocked.id] : [];
  }, [sections]);

  const renderSection = (secId: string) => {
    if (secId === "delay") {
      return (
        <ApplicationSheet>
          <ApplicationHeader
            title={`Application for Condonation of Delay (${delay > 0 ? delay : "__"} ${delay === 1 ? "Day" : "Days"}) in Filing the ${isAppealProject ? "Appeal" : "SLP"}`}
            badge="Auto-included"
            badgeTooltip={isAppealProject ? `${provisionName} · Limitation: ${limitationDays} days` : "Auto-included based on calculated filing delay"}
          />

          {isAppealProject && (hasOuterLimit || isBeyondMaxDelay) && (
            <div className="rounded-md border border-amber-500/35 bg-amber-500/5 p-2.5 text-xs space-y-1.5">
              {hasOuterLimit && (
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-amber-700 dark:text-amber-400">
                    Outer Limit:
                  </span>
                  <span className="text-muted-foreground">
                    Maximum condonable delay under this statute is <strong>{maxCondonableDays} days</strong>.
                  </span>
                </div>
              )}
              {isBeyondMaxDelay && (
                <div className="rounded border border-destructive/50 bg-destructive/10 p-2 text-destructive dark:text-red-400">
                  <p className="font-semibold">
                    Delay Exceeds Statutory Outer Limit
                  </p>
                  <p className="mt-0.5 text-[11px]">
                    The calculated delay of <strong>{delay} days</strong> exceeds the maximum condonable delay of <strong>{maxCondonableDays} days</strong> prescribed under this law. Under settled Supreme Court precedent, delay beyond this outer limit cannot be condoned under Section 5 of the Limitation Act.
                  </p>
                </div>
              )}
            </div>
          )}

          <StandardBlock startNum={1} paras={[getIaCommonOpening(ioText, iaDocLong), getIaLeadIn("condonationOfDelay", { delayDays: delay > 0 ? delay : "__", docNoun: iaDocShort, partyNoun })]} />
          <ApplicationInputCard label="Grounds for Condonation of Delay">
            <IaGroundTable name="standardIas.condonationOfDelay.grounds" />
          </ApplicationInputCard>
          <StandardBlock startNum={3} paras={commonClosing} />
          <StandardPrayerBlock id="condonationOfDelay" num={5} opts={{ delayDays: delay > 0 ? delay : "__", io: ioText, docNoun: iaDocShort, partyNoun }} />
        </ApplicationSheet>
      );
    }

    if (secId === "delayRefiling") {
      return (
        <ApplicationSheet>
          <ApplicationHeader
            title={`Application for Condonation of Delay (${delayRefilingDisplay} Days) in Refiling the ${isAppealProject ? "Appeal" : "SLP"}`}
            right={
              <FormField
                control={form.control}
                name="standardIas.condonationOfDelayInRefiling.active"
                render={({ field }) => (
                  <FormItem className="flex items-center gap-1.5 space-y-0 shrink-0">
                    <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} id="delay-refiling-active" /></FormControl>
                    <FormLabel htmlFor="delay-refiling-active" className="text-xs font-normal cursor-pointer">Include</FormLabel>
                  </FormItem>
                )}
              />
            }
          />

          <ApplicationInputCard>
            <FormField
              control={form.control}
              name="standardIas.condonationOfDelayInRefiling.delayDays"
              render={({ field }) => (
                <FormItem className="flex items-center gap-2 space-y-0">
                  <FormLabel className="text-xs whitespace-nowrap">Delay in refiling (days):</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      value={field.value ?? ""}
                      onChange={field.onChange}
                      className="h-7 w-28 text-xs"
                      placeholder="e.g. 15"
                    />
                  </FormControl>
                </FormItem>
              )}
            />
          </ApplicationInputCard>

          <StandardBlock
            startNum={1}
            paras={[
              getIaCommonOpening(ioText, iaDocLong),
              getIaLeadIn("condonationOfDelayInRefiling", {
                delayDays: delayRefilingDisplay,
                docNoun: iaDocShort,
                partyNoun
              })
            ]}
          />
          <ApplicationInputCard label="Grounds for Condonation of Refiling Delay">
            <IaGroundTable name="standardIas.condonationOfDelayInRefiling.grounds" />
          </ApplicationInputCard>
          <StandardBlock startNum={3} paras={commonClosing} />
          <StandardPrayerBlock
            id="condonationOfDelayInRefiling"
            num={5}
            opts={{
              delayDays: delayRefilingDisplay,
              io: ioText,
              docNoun: iaDocShort,
              partyNoun
            }}
          />
        </ApplicationSheet>
      );
    }

    if (secId === "cc") {
      return (
        <ApplicationSheet>
          <ApplicationHeader
            title={titleFor("exemptionCertifiedCopy")}
            right={
              <FormField
                control={form.control}
                name="standardIas.exemptionCertifiedCopy.active"
                render={({ field }) => (
                  <FormItem className="flex items-center gap-1.5 space-y-0 shrink-0">
                    <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} id="cc-active" /></FormControl>
                    <FormLabel htmlFor="cc-active" className="text-xs font-normal cursor-pointer">Include</FormLabel>
                  </FormItem>
                )}
              />
            }
          />
          <ApplicationInputCard label="Certified Copy Status">
            <FormField
              control={form.control}
              name="standardIas.exemptionCertifiedCopy.hasApplied"
              render={({ field }) => (
                <FormItem className="space-y-1">
                  <FormLabel className="text-xs font-normal text-muted-foreground">Have you applied for the Certified Copy?</FormLabel>
                  <FormControl>
                    <RadioGroup onValueChange={field.onChange} value={field.value} className="flex gap-4">
                      <FormItem className="flex items-center space-x-1.5 space-y-0">
                        <FormControl><RadioGroupItem value="yes" /></FormControl>
                        <FormLabel className="font-normal text-xs cursor-pointer">Yes</FormLabel>
                      </FormItem>
                      <FormItem className="flex items-center space-x-1.5 space-y-0">
                        <FormControl><RadioGroupItem value="no" /></FormControl>
                        <FormLabel className="font-normal text-xs cursor-pointer">No</FormLabel>
                      </FormItem>
                    </RadioGroup>
                  </FormControl>
                </FormItem>
              )}
            />
            {hasAppliedForCC === 'yes' && (
              <div className="flex items-center gap-2 flex-wrap pt-1">
                <CcReceiptField control={form.control} />
                <FormField
                  control={form.control}
                  name="standardIas.exemptionCertifiedCopy.receiptDate"
                  render={({ field }) => (
                    <FormItem className="flex items-center gap-2 space-y-0">
                      <FormLabel className="text-xs font-normal">Receipt dated</FormLabel>
                      <FormControl><DateInput value={field.value} onChange={field.onChange} /></FormControl>
                    </FormItem>
                  )}
                />
              </div>
            )}
            {hasAppliedForCC === 'no' && (
              <FormField
                control={form.control}
                name="standardIas.exemptionCertifiedCopy.reasonForNotApplying"
                render={({ field }) => (
                  <FormItem>
                    <FormControl><Textarea {...field} className="text-xs" placeholder="Enter reason for not applying — inserted directly into Para 2 below." /></FormControl>
                  </FormItem>
                )}
              />
            )}
          </ApplicationInputCard>
          <StandardBlock startNum={1} paras={[getIaCommonOpening(ioText, iaDocLong), getIaLeadIn("exemptionCertifiedCopy", ccOpts), ...commonClosing]} />
          <StandardPrayerBlock id="exemptionCertifiedCopy" num={5} opts={{ io: ioText, partyNoun, multiPet, multiRes }} />
        </ApplicationSheet>
      );
    }

    if (secId === "surrender" && isCriminal) {
      return (
        <ApplicationSheet>
          <ApplicationHeader
            title={titleFor("exemptionFromSurrendering")}
            right={
              <FormField
                control={form.control}
                name="standardIas.exemptionFromSurrendering.active"
                render={({ field }) => (
                  <FormItem className="flex items-center gap-1.5 space-y-0 shrink-0">
                    <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} id="surr-active" /></FormControl>
                    <FormLabel htmlFor="surr-active" className="text-xs font-normal cursor-pointer">Include</FormLabel>
                  </FormItem>
                )}
              />
            }
          />
          <StandardBlock startNum={1} paras={[getIaCommonOpening(ioText, iaDocLong), getIaLeadIn("exemptionFromSurrendering", { io: ioText, docNoun: iaDocShort, partyNoun, multiPet, multiRes })]} />
          <ApplicationInputCard label="Grounds for Exemption from Surrendering">
            <IaGroundTable name="standardIas.exemptionFromSurrendering.grounds" />
          </ApplicationInputCard>
          <StandardBlock startNum={3} paras={commonClosing} />
          <StandardPrayerBlock id="exemptionFromSurrendering" num={5} opts={{ io: ioText, partyNoun, multiPet, multiRes }} />
        </ApplicationSheet>
      );
    }

    if (secId === "susp" && isAppealProject && isCriminal) {
      return (
        <ApplicationSheet>
          <ApplicationHeader
            title={titleFor("suspensionOfSentence")}
            right={
              <FormField
                control={form.control}
                name="standardIas.suspensionOfSentence.active"
                render={({ field }) => (
                  <FormItem className="flex items-center gap-1.5 space-y-0 shrink-0">
                    <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} id="susp-active" /></FormControl>
                    <FormLabel htmlFor="susp-active" className="text-xs font-normal cursor-pointer">Include</FormLabel>
                  </FormItem>
                )}
              />
            }
          />
          <StandardBlock startNum={1} paras={[getIaCommonOpening(ioText, iaDocLong), getIaLeadIn("suspensionOfSentence", { io: ioText, docNoun: iaDocShort, partyNoun, multiPet, multiRes })]} />
          <ApplicationInputCard label="Grounds for Suspension of Sentence">
            <IaGroundTable name="standardIas.suspensionOfSentence.grounds" />
          </ApplicationInputCard>
          <StandardBlock startNum={3} paras={commonClosing} />
          <StandardPrayerBlock id="suspensionOfSentence" num={5} opts={{ io: ioText, partyNoun, multiPet, multiRes }} />
        </ApplicationSheet>
      );
    }

    if (secId === "ot") {
      return (
        <ApplicationSheet>
          <ApplicationHeader
            title={`Application for Exemption from Filing Official Translation(s) of ${otReason || "Annexures"}`}
            badge="Auto-included"
            badgeTooltip="Auto-included because translated annexures are present in this matter"
          />
          <StandardBlock startNum={1} paras={[getIaCommonOpening(ioText, iaDocLong)]} />
          <ApplicationInputCard label="Reason for Not Obtaining Official Translation(s)" hint="(optional)">
            <FormField
              control={form.control}
              name="standardIas.exemptionOfficialTranslation.userReason"
              render={({ field }) => (
                <FormItem>
                  <FormControl><Textarea {...field} className="text-xs" placeholder="e.g. in view of the urgency involved..." /></FormControl>
                </FormItem>
              )}
            />
          </ApplicationInputCard>
          <StandardBlock startNum={2} paras={[getIaLeadIn("exemptionOfficialTranslation", { annexureList: otReason as string, otUserReason: otUserReason as string, partyNoun, multiPet, multiRes }), ...commonClosing]} />
          <StandardPrayerBlock id="exemptionOfficialTranslation" num={5} opts={{ annexureList: otReason as string, partyNoun, multiPet, multiRes }} />
        </ApplicationSheet>
      );
    }

    if (secId === "ad") {
      return (
        <ApplicationSheet>
          <ApplicationHeader
            title={titleFor("additionalDocuments")}
            badge="Auto-included"
            badgeTooltip={`Auto-included — ${adCount} document${adCount !== 1 ? "s" : ""} marked as Additional Document (AD)`}
          />
          <StandardBlock startNum={1} paras={[getIaCommonOpening(ioText, iaDocLong), getIaLeadIn("additionalDocuments", { docNoun: iaDocShort, partyNoun, multiPet, multiRes })]} />
          {adAnnexureEntries.length > 0 && (
            <div className="rounded-r-md border-l-2 border-primary/25 bg-muted/20 px-3 py-2 space-y-1 text-xs leading-relaxed text-foreground/80">
              {adAnnexureEntries.map((t, i) => (
                <div key={i} className="grid grid-cols-[1.4rem_1fr] gap-1 items-baseline">
                  <span className="font-medium text-muted-foreground select-none">{String.fromCharCode(65 + i)}.</span>
                  <p className="text-justify">{t}</p>
                </div>
              ))}
            </div>
          )}
          <ApplicationInputCard label="Additional Submissions / Grounds" hint="Numbered from Para 3 onwards">
            <AamTable name="standardIas.additionalDocumentsGrounds" defaultRows={3} labelMode="numeric" numericStart={3} />
          </ApplicationInputCard>
          <StandardBlock startNum={3 + adGroundsCount} paras={commonClosing} />
          <StandardPrayerBlock id="additionalDocuments" num={5 + adGroundsCount} opts={{ adRange, adCount, partyNoun, multiPet, multiRes }} />
        </ApplicationSheet>
      );
    }

    const customIdx = customIaFields.findIndex((f) => f.id === secId);
    if (customIdx !== -1) {
      return (
        <ApplicationSheet>
          <ApplicationInputCard label="Application Title">
            <FormField
              control={form.control}
              name={`customIas.${customIdx}.title`}
              render={({ field: tf }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      {...tf}
                      className="text-xs font-medium h-8"
                      placeholder="Application for..."
                    />
                  </FormControl>
                </FormItem>
              )}
            />
          </ApplicationInputCard>
          <StandardBlock startNum={1} paras={[getIaCommonOpening(ioText, iaDocLong)]} />
          <ApplicationInputCard label="Para 2 — Purpose of Application">
            <p className="text-xs text-muted-foreground">
              <span className="font-medium mr-1">2.</span>The present application is being filed by the {partyLabel}…
            </p>
            <FormField
              control={form.control}
              name={`customIas.${customIdx}.para2`}
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Textarea {...field} className="text-xs" placeholder="…continue the sentence (e.g. for seeking permission to …)" />
                  </FormControl>
                </FormItem>
              )}
            />
          </ApplicationInputCard>
          <StandardBlock startNum={3} paras={[getIaLeadIn("custom")]} />
          <ApplicationInputCard label="Grounds">
            <IaGroundTable name={`customIas.${customIdx}.grounds`} />
          </ApplicationInputCard>
          <StandardBlock startNum={4} paras={commonClosing} />
          <StandardBlock startNum={6} paras={[IA_PRAYER_LEAD]} />
          <ApplicationInputCard label="Prayers">
            <AamTable name={`customIas.${customIdx}.prayers`} />
          </ApplicationInputCard>
        </ApplicationSheet>
      );
    }

    return null;
  };

  const renderPaneHeaderRight = (secId: string) => {
    const customIdx = customIaFields.findIndex((f) => f.id === secId);
    if (customIdx === -1) return null;
    return (
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-5 w-5 text-muted-foreground hover:text-destructive cursor-pointer"
            title="Delete this custom IA"
            aria-label="Delete custom IA"
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this custom IA?</AlertDialogTitle>
            <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => removeCustomIa(customIdx)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  };

  return (
    <TooltipProvider>
      <PetitionPaneWorkspace<string>
        workspaceId={isAppealProject ? "appeal-ias" : "slp-ias"}
        sections={sections}
        defaultOpen={defaultOpen}
        showToolbar={true}
        revealTab="ias"
        revealField="subSection"
        ariaLabel="Applications"
        autoOpenSignal={autoOpenSignal}
        paneHeaderRight={renderPaneHeaderRight}
        pillBarExtra={
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => {
              if (!canEdit) return;
              appendCustomIa(customIaSchema.parse({}));
            }}
            title={canEdit ? "Add a custom Interlocutory Application" : "Read-only mode"}
            className="inline-flex items-center gap-0.5 h-[22px] px-1.5 rounded text-[10.5px] font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none whitespace-nowrap shrink-0"
          >
            <Plus className="h-3 w-3" />
            <span>Custom IA</span>
          </button>
        }
        renderSection={renderSection}
      />
    </TooltipProvider>
  );
}
