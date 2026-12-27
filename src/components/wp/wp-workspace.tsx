"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { useFormContext, useFieldArray } from "react-hook-form";
import { useDerivedFormState } from "@/hooks/use-derived-form-state";
import { PlusCircle, LayoutList, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DraftoProject } from "@/lib/schema";
import { customIaSchema } from "@/lib/schema";
import { FactsSection } from "@/components/custom/facts-section";
import { wpIsIoWrit } from "@/lib/wp/wp-annexures";
import { WP_STD_CM_TITLES } from "@/lib/wp/wp-actions";
import { CustomIaCard } from "@/components/custom/custom-ia-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { FormControl, FormField, FormItem } from "@/components/ui/form";
import { VaadiTable } from "@/components/custom/vaadi-table";
import { LoDTable } from "@/components/custom/lod-table";
import { AamTable } from "@/components/custom/aam-table";
import { BadhiyaBox } from "@/components/custom/badhiya-box";
import { EditorProvider } from "@/components/custom/editor-provider";
import { EditorToolbar } from "@/components/custom/editor-toolbar";
import { PetitionPaneWorkspace, type WorkspaceSectionDef } from "@/components/custom/petition-pane-workspace";
import {
  ApplicationSheet,
  ApplicationHeader,
  ApplicationInputCard,
} from "@/components/custom/application-sheet";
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
  const customCms = useFieldArray({ control: form.control, name: "wp.customCms" });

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
        docxExport: { action: "wp-petition", tooltip: "Download Writ Petition (.docx)" },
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
        docxExport: { action: "wp-petition", tooltip: "Download Writ Petition (.docx)" },
        tune: { preset: "facts", court: "wp", title: "Facts settings" },
      },
      {
        id: "reliefs",
        label: "Reliefs",
        active: active.reliefs,
        mayurSection: "reliefs",
        docxExport: { action: "wp-petition", tooltip: "Download Writ Petition (.docx)" },
        tune: { preset: "reliefs-wp", court: "wp", title: "Writ Title & Reliefs style" },
      },
    ],
    [active.listOfDates, active.grounds, active.synopsis, active.facts, active.reliefs]
  );

  // ── Petition tab (collapsible section rail + drag-and-drop panes) ───────────
  const petitionTab = (
    <PetitionPaneWorkspace<EditorSection>
      workspaceId="wp"
      sections={editorSectionsList}
      defaultOrder={["listOfDates", "grounds", "synopsis"]}
      revealTab="petition"
      heightClass={PANEL_H}
      topBarLeft={<SectionPageStats court="wp" />}
      renderSection={(sec) => editorContent[sec]}
    />
  );

  // ── Preliminary content ─────────────────────────────────────────────────────
  // The line under the name means different things on the two sides: a
  // petitioner describes themselves, a respondent is served through an officer.
  const petitionerThrough = 'E.g., working as Senior Accounts Officer (Group-A)';
  const respondentThrough = 'E.g., "Through the Secretary, Ministry of Home Affairs"';
  const partiesContent = (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Memo of Parties</span>
        <MayurButton section="parties" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div><p className="mb-1 text-xs font-medium">{petitionerCount > 1 ? "Petitioners" : "Petitioner"}</p><VaadiTable name="petitioners" showPosition={false} showThrough throughPlaceholder={petitionerThrough} /></div>
        <div><p className="mb-1 text-xs font-medium">{respondentCount > 1 ? "Respondents" : "Respondent"}</p><VaadiTable name="respondents" showPosition={false} showThrough throughPlaceholder={respondentThrough} /></div>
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
          <Textarea {...field} ref={(el) => { field.ref(el); if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; } }} rows={1} placeholder="Address" className="px-2 min-h-0 text-xs overflow-hidden resize-none" onInput={(e) => { const t = e.currentTarget; t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }} />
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

  // ── Applications content ────────────────────────────────────────────────────
  const cmToggle = (name: any, id: string, label: string) => (
    <FormField control={form.control} name={name} render={({ field }) => (
      <div className="flex items-center gap-1.5">
        <Checkbox id={id} checked={field.value} onCheckedChange={field.onChange} />
        <label htmlFor={id} className="text-xs cursor-pointer">{label}</label>
      </div>
    )} />
  );
  const cmTitle = (name: any, defaultTitle: string) => (
    <ApplicationInputCard label="Application Title" hint="(leave blank to use standard title)">
      <FormField control={form.control} name={name} render={({ field }) => (
        <Textarea {...field} rows={2} placeholder={defaultTitle} className="text-xs" />
      )} />
    </ApplicationInputCard>
  );
  const cmBody = (name: any) => (
    <ApplicationInputCard label="Body Paragraphs" hint="Opening & good-faith closing added automatically">
      <AamTable name={name} labelMode="numeric" numericStart={1} />
    </ApplicationInputCard>
  );
  const cmPrayers = (name: any) => (
    <ApplicationInputCard label="Prayers">
      <AamTable name={name} labelMode="lower-alpha-parens" />
    </ApplicationInputCard>
  );
  const stayContent = (
    <ApplicationSheet>
      <ApplicationHeader
        title="Application for Stay of Impugned Order"
        subtitle="Under Section 151 of the Code of Civil Procedure, 1908"
        right={cmToggle("wp.cms.stay.active", "cm-stay", "Include")}
      />
      {cmTitle("wp.cms.stay.title", WP_STD_CM_TITLES.stay)}
      {cmBody("wp.cms.stay.body")}
      {cmPrayers("wp.cms.stay.prayers")}
    </ApplicationSheet>
  );
  const lengthyContent = (
    <ApplicationSheet>
      <ApplicationHeader
        title="Application for Permission to File Lengthy Synopsis & List of Dates"
        subtitle="Under Section 151 of the Code of Civil Procedure, 1908"
        right={cmToggle("wp.cms.lengthySynopsis.active", "cm-syn", "Include")}
      />
      {cmTitle("wp.cms.lengthySynopsis.title", WP_STD_CM_TITLES.lengthySynopsis)}
      {cmBody("wp.cms.lengthySynopsis.body")}
      {cmPrayers("wp.cms.lengthySynopsis.prayers")}
    </ApplicationSheet>
  );
  const exemptionContent = (
    <ApplicationSheet>
      <ApplicationHeader
        title="Application for Exemption from Filing Certified / Legible / True-Typed Copies"
        subtitle="Under Section 151 of the Code of Civil Procedure, 1908"
        right={cmToggle("wp.cms.exemptionCopies.active", "cm-exempt", "Include")}
      />
      {cmTitle("wp.cms.exemptionCopies.title", WP_STD_CM_TITLES.exemptionCopies)}
      {cmBody("wp.cms.exemptionCopies.body")}
      {cmPrayers("wp.cms.exemptionCopies.prayers")}
    </ApplicationSheet>
  );
  const customContent = (
    <ApplicationSheet>
      <ApplicationHeader
        title="Custom Civil Miscellaneous Applications"
        subtitle="Add any additional CM beyond the three standard applications (each carries its own A-series annexures)"
        right={
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs cursor-pointer" onClick={() => customCms.append(customIaSchema.parse({}))}>
            <PlusCircle className="mr-1 h-3.5 w-3.5" />Add CM
          </Button>
        }
      />
      {customCms.fields.length === 0
        ? <p className="text-xs text-muted-foreground py-4 text-center">No custom applications added yet.</p>
        : <div className="space-y-3">{customCms.fields.map((f, i) => (
            <ApplicationInputCard
              key={f.id}
              label={`Custom CM #${i + 1}`}
              right={<MayurButton section={`cm:custom:${i}`} label={`Custom CM #${i + 1}`} />}
            >
              <CustomIaCard index={i} basePath={`wp.customCms.${i}`} para2Label="This application is being filed praying that…" onRemove={() => customCms.remove(i)} />
            </ApplicationInputCard>
          ))}</div>}
    </ApplicationSheet>
  );
  const cmSections = useMemo<WorkspaceSectionDef<"stay" | "lengthySynopsis" | "exemptionCopies" | "custom">[]>(() => [
    {
      id: "stay",
      label: "Stay of Impugned Order",
      active: derived.cmStayActive,
      included: derived.cmStayActive,
      locked: !isIoWrit,
      lockedReason: "Mark at least one annexure as an Impugned Order (IO) to enable Stay CM.",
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
    {
      id: "custom",
      label: "Custom CMs",
      active: customCms.fields.length > 0,
      included: customCms.fields.length > 0,
      badge: customCms.fields.length > 0 ? String(customCms.fields.length) : undefined,
    },
  ], [derived.cmStayActive, derived.cmLengthyActive, derived.cmExemptionActive, isIoWrit, customCms.fields.length]);

  const cmDefaultOpen = useMemo<("stay" | "lengthySynopsis" | "exemptionCopies" | "custom")[]>(() => {
    if (isIoWrit && derived.cmStayActive) return ["stay"];
    if (derived.cmLengthyActive) return ["lengthySynopsis"];
    if (derived.cmExemptionActive) return ["exemptionCopies"];
    if (customCms.fields.length > 0) return ["custom"];
    return [isIoWrit ? "stay" : "lengthySynopsis"];
  }, [isIoWrit, derived.cmStayActive, derived.cmLengthyActive, derived.cmExemptionActive, customCms.fields.length]);

  const cmContentMap: Record<"stay" | "lengthySynopsis" | "exemptionCopies" | "custom", React.ReactNode> = {
    stay: stayContent,
    lengthySynopsis: lengthyContent,
    exemptionCopies: exemptionContent,
    custom: customContent,
  };

  const prelimSections = useMemo<WorkspaceSectionDef<"parties" | "details" | "disclosures" | "advocate" | "deponent">[]>(() => [
    { id: "parties", label: "Parties", active: prelimPartiesReady, mayurSection: "parties" },
    { id: "details", label: "Petition Details", active: prelimDetailsReady },
    { id: "disclosures", label: "Index Disclosures", active: prelimDisclosuresReady },
    { id: "advocate", label: "Advocate Details", active: prelimAdvocateReady },
    { id: "deponent", label: "Deponent", active: prelimDeponentReady, mayurSection: "deponent" },
  ], [prelimPartiesReady, prelimDetailsReady, prelimDisclosuresReady, prelimAdvocateReady, prelimDeponentReady]);

  const prelimContentMap: Record<"parties" | "details" | "disclosures" | "advocate" | "deponent", React.ReactNode> = {
    parties: partiesContent,
    details: detailsContent,
    disclosures: disclosuresContent,
    advocate: advocateContent,
    deponent: deponentContent,
  };

  const wpCauseTitleText = (() => {
    const pets = (form.getValues("petitioners") || []).filter((p: any) => p?.name?.trim());
    const ress = (form.getValues("respondents") || []).filter((r: any) => r?.name?.trim());
    const fmt = (arr: any[], fallback: string) => {
      if (arr.length === 0) return fallback;
      if (arr.length === 1) return arr[0].name.trim();
      if (arr.length === 2) return `${arr[0].name.trim()} & Anr.`;
      return `${arr[0].name.trim()} & Ors.`;
    };
    return `${fmt(pets, "[Petitioners]")} v. ${fmt(ress, "[Respondents]")}`;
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
        <TabsTrigger value="petition">Petition</TabsTrigger>
        <TabsTrigger value="cms">Applications</TabsTrigger>
      </TabsList>

      <TabsContent value="preliminary" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visitedTabs.has("preliminary") && (
          <PetitionPaneWorkspace<"parties" | "details" | "disclosures" | "advocate" | "deponent">
            workspaceId="wp-prelim"
            sections={prelimSections}
            defaultOpen={["parties"]}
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
          <PetitionPaneWorkspace<"stay" | "lengthySynopsis" | "exemptionCopies" | "custom">
            workspaceId="wp-cms"
            sections={cmSections}
            defaultOpen={cmDefaultOpen}
            showToolbar={true}
            revealTab="cms"
            revealField="subSection"
            heightClass={PANEL_H}
            paneContentClass="p-2"
            ariaLabel="Applications"
            renderSection={(sec) => cmContentMap[sec]}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}
