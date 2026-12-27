"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { useFormContext, useFieldArray, useWatch } from "react-hook-form";
import { useDerivedFormState } from "@/hooks/use-derived-form-state";
import { Plus, PlusCircle, LayoutList, RotateCcw, Trash2, Upload, X, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DraftoProject } from "@/lib/schema";
import { customIaSchema } from "@/lib/schema";
import { FactsSection } from "@/components/custom/facts-section";
import { wpIsIoWrit } from "@/lib/wp/wp-annexures";
import {
  WP_STD_CM_TITLES,
  WP_CM_PRAYER_LEAD,
  wpCmPrayerLead,
  wpStdCmDefaultTitle,
  wpCmPara1Plain,
  wpStdCmPara2,
  wpCmGoodFaithClosing,
} from "@/lib/wp/wp-actions";
import { resolveCourtFormat } from "@/lib/custom-court/court-format";
import { CustomCourtFormatPanel } from "@/components/custom-court/custom-court-format-panel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { FormControl, FormField, FormItem } from "@/components/ui/form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { VaadiTable } from "@/components/custom/vaadi-table";
import { LoDTable } from "@/components/custom/lod-table";
import { AamTable } from "@/components/custom/aam-table";
import { IaGroundTable } from "@/components/custom/ia-ground-table";
import { BadhiyaBox } from "@/components/custom/badhiya-box";
import { EditorProvider } from "@/components/custom/editor-provider";
import { EditorToolbar } from "@/components/custom/editor-toolbar";
import { PetitionPaneWorkspace, type WorkspaceSectionDef } from "@/components/custom/petition-pane-workspace";
import {
  ApplicationSheet,
  ApplicationHeader,
  ApplicationClauseBlock,
  ApplicationInputCard,
} from "@/components/custom/application-sheet";
import { useCanEdit } from "@/providers/entitlement-provider";
import { SectionPageStats } from "@/components/custom/section-page-stats";
import { DateInput } from "@/components/custom/date-input";
import { UseFirstPartyButton } from "@/components/custom/use-first-party-button";
import { getWpFiledBy } from "@/lib/wp/wp-settings";
import { countParties, getPartyGrammar, adaptPartyText } from "@/lib/party-grammar";
import { MayurButton } from "@/components/custom/mayur-button";
import { FIND_REVEAL_EVENT, getPendingReveal } from "@/lib/find-reveal";

const stripHtml = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const hasSubstantiveRelief = (rows: any[] | undefined): boolean =>
  Array.isArray(rows) &&
  rows.some((r: any) => {
    const plain = stripHtml(r?.particulars);
    return plain.length > 0 && !/^pass\s+(any\s+)?such\s+other/i.test(plain);
  });

function NavRow({ label, active, selected, onClick }: { label: string; active: boolean; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" data-ro-nav onClick={onClick}
      className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors", selected ? "bg-primary text-primary-foreground dark:text-white" : "text-foreground hover:bg-muted")}>
      <span className={cn("h-2 w-2 flex-shrink-0 rounded-full", active ? (selected ? "bg-green-300" : "bg-green-500") : (selected ? "bg-primary-foreground/40" : "bg-muted-foreground/30"))} />
      <span className={cn("leading-snug", !active && !selected && "text-muted-foreground/60")}>{label}</span>
    </button>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="text-xs font-medium">{label}</label>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {children}
    </div>
  );
}

const PANEL_H = "h-[calc(100vh-160px)]";
type EditorSection = "synopsis" | "listOfDates" | "reliefs" | "facts" | "grounds";

