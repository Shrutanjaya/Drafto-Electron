"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useFieldArray, useFormContext, useWatch } from "react-hook-form";
import {
  BookOpen,
  Check,
  Eye,
  FilePenLine,
  Paperclip,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import type { DraftoProject } from "@/lib/schema";
import { lodTableItemSchema } from "@/lib/schema";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FormControl, FormField, FormItem } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DateInput } from "@/components/custom/date-input";
import { VaadiTable } from "@/components/custom/vaadi-table";
import { LoDTable } from "@/components/custom/lod-table";
import { AamTable } from "@/components/custom/aam-table";
import { PetitionPaneWorkspace, type WorkspaceSectionDef } from "@/components/custom/petition-pane-workspace";
import { ApplicationSheet, ApplicationHeader, ApplicationInputCard } from "@/components/custom/application-sheet";
import { PdfPreviewModal, type PdfPreviewTarget } from "@/components/dialogs/pdf-preview-modal";
import { pickFile } from "@/lib/utils/pick-file";
import { getWpFiledBy } from "@/lib/wp/wp-settings";
import { defaultPrayersForFiling } from "@/lib/project-defaults";
import { formatAnnexureLabel } from "@/lib/annex-prefix";
import {
  FILING_TYPES,
  resolveFilingFormat,
  recommendedAnnexureSeriesForFiling,
  filingTranslatedAnnexures,
  formatLabelList,
  effectiveIncludePrayers,
  effectiveIncludeCourtFee,
  type FilingTypeId,
} from "@/lib/filing/filing-helpers";
import { FIND_REVEAL_EVENT, getPendingReveal } from "@/lib/find-reveal";
import { cn } from "@/lib/utils";

const PANEL_H = "h-[calc(100vh-160px)]";
const stripHtml = (s: unknown) =>
  String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

function PillGroup<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-6 px-2.5 rounded-full border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap",
              active
                ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                : "border-border/80 bg-background text-muted-foreground hover:text-foreground hover:bg-muted/60"
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function SectionTogglePill({
  checked,
  label,
  hint,
  onToggle,
}: {
  checked: boolean;
  label: string;
  hint?: string;
  onToggle: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      title={hint}
      onClick={() => onToggle(!checked)}
      className={cn(
        "inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap",
        checked
          ? "border-primary/50 bg-primary/10 text-primary hover:bg-primary/15"
          : "border-dashed border-border bg-background text-muted-foreground hover:text-foreground hover:border-muted-foreground/50 hover:bg-muted/40"
      )}
    >
      {checked ? <Check className="h-3 w-3 shrink-0" /> : <Plus className="h-3 w-3 shrink-0 opacity-70" />}
      <span>{label}</span>
    </button>
  );
}