export function WpWorkspace() {
  const form = useFormContext<DraftoProject>();
  const canEdit = useCanEdit();
  const customCms = useFieldArray({ control: form.control, name: "wp.customCms", keyName: "_rhfId" });
  const petSigInputRef = useRef<HTMLInputElement | null>(null);
  const [cmAutoOpenSignal, setCmAutoOpenSignal] = useState<{ id: string; seq: number } | null>(null);
  const cmAutoOpenSeqRef = useRef(0);
  const prevCustomCmCountRef = useRef(customCms.fields.length);
  const [editingTitleKeys, setEditingTitleKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (customCms.fields.length > prevCustomCmCountRef.current && customCms.fields.length > 0) {
      const newest = customCms.fields[customCms.fields.length - 1] as any;
      cmAutoOpenSeqRef.current += 1;
      setCmAutoOpenSignal({ id: newest.id || newest._rhfId, seq: cmAutoOpenSeqRef.current });
    }
    prevCustomCmCountRef.current = customCms.fields.length;
  }, [customCms.fields]);

  const watchedWpReliefs = useWatch({ control: form.control, name: "wp.reliefs" as any });
  const watchedCustomCms = useWatch({ control: form.control, name: "wp.customCms" as any }) || [];
  const watchedStayTitle = useWatch({ control: form.control, name: "wp.cms.stay.title" as any });
  const watchedLengthyTitle = useWatch({ control: form.control, name: "wp.cms.lengthySynopsis.title" as any });
  const watchedExemptionTitle = useWatch({ control: form.control, name: "wp.cms.exemptionCopies.title" as any });
  const watchedStayBody = useWatch({ control: form.control, name: "wp.cms.stay.body" as any }) || [];
  const watchedLengthyBody = useWatch({ control: form.control, name: "wp.cms.lengthySynopsis.body" as any }) || [];
  const watchedExemptionBody = useWatch({ control: form.control, name: "wp.cms.exemptionCopies.body" as any }) || [];
  const watchedPetSigPng = useWatch({ control: form.control, name: "wp.petitionerSignaturePng" as any }) as string | undefined;
  const watchedCourtType = useWatch({ control: form.control, name: "courtType" });
  const watchedCustomCourt = useWatch({ control: form.control, name: "customCourt" as any });
  const isCustom = watchedCourtType === "CustomCourt";
  const customFmt = useMemo(
    () => resolveCourtFormat({ courtType: watchedCourtType, customCourt: watchedCustomCourt }),
    [watchedCourtType, watchedCustomCourt]
  );

  const handleUploadPetitionerSignature = (file: File | undefined) => {
    if (!file || !canEdit) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      if (!dataUrl) return;
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          const maxW = 600;
          const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
          const w = Math.max(1, Math.round(img.naturalWidth * scale));
          const h = Math.max(1, Math.round(img.naturalHeight * scale));
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, 0, 0, w, h);
            const pngUrl = canvas.toDataURL("image/png");
            form.setValue("wp.petitionerSignaturePng" as any, pngUrl, { shouldDirty: true });
            form.setValue("wp.petitionerSignatureW" as any, w, { shouldDirty: true });
            form.setValue("wp.petitionerSignatureH" as any, h, { shouldDirty: true });
          }
        } catch {
          form.setValue("wp.petitionerSignaturePng" as any, dataUrl, { shouldDirty: true });
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleClearPetitionerSignature = () => {
    if (!canEdit) return;
    form.setValue("wp.petitionerSignaturePng" as any, "", { shouldDirty: true });
    form.setValue("wp.petitionerSignatureW" as any, 0, { shouldDirty: true });
    form.setValue("wp.petitionerSignatureH" as any, 0, { shouldDirty: true });
  };

  // Derive all nav-dot booleans, party counts, and conditional flags via a
  // single shallow-compared form subscription so prose/LoD keystrokes trigger
  // ZERO WpWorkspace re-renders.
  const derived = useDerivedFormState(form, (vals) => {
    const hasAam = (rows: any[] | undefined) =>
      Array.isArray(rows) && rows.some((r: any) => String(r?.particulars ?? "").trim().length > 0);
    const hasLoD = (rows: any[] | undefined) =>
      Array.isArray(rows) && rows.some((r: any) => String(r?.date ?? "").trim().length > 0 || String(r?.event ?? "").trim().length > 0);
    const partiesFilled = (rows: any[] | undefined) =>
      Array.isArray(rows) && rows.length > 0 && rows.every((r: any) => String(r?.name ?? "").trim().length > 0 && String(r?.address ?? "").trim().length > 0);

    const listingDate = vals.wp?.listingDate;
    let listingIsFuture = false;
    if (listingDate) {
      const d = new Date(listingDate as any);
      if (!isNaN(d.getTime())) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        d.setHours(0, 0, 0, 0);
        listingIsFuture = d.getTime() > today.getTime();
      }
    }

    const wpAdv = vals.wp?.advocate;
    const wpDisclosures = (vals.wp as any)?.indexDisclosures;
    const deponent = vals.deponent as any;
    const factsRows = (vals.wp as any)?.factsRows;

    return {
      isIoWrit: wpIsIoWrit(vals),
      annexureMode: ((vals.wp as any)?.annexureMode || "lod") as "lod" | "facts",
      synopsisActive: stripHtml(vals.synopsis).length > 0,
      lodActive: hasLoD(vals.listOfDates),
      reliefsActive: hasSubstantiveRelief(vals.wp?.reliefs),
      factsActive:
        (Array.isArray(factsRows) && factsRows.some((r: any) => stripHtml(r?.event).length > 0)) ||
        stripHtml(vals.wp?.facts).length > 0,
      groundsActive: hasAam(vals.grounds),
      petitionerCount: countParties(vals.petitioners),
      respondentCount: countParties(vals.respondents),
      prelimPartiesReady: partiesFilled(vals.petitioners) && partiesFilled(vals.respondents),
      prelimDetailsReady: !!vals.caseType && !!vals.wp?.articleBasis && listingIsFuture,
      prelimAdvocateReady: !!(String(wpAdv?.name ?? "").trim() && String(wpAdv?.address ?? "").trim()),
      prelimDisclosuresReady: Boolean(wpDisclosures?.mainLawPoint?.trim()),
      prelimCourtFormatReady: Boolean(
        String((vals as any)?.customCourt?.courtName ?? "").trim() &&
        String((vals as any)?.customCourt?.documentType ?? "").trim()
      ),
      prelimDeponentReady: (["name", "relationship", "fatherName", "age", "address", "role"] as const)
        .every((k) => Boolean(String(deponent?.[k] ?? "").trim())),
      caveatReceived: !!wpDisclosures?.caveatReceived,
      hasAlternativeRemedy: !!wpDisclosures?.hasAlternativeRemedy,
      constitutionalValidityChallenged: !!wpDisclosures?.constitutionalValidityChallenged,
      mpMlaInvolved: !!wpDisclosures?.mpMlaInvolved,
      cmStayActive: !!vals.wp?.cms?.stay?.active,
      cmLengthyActive: !!vals.wp?.cms?.lengthySynopsis?.active,
      cmExemptionActive: !!vals.wp?.cms?.exemptionCopies?.active,
    };
  });

  const {
    isIoWrit,
    annexureMode,
    petitionerCount,
    respondentCount,
    prelimPartiesReady,
    prelimDetailsReady,
    prelimAdvocateReady,
    prelimDisclosuresReady,
    prelimDeponentReady,
  } = derived;

  const [wpTab, setWpTab] = useState<"preliminary" | "petition" | "cms">(() => {
    const vals = form.getValues();
    // Fresh Custom Court draft (e.g. just forked from another court) with blank
    // courtName: open Preliminary -> Court & Format first so the user names the forum.
    if (vals?.courtType === "CustomCourt" && !String(vals?.customCourt?.courtName ?? "").trim()) {
      return "preliminary";
    }
    const hasParties = Boolean(
      vals?.petitioners?.some((p) => p?.name?.trim()) ||
      vals?.respondents?.some((r) => r?.name?.trim()) ||
      vals?.synopsis?.trim()
    );
    return hasParties ? "petition" : "preliminary";
  });
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(() => new Set([wpTab]));
  const handleWpTabChange = (next: "preliminary" | "petition" | "cms") => {
    setWpTab(next);
    setVisitedTabs((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
  };
  const [prelim, setPrelim] = useState<"parties" | "details" | "disclosures" | "advocate" | "deponent">("parties");
  const [cmSection, setCmSection] = useState<"stay" | "lengthySynopsis" | "exemptionCopies" | "custom">(() => {
    const cms = form.getValues("wp.cms");
    const customList = form.getValues("wp.customCms") || [];
    if (isIoWrit && cms?.stay?.active) return "stay";
    if (cms?.lengthySynopsis?.active) return "lengthySynopsis";
    if (cms?.exemptionCopies?.active) return "exemptionCopies";
    if (customList.length > 0) return "custom";
    return isIoWrit ? "stay" : "lengthySynopsis";
  });

  useEffect(() => {
    const applyPending = () => {
      const p = getPendingReveal();
      if (!p) return;
      if (p.tab === "preliminary" || p.tab === "petition" || p.tab === "cms") {
        handleWpTabChange(p.tab);
      }
      if (p.tab === "preliminary" && p.subSection) {
        setPrelim(p.subSection as any);
      } else if (p.tab === "cms" && p.subSection) {
        setCmSection(p.subSection as any);
      }
    };
    const wpTabOrder: ("preliminary" | "petition" | "cms")[] = ["preliminary", "petition", "cms"];
    const onSwitchTab = (e: Event) => {
      const idx = (e as CustomEvent)?.detail?.index;
      if (typeof idx === "number" && wpTabOrder[idx]) {
        handleWpTabChange(wpTabOrder[idx]);
      }
    };
    const onProjectReset = () => {
      const vals = form.getValues();
      const hasParties = Boolean(
        vals?.petitioners?.some((p) => p?.name?.trim()) ||
        vals?.respondents?.some((r) => r?.name?.trim()) ||
        vals?.synopsis?.trim()
      );
      const landing = hasParties ? "petition" : "preliminary";
      setWpTab(landing);
      setVisitedTabs(new Set([landing]));
      setPrelim("parties");
    };
    window.addEventListener(FIND_REVEAL_EVENT, applyPending);
    window.addEventListener("drafto-switch-tab", onSwitchTab);
    window.addEventListener("drafto-reset-history", onProjectReset);
    applyPending();
    return () => {
      window.removeEventListener(FIND_REVEAL_EVENT, applyPending);
      window.removeEventListener("drafto-switch-tab", onSwitchTab);
      window.removeEventListener("drafto-reset-history", onProjectReset);
    };
  }, [form]);

  // Auto-sync unedited preset CM body/prayer sentences between singular/plural when party counts change
  const partyGrammarSyncedRef = useRef(false);
  useEffect(() => {
    const isInitial = !partyGrammarSyncedRef.current;
    partyGrammarSyncedRef.current = true;
    const vals = form.getValues();
    if (vals.courtType === "CustomCourt") return;
    const g = getPartyGrammar({ petitioners: vals.petitioners, respondents: vals.respondents, courtType: "dhc" });
    const paths = [
      "wp.cms.stay.body",
      "wp.cms.stay.prayers",
      "wp.cms.lengthySynopsis.body",
      "wp.cms.lengthySynopsis.prayers",
      "wp.cms.exemptionCopies.body",
      "wp.cms.exemptionCopies.prayers",
    ] as const;
    for (const p of paths) {
      const rows = form.getValues(p as any) || [];
      let changed = false;
      const updated = rows.map((r: any) => {
        const next = adaptPartyText(r?.particulars || "", g);
        if (next !== r?.particulars) {
          changed = true;
          return { ...r, particulars: next };
        }
        return r;
      });
      if (changed) {
        form.setValue(p as any, updated, { shouldDirty: !isInitial });
      }
    }
  }, [petitionerCount, respondentCount, form]);

  const active: Record<EditorSection, boolean> = {
    synopsis: derived.synopsisActive,
    listOfDates: derived.lodActive,
    reliefs: derived.reliefsActive,
    facts: derived.factsActive,
    grounds: derived.groundsActive,
  };

  // ── Section content renderers ──────────────────────────────────────────────
  const synopsisEditor = (
    <FormField control={form.control} name="synopsis" render={({ field }) => (
      <FormItem className="flex h-full flex-col"><FormControl>
        <BadhiyaBox value={field.value} onChange={field.onChange} path={field.name} />
      </FormControl></FormItem>
    )} />
  );

  const lodEditor = <LoDTable hideAnnexures={annexureMode === "facts"} />;

  const reliefsEditor = (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Synced to the opening reliefs block, Para 1, and final Prayers (residuary prayer last).
      </p>
      <AamTable name="wp.reliefs" />
    </div>
  );

  const factsEditor = (
    <div className="space-y-2 min-w-0">
      <FactsSection />
    </div>
  );

  const groundsEditor = <AamTable name="grounds" allowHeadings />;

  const editorContent: Record<EditorSection, React.ReactNode> = {
    synopsis: synopsisEditor,
    listOfDates: lodEditor,
    reliefs: reliefsEditor,
    facts: factsEditor,
    grounds: groundsEditor,
  };

  const editorSectionsList = useMemo<WorkspaceSectionDef<EditorSection>[]>(
    () => [
      {
        id: "listOfDates",
        label: "List of Dates",
        active: active.listOfDates,
        mayurSection: "lod",
        docxExport: { action: "wp-slod", tooltip: "Download Synopsis & List of Dates (.docx)" },
        tune: { preset: "lod", court: "wp", title: "List of Dates settings" },
      },
      {
        id: "grounds",
        label: "Grounds",
        active: active.grounds,
        mayurSection: "grounds",
        docxExport: { action: "wp-petition", tooltip: `Download ${customFmt.documentType} (.docx)` },
        tune: { preset: "grounds", court: "wp", title: "Grounds settings" },
      },
      {
        id: "synopsis",
        label: "Synopsis",
        active: active.synopsis,
        mayurSection: "synopsis",
        docxExport: { action: "wp-slod", tooltip: "Download Synopsis & List of Dates (.docx)" },
        tune: { preset: "quotes", court: "wp", title: "Quote & spacing settings" },
      },
      {
        id: "facts",
        label: "Facts",
        active: active.facts,
        mayurSection: "facts",
        docxExport: { action: "wp-petition", tooltip: `Download ${customFmt.documentType} (.docx)` },
        tune: { preset: "facts", court: "wp", title: "Facts settings" },
      },
      {
        id: "reliefs",
        label: "Reliefs",
        active: active.reliefs,
        mayurSection: "reliefs",
        docxExport: { action: "wp-petition", tooltip: `Download ${customFmt.documentType} (.docx)` },
        tune: { preset: "reliefs-wp", court: "wp", title: "Title & Reliefs style" },
      },
    ],
    [active.listOfDates, active.grounds, active.synopsis, active.facts, active.reliefs, customFmt.documentType]
  );

  // ── Petition tab (collapsible section rail + drag-and-drop panes) ───────────
  const petitionTab = (
    <PetitionPaneWorkspace<EditorSection>
      workspaceId={isCustom ? "custom-wp" : "wp"}
      sections={editorSectionsList}
      defaultOrder={["listOfDates", "grounds", "synopsis"]}
      revealTab="petition"
      heightClass={PANEL_H}
      topBarLeft={isCustom ? undefined : <SectionPageStats court="wp" />}
      renderSection={(sec) => editorContent[sec]}
    />
  );

  // ── Preliminary content ─────────────────────────────────────────────────────
  const petitionerThrough = 'E.g., working as Senior Accounts Officer (Group-A)';
  const respondentThrough = 'E.g., "Through the Secretary, Ministry of Home Affairs"';
  const partiesContent = (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Memo of Parties</span>
        <MayurButton section="parties" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <p className="mb-1 text-xs font-medium">
            {petitionerCount > 1 ? customFmt.party1Plural : customFmt.party1}
          </p>
          <VaadiTable name="petitioners" showPosition={false} showThrough throughPlaceholder={petitionerThrough} />
        </div>
        <div>
          <p className="mb-1 text-xs font-medium">
            {respondentCount > 1 ? customFmt.party2Plural : customFmt.party2}
          </p>
          <VaadiTable name="respondents" showPosition={false} showThrough throughPlaceholder={respondentThrough} />
        </div>
      </div>
    </div>
  );
  const detailsContent = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-xs">
        This is a
        <FormField control={form.control} name="caseType" render={({ field }) => (
          <SegmentedControl
            size="xs"
            value={field.value || "Civil"}
            onChange={field.onChange}
            options={[
              { value: "Civil", label: "Writ Petition (Civil)" },
              { value: "Criminal", label: "Writ Petition (Criminal)" },
            ]}
          />
        )} />
        under
        <FormField control={form.control} name="wp.articleBasis" render={({ field }) => (
          <SegmentedControl
            size="xs"
            value={field.value || "226"}
            onChange={field.onChange}
            options={[
              { value: "226", label: "Article 226" },
              { value: "227", label: "Article 227" },
              { value: "226 read with 227", label: "Art. 226 r/w 227" },
            ]}
          />
        )} />
        , drawn on
        <FormField control={form.control} name="wp.drawnOnDate" render={({ field }) => (
          <DateInput value={field.value as Date} onChange={field.onChange} />
        )} />
        , likely to be listed on
        <FormField control={form.control} name="wp.listingDate" render={({ field }) => (
          <DateInput value={field.value as Date} onChange={field.onChange} />
        )} />
        .
      </div>
    </div>
  );
  // Deponent — sentence template mirrored from the SLP tool. Everything except
  // "presently at" (deponent.location) is mandatory.
  const depField = (name: any, placeholder: string, width: string) => (
    <FormField control={form.control} name={name} render={({ field }) => (
      <FormItem className="inline-block"><FormControl>
        <Input {...field} placeholder={placeholder} className={`h-7 px-2 ${width}`} />
      </FormControl></FormItem>
    )} />
  );
  const deponentContent = (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-xs">
      <div className="mb-1 flex w-full items-center justify-end gap-1.5">
        <MayurButton section="deponent" />
        <UseFirstPartyButton />
      </div>
      The Deponent is
      {depField("deponent.name", "Name", "w-[220px]")},
      <FormField control={form.control} name="deponent.relationship" render={({ field }) => (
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
      )} />
      {depField("deponent.fatherName", "Father's / Spouse's Name", "w-[180px]")},
      aged
      {depField("deponent.age", "Age", "w-[55px]")}
      years, resident of
      <FormField control={form.control} name="deponent.address" render={({ field }) => (
        <FormItem className="inline-block flex-grow min-w-[220px]"><FormControl>
          <Textarea {...field} rows={1} placeholder="Address" className="px-2 min-h-[28px] text-xs" />
        </FormControl></FormItem>
      )} />,
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        presently at
        {depField("deponent.location", "Location", "w-[130px]")}.
      </span>
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        The Deponent is the
        <FormField control={form.control} name="deponent.role" render={({ field }) => (
          <FormItem className="inline-block">
            <Select onValueChange={field.onChange} value={field.value}>
              <FormControl><SelectTrigger className="h-7 px-2 w-[240px]"><SelectValue /></SelectTrigger></FormControl>
              <SelectContent>
                <SelectItem value="Petitioner">Petitioner</SelectItem>
                <SelectItem value="Petitioner No. 1">Petitioner No. 1</SelectItem>
                <SelectItem value="Pairokar of the Petitioner">Pairokar of the Petitioner</SelectItem>
              <SelectItem value="Pairokar of the Petitioner No. 1">Pairokar of the Petitioner No. 1</SelectItem>
              <SelectItem value="Authorised Representative of the Petitioner">Authorised Representative of the Petitioner</SelectItem>
              <SelectItem value="Authorised Representative of Petitioner No. 1">Authorised Representative of Petitioner No. 1</SelectItem>
              <SelectItem value="Legal Guardian of the Petitioner">Legal Guardian of the Petitioner</SelectItem>
              <SelectItem value="Legal Guardian of Petitioner No. 1">Legal Guardian of Petitioner No. 1</SelectItem>
              <SelectItem value="Power of Attorney Holder of the Petitioner">Power of Attorney Holder of the Petitioner</SelectItem>
              <SelectItem value="Power of Attorney Holder of Petitioner No. 1">Power of Attorney Holder of Petitioner No. 1</SelectItem>
            </SelectContent>
          </Select>
        </FormItem>
      )} />.
      </span>

      {/* Party Signature (placed above PARTY / THROUGH on Index, Memo of Parties, and main Petition) */}
      <div className="mt-4 w-full rounded-lg border border-border/75 bg-muted/15 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-foreground">{customFmt.party1} Signature</p>
            <p className="text-[11px] text-muted-foreground">
              Placed automatically above &ldquo;{(petitionerCount > 1 ? customFmt.party1Plural : customFmt.party1).toUpperCase()} / THROUGH&rdquo; on the Index, Memo of Parties, and {customFmt.documentType} when generating the PDF.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <input
              ref={petSigInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                handleUploadPetitionerSignature(e.target.files?.[0]);
                e.currentTarget.value = "";
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canEdit}
              onClick={() => petSigInputRef.current?.click()}
              className="h-7 gap-1.5 text-xs cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              {watchedPetSigPng ? "Replace Signature" : "Upload Signature"}
            </Button>
            {watchedPetSigPng && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!canEdit}
                onClick={handleClearPetitionerSignature}
                className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive cursor-pointer"
                title="Remove petitioner signature"
              >
                <X className="h-3.5 w-3.5 mr-1" />
                Remove
              </Button>
            )}
          </div>
        </div>
        {watchedPetSigPng && (
          <div className="inline-flex flex-col items-end rounded-md border bg-white px-4 py-2 shadow-2xs">
            <img
              src={watchedPetSigPng}
              alt="Petitioner signature preview"
              className="max-h-12 max-w-[180px] object-contain"
            />
            <span className="mt-0.5 text-[10px] font-bold tracking-wide text-slate-800">
              {(petitionerCount > 1 ? customFmt.party1Plural : customFmt.party1).toUpperCase()}
            </span>
            <span className="text-[9px] font-semibold tracking-wide text-slate-600">
              THROUGH
            </span>
          </div>
        )}
      </div>
    </div>
  );
  const handleResetAdvocateToDefaults = () => {
    const fb = getWpFiledBy();
    form.setValue("wp.advocate.name", fb.name, { shouldDirty: true });
    form.setValue("wp.advocate.firm", fb.firm, { shouldDirty: true });
    form.setValue("wp.advocate.address", fb.address, { shouldDirty: true });
    form.setValue("wp.advocate.enrolmentNo", fb.enrolmentNo, { shouldDirty: true });
    form.setValue("wp.advocate.email", fb.email, { shouldDirty: true });
    form.setValue("wp.advocate.phone", fb.phone, { shouldDirty: true });
  };

  const advocateContent = (
    <div className="space-y-4 max-w-2xl text-xs">
      <div className="flex items-center justify-between pb-2 border-b">
        <div>
          <h3 className="font-semibold text-sm">Advocate Details (&ldquo;Filed by&rdquo; Block)</h3>
          <p className="text-muted-foreground text-xs">
            These details appear on the &ldquo;Filed by&rdquo; table at the foot of every writ component and on the Vakalatnama.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={handleResetAdvocateToDefaults}
          className="text-xs h-7"
          title="Reset to default details configured in Settings → Writ Petition (DHC)"
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          Reset to Settings Defaults
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <FormField control={form.control} name="wp.advocate.name" render={({ field }) => (
          <FormItem><Field label="Advocate Name *"><Input {...field} placeholder="e.g. Adv. Jane Doe" className="h-8 text-xs" /></Field></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.firm" render={({ field }) => (
          <FormItem><Field label="Firm / Chamber Name"><Input {...field} placeholder="e.g. Legal Associates" className="h-8 text-xs" /></Field></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.enrolmentNo" render={({ field }) => (
          <FormItem><Field label="Enrolment No."><Input {...field} placeholder="e.g. D/1234/2015" className="h-8 text-xs" /></Field></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.phone" render={({ field }) => (
          <FormItem><Field label="Phone No."><Input {...field} placeholder="e.g. +91 98765 43210" className="h-8 text-xs" /></Field></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.email" render={({ field }) => (
          <FormItem className="md:col-span-2"><Field label="Email Address"><Input {...field} placeholder="e.g. advocate@example.com" className="h-8 text-xs" /></Field></FormItem>
        )} />
        <FormField control={form.control} name="wp.advocate.address" render={({ field }) => (
          <FormItem className="md:col-span-2"><Field label="Chamber / Office Address *"><Textarea {...field} rows={2} placeholder="e.g. Chamber No. 123, Delhi High Court, New Delhi - 110003" className="text-xs" /></Field></FormItem>
        )} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t">
        <FormField control={form.control} name="advocate.filingPlace" render={({ field }) => (
          <FormItem><Field label="Filing Place"><Input {...field} placeholder="New Delhi" className="h-8 text-xs" /></Field></FormItem>
        )} />
        <FormField control={form.control} name="advocate.filingDate" render={({ field }) => (
          <FormItem><Field label="Filing Date"><DateInput value={field.value as Date} onChange={field.onChange} /></Field></FormItem>
        )} />
      </div>
    </div>
  );

  const disclosuresContent = (
    <div className="space-y-3 max-w-3xl text-xs">
      <div className="flex items-center justify-between pb-1.5 border-b">
        <div>
          <h3 className="font-semibold text-sm">Index Disclosures &amp; Notes</h3>
          <p className="text-muted-foreground text-xs">
            Printed below the Index table (Delhi HC Circular No. 201/Rules/DHC).
          </p>
        </div>
      </div>

      <div className="space-y-3">
        {/* (i) Main Law Point & Page/Para */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-2.5 rounded-lg border bg-muted/15">
          <div className="md:col-span-2">
            <FormField
              control={form.control}
              name="wp.indexDisclosures.mainLawPoint"
              render={({ field }) => (
                <FormItem>
                  <Field label="Note (i): Main question of law involved *">
                    <Textarea
                      {...field}
                      rows={2}
                      placeholder="e.g. Whether termination passed in violation of natural justice without inquiry is void ab initio..."
                      className="text-xs bg-background"
                    />
                  </Field>
                </FormItem>
              )}
            />
          </div>
          <div>
            <FormField
              control={form.control}
              name="wp.indexDisclosures.lawPointPageAndPara"
              render={({ field }) => (
                <FormItem>
                  <Field label="Page No. & Para">
                    <Input {...field} placeholder="e.g. Page 14, Ground A" className="h-8 text-xs bg-background" />
                  </Field>
                </FormItem>
              )}
            />
          </div>
        </div>

        {/* (ii) Relevant Statutes */}
        <div className="p-2.5 rounded-lg border bg-muted/15">
          <FormField
            control={form.control}
            name="wp.indexDisclosures.relevantStatutes"
            render={({ field }) => (
              <FormItem>
                <Field label="Note (ii): Relevant enactment / statutes involved">
                  <Input {...field} placeholder="Constitution of India, Article 226" className="h-8 text-xs bg-background" />
                </Field>
              </FormItem>
            )}
          />
        </div>

        {/* (iii) Previous Case Details */}
        <div className="p-2.5 rounded-lg border bg-muted/15">
          <FormField
            control={form.control}
            name="wp.indexDisclosures.previousCaseDetails"
            render={({ field }) => (
              <FormItem>
                <Field label="Note (iii): Previous / pending case between the parties">
                  <Input {...field} placeholder="None (or enter case number & court)" className="h-8 text-xs bg-background" />
                </Field>
              </FormItem>
            )}
          />
        </div>

        {/* (iv) Caveat Notice */}
        <div className="p-2.5 rounded-lg border bg-muted/15 space-y-2">
          <FormField
            control={form.control}
            name="wp.indexDisclosures.caveatReceived"
            render={({ field }) => (
              <div className="flex items-center gap-2">
                <Checkbox id="wp-caveat" checked={field.value} onCheckedChange={field.onChange} />
                <label htmlFor="wp-caveat" className="text-xs font-medium cursor-pointer">
                  Note (iv): Caveat notice received from respondent(s)
                </label>
              </div>
            )}
          />
          {derived.caveatReceived && (
            <FormField
              control={form.control}
              name="wp.indexDisclosures.caveatDetails"
              render={({ field }) => (
                <FormItem>
                  <Field label="Caveat Details & Proof of Service">
                    <Input {...field} placeholder="e.g. Caveat No. 123/2026 served on 10.09.2026; copy supplied" className="h-8 text-xs bg-background" />
                  </Field>
                </FormItem>
              )}
            />
          )}
        </div>

        {/* (v) Alternative Remedy */}
        <div className="p-2.5 rounded-lg border bg-muted/15 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <FormField
              control={form.control}
              name="wp.indexDisclosures.hasAlternativeRemedy"
              render={({ field }) => (
                <div className="flex items-center gap-2">
                  <Checkbox id="wp-alt-rem" checked={field.value} onCheckedChange={field.onChange} />
                  <label htmlFor="wp-alt-rem" className="text-xs font-medium cursor-pointer">
                    Note (v): An alternative statutory remedy is available to the petitioner
                  </label>
                </div>
              )}
            />
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground shrink-0">
              Also printed in body
            </span>
          </div>
          <FormField
            control={form.control}
            name="wp.indexDisclosures.alternativeRemedyDetails"
            render={({ field }) => (
              <FormItem>
                <Field
                  label={derived.hasAlternativeRemedy ? "Reasons why alternative remedy is not efficacious / bypassed" : "Statement on alternative statutory remedy"}
                >
                  <Textarea {...field} rows={2} placeholder="The Petitioner has no efficacious alternative statutory remedy available under law." className="text-xs bg-background" />
                </Field>
              </FormItem>
            )}
          />
        </div>

        {/* (vi) Constitutional / Statutory Validity */}
        <div className="p-2.5 rounded-lg border bg-muted/15 space-y-2">
          <FormField
            control={form.control}
            name="wp.indexDisclosures.constitutionalValidityChallenged"
            render={({ field }) => (
              <div className="flex items-center gap-2">
                <Checkbox id="wp-const-validity" checked={field.value} onCheckedChange={field.onChange} />
                <label htmlFor="wp-const-validity" className="text-xs font-medium cursor-pointer">
                  Note (vi): Constitutional validity of any Act, Rule, Regulation or Bye-law is challenged
                </label>
              </div>
            )}
          />
          {derived.constitutionalValidityChallenged && (
            <FormField
              control={form.control}
              name="wp.indexDisclosures.constitutionalValidityDetails"
              render={({ field }) => (
                <FormItem>
                  <Field label="Provisions Challenged & Notice Details">
                    <Input {...field} placeholder="e.g. Section 10(2) of XYZ Act; notice to Attorney General required" className="h-8 text-xs bg-background" />
                  </Field>
                </FormItem>
              )}
            />
          )}
        </div>

        {/* (vii) Advance Service to Nominated Counsel / Standing Counsel */}
        <div className="p-2.5 rounded-lg border bg-muted/15 space-y-2">
          <FormField
            control={form.control}
            name="wp.indexDisclosures.copySuppliedToOfficialRespondents"
            render={({ field }) => (
              <div className="flex items-center gap-2">
                <Checkbox id="wp-copy-supplied" checked={field.value} onCheckedChange={field.onChange} />
                <label htmlFor="wp-copy-supplied" className="text-xs font-medium cursor-pointer">
                  Note (vii): Advance copy served on nominated / Standing Counsel for Government / authorities
                </label>
              </div>
            )}
          />
          <FormField
            control={form.control}
            name="wp.indexDisclosures.copySuppliedDetails"
            render={({ field }) => (
              <FormItem>
                <Field label="Service / Portal Details (Optional)">
                  <Input {...field} placeholder="e.g. Served via Delhi HC e-filing portal / Standing Counsel (Civil)" className="h-8 text-xs bg-background" />
                </Field>
              </FormItem>
            )}
          />
        </div>

        {/* (viii) MP / MLA Involvement */}
        <div className="p-2.5 rounded-lg border bg-muted/15 space-y-2">
          <FormField
            control={form.control}
            name="wp.indexDisclosures.mpMlaInvolved"
            render={({ field }) => (
              <div className="flex items-center gap-2">
                <Checkbox id="wp-mp-mla" checked={field.value} onCheckedChange={field.onChange} />
                <label htmlFor="wp-mp-mla" className="text-xs font-medium cursor-pointer">
                  Note (viii): Matter involves sitting / former MP or MLA
                </label>
              </div>
            )}
          />
          {derived.mpMlaInvolved && (
            <FormField
              control={form.control}
              name="wp.indexDisclosures.mpMlaDetails"
              render={({ field }) => (
                <FormItem>
                  <Field label="MP / MLA Details">
                    <Input {...field} placeholder="e.g. Respondent No. 3 is sitting MLA from..." className="h-8 text-xs bg-background" />
                  </Field>
                </FormItem>
              )}
            />
          )}
        </div>

        {/* (ix) Soft & Hard Copy Identity Certificate */}
        <div className="p-2.5 rounded-lg border bg-muted/15">
          <FormField
            control={form.control}
            name="wp.indexDisclosures.hardAndSoftCopySame"
            render={({ field }) => (
              <div className="flex items-center gap-2">
                <Checkbox id="wp-copy-cert" checked={field.value} onCheckedChange={field.onChange} />
                <label htmlFor="wp-copy-cert" className="text-xs font-medium cursor-pointer">
                  Note (ix): Certified that soft copy and hard copy filed before the Court are identical in all respects
                </label>
              </div>
            )}
          />
        </div>
      </div>
    </div>
  );

  const prelimContent = { parties: partiesContent, details: detailsContent, disclosures: disclosuresContent, advocate: advocateContent, deponent: deponentContent }[prelim];

  // ── Applications content (SC-parity live boilerplate preview + individual Custom CM panes) ──
  const liveWpProjectSnap = useMemo(() => {
    const vals = form.getValues();
    return {
      ...vals,
      courtType: watchedCourtType ?? vals.courtType,
      customCourt: watchedCustomCourt ?? (vals as any).customCourt,
      wp: { ...(vals.wp || {}), reliefs: watchedWpReliefs ?? vals.wp?.reliefs },
    } as DraftoProject;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedWpReliefs, watchedCourtType, watchedCustomCourt, petitionerCount, respondentCount]);

  const cmPara1Preview = useMemo(() => wpCmPara1Plain(liveWpProjectSnap), [liveWpProjectSnap]);
  const cmClosingPreview = useMemo(() => wpCmGoodFaithClosing(liveWpProjectSnap), [liveWpProjectSnap]);
  const cmPrayerLeadPreview = useMemo(() => wpCmPrayerLead(liveWpProjectSnap), [liveWpProjectSnap]);

  const cmToggle = (name: any, id: string, label: string) => (
    <FormField control={form.control} name={name} render={({ field }) => (
      <div className="flex items-center gap-1.5">
        <Checkbox id={id} checked={field.value} onCheckedChange={field.onChange} />
        <label htmlFor={id} className="text-xs cursor-pointer">{label}</label>
      </div>
    )} />
  );

  const renderStdCm = (
    key: "stay" | "lengthySynopsis" | "exemptionCopies",
    heading: string,
    checkboxId: string,
    customTitleVal: string | undefined,
    bodyRows: any[]
  ) => {
    const showTitleBox = Boolean(editingTitleKeys[key] || (customTitleVal && customTitleVal.trim()));
    const bodyCount = Math.max(1, (bodyRows || []).length);
    const para2Text = wpStdCmPara2(key, liveWpProjectSnap);
    const defaultTitle = wpStdCmDefaultTitle(key, liveWpProjectSnap);
    return (
      <ApplicationSheet>
        <ApplicationHeader
          title={customTitleVal?.trim() || heading}
          subtitle={isCustom ? `${customFmt.appTitleWord} (${customFmt.appNoPrefix})` : "Under Section 151 of the Code of Civil Procedure, 1908"}
          right={
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setEditingTitleKeys((prev) => ({ ...prev, [key]: !showTitleBox }))}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                title="Customize application title"
              >
                <Pencil className="h-3 w-3" />
                <span>{showTitleBox ? "Hide title" : "Edit title"}</span>
              </button>
              {cmToggle(`wp.cms.${key}.active`, checkboxId, "Include")}
            </div>
          }
        />
        {showTitleBox && (
          <ApplicationInputCard label="Custom Application Title" hint="(leave blank to use standard title)">
            <FormField control={form.control} name={`wp.cms.${key}.title` as any} render={({ field }) => (
              <Textarea {...field} rows={2} placeholder={defaultTitle} className="text-xs" />
            )} />
          </ApplicationInputCard>
        )}
        <ApplicationClauseBlock startNum={1} paras={[cmPara1Preview, para2Text]} />
        <ApplicationInputCard label="Body Paragraphs" hint="Numbered from Para 3 onwards">
          <AamTable name={`wp.cms.${key}.body`} labelMode="numeric" numericStart={3} />
        </ApplicationInputCard>
        <ApplicationClauseBlock startNum={3 + bodyCount} paras={[cmClosingPreview]} />
        <ApplicationClauseBlock startNum={4 + bodyCount} paras={[`PRAYERS: ${cmPrayerLeadPreview}`]} />
        <ApplicationInputCard label="Prayers">
          <AamTable name={`wp.cms.${key}.prayers`} labelMode="lower-alpha-parens" />
        </ApplicationInputCard>
      </ApplicationSheet>
    );
  };

  const renderCmSection = (secId: string) => {
    if (secId === "stay") {
      return renderStdCm("stay", "Application for Stay of Impugned Order", "cm-stay", watchedStayTitle, watchedStayBody);
    }
    if (secId === "lengthySynopsis") {
      return renderStdCm("lengthySynopsis", "Application for Permission to File Lengthy Synopsis & List of Dates", "cm-syn", watchedLengthyTitle, watchedLengthyBody);
    }
    if (secId === "exemptionCopies") {
      return renderStdCm("exemptionCopies", "Application for Exemption from Filing Certified / Legible / True-Typed Copies", "cm-exempt", watchedExemptionTitle, watchedExemptionBody);
    }
    const customIdx = customCms.fields.findIndex((f: any) => (f.id || f._rhfId) === secId);
    if (customIdx !== -1) {
      const customCmData = (watchedCustomCms[customIdx] as any) || {};
      const groundsCount = Math.max(1, (customCmData.grounds || []).length);
      return (
        <ApplicationSheet>
          <ApplicationInputCard label="Application Title">
            <FormField
              control={form.control}
              name={`wp.customCms.${customIdx}.title` as any}
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Textarea {...field} rows={1} className="text-xs font-medium" placeholder="Application under Section 151 CPC for..." />
                  </FormControl>
                </FormItem>
              )}
            />
          </ApplicationInputCard>
          <ApplicationClauseBlock startNum={1} paras={[cmPara1Preview]} />
          <ApplicationInputCard label="Para 2 — Purpose of Application">
            <FormField
              control={form.control}
              name={`wp.customCms.${customIdx}.para2` as any}
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Textarea {...field} rows={2} className="text-xs" placeholder="This application is being filed praying that..." />
                  </FormControl>
                </FormItem>
              )}
            />
          </ApplicationInputCard>
          <ApplicationInputCard label="Grounds / Body Paragraphs" hint="Numbered from Para 3 onwards (supports A-series annexures)">
            <IaGroundTable name={`wp.customCms.${customIdx}.grounds`} />
          </ApplicationInputCard>
          <ApplicationClauseBlock startNum={3 + groundsCount} paras={[cmClosingPreview]} />
          <ApplicationClauseBlock startNum={4 + groundsCount} paras={[`PRAYERS: ${cmPrayerLeadPreview}`]} />
          <ApplicationInputCard label="Prayers">
            <AamTable name={`wp.customCms.${customIdx}.prayers`} labelMode="lower-alpha-parens" />
          </ApplicationInputCard>
        </ApplicationSheet>
      );
    }
    return null;
  };

  const renderCmPaneHeaderRight = (secId: string) => {
    const customIdx = customCms.fields.findIndex((f: any) => (f.id || f._rhfId) === secId);
    if (customIdx === -1) return null;
    return (
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-5 w-5 text-muted-foreground hover:text-destructive cursor-pointer"
            title={`Delete this custom ${customFmt.appShort}`}
            aria-label={`Delete custom ${customFmt.appShort}`}
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this custom application?</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => customCms.remove(customIdx)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  };

  const cmSections = useMemo<WorkspaceSectionDef<string>[]>(() => {
    const list: WorkspaceSectionDef<string>[] = [
      {
        id: "stay",
        label: "Stay of Impugned Order",
        active: derived.cmStayActive,
        included: derived.cmStayActive,
        locked: !isIoWrit,
        lockedReason: `Mark at least one annexure as an Impugned Order (IO) to enable Stay ${customFmt.appShort}.`,
        mayurSection: "cm:stay",
      },
      {
        id: "lengthySynopsis",
        label: "Lengthy Synopsis",
        active: derived.cmLengthyActive,
        included: derived.cmLengthyActive,
        mayurSection: "cm:lengthySynopsis",
      },
      {
        id: "exemptionCopies",
        label: "Exemption of Copies",
        active: derived.cmExemptionActive,
        included: derived.cmExemptionActive,
        mayurSection: "cm:exemptionCopies",
      },
    ];
    customCms.fields.forEach((field: any, index: number) => {
      const title = String((watchedCustomCms[index] as any)?.title || "").trim();
      list.push({
        id: field.id || field._rhfId,
        label: title || `Custom ${customFmt.appShort} ${index + 1}`,
        active: true,
        included: true,
        mayurSection: `cm:custom:${index}` as any,
        mayurLabel: title || `Custom ${customFmt.appShort} #${index + 1}`,
      });
    });
    return list;
  }, [derived.cmStayActive, derived.cmLengthyActive, derived.cmExemptionActive, isIoWrit, customCms.fields, watchedCustomCms, customFmt.appShort]);

  const cmDefaultOpen = useMemo<string[]>(() => {
    if (isIoWrit && derived.cmStayActive) return ["stay"];
    if (derived.cmLengthyActive) return ["lengthySynopsis"];
    if (derived.cmExemptionActive) return ["exemptionCopies"];
    if (customCms.fields.length > 0) {
      const first = customCms.fields[0] as any;
      return [first.id || first._rhfId];
    }
    return [isIoWrit ? "stay" : "lengthySynopsis"];
  }, [isIoWrit, derived.cmStayActive, derived.cmLengthyActive, derived.cmExemptionActive, customCms.fields]);

  type PrelimId = "courtFormat" | "parties" | "details" | "disclosures" | "advocate" | "deponent";

  const prelimSections = useMemo<WorkspaceSectionDef<PrelimId>[]>(() => {
    if (isCustom) {
      return [
        { id: "courtFormat", label: "Court & Format", active: derived.prelimCourtFormatReady },
        { id: "parties", label: "Parties", active: prelimPartiesReady, mayurSection: "parties" },
        { id: "advocate", label: "Advocate Details", active: prelimAdvocateReady },
        { id: "deponent", label: "Deponent", active: prelimDeponentReady, mayurSection: "deponent" },
      ];
    }
    return [
      { id: "parties", label: "Parties", active: prelimPartiesReady, mayurSection: "parties" },
      { id: "details", label: "Petition Details", active: prelimDetailsReady },
      { id: "disclosures", label: "Index Disclosures", active: prelimDisclosuresReady },
      { id: "advocate", label: "Advocate Details", active: prelimAdvocateReady },
      { id: "deponent", label: "Deponent", active: prelimDeponentReady, mayurSection: "deponent" },
    ];
  }, [isCustom, derived.prelimCourtFormatReady, prelimPartiesReady, prelimDetailsReady, prelimDisclosuresReady, prelimAdvocateReady, prelimDeponentReady]);

  const prelimContentMap: Record<PrelimId, React.ReactNode> = {
    courtFormat: <CustomCourtFormatPanel />,
    parties: partiesContent,
    details: detailsContent,
    disclosures: disclosuresContent,
    advocate: advocateContent,
    deponent: deponentContent,
  };

  const wpCauseTitleText = (() => {
    const pets = (form.getValues("petitioners") || []).filter((p: any) => p?.name?.trim());
    const ress = (form.getValues("respondents") || []).filter((r: any) => r?.name?.trim());
    const fmtName = (arr: any[], fallback: string) => {
      if (arr.length === 0) return fallback;
      if (arr.length === 1) return arr[0].name.trim();
      if (arr.length === 2) return `${arr[0].name.trim()} & Anr.`;
      return `${arr[0].name.trim()} & Ors.`;
    };
    return `${fmtName(pets, `[${customFmt.party1Plural}]`)} v. ${fmtName(ress, `[${customFmt.party2Plural}]`)}`;
  })();

  const wpCauseTitleBadge = (
    <div
      className="rounded-md border bg-muted/60 px-2.5 py-1 text-center max-w-[440px] truncate"
      title={wpCauseTitleText}
    >
      <p className="font-semibold text-[11px] truncate">{wpCauseTitleText}</p>
    </div>
  );

  return (
    <Tabs value={wpTab} onValueChange={(v) => handleWpTabChange(v as any)} className="p-1">
      <TabsList className="grid w-full grid-cols-3">
        <TabsTrigger value="preliminary">Preliminary</TabsTrigger>
        <TabsTrigger value="petition">{isCustom ? (customFmt.documentType || "Petition") : "Petition"}</TabsTrigger>
        <TabsTrigger value="cms">{isCustom ? `Applications (${customFmt.appPluralLabel})` : "Applications"}</TabsTrigger>
      </TabsList>

      <TabsContent value="preliminary" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visitedTabs.has("preliminary") && (
          <PetitionPaneWorkspace<PrelimId>
            workspaceId={isCustom ? "custom-prelim" : "wp-prelim"}
            sections={prelimSections}
            defaultOpen={isCustom ? ["courtFormat"] : ["parties"]}
            showToolbar={false}
            revealTab="preliminary"
            revealField="subSection"
            heightClass={PANEL_H}
            paneContentClass="p-2"
            ariaLabel="Preliminary sections"
            topBarRight={wpCauseTitleBadge}
            renderSection={(sec) => prelimContentMap[sec]}
          />
        )}
      </TabsContent>

      <TabsContent value="petition" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visitedTabs.has("petition") && petitionTab}
      </TabsContent>

      <TabsContent value="cms" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visitedTabs.has("cms") && (
          <PetitionPaneWorkspace<string>
            workspaceId={isCustom ? "custom-cms" : "wp-cms"}
            sections={cmSections}
            defaultOpen={cmDefaultOpen}
            showToolbar={true}
            revealTab="cms"
            revealField="subSection"
            heightClass={PANEL_H}
            paneContentClass="p-2"
            ariaLabel="Applications"
            autoOpenSignal={cmAutoOpenSignal}
            paneHeaderRight={renderCmPaneHeaderRight}
            pillBarExtra={
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => {
                  if (!canEdit) return;
                  customCms.append(customIaSchema.parse({}));
                }}
                title={`Add a custom ${customFmt.appTitleWord}`}
                className="inline-flex items-center gap-0.5 h-6 px-2 rounded-full border border-dashed border-primary/40 text-[11px] font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none shrink-0"
              >
                <Plus className="h-3 w-3" />
                <span>Custom {customFmt.appShort}</span>
              </button>
            }
            renderSection={renderCmSection}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}