function CardBox({
  title,
  badge,
  subtitle,
  children,
}: {
  title: string;
  badge?: React.ReactNode;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border/75 bg-card p-3 space-y-2.5">
      <div>
        <div className="flex items-center gap-1.5">
          <h4 className="text-xs font-semibold text-foreground">{title}</h4>
          {badge}
        </div>
        {subtitle && <p className="text-[11px] text-muted-foreground mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

const FilingBetaChip = () => (
  <span className="inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 shrink-0">
    Beta
  </span>
);

function AuthoritiesPanel() {
  const form = useFormContext<DraftoProject>();
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "filing.authorities" as any,
    keyName: "_rhfId",
  });
  const watchedAuths: any[] = useWatch({ control: form.control, name: "filing.authorities" as any }) || [];
  const [preview, setPreview] = useState<PdfPreviewTarget | null>(null);

  const handleAttach = async (idx: number) => {
    const f = await pickFile();
    if (!f) return;
    form.setValue(`filing.authorities.${idx}.file` as any, f, { shouldDirty: true });
    form.setValue(`filing.authorities.${idx}.filePath` as any, (f as any).path, { shouldDirty: true });
  };

  const handleDetach = (idx: number) => {
    form.setValue(`filing.authorities.${idx}.file` as any, undefined, { shouldDirty: true });
    form.setValue(`filing.authorities.${idx}.filePath` as any, undefined, { shouldDirty: true });
  };

  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">
          Add judgments / authorities relied upon. Attach PDFs to include them in the merged paperbook with bookmarks.
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1 shrink-0 cursor-pointer"
          onClick={() =>
            append({
              id: `auth_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              citation: "",
              proposition: "",
            } as any)
          }
        >
          <Plus className="h-3.5 w-3.5" />
          Add Authority
        </Button>
      </div>

      {fields.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-muted/15 py-10 text-center space-y-2">
          <BookOpen className="h-6 w-6 text-muted-foreground/60 mx-auto" />
          <p className="text-xs text-muted-foreground">No authorities added yet.</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1 cursor-pointer"
            onClick={() =>
              append({
                id: `auth_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                citation: "",
                proposition: "",
              } as any)
            }
          >
            <Plus className="h-3.5 w-3.5" /> Add First Authority
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {fields.map((field: any, idx: number) => {
            const cur = watchedAuths[idx] || {};
            const hasPdf = cur?.file instanceof File || Boolean(cur?.filePath);
            const fName =
              cur?.file instanceof File
                ? cur.file.name
                : cur?.filePath
                  ? String(cur.filePath).split(/[\\/]/).pop()
                  : "";
            return (
              <div
                key={field.id || field._rhfId}
                className="rounded-md border border-border/80 bg-card p-2.5 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <span className="mt-1.5 text-[11px] font-semibold text-muted-foreground w-5 text-right shrink-0">
                    {idx + 1}.
                  </span>
                  <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-2 gap-2">
                    <FormField
                      control={form.control}
                      name={`filing.authorities.${idx}.citation` as any}
                      render={({ field: f }) => (
                        <FormItem className="space-y-0.5">
                          <label className="text-[10px] font-medium text-muted-foreground">
                            Case Name &amp; Citation
                          </label>
                          <FormControl>
                            <Input
                              {...f}
                              value={f.value ?? ""}
                              placeholder="e.g. Maneka Gandhi v. Union of India, (1978) 1 SCC 248"
                              className="h-7 text-xs"
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name={`filing.authorities.${idx}.proposition` as any}
                      render={({ field: f }) => (
                        <FormItem className="space-y-0.5">
                          <label className="text-[10px] font-medium text-muted-foreground">
                            Proposition / Relevant Paras
                          </label>
                          <FormControl>
                            <Textarea
                              {...f}
                              value={f.value ?? ""}
                              rows={1}
                              placeholder="e.g. Paras 7–14: Procedure under Art. 21 must be fair, just and reasonable"
                              className="min-h-[28px] py-1 text-xs"
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                  </div>
                  <div className="flex items-center gap-1 pt-4 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleAttach(idx)}
                      title={hasPdf ? `Attached: ${fName} (click to replace)` : "Attach judgment PDF"}
                      className={cn(
                        "h-7 px-2 rounded border inline-flex items-center gap-1 text-[11px] cursor-pointer transition-colors",
                        hasPdf
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25"
                          : "border-border text-muted-foreground hover:text-primary hover:bg-muted"
                      )}
                    >
                      <Paperclip className="h-3 w-3" />
                      <span>{hasPdf ? "PDF" : "Attach"}</span>
                    </button>
                    {hasPdf && (
                      <>
                        <button
                          type="button"
                          title={`Preview ${fName}`}
                          onClick={() =>
                            setPreview({
                              title: `Authority ${idx + 1} — ${cur.citation || fName}`,
                              file: cur.file instanceof File ? cur.file : null,
                              filePath: cur.filePath || null,
                            })
                          }
                          className="h-7 w-7 rounded border border-border inline-flex items-center justify-center text-muted-foreground hover:text-primary hover:bg-muted cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Detach PDF"
                          onClick={() => handleDetach(idx)}
                          className="h-7 w-7 rounded inline-flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive cursor-pointer"
                      onClick={() => remove(idx)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <PdfPreviewModal target={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

export function ExistingFilingWorkspace() {
  const form = useFormContext<DraftoProject>();

  const watchedFiling = useWatch({ control: form.control, name: "filing" as any }) as DraftoProject["filing"] | undefined;
  const watchedPetitioners = useWatch({ control: form.control, name: "petitioners" }) || [];
  const watchedRespondents = useWatch({ control: form.control, name: "respondents" }) || [];
  const watchedCaseType = useWatch({ control: form.control, name: "caseType" });
  const watchedAdvocate = useWatch({ control: form.control, name: "advocate" });
  const watchedWpAdvocate = useWatch({ control: form.control, name: "wp.advocate" });
  const watchedDeponent = useWatch({ control: form.control, name: "deponent" });
  const watchedLod = useWatch({ control: form.control, name: "listOfDates" }) || [];

  const liveSnapshot = useMemo(
    () =>
      ({
        ...form.getValues(),
        caseType: watchedCaseType,
        petitioners: watchedPetitioners,
        respondents: watchedRespondents,
        advocate: watchedAdvocate,
        deponent: watchedDeponent,
        listOfDates: watchedLod,
        filing: watchedFiling,
      }) as DraftoProject,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [watchedCaseType, watchedPetitioners, watchedRespondents, watchedAdvocate, watchedDeponent, watchedLod, watchedFiling]
  );

  const fmt = useMemo(() => resolveFilingFormat(liveSnapshot), [liveSnapshot]);
  const translatedList = useMemo(() => filingTranslatedAnnexures(liveSnapshot), [liveSnapshot]);
  const fl = watchedFiling || ({} as DraftoProject["filing"]);
  const includePrayers = effectiveIncludePrayers(liveSnapshot);
  const includeCourtFee = effectiveIncludeCourtFee(liveSnapshot);

  const [draftAutoOpenSignal, setDraftAutoOpenSignal] = useState<{ id: "body" | "paraWise" | "prayers" | "listOfDates" | "authorities" | "otIa"; seq: number } | null>(null);
  const draftAutoOpenSeqRef = useRef(0);

  const isUntouchedStarterPrayers = (rows: any[] | undefined): boolean => {
    const filled = (rows || []).map((p) => stripHtml(p?.particulars)).filter(Boolean);
    if (filled.length === 0) return true;
    const starterPatterns = [
      /^Dismiss the present .+ as being devoid of any merit;\s*and$/i,
      /^Dismiss the present Petition with exemplary costs;\s*and$/i,
      /^Allow the present .+ in terms of the prayers made therein;\s*and$/i,
      /^Allow the present .+;\s*and$/i,
      /^Take the present Additional Affidavit and accompanying documents on record;\s*and$/i,
      /^Pass appropriate orders in the captioned .+ in terms of the submissions made hereinabove;\s*and$/i,
      /^Pass any such other or further order\(s\) as this .+ may deem fit and proper/i,
    ];
    return filled.every((line) => starterPatterns.some((re) => re.test(line)));
  };

  const setPrayersEnabled = (enabled: boolean, autoOpen = false) => {
    form.setValue("filing.includePrayers" as any, enabled, { shouldDirty: true });
    if (enabled) {
      const current = form.getValues("filing.prayers") || [];
      if (isUntouchedStarterPrayers(current)) {
        form.setValue(
          "filing.prayers" as any,
          defaultPrayersForFiling(fmt.filingType, fmt.courtPhrase, fmt.mainDocumentType, fmt.appTitleWord),
          { shouldDirty: true }
        );
      }
      if (autoOpen) {
        draftAutoOpenSeqRef.current += 1;
        setDraftAutoOpenSignal({ id: "prayers", seq: draftAutoOpenSeqRef.current });
      }
    }
  };

  const [tab, setTab] = useState<"case" | "draft">(() => {
    const vals = form.getValues();
    const ready = Boolean(
      vals.filing?.mainCaseNumber?.trim() &&
        vals.petitioners?.some((p) => p?.name?.trim()) &&
        vals.respondents?.some((r) => r?.name?.trim())
    );
    return ready ? "draft" : "case";
  });
  const [visited, setVisited] = useState<Set<string>>(() => new Set([tab]));
  const handleTabChange = (next: "case" | "draft") => {
    setTab(next);
    setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
  };

  useEffect(() => {
    const applyPending = () => {
      const p = getPendingReveal();
      if (!p) return;
      if (p.tab === "case" || p.tab === "draft") handleTabChange(p.tab);
    };
    const tabOrder: Array<"case" | "draft"> = ["case", "draft"];
    const onSwitchTab = (e: Event) => {
      const idx = (e as CustomEvent)?.detail?.index;
      if (typeof idx === "number" && tabOrder[idx]) handleTabChange(tabOrder[idx]);
    };
    const onReset = () => {
      const vals = form.getValues();
      const ready = Boolean(
        vals.filing?.mainCaseNumber?.trim() &&
          vals.petitioners?.some((p) => p?.name?.trim()) &&
          vals.respondents?.some((r) => r?.name?.trim())
      );
      const landing = ready ? "draft" : "case";
      setTab(landing);
      setVisited(new Set([landing]));
    };
    window.addEventListener(FIND_REVEAL_EVENT, applyPending);
    window.addEventListener("drafto-switch-tab", onSwitchTab);
    window.addEventListener("drafto-reset-history", onReset);
    applyPending();
    return () => {
      window.removeEventListener(FIND_REVEAL_EVENT, applyPending);
      window.removeEventListener("drafto-switch-tab", onSwitchTab);
      window.removeEventListener("drafto-reset-history", onReset);
    };
  }, [form]);

  // Smart auto-default of Respondent R- vs R1-/R2- series when side/mode/number changes
  // (skipped once user explicitly chooses a custom series override).
  const autoApplyRecommendedSeries = (next: {
    filingType?: FilingTypeId;
    filingSide?: "petitioner" | "respondent";
    filingPartyMode?: "sole" | "all" | "specific" | "custom";
    filingPartyNumber?: number;
  }) => {
    const cur = form.getValues("filing");
    if (cur?.annexureSeriesManuallySet) return;
    const rec = recommendedAnnexureSeriesForFiling({
      filingType: next.filingType ?? cur.filingType,
      filingSide: next.filingSide ?? cur.filingSide,
      filingPartyMode: next.filingPartyMode ?? cur.filingPartyMode,
      filingPartyNumber: next.filingPartyNumber ?? cur.filingPartyNumber,
      respondentCount: (form.getValues("respondents") || []).filter((r) => r?.name?.trim()).length,
      sourceSeriesStyle: cur.forumPreset === "CAT" ? "A" : undefined,
    });
    form.setValue("filing.annexureSeries" as any, rec.style, { shouldDirty: true });
    form.setValue("filing.annexureRespondentNo" as any, rec.respondentNo, { shouldDirty: true });
  };

  const handleFilingTypeChange = (nextType: FilingTypeId) => {
    form.setValue("filing.filingType" as any, nextType, { shouldDirty: true });
    // Smart side default when switching between Counter-Affidavit and Rejoinder
    const nextSide =
      nextType === "counterAffidavit"
        ? "respondent"
        : nextType === "rejoinder"
          ? "petitioner"
          : form.getValues("filing.filingSide");
    form.setValue("filing.filingSide" as any, nextSide, { shouldDirty: true });

    if (nextType === "counterAffidavit" || nextType === "rejoinder") {
      if ((form.getValues("filing.paraWiseRows") || []).length === 0) {
        form.setValue("filing.paraWiseRows" as any, [lodTableItemSchema.parse({ date: "Para 1" })], {
          shouldDirty: true,
        });
      }
      form.setValue("filing.includeParaWise" as any, true, { shouldDirty: true });
    }
    const meta = FILING_TYPES[nextType];
    form.setValue("filing.includePrayers" as any, meta.defaultIncludePrayers, { shouldDirty: true });
    form.setValue("filing.includeCourtFee" as any, meta.defaultIncludeCourtFee, { shouldDirty: true });

    const currentPrayers = form.getValues("filing.prayers") || [];
    if (isUntouchedStarterPrayers(currentPrayers)) {
      form.setValue(
        "filing.prayers" as any,
        meta.defaultIncludePrayers
          ? defaultPrayersForFiling(nextType, fmt.courtPhrase, fmt.mainDocumentType, fmt.appTitleWord)
          : [],
        { shouldDirty: true }
      );
    }
    autoApplyRecommendedSeries({ filingType: nextType, filingSide: nextSide });
  };

  const handleForumPresetChange = (preset: "SC" | "DHC" | "CAT" | "Custom") => {
    form.setValue("filing.forumPreset" as any, preset, { shouldDirty: true });
    if (preset === "SC") {
      form.setValue("filing.applicationTerm" as any, "IA", { shouldDirty: true });
      form.setValue("filing.petitionerNoun" as any, "Petitioner", { shouldDirty: true });
      form.setValue("filing.respondentNoun" as any, "Respondent", { shouldDirty: true });
    } else if (preset === "DHC") {
      form.setValue("filing.applicationTerm" as any, "CM", { shouldDirty: true });
      form.setValue("filing.petitionerNoun" as any, "Petitioner", { shouldDirty: true });
      form.setValue("filing.respondentNoun" as any, "Respondent", { shouldDirty: true });
    } else if (preset === "CAT") {
      form.setValue("filing.applicationTerm" as any, "MA", { shouldDirty: true });
      form.setValue("filing.petitionerNoun" as any, "Applicant", { shouldDirty: true });
      form.setValue("filing.respondentNoun" as any, "Respondent", { shouldDirty: true });
    }
  };

  const handleFillDeponentFromFilingParty = () => {
    const sideArr = fmt.filingSide === "petitioner" ? form.getValues("petitioners") : form.getValues("respondents");
    const idx =
      fl.filingPartyMode === "specific" ? Math.max(0, (fl.filingPartyNumber || 1) - 1) : 0;
    const party = sideArr?.[idx] || sideArr?.[0];
    if (!party) return;
    if (party.name) form.setValue("deponent.name", party.name, { shouldDirty: true });
    if (party.address) form.setValue("deponent.address", party.address, { shouldDirty: true });
    form.setValue("deponent.role", fmt.filingPartyLabel, { shouldDirty: true });
  };

  const annexPreview1 = formatAnnexureLabel(1, fmt.annexureSeries, false);
  const annexPreview2 = formatAnnexureLabel(2, fmt.annexureSeries, false);

  const petHeaderPreview = (() => {
    const valid = (watchedPetitioners || []).filter((p: any) => p?.name?.trim());
    if (valid.length === 0) return `[${fmt.party1} Name]`;
    if (valid.length === 1) {
      return fl.shortCausePetitionerSuffix
        ? `${valid[0].name.trim()} ${fl.shortCausePetitionerSuffix}`
        : valid[0].name.trim();
    }
    return valid.length === 2 ? `${valid[0].name.trim()} & Anr.` : `${valid[0].name.trim()} & Ors.`;
  })();

  const resHeaderPreview = (() => {
    const valid = (watchedRespondents || []).filter((r: any) => r?.name?.trim());
    if (valid.length === 0) return `[${fmt.party2} Name]`;
    if (valid.length === 1) {
      return fl.shortCauseRespondentSuffix
        ? `${valid[0].name.trim()} ${fl.shortCauseRespondentSuffix}`
        : valid[0].name.trim();
    }
    return valid.length === 2 ? `${valid[0].name.trim()} & Anr.` : `${valid[0].name.trim()} & Ors.`;
  })();

  // ── CASE & PARTIES TAB PANES ──────────────────────────────────────────────

  const setupPane = (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_330px] gap-3 items-start text-xs pb-6">
      <div className="space-y-3 min-w-0">
        {/* 1. Filing Type */}
        <CardBox
          title="What are you filing?"
          badge={<FilingBetaChip />}
          subtitle={fmt.meta.description}
        >
          <PillGroup<FilingTypeId>
            value={fmt.filingType}
            onChange={handleFilingTypeChange}
            options={[
              { value: "ia", label: "IA / CM / MA" },
              { value: "counterAffidavit", label: "Counter-Affidavit / Reply" },
              { value: "rejoinder", label: "Rejoinder Affidavit" },
              { value: "additionalAffidavit", label: "Additional Affidavit" },
              { value: "writtenSubmissions", label: "Written Submissions" },
            ]}
          />
        </CardBox>

        {/* 2. Court / Forum & Existing Case Number */}
        <CardBox
          title="Court / Forum & Existing Case Number"
          subtitle="Printed verbatim in the cause title of your filing, affidavit, and Index."
        >
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PillGroup<"SC" | "DHC" | "CAT" | "Custom">
                value={fmt.forumPreset}
                onChange={handleForumPresetChange}
                options={[
                  { value: "SC", label: "Supreme Court" },
                  { value: "DHC", label: "Delhi High Court" },
                  { value: "CAT", label: "CAT" },
                  { value: "Custom", label: "Custom Court / Tribunal" },
                ]}
              />
              {fmt.forumPreset !== "Custom" && fmt.forumPreset !== "CAT" && (
                <FormField
                  control={form.control}
                  name="caseType"
                  render={({ field }) => (
                    <SegmentedControl
                      size="xs"
                      value={field.value || "Civil"}
                      onChange={field.onChange}
                      options={[
                        { value: "Civil", label: "Civil" },
                        { value: "Criminal", label: "Criminal" },
                      ]}
                    />
                  )}
                />
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {(fmt.forumPreset === "Custom" || fmt.forumPreset === "CAT") && (
                <FormField
                  control={form.control}
                  name={"filing.mainCourtName" as any}
                  render={({ field }) => (
                    <FormItem className="md:col-span-2 space-y-1">
                      <label className="text-[11px] font-medium">
                        {fmt.forumPreset === "CAT" ? "CAT Bench Name" : "Court / Forum Name *"}
                      </label>
                      <FormControl>
                        <Input
                          {...field}
                          value={field.value ?? ""}
                          placeholder={
                            fmt.forumPreset === "CAT"
                              ? "Central Administrative Tribunal, Principal Bench, New Delhi"
                              : "e.g. High Court of Judicature at Bombay / NCLT Mumbai Bench"
                          }
                          className="h-8 text-xs"
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}

              <FormField
                control={form.control}
                name={"filing.mainCaseNumber" as any}
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <label className="text-[11px] font-medium">Existing Case Number *</label>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder="e.g. SLP (C) No. 12345 of 2026 / W.P. (C) No. 4567/2026"
                        className="h-8 text-xs"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name={"filing.mainCaseJurisdiction" as any}
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <label className="text-[11px] font-medium">Jurisdiction Line (optional)</label>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder={
                          fmt.forumPreset === "SC"
                            ? "Civil Appellate Jurisdiction (auto)"
                            : fmt.forumPreset === "DHC"
                              ? "Extraordinary Civil Writ Jurisdiction (auto)"
                              : "Leave blank to omit jurisdiction line"
                        }
                        className="h-8 text-xs"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              {fmt.forumPreset === "Custom" && (
                <>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">Court Salutation</label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <FormField
                        control={form.control}
                        name={"filing.salutationHonorific" as any}
                        render={({ field }) => (
                          <PillGroup
                            value={field.value || "Hon'ble"}
                            onChange={field.onChange}
                            options={[
                              { value: "Hon'ble", label: "Hon’ble" },
                              { value: "Ld.", label: "Ld." },
                              { value: "custom", label: "Custom" },
                            ]}
                          />
                        )}
                      />
                      {fl.salutationHonorific === "custom" && (
                        <FormField
                          control={form.control}
                          name={"filing.salutationHonorificCustom" as any}
                          render={({ field }) => (
                            <Input {...field} value={field.value ?? ""} placeholder="Honorific" className="h-6 w-28 text-xs" />
                          )}
                        />
                      )}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">Forum Noun</label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <FormField
                        control={form.control}
                        name={"filing.forumNoun" as any}
                        render={({ field }) => (
                          <PillGroup
                            value={field.value || "Court"}
                            onChange={field.onChange}
                            options={[
                              { value: "Court", label: "Court" },
                              { value: "Tribunal", label: "Tribunal" },
                              { value: "Commission", label: "Commission" },
                              { value: "Authority", label: "Authority" },
                              { value: "Ombudsman", label: "Ombudsman" },
                              { value: "custom", label: "Custom" },
                            ]}
                          />
                        )}
                      />
                      {fl.forumNoun === "custom" && (
                        <FormField
                          control={form.control}
                          name={"filing.forumNounCustom" as any}
                          render={({ field }) => (
                            <Input {...field} value={field.value ?? ""} placeholder="Forum" className="h-6 w-28 text-xs" />
                          )}
                        />
                      )}
                    </div>
                  </div>
                  <FormField
                    control={form.control}
                    name={"filing.petitionerNoun" as any}
                    render={({ field }) => (
                      <FormItem className="space-y-1">
                        <label className="text-[11px] font-medium">Side 1 Designation</label>
                        <FormControl>
                          <Input {...field} value={field.value ?? ""} placeholder="Petitioner / Appellant / Claimant" className="h-7 text-xs" />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={"filing.respondentNoun" as any}
                    render={({ field }) => (
                      <FormItem className="space-y-1">
                        <label className="text-[11px] font-medium">Side 2 Designation</label>
                        <FormControl>
                          <Input {...field} value={field.value ?? ""} placeholder="Respondent / Opposite Party / Defendant" className="h-7 text-xs" />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </>
              )}
            </div>
          </div>
        </CardBox>

        {/* 3. Filing Party & Smart Annexure Labelling */}
        <CardBox
          title="Filing Party & Annexure Series"
          subtitle={`Filing as: ${fmt.filingPartyLabel} · Live annexures: ${annexPreview1}, ${annexPreview2}`}
        >
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground block">Filed on Behalf Of</label>
                <PillGroup<"petitioner" | "respondent">
                  value={fmt.filingSide}
                  onChange={(v) => {
                    form.setValue("filing.filingSide" as any, v, { shouldDirty: true });
                    autoApplyRecommendedSeries({ filingSide: v });
                  }}
                  options={[
                    { value: "petitioner", label: fmt.party1 },
                    { value: "respondent", label: fmt.party2 },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground block">Party Scope</label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <PillGroup<"sole" | "all" | "specific" | "custom">
                    value={fl.filingPartyMode || "sole"}
                    onChange={(v) => {
                      form.setValue("filing.filingPartyMode" as any, v, { shouldDirty: true });
                      autoApplyRecommendedSeries({ filingPartyMode: v });
                    }}
                    options={[
                      { value: "sole", label: "Sole" },
                      { value: "all", label: "All" },
                      { value: "specific", label: "Specific No." },
                      { value: "custom", label: "Custom" },
                    ]}
                  />
                  {fl.filingPartyMode === "specific" && (
                    <Input
                      type="number"
                      min={1}
                      max={99}
                      value={fl.filingPartyNumber ?? 1}
                      onChange={(e) => {
                        const n = Math.max(1, parseInt(e.target.value || "1", 10) || 1);
                        form.setValue("filing.filingPartyNumber" as any, n, { shouldDirty: true });
                        autoApplyRecommendedSeries({ filingPartyNumber: n });
                      }}
                      className="h-6 w-14 text-xs text-center"
                      title="Party Number (e.g. 2 for Respondent No. 2)"
                    />
                  )}
                  {fl.filingPartyMode === "custom" && (
                    <FormField
                      control={form.control}
                      name={"filing.filingPartyCustomLabel" as any}
                      render={({ field }) => (
                        <Input
                          {...field}
                          value={field.value ?? ""}
                          placeholder="e.g. Respondent Nos. 2 & 3 / Intervenor"
                          className="h-6 w-52 text-xs"
                        />
                      )}
                    />
                  )}
                </div>
              </div>
            </div>

            {fmt.filingType === "rejoinder" && (
              <FormField
                control={form.control}
                name={"filing.replyingToLabel" as any}
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <label className="text-[11px] font-medium">Replying to Counter-Affidavit of (optional)</label>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder="e.g. Respondent No. 1 (Union of India)"
                        className="h-7 text-xs max-w-md"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            )}

            {/* Annexure Series */}
            <div className="pt-2 border-t border-border/50 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Annexure Series (Sole Respondent: R-1 · Multi-Respondent: R1-1 / R2-1)
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-muted-foreground">Start at #:</span>
                  <Input
                    type="number"
                    min={1}
                    max={9999}
                    value={fl.annexureStartNumber ?? 1}
                    onChange={(e) =>
                      form.setValue(
                        "filing.annexureStartNumber" as any,
                        Math.max(1, parseInt(e.target.value || "1", 10) || 1),
                        { shouldDirty: true }
                      )
                    }
                    className="h-6 w-16 text-xs text-center"
                    title="Continue annexure numbering from main petition (e.g. 46 -> A-46)"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <PillGroup<DraftoProject["filing"]["annexureSeries"]>
                  value={fl.annexureSeries || "R"}
                  onChange={(v) => {
                    form.setValue("filing.annexureSeries" as any, v, { shouldDirty: true });
                    form.setValue("filing.annexureSeriesManuallySet" as any, true, { shouldDirty: true });
                  }}
                  options={[
                    { value: "R", label: "R-1, R-2" },
                    { value: "R-num", label: `R${fl.annexureRespondentNo || 1}-1, R${fl.annexureRespondentNo || 1}-2` },
                    { value: "RJ", label: "RJ-1, RJ-2" },
                    { value: "A", label: "A-1, A-2" },
                    { value: "P", label: "P-1, P-2" },
                    { value: "numeric", label: "Annexure-1" },
                    { value: "alpha", label: "Annexure-A" },
                    { value: "custom", label: "Custom…" },
                  ]}
                />
                {fl.annexureSeries === "R-num" && (
                  <div className="inline-flex items-center gap-1">
                    <span className="text-[11px] text-muted-foreground">Resp. No.:</span>
                    <Input
                      type="number"
                      min={1}
                      max={99}
                      value={fl.annexureRespondentNo ?? 1}
                      onChange={(e) => {
                        form.setValue(
                          "filing.annexureRespondentNo" as any,
                          Math.max(1, parseInt(e.target.value || "1", 10) || 1),
                          { shouldDirty: true }
                        );
                        form.setValue("filing.annexureSeriesManuallySet" as any, true, { shouldDirty: true });
                      }}
                      className="h-6 w-14 text-xs text-center"
                    />
                  </div>
                )}
                {fl.annexureSeries === "custom" && (
                  <FormField
                    control={form.control}
                    name={"filing.annexureCustomPrefix" as any}
                    render={({ field }) => (
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder="e.g. CA, R1/, Ex."
                        className="h-6 w-36 text-xs"
                      />
                    )}
                  />
                )}
              </div>
            </div>
          </div>
        </CardBox>

        {/* 4. Optional Sections & Paperbook Extras */}
        <CardBox
          title="Sections & Paperbook Options"
          subtitle="Click any pill to include or omit optional sections — panes, Index, and PDF update immediately."
        >
          <div className="space-y-2.5">
            {fmt.filingType !== "ia" && (
              <div className="space-y-1.5">
                <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground block">
                  Document Sections
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(fmt.filingType === "counterAffidavit" || fmt.filingType === "rejoinder") && (
                    <>
                      <SectionTogglePill
                        checked={fl.includeStandardBody !== false}
                        label="Standard / Preliminary Submissions"
                        onToggle={(next) =>
                          form.setValue("filing.includeStandardBody" as any, next, { shouldDirty: true })
                        }
                      />
                      <SectionTogglePill
                        checked={Boolean(fl.includeParaWise)}
                        label={fmt.filingType === "rejoinder" ? "Para-wise Rejoinder" : "Para-wise Reply"}
                        onToggle={(next) => {
                          form.setValue("filing.includeParaWise" as any, next, { shouldDirty: true });
                          if (next && (form.getValues("filing.paraWiseRows") || []).length === 0) {
                            form.setValue(
                              "filing.paraWiseRows" as any,
                              [lodTableItemSchema.parse({ date: "Para 1" })],
                              { shouldDirty: true }
                            );
                          }
                        }}
                      />
                    </>
                  )}
                  {fmt.meta.supportsListOfDates && (
                    <SectionTogglePill
                      checked={Boolean(fl.includeListOfDates)}
                      label="List of Dates"
                      onToggle={(next) =>
                        form.setValue("filing.includeListOfDates" as any, next, { shouldDirty: true })
                      }
                    />
                  )}
                  {fmt.meta.supportsAuthorities && (
                    <SectionTogglePill
                      checked={Boolean(fl.includeAuthorities)}
                      label="Compilation of Authorities"
                      onToggle={(next) =>
                        form.setValue("filing.includeAuthorities" as any, next, { shouldDirty: true })
                      }
                    />
                  )}
                  <SectionTogglePill
                    checked={includePrayers}
                    label="Prayers"
                    hint="Optional — most replies, rejoinders, additional affidavits and written submissions omit a prayer clause"
                    onToggle={(next) => setPrayersEnabled(next)}
                  />
                </div>
              </div>
            )}

            <div className={cn("space-y-1.5", fmt.filingType !== "ia" && "pt-2 border-t border-border/50")}>
              <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground block">
                Paperbook &amp; Index Extras
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <SectionTogglePill
                  checked={Boolean(fl.includeVakalatnama)}
                  label="Vakalatnama"
                  hint="Include Vakalatnama in Index and PDF Paperbook (e.g. entering appearance)"
                  onToggle={(next) =>
                    form.setValue("filing.includeVakalatnama" as any, next, { shouldDirty: true })
                  }
                />
                <SectionTogglePill
                  checked={includeCourtFee}
                  label="Court Fee"
                  hint={
                    fmt.filingType === "ia"
                      ? "Included by default for Applications — click to omit if exempt"
                      : "Optional — include a Court Fee slot in the Index and PDF Paperbook"
                  }
                  onToggle={(next) =>
                    form.setValue("filing.includeCourtFee" as any, next, { shouldDirty: true })
                  }
                />
              </div>
            </div>
          </div>
        </CardBox>
      </div>

      {/* ── Sticky Live Header Preview ── */}
      <div className="xl:sticky xl:top-2 space-y-2">
        <div className="rounded-lg border border-border bg-white dark:bg-slate-950 p-4 shadow-xs space-y-2.5 text-slate-900 dark:text-slate-100">
          <div className="flex items-center justify-between border-b border-border/60 pb-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Live Filing Header
            </span>
            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
              {fmt.meta.shortLabel}
            </span>
          </div>

          <div className="font-serif text-center space-y-1 py-1 leading-snug">
            <p className="text-[11.5px] font-bold tracking-wide">
              {fmt.courtHeaderLine || "IN THE [COURT / FORUM NAME]"}
            </p>
            {fmt.jurisdiction ? (
              <p className="text-[10.5px] italic text-slate-700 dark:text-slate-300">
                {fmt.jurisdiction}
              </p>
            ) : null}
            {fmt.filingType === "ia" && (
              <>
                <p className="text-[11px] font-bold">
                  {fmt.appNoPrefix} NO. ______ OF {new Date().getFullYear()}
                </p>
                <p className="text-[10px] font-bold">IN</p>
              </>
            )}
            <p className="text-[11px] font-bold">{fmt.mainCaseLine}</p>
          </div>

          <div className="font-serif text-[10.5px] space-y-1 pt-1 border-t border-dashed border-border/60">
            <p className="font-medium">IN THE MATTER OF:</p>
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate font-medium">{petHeaderPreview}</span>
              <span className="shrink-0 text-slate-600 dark:text-slate-400">…{fmt.party1}</span>
            </div>
            <p className="text-center text-[10px] italic text-slate-500">Versus</p>
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate font-medium">{resHeaderPreview}</span>
              <span className="shrink-0 text-slate-600 dark:text-slate-400">…{fmt.party2}</span>
            </div>
          </div>

          <div className="pt-1.5 border-t border-border/60 font-serif text-center">
            <p className="text-[10.5px] font-bold uppercase tracking-tight leading-snug">
              {fmt.mainTitle}
            </p>
          </div>

          <div className="pt-1.5 border-t border-border/60 flex flex-wrap gap-1 text-[10px] text-muted-foreground">
            <span className="rounded bg-muted px-1.5 py-0.5">
              Annexures: <strong className="text-foreground">{annexPreview1}</strong>
            </span>
            <span className="rounded bg-muted px-1.5 py-0.5">
              Affidavit: <strong className="text-foreground">{fmt.needsDeponent ? "Yes" : "No (Counsel signed)"}</strong>
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  const partiesPane = (
    <div className="space-y-3 text-xs">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold">{fmt.party1Plural}</p>
            {(watchedPetitioners || []).filter((p: any) => p?.name?.trim()).length <= 1 && (
              <FormField
                control={form.control}
                name={"filing.shortCausePetitionerSuffix" as any}
                render={({ field }) => (
                  <SegmentedControl
                    size="xs"
                    value={field.value || ""}
                    onChange={field.onChange}
                    options={[
                      { value: "", label: "Sole" },
                      { value: "& Anr.", label: "& Anr." },
                      { value: "& Ors.", label: "& Ors." },
                    ]}
                  />
                )}
              />
            )}
          </div>
          <VaadiTable name="petitioners" showPosition={false} />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold">{fmt.party2Plural}</p>
            {(watchedRespondents || []).filter((r: any) => r?.name?.trim()).length <= 1 && (
              <FormField
                control={form.control}
                name={"filing.shortCauseRespondentSuffix" as any}
                render={({ field }) => (
                  <SegmentedControl
                    size="xs"
                    value={field.value || ""}
                    onChange={field.onChange}
                    options={[
                      { value: "", label: "Sole" },
                      { value: "& Anr.", label: "& Anr." },
                      { value: "& Ors.", label: "& Ors." },
                    ]}
                  />
                )}
              />
            )}
          </div>
          <VaadiTable name="respondents" showPosition={false} />
        </div>
      </div>
    </div>
  );

  const advocatePane = fmt.isSc ? (
    <div className="space-y-4 max-w-xl text-xs">
      <div className="pb-2 border-b">
        <h3 className="font-semibold text-sm">Advocate-on-Record (Supreme Court)</h3>
        <p className="text-muted-foreground text-xs">
          Printed on the &ldquo;Filed by&rdquo; block for the {fmt.filingPartyLabel}.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <FormField
          control={form.control}
          name="advocate.aorName"
          render={({ field }) => (
            <FormItem className="space-y-1">
              <label className="text-xs font-medium">Advocate-on-Record Name *</label>
              <FormControl>
                <Input {...field} value={field.value ?? ""} placeholder="e.g. Shrutanjaya Bhardwaj" className="h-8 text-xs" />
              </FormControl>
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="advocate.aorCode"
          render={({ field }) => (
            <FormItem className="space-y-1">
              <label className="text-xs font-medium">AoR Code</label>
              <FormControl>
                <Input {...field} value={field.value ?? ""} placeholder="e.g. 3456" className="h-8 text-xs" />
              </FormControl>
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="advocate.filingPlace"
          render={({ field }) => (
            <FormItem className="space-y-1">
              <label className="text-xs font-medium">Filing Place</label>
              <FormControl>
                <Input {...field} value={field.value ?? ""} placeholder="New Delhi" className="h-8 text-xs" />
              </FormControl>
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="advocate.filingDate"
          render={({ field }) => (
            <FormItem className="space-y-1">
              <label className="text-xs font-medium">Filing Date</label>
              <FormControl>
                <DateInput value={field.value as Date} onChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />
      </div>
    </div>
  ) : (
    <div className="space-y-4 max-w-2xl text-xs">
      <div className="flex items-center justify-between pb-2 border-b">
        <div>
          <h3 className="font-semibold text-sm">Advocate Details (&ldquo;Filed by&rdquo; Block)</h3>
          <p className="text-muted-foreground text-xs">
            Printed on the &ldquo;Filed by&rdquo; block and Vakalatnama for the {fmt.filingPartyLabel}.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1 cursor-pointer"
          onClick={() => {
            const fb = getWpFiledBy();
            form.setValue("wp.advocate.name", fb.name, { shouldDirty: true });
            form.setValue("wp.advocate.firm", fb.firm, { shouldDirty: true });
            form.setValue("wp.advocate.address", fb.address, { shouldDirty: true });
            form.setValue("wp.advocate.enrolmentNo", fb.enrolmentNo, { shouldDirty: true });
            form.setValue("wp.advocate.email", fb.email, { shouldDirty: true });
            form.setValue("wp.advocate.phone", fb.phone, { shouldDirty: true });
          }}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset to Defaults
        </Button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <FormField control={form.control} name="wp.advocate.name" render={({ field }) => (
          <FormItem className="space-y-1"><label className="text-xs font-medium">Advocate Name *</label><Input {...field} value={field.value ?? ""} className="h-8 text-xs" /></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.firm" render={({ field }) => (
          <FormItem className="space-y-1"><label className="text-xs font-medium">Firm / Chamber</label><Input {...field} value={field.value ?? ""} className="h-8 text-xs" /></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.enrolmentNo" render={({ field }) => (
          <FormItem className="space-y-1"><label className="text-xs font-medium">Enrolment No.</label><Input {...field} value={field.value ?? ""} className="h-8 text-xs" /></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.phone" render={({ field }) => (
          <FormItem className="space-y-1"><label className="text-xs font-medium">Phone</label><Input {...field} value={field.value ?? ""} className="h-8 text-xs" /></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.email" render={({ field }) => (
          <FormItem className="md:col-span-2 space-y-1"><label className="text-xs font-medium">Email</label><Input {...field} value={field.value ?? ""} className="h-8 text-xs" /></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.address" render={({ field }) => (
          <FormItem className="md:col-span-2 space-y-1"><label className="text-xs font-medium">Office / Chamber Address *</label><Textarea {...field} value={field.value ?? ""} rows={2} className="text-xs" /></FormItem>
        )} />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t">
        <FormField control={form.control} name="advocate.filingPlace" render={({ field }) => (
          <FormItem className="space-y-1"><label className="text-xs font-medium">Filing Place</label><Input {...field} value={field.value ?? ""} placeholder="New Delhi" className="h-8 text-xs" /></FormItem>
        )} />
        <FormField control={form.control} name="advocate.filingDate" render={({ field }) => (
          <FormItem className="space-y-1"><label className="text-xs font-medium">Filing Date</label><DateInput value={field.value as Date} onChange={field.onChange} /></FormItem>
        )} />
      </div>
    </div>
  );

  const depField = (name: any, placeholder: string, width: string) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className="inline-block">
          <FormControl>
            <Input {...field} value={field.value ?? ""} placeholder={placeholder} className={`h-7 px-2 ${width}`} />
          </FormControl>
        </FormItem>
      )}
    />
  );

  const deponentPane = (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 text-xs max-w-3xl">
      <div className="mb-1 flex w-full items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">
          Deponent swearing the {fmt.meta.shortLabel} on behalf of the <strong>{fmt.filingPartyLabel}</strong>.
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 text-xs cursor-pointer"
          onClick={handleFillDeponentFromFilingParty}
        >
          Fill from {fmt.filingPartyLabel}
        </Button>
      </div>
      The Deponent is
      {depField("deponent.name", "Name", "w-[220px]")},
      <FormField
        control={form.control}
        name="deponent.relationship"
        render={({ field }) => (
          <FormItem className="inline-block space-y-0">
            <FormControl>
              <SegmentedControl
                size="xs"
                value={field.value || "son of"}
                onChange={field.onChange}
                options={[
                  { value: "son of", label: "son of" },
                  { value: "daughter of", label: "daughter of" },
                  { value: "wife of", label: "wife of" },
                  { value: "husband of", label: "husband of" },
                ]}
              />
            </FormControl>
          </FormItem>
        )}
      />
      {depField("deponent.fatherName", "Father's / Spouse's Name", "w-[180px]")},
      aged {depField("deponent.age", "Age", "w-[55px]")} years, resident of
      <FormField
        control={form.control}
        name="deponent.address"
        render={({ field }) => (
          <FormItem className="inline-block flex-grow min-w-[220px]">
            <FormControl>
              <Textarea {...field} value={field.value ?? ""} rows={1} placeholder="Address" className="px-2 min-h-[28px] text-xs" />
            </FormControl>
          </FormItem>
        )}
      />,
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        presently at {depField("deponent.location", "Location (optional)", "w-[140px]")}.
      </span>
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        Capacity / Designation:
        <FormField
          control={form.control}
          name="deponent.role"
          render={({ field }) => (
            <FormItem className="inline-block">
              <FormControl>
                <Input
                  {...field}
                  value={field.value ?? ""}
                  placeholder={`e.g. ${fmt.filingPartyLabel} / Authorised Signatory / Under Secretary`}
                  className="h-7 w-[270px] px-2 text-xs"
                />
              </FormControl>
            </FormItem>
          )}
        />
      </span>
    </div>
  );

  type CaseSecId = "setup" | "parties" | "advocate" | "deponent";
  const caseSections = useMemo<WorkspaceSectionDef<CaseSecId>[]>(() => {
    const setupOk = Boolean(
      (fl.mainCaseNumber || "").trim() && (fmt.forumPreset !== "Custom" || fmt.courtName)
    );
    const partiesOk = Boolean(
      (watchedPetitioners || []).some((p: any) => p?.name?.trim()) &&
        (watchedRespondents || []).some((r: any) => r?.name?.trim())
    );
    const advOk = fmt.isSc
      ? Boolean((watchedAdvocate?.aorName || "").trim())
      : Boolean((watchedWpAdvocate?.name || "").trim() || getWpFiledBy().name.trim());
    const depOk = Boolean(
      (watchedDeponent?.name || "").trim() && (watchedDeponent?.address || "").trim()
    );

    const list: WorkspaceSectionDef<CaseSecId>[] = [
      { id: "setup", label: "Matter & Filing", active: setupOk },
      { id: "parties", label: "Parties", active: partiesOk },
      { id: "advocate", label: fmt.isSc ? "Advocate-on-Record" : "Advocate Details", active: advOk },
    ];
    if (fmt.needsDeponent) {
      list.push({ id: "deponent", label: "Deponent", active: depOk });
    }
    return list;
  }, [fl.mainCaseNumber, fmt.forumPreset, fmt.courtName, fmt.isSc, fmt.needsDeponent, watchedPetitioners, watchedRespondents, watchedAdvocate, watchedWpAdvocate, watchedDeponent]);

  // ── DRAFT TAB PANES (tailored per filing type) ────────────────────────────

  type DraftSecId = "body" | "paraWise" | "prayers" | "listOfDates" | "authorities" | "otIa";

  const isReplyOrRejoinder = fmt.filingType === "counterAffidavit" || fmt.filingType === "rejoinder";
  const includeStdBody = isReplyOrRejoinder ? fl.includeStandardBody !== false : true;
  const includeParaWise = isReplyOrRejoinder && Boolean(fl.includeParaWise);
  const includeLod = fmt.meta.supportsListOfDates && Boolean(fl.includeListOfDates);
  const includeAuthorities = fmt.meta.supportsAuthorities && Boolean(fl.includeAuthorities);

  const bodySectionLabel =
    fmt.filingType === "ia"
      ? `${fmt.appShort} Body`
      : fmt.filingType === "writtenSubmissions"
        ? "Submissions"
        : fmt.filingType === "additionalAffidavit"
          ? "Averments"
          : includeParaWise
            ? "Preliminary / Standard"
            : fmt.filingType === "rejoinder"
              ? "Rejoinder Submissions"
              : "Counter-Affidavit Body";

  const draftSections = useMemo<WorkspaceSectionDef<DraftSecId>[]>(() => {
    const hasBody = (fl.bodyRows || []).some((r) => !r?.isHeading && stripHtml(r?.event).length > 0);
    const hasPw = (fl.paraWiseRows || []).some((r) => !r?.isHeading && stripHtml(r?.event).length > 0);
    const hasPrayers = (fl.prayers || []).some((p) => stripHtml(p?.particulars).length > 0);
    const hasLod = (watchedLod || []).some((r: any) => String(r?.date || "").trim() || stripHtml(r?.event).length > 0);
    const hasAuth = (fl.authorities || []).some((a) => a?.citation?.trim() || a?.file || a?.filePath);
    const otActive = Boolean(fl.exemptOtActive) || translatedList.length > 0;

    const list: WorkspaceSectionDef<DraftSecId>[] = [];
    if (includeStdBody) {
      list.push({
        id: "body",
        label: bodySectionLabel,
        active: hasBody,
        docxExport: { action: "filing-main", tooltip: `Download ${fmt.meta.shortLabel} (.docx)` },
      });
    }
    if (includeParaWise) {
      list.push({
        id: "paraWise",
        label: fmt.filingType === "rejoinder" ? "Para-wise Rejoinder" : "Para-wise Reply",
        active: hasPw,
        docxExport: { action: "filing-main", tooltip: `Download ${fmt.meta.shortLabel} (.docx)` },
      });
    }
    if (includePrayers) {
      list.push({
        id: "prayers",
        label: "Prayers",
        active: hasPrayers,
      });
    }
    if (includeLod) {
      list.push({
        id: "listOfDates",
        label: "List of Dates",
        active: hasLod,
      });
    }
    if (includeAuthorities) {
      list.push({
        id: "authorities",
        label: "Authorities",
        active: hasAuth,
      });
    }
    list.push({
      id: "otIa",
      label: "Exemption of Translation",
      active: otActive,
      included: otActive,
      locked: translatedList.length === 0 && !fl.exemptOtActive,
      lockedReason: "Automatically enabled when any annexure is marked as a Translated Copy (or toggle manually).",
    });
    return list;
  }, [
    fl.bodyRows,
    fl.paraWiseRows,
    fl.prayers,
    fl.authorities,
    fl.exemptOtActive,
    watchedLod,
    translatedList.length,
    includeStdBody,
    includeParaWise,
    includePrayers,
    includeLod,
    includeAuthorities,
    bodySectionLabel,
    fmt.filingType,
    fmt.meta.shortLabel,
  ]);

  const defaultDraftOpen = useMemo<DraftSecId[]>(() => {
    const openIds: DraftSecId[] = [];
    if (includeStdBody) openIds.push("body");
    if (includeParaWise) openIds.push("paraWise");
    if (openIds.length === 0 && includePrayers) openIds.push("prayers");
    if (fmt.filingType === "ia" && includePrayers) openIds.push("prayers");
    return openIds.length ? openIds : ["body"];
  }, [includeStdBody, includeParaWise, fmt.filingType, includePrayers]);

  const bodyPane = (
    <div className="space-y-2.5">
      {fmt.filingType === "ia" && (
        <div className="rounded-lg border border-border/75 bg-muted/15 p-2.5 space-y-2 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <FormField
              control={form.control}
              name={"filing.iaTitle" as any}
              render={({ field }) => (
                <FormItem className="md:col-span-2 space-y-1">
                  <label className="text-[11px] font-medium">{fmt.appShort} Title *</label>
                  <FormControl>
                    <Textarea
                      {...field}
                      value={field.value ?? ""}
                      rows={1}
                      placeholder="e.g. Application for Early Hearing / Application for Bringing Additional Documents on Record"
                      className="text-xs font-medium min-h-[30px]"
                    />
                  </FormControl>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name={"filing.iaProvision" as any}
              render={({ field }) => (
                <FormItem className="space-y-1">
                  <label className="text-[11px] font-medium">Statutory Provision (optional)</label>
                  <FormControl>
                    <Input
                      {...field}
                      value={field.value ?? ""}
                      placeholder="e.g. Section 151 CPC / Order LV Rule 6 SCR"
                      className="h-7 text-xs"
                    />
                  </FormControl>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name={"filing.iaPara2" as any}
              render={({ field }) => (
                <FormItem className="space-y-1">
                  <label className="text-[11px] font-medium">Para 2 — Purpose (optional)</label>
                  <FormControl>
                    <Textarea
                      {...field}
                      value={field.value ?? ""}
                      rows={1}
                      placeholder="This Application is being filed praying that..."
                      className="text-xs min-h-[28px]"
                    />
                  </FormControl>
                </FormItem>
              )}
            />
          </div>
        </div>
      )}

      <LoDTable
        name="filing.bodyRows"
        hideDate
        allowHeadings
        hideBorrow
        particularsHeader={
          fmt.filingType === "writtenSubmissions"
            ? "Submissions (with headings & annexures)"
            : fmt.filingType === "ia"
              ? "Grounds / Body Paragraphs (with annexures)"
              : "Paragraphs (with headings & annexures)"
        }
        emptyMessage="Add your first paragraph below."
      />
    </div>
  );

  const paraWisePane = (
    <div className="space-y-1.5">
      <p className="text-[11px] text-muted-foreground px-1">
        Enter the paragraph or ground reference on the left (e.g. <strong>Para 1</strong>, <strong>Paras 2–4</strong>, <strong>Ground A</strong>) and your response on the right. Full annexure attachment &amp; live badges work here too.
      </p>
      <LoDTable
        name="filing.paraWiseRows"
        hideDate={false}
        allowHeadings
        hideBorrow
        dateHeader="Para Ref"
        datePlaceholder="Para 1"
        particularsHeader={fmt.filingType === "rejoinder" ? "Para-wise Rejoinder" : "Para-wise Reply"}
        emptyMessage="Add your first para-wise row below."
      />
    </div>
  );

  const prayersPane = (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Lettered prayers printed at the end of your {fmt.meta.shortLabel}.
        </p>
        {fmt.filingType !== "ia" && (
          <button
            type="button"
            onClick={() => setPrayersEnabled(false)}
            className="text-[11px] text-muted-foreground hover:text-destructive transition-colors cursor-pointer shrink-0"
            title="Omit the Prayers section from this filing"
          >
            Omit Prayers
          </button>
        )}
      </div>
      <AamTable name="filing.prayers" labelMode="lower-alpha-parens" />
    </div>
  );

  const lodPane = (
    <LoDTable name="listOfDates" hideAnnexures={false} allowHeadings />
  );

  const otIaPane = (
    <ApplicationSheet>
      <ApplicationHeader
        title={`Application for Exemption from Filing Official Translation`}
        subtitle={
          translatedList.length > 0
            ? `Auto-included for ${formatLabelList(translatedList.map((t) => t.label))}`
            : "Enable if any annexures are English translations of vernacular documents"
        }
        right={
          <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
            <Checkbox
              checked={Boolean(fl.exemptOtActive) || translatedList.length > 0}
              disabled={translatedList.length > 0}
              onCheckedChange={(c) =>
                form.setValue("filing.exemptOtActive" as any, !!c, { shouldDirty: true })
              }
            />
            <span>{translatedList.length > 0 ? "Auto-included" : "Include"}</span>
          </label>
        }
      />
      <ApplicationInputCard
        label="Reason for Not Obtaining Official Translation(s) (optional)"
        hint="Leave blank to use standard wording"
      >
        <FormField
          control={form.control}
          name={"filing.exemptOtUserReason" as any}
          render={({ field }) => (
            <Textarea
              {...field}
              value={field.value ?? ""}
              rows={2}
              placeholder="The Applicant/Deponent has obtained a true and faithful English translation through counsel..."
              className="text-xs"
            />
          )}
        />
      </ApplicationInputCard>
    </ApplicationSheet>
  );

  const causeTitleBadge = (
    <div
      className="inline-flex items-center gap-1.5 rounded-md border bg-muted/60 px-2.5 py-1 max-w-[460px]"
      title={`${fmt.mainCaseLine} — ${petHeaderPreview} v. ${resHeaderPreview}`}
    >
      <FilingBetaChip />
      <p className="font-semibold text-[11px] truncate">
        {fmt.meta.shortLabel} · {petHeaderPreview} v. {resHeaderPreview}
      </p>
    </div>
  );

  return (
    <Tabs value={tab} onValueChange={(v) => handleTabChange(v as any)} className="p-1">
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="case">Case &amp; Parties</TabsTrigger>
        <TabsTrigger value="draft">Draft ({fmt.meta.shortLabel})</TabsTrigger>
      </TabsList>

      <TabsContent value="case" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("case") && (
          <PetitionPaneWorkspace<CaseSecId>
            workspaceId="filing-case"
            sections={caseSections}
            defaultOpen={["setup"]}
            showToolbar={false}
            revealTab="case"
            revealField="subSection"
            heightClass={PANEL_H}
            paneContentClass="p-2"
            ariaLabel="Case and filing setup"
            topBarRight={causeTitleBadge}
            renderSection={(sec) => {
              if (sec === "setup") return setupPane;
              if (sec === "parties") return partiesPane;
              if (sec === "advocate") return advocatePane;
              return deponentPane;
            }}
          />
        )}
      </TabsContent>

      <TabsContent value="draft" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("draft") && (
          <PetitionPaneWorkspace<DraftSecId>
            workspaceId={`filing-draft-${fmt.filingType}`}
            sections={draftSections}
            defaultOpen={defaultDraftOpen}
            showToolbar={true}
            revealTab="draft"
            heightClass={PANEL_H}
            paneContentClass="p-2"
            ariaLabel="Filing draft sections"
            topBarRight={causeTitleBadge}
            autoOpenSignal={draftAutoOpenSignal}
            pillBarExtra={
              fmt.filingType !== "ia" && !includePrayers ? (
                <button
                  type="button"
                  onClick={() => setPrayersEnabled(true, true)}
                  title={`Add an optional Prayers clause to this ${fmt.meta.shortLabel}`}
                  className="inline-flex items-center gap-0.5 h-6 px-2 rounded-full border border-dashed border-primary/40 text-[11px] font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer shrink-0"
                >
                  <Plus className="h-3 w-3" />
                  <span>Prayers</span>
                </button>
              ) : undefined
            }
            renderSection={(sec) => {
              if (sec === "body") return bodyPane;
              if (sec === "paraWise") return paraWisePane;
              if (sec === "prayers") return prayersPane;
              if (sec === "listOfDates") return lodPane;
              if (sec === "authorities") return <AuthoritiesPanel />;
              return otIaPane;
            }}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}
