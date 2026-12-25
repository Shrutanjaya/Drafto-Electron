
"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { useDerivedFormState } from "@/hooks/use-derived-form-state";
import { useStickyState } from "@/hooks/useStickyState";
import type { DraftoProject } from "@/lib/schema";
import { cn } from "@/lib/utils";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import { LoDTable } from "@/components/custom/lod-table";
import { AamTable } from "@/components/custom/aam-table";
import { AppendixDialog, AppendixContent } from "@/components/dialogs/appendix-dialog";
import { appendixHasContent } from "@/lib/appendix";
import { DeclarationsDialog, DeclarationsContent } from "@/components/dialogs/declarations-dialog";
import { InterimReliefDialog, InterimReliefContent } from "@/components/dialogs/interim-relief-dialog";
import { QuestionsOfLawDialog } from "@/components/dialogs/questions-of-law-dialog";
import { SectionDialog } from "@/components/custom/section-dialog";
import { EditorToolbar } from "../custom/editor-toolbar";
import { SectionPillStrip } from "@/components/custom/section-pill-strip";
import { SectionTunePopover } from "@/components/custom/section-tune-popover";
import { SectionPageStats } from "@/components/custom/section-page-stats";
import { EditorProvider } from "@/components/custom/editor-provider";
import { BadhiyaBox } from "../custom/badhiya-box";
import { FormControl, FormField, FormItem } from "../ui/form";
import { Checkbox } from "@/components/ui/checkbox";
import { AffidavitDialog } from "../dialogs/affidavit-dialog";
import { VakalatnamaDialog } from "../dialogs/vakalatnama-dialog";
import { getSettings } from "../dialogs/settings-dialog";
import { useCalculatedValues } from "@/hooks/use-calculated-values";
import { Columns2, Columns3, Maximize2, Minimize2, ArrowRight } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { isAppeal } from "@/lib/court-family";
import { getPartyGrammar, adaptPartyText } from "@/lib/party-grammar";
import { FactsSection } from "@/components/custom/facts-section";
import { FIND_REVEAL_EVENT, getPendingReveal } from "@/lib/find-reveal";
import { MayurButton } from "@/components/custom/mayur-button";

type SlpSection = 'synopsis' | 'listOfDates' | 'facts' | 'grounds' | 'questionsOfLaw' | 'reliefs' | 'interimRelief' | 'appendix' | 'declarations';
const EDITOR_SECTIONS: SlpSection[] = ['synopsis', 'listOfDates', 'facts', 'grounds', 'questionsOfLaw', 'reliefs', 'interimRelief', 'appendix'];




function mayurSectionFor(section: SlpSection): "synopsis" | "lod" | "facts" | "grounds" | "qol" | "reliefs" | "interim" | null {
  switch (section) {
    case "synopsis": return "synopsis";
    case "listOfDates": return "lod";
    case "facts": return "facts";
    case "grounds": return "grounds";
    case "questionsOfLaw": return "qol";
    case "reliefs": return "reliefs";
    case "interimRelief": return "interim";
    default: return null;
  }
}

function SectionContent({
  section,
  isAppealProject,
  annexureMode,
  factsEditor,
  form,
}: {
  section: SlpSection;
  isAppealProject: boolean;
  annexureMode: string;
  factsEditor: React.ReactNode;
  form: any;
}) {
  switch (section) {
    case 'synopsis':
      return (
        <FormField
          control={form.control}
          name="synopsis"
          render={({ field }) => (
            <FormItem className="h-full flex flex-col">
              <FormControl>
                <BadhiyaBox value={field.value} onChange={field.onChange} path={field.name} />
              </FormControl>
            </FormItem>
          )}
        />
      );
    case 'listOfDates':
      return (
        <div className="space-y-2">
          <FormField
            control={form.control}
            name="splitSynopsisAndLod"
            render={({ field }) => (
              <div className="flex items-center gap-2">
                <Checkbox id="slp-split" checked={field.value} onCheckedChange={field.onChange} />
                <label htmlFor="slp-split" className="text-xs cursor-pointer">Start List of Dates on a fresh page</label>
              </div>
            )}
          />
          <LoDTable hideAnnexures={isAppealProject && annexureMode === "facts"} />
        </div>
      );
    case 'facts':
      return isAppealProject ? <>{factsEditor}</> : null;
    case 'grounds':
      return <AamTable name="grounds" defaultRows={10} allowHeadings />;
    case 'questionsOfLaw':
      return <AamTable name="questionsOfLaw" defaultRows={10} />;
    case 'reliefs':
      return isAppealProject ? <AamTable name="appeal.prayers" defaultRows={2} /> : null;
    case 'interimRelief':
      return !isAppealProject ? <InterimReliefContent /> : null;
    case 'appendix':
      return <AppendixContent />;
    case 'declarations':
      return !isAppealProject ? <DeclarationsContent /> : null;
    default:
      return null;
  }
}

function PaneHeader({
  paneIndex,
  section,
  onSelectSection,
  sections,
  isMaximized,
  onToggleMaximize,
}: {
  paneIndex: number;
  section: SlpSection;
  onSelectSection: (s: SlpSection) => void;
  sections: { id: SlpSection; label: string; active: boolean }[];
  isMaximized: boolean;
  onToggleMaximize: () => void;
}) {
  const current = sections.find((s) => s.id === section);
  const mayurSec = mayurSectionFor(section);

  return (
    <div className="flex items-center justify-between gap-1 mb-1 px-1 py-0.5 border-b pb-1 shrink-0 min-w-0 overflow-hidden">
      <Select value={section} onValueChange={(val) => onSelectSection(val as SlpSection)}>
        <SelectTrigger className="h-7 border-0 bg-transparent px-1.5 py-0 text-xs font-semibold uppercase tracking-wide text-foreground hover:bg-muted/50 rounded focus:ring-0 gap-1.5 w-auto min-w-0 max-w-full cursor-pointer">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            <span
              className={cn(
                "h-2 w-2 rounded-full shrink-0",
                current?.active ? "bg-green-500" : "bg-muted-foreground/30"
              )}
            />
            <SelectValue>{current?.label || section}</SelectValue>
          </div>
        </SelectTrigger>
        <SelectContent>
          {sections.map((s) => (
            <SelectItem key={s.id} value={s.id} className="text-xs cursor-pointer">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "h-2 w-2 rounded-full shrink-0",
                    s.active ? "bg-green-500" : "bg-muted-foreground/30"
                  )}
                />
                <span>{s.label}</span>
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="flex items-center gap-0.5 shrink-0">
        {mayurSec && <MayurButton section={mayurSec} />}
        {(section === "synopsis" || section === "grounds" || section === "facts") && (
          <SectionTunePopover preset="quotes" court="slp" title="Quote & heading formatting" />
        )}
        {section === "listOfDates" && (
          <SectionTunePopover preset="lod" court="slp" title="List of Dates & copies settings" />
        )}
        <Button
          type="button"
          data-ro-nav
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-muted-foreground hover:text-foreground cursor-pointer"
          title={isMaximized ? "Restore 3-pane split" : "Maximize this pane"}
          onClick={onToggleMaximize}
        >
          {isMaximized ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
        </Button>
      </div>
    </div>
  );
}

export function SlpTab() {
  const form = useFormContext<DraftoProject>();
  const { ioText } = useCalculatedValues();

  // The statutory appeal states its Facts and has no Declarations or Interim
  // Relief. Facts live in the shared `wp.facts` field and are produced by the
  // same engine the writ tools use, with the appeal's A-series prefix.
  const courtType = useWatch({ control: form.control, name: 'courtType' });
  const isAppealProject = isAppeal(courtType);

  const defaultPaneSlots: [SlpSection, SlpSection, SlpSection] = isAppealProject
    ? ['listOfDates', 'grounds', 'facts']
    : ['listOfDates', 'grounds', 'synopsis'];

  const [paneCount, setPaneCount] = useStickyState<2 | 3>('slp-tab-pane-count', getSettings().defaultPanes ?? 3);
  const [paneSlots, setPaneSlots] = useStickyState<[SlpSection, SlpSection, SlpSection]>(
    'slp-tab-pane-slots',
    defaultPaneSlots
  );
  const [maximizedPane, setMaximizedPane] = useState<number | null>(null);

  // Always-on effect: auto-update the "Stay the operation..." prayer text (moved from InterimReliefDialog)
  useEffect(() => {
    const currentPrayers = form.getValues("interimReliefPrayers");
    const newPrayerText = `Stay the operation and effect of ${ioText}`;
    const prayerIndex = currentPrayers.findIndex((p: any) => p.particulars.startsWith("Stay the operation"));
    if (prayerIndex !== -1) {
      const prayerToUpdate = currentPrayers[prayerIndex];
      if (prayerToUpdate.particulars !== newPrayerText) {
        const updatedPrayers = [...currentPrayers];
        updatedPrayers[prayerIndex] = { ...prayerToUpdate, particulars: newPrayerText };
        form.setValue("interimReliefPrayers", updatedPrayers, { shouldDirty: true });
      }
    }
  }, [ioText, form]);

  // SC Appeal: pre-populate default Prayers when empty (including legacy .scappeal files)
  // and keep prayer (a) synced with Impugned Order details unless the user edited it.
  const lastAutoAppealPrayerRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isAppealProject) return;
    const defaultPlaceholder = "Allow the present Appeal and set aside the Impugned Order; and";
    const defaultResiduary = "Pass any such other or further order(s) as this Hon'ble Court may deem fit in the facts and circumstances of this case.";
    const autoFirstPrayer = ioText
      ? `Allow the present Appeal and set aside ${ioText}; and`
      : defaultPlaceholder;

    const current = form.getValues("appeal.prayers");
    if (!Array.isArray(current) || current.length === 0) {
      lastAutoAppealPrayerRef.current = autoFirstPrayer;
      form.setValue(
        "appeal.prayers",
        [
          { id: `item_${Date.now()}_1`, particulars: autoFirstPrayer, isHeading: false, heading: "" },
          { id: `item_${Date.now()}_2`, particulars: defaultResiduary, isHeading: false, heading: "" },
        ],
        { shouldDirty: false }
      );
      return;
    }

    const firstRaw = String(current[0]?.particulars || "");
    const firstPlain = firstRaw.replace(/<[^>]+>/g, "").trim();
    const isUneditedAuto =
      firstPlain === defaultPlaceholder ||
      (lastAutoAppealPrayerRef.current !== null && firstPlain === lastAutoAppealPrayerRef.current);

    if (isUneditedAuto && firstPlain !== autoFirstPrayer) {
      lastAutoAppealPrayerRef.current = autoFirstPrayer;
      const updated = [...current];
      updated[0] = { ...updated[0], particulars: autoFirstPrayer };
      form.setValue("appeal.prayers", updated, { shouldDirty: false });
      window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: "appeal.prayers" } }));
    } else if (firstPlain === autoFirstPrayer) {
      lastAutoAppealPrayerRef.current = autoFirstPrayer;
    }
  }, [isAppealProject, ioText, form]);

  // Auto-sync unedited preset interim relief grounds between singular/plural when party counts change
  const watchedPetitioners = useWatch({ control: form.control, name: "petitioners" });
  const watchedRespondents = useWatch({ control: form.control, name: "respondents" });
  const watchedCommonParties = useWatch({ control: form.control, name: "commonOrderParties" });
  const watchedIsCommonOrder = useWatch({ control: form.control, name: "isCommonOrder" });
  useEffect(() => {
    const g = getPartyGrammar({
      petitioners: watchedPetitioners,
      respondents: watchedRespondents,
      commonOrderParties: watchedCommonParties,
      isCommonOrder: watchedIsCommonOrder,
      courtType: form.getValues("courtType"),
    });
    const currentGrounds = form.getValues("interimReliefGrounds") || [];
    let changed = false;
    const updated = currentGrounds.map((row: any) => {
      const next = adaptPartyText(row.particulars || "", g);
      if (next !== row.particulars) {
        changed = true;
        return { ...row, particulars: next };
      }
      return row;
    });
    if (changed) {
      form.setValue("interimReliefGrounds", updated, { shouldDirty: true });
    }
  }, [watchedPetitioners, watchedRespondents, watchedCommonParties, watchedIsCommonOrder, form]);

  // Find & Replace navigation: when a match targets a Petition section,
  // ensure that section is mounted in an active slot so the field is revealable.
  useEffect(() => {
    const applyPending = () => {
      const p = getPendingReveal();
      if (p && p.tab === 'slp' && p.section) {
        const sec = p.section as SlpSection;
        setPaneSlots((prev) => {
          if (prev.slice(0, paneCount).includes(sec)) return prev;
          return [sec, prev[1], prev[2]];
        });
        setMaximizedPane(null);
      }
    };
    window.addEventListener(FIND_REVEAL_EVENT, applyPending);
    applyPending();
    return () => window.removeEventListener(FIND_REVEAL_EVENT, applyPending);
  }, [paneCount, setPaneSlots]);

  // Dot-active & layout flags via shallow-compared derived form state so prose/LoD
  // keystrokes never re-render the entire SlpTab tree.
  const derived = useDerivedFormState(form, (vals) => {
    const hasAamRow = (rows: any[] | undefined) =>
      Array.isArray(rows) && rows.some((r: any) => String(r?.particulars ?? "").trim().length > 0);
    const hasLoDRow = (rows: any[] | undefined) =>
      Array.isArray(rows) && rows.some((r: any) => String(r?.date ?? "").trim().length > 0 || String(r?.event ?? "").trim().length > 0);
    const appendixRows = (vals.appendixItems ?? []) as any[];
    const factsRows = (vals.wp as any)?.factsRows;

    return {
      annexureMode: ((vals.wp as any)?.annexureMode || 'lod') as string,
      synopsisActive: !!String(vals.synopsis ?? "").trim(),
      listOfDatesActive: hasLoDRow(vals.listOfDates),
      groundsActive: hasAamRow(vals.grounds),
      questionsOfLawActive: hasAamRow(vals.questionsOfLaw),
      appealPrayersActive: hasAamRow((vals as any).appeal?.prayers),
      interimReliefActive: !vals.wantsInterimRelief || hasAamRow(vals.interimReliefPrayers),
      appendixActive: appendixRows.length === 0 || appendixRows.every(appendixHasContent),
      factsActive: (Array.isArray(factsRows) && factsRows.length > 0) || !!String(vals.wp?.facts ?? "").trim(),
      declarationsActive: !!(
        vals.declarations?.noOtherSLPFiled &&
        vals.declarations?.annexuresTrueCopies &&
        vals.aorCertificate?.confinedToPleadings &&
        vals.aorCertificate?.annexuresNecessary &&
        vals.aorCertificate?.basedOnInstructions
      ),
    };
  });

  const {
    annexureMode,
    synopsisActive,
    listOfDatesActive,
    groundsActive,
    questionsOfLawActive,
    appealPrayersActive,
    interimReliefActive,
    appendixActive,
    factsActive,
    declarationsActive,
  } = derived;

  const factsEditor = (
    <FactsSection
      factsPath="wp.factsRows"
      annexureModePath="wp.annexureMode"
      storedFactsPath="wp.facts"
    />
  );

  const availableSections = useMemo(() => {
    const list: { id: SlpSection; label: string; active: boolean }[] = [
      { id: 'listOfDates', label: 'List of Dates', active: listOfDatesActive },
      { id: 'grounds', label: 'Grounds', active: groundsActive },
      { id: 'synopsis', label: 'Synopsis', active: synopsisActive },
      { id: 'questionsOfLaw', label: 'Questions of Law', active: questionsOfLawActive },
    ];
    if (isAppealProject) {
      list.push({ id: 'facts', label: 'Facts', active: factsActive });
      list.push({ id: 'reliefs', label: 'Prayers', active: appealPrayersActive });
    } else {
      list.push({ id: 'interimRelief', label: 'Interim Relief', active: interimReliefActive });
    }
    list.push({ id: 'appendix', label: 'Appendix', active: appendixActive });
    return list;
  }, [
    listOfDatesActive,
    groundsActive,
    synopsisActive,
    questionsOfLawActive,
    isAppealProject,
    factsActive,
    appealPrayersActive,
    interimReliefActive,
    appendixActive,
  ]);

  // Sanitize any legacy or cross-court slot state (e.g. declarations, or
  // switching between SLP and Statutory Appeal which have different sections).
  useEffect(() => {
    const allowedIds = new Set(availableSections.map((s) => s.id));
    if (paneSlots.some((s) => !allowedIds.has(s))) {
      setPaneSlots((prev) => {
        const used = new Set<SlpSection>();
        const pick = (preferred: SlpSection[]): SlpSection => {
          for (const c of preferred) {
            if (allowedIds.has(c) && !used.has(c)) {
              used.add(c);
              return c;
            }
          }
          for (const s of availableSections) {
            if (!used.has(s.id)) {
              used.add(s.id);
              return s.id;
            }
          }
          return availableSections[0]?.id ?? 'listOfDates';
        };
        return prev.map((s) => {
          if (allowedIds.has(s) && !used.has(s)) {
            used.add(s);
            return s;
          }
          if (s === 'declarations') return pick(['appendix', 'synopsis']);
          if (s === 'interimRelief' && isAppealProject) return pick(['reliefs', 'facts', 'synopsis']);
          if ((s === 'reliefs' || s === 'facts') && !isAppealProject) return pick(['synopsis', 'interimRelief', 'appendix']);
          return pick(['synopsis', 'appendix', 'listOfDates']);
        }) as [SlpSection, SlpSection, SlpSection];
      });
    }
  }, [paneSlots, availableSections, isAppealProject, setPaneSlots]);

  // Sequences for "View Next" cycling
  const twoPaneSets: [SlpSection, SlpSection][] = useMemo(() => {
    if (isAppealProject) {
      return [
        ['listOfDates', 'synopsis'],
        ['grounds', 'questionsOfLaw'],
        ['facts', 'reliefs'],
        ['reliefs', 'appendix'],
      ];
    }
    return [
      ['listOfDates', 'synopsis'],
      ['grounds', 'questionsOfLaw'],
      ['appendix', 'interimRelief'],
    ];
  }, [isAppealProject]);

  const threePaneSets: [SlpSection, SlpSection, SlpSection][] = useMemo(() => {
    if (isAppealProject) {
      return [
        ['listOfDates', 'grounds', 'synopsis'],
        ['questionsOfLaw', 'facts', 'reliefs'],
        ['grounds', 'reliefs', 'appendix'],
      ];
    }
    return [
      ['listOfDates', 'grounds', 'synopsis'],
      ['questionsOfLaw', 'interimRelief', 'appendix'],
    ];
  }, [isAppealProject]);

  const handleViewNext = () => {
    setMaximizedPane(null);
    if (paneCount === 2) {
      const current = [paneSlots[0], paneSlots[1]];
      const matchIdx = twoPaneSets.findIndex(
        ([a, b]) => a === current[0] && b === current[1]
      );
      const nextIdx = (matchIdx + 1) % twoPaneSets.length;
      const [s0, s1] = twoPaneSets[nextIdx];
      setPaneSlots((prev) => [s0, s1, prev[2]]);
    } else {
      const matchIdx = threePaneSets.findIndex(
        ([a, b, c]) => a === paneSlots[0] && b === paneSlots[1] && c === paneSlots[2]
      );
      const nextIdx = (matchIdx + 1) % threePaneSets.length;
      const [s0, s1, s2] = threePaneSets[nextIdx];
      setPaneSlots([s0, s1, s2]);
    }
  };

  const handleTogglePaneCount = () => {
    const nextCount: 2 | 3 = paneCount === 3 ? 2 : 3;
    setPaneCount(nextCount);
    setMaximizedPane(null);
    if (nextCount === 2) {
      const current = [paneSlots[0], paneSlots[1]];
      const match = twoPaneSets.some(([a, b]) => a === current[0] && b === current[1]);
      if (!match) {
        const [s0, s1] = twoPaneSets[0];
        setPaneSlots((prev) => [s0, s1, prev[2]]);
      }
    } else {
      const match = threePaneSets.some(([a, b, c]) => a === paneSlots[0] && b === paneSlots[1] && c === paneSlots[2]);
      if (!match) {
        setPaneSlots(threePaneSets[0]);
      }
    }
  };

  const handleSelectPane = (paneIndex: number, newSection: SlpSection) => {
    setPaneSlots((prev) => {
      const next = [...prev] as [SlpSection, SlpSection, SlpSection];
      const maxSlots = paneCount;
      const existingIndex = next.slice(0, maxSlots).findIndex((s, idx) => s === newSection && idx !== paneIndex);
      if (existingIndex !== -1) {
        // Swap slots smoothly!
        next[existingIndex] = next[paneIndex];
      }
      next[paneIndex] = newSection;
      return next;
    });
  };

  const handlePillSelect = (sec: SlpSection) => {
    const visible = paneSlots.slice(0, paneCount);
    if (maximizedPane !== null) {
      const idx = paneSlots.indexOf(sec);
      if (idx !== -1) {
        setMaximizedPane(idx);
      } else {
        handleSelectPane(maximizedPane, sec);
      }
      return;
    }
    if (visible.includes(sec)) {
      // Already visible — keep layout stable
      return;
    }
    // Open hidden section in the right-most visible pane (preserves Pane 0 / LoD)
    handleSelectPane(paneCount - 1, sec);
  };

  // Modular 2-pane or 3-pane workspace
  return (
    <EditorProvider>
      <div className="flex flex-col h-[calc(100vh-160px)]">
        <div className="flex items-center gap-1.5 mb-1 min-w-0">
          {/* Panes Switch Button: 1-click toggle between 3 Panes and 2 Panes */}
          <Button
            data-ro-nav
            variant="outline"
            size="sm"
            onClick={handleTogglePaneCount}
            className="h-8 text-xs gap-1.5 px-2.5 font-normal cursor-pointer select-none shrink-0"
            title={paneCount === 3 ? "Click to switch to 2 Panes" : "Click to switch to 3 Panes"}
          >
            {paneCount === 3 ? (
              <>
                <Columns3 className="h-3.5 w-3.5 text-muted-foreground" />
                <span>3 Panes</span>
              </>
            ) : (
              <>
                <Columns2 className="h-3.5 w-3.5 text-muted-foreground" />
                <span>2 Panes</span>
              </>
            )}
          </Button>

          {/* Visible Section Pill Strip (replaces opaque View Next cycling) */}
          <SectionPillStrip
            sections={availableSections.map((s) => ({
              ...s,
              shortLabel:
                s.id === 'listOfDates' ? 'LoD' :
                s.id === 'questionsOfLaw' ? 'QoL' :
                s.id === 'interimRelief' ? 'Interim' :
                s.label,
            }))}
            openSections={paneSlots.slice(0, paneCount)}
            maximizedSection={maximizedPane !== null ? paneSlots[maximizedPane] : null}
            onSelectSection={handlePillSelect}
          />

          {/* Declarations Dialog Button (SLP only) */}
          {!isAppealProject && (
            <DeclarationsDialog />
          )}

          <SectionPageStats court="slp" />
          <div className="flex-grow"></div>
          <EditorToolbar />
        </div>

        {maximizedPane !== null ? (
          <div className="flex-grow rounded-lg border p-1.5 flex flex-col min-h-0 bg-card">
            <PaneHeader
              paneIndex={maximizedPane}
              section={paneSlots[maximizedPane]}
              onSelectSection={(s) => handleSelectPane(maximizedPane, s)}
              sections={availableSections}
              isMaximized={true}
              onToggleMaximize={() => setMaximizedPane(null)}
            />
            <div className="flex-grow overflow-auto min-h-0 pt-1">
              <SectionContent
                section={paneSlots[maximizedPane]}
                isAppealProject={isAppealProject}
                annexureMode={annexureMode}
                factsEditor={factsEditor}
                form={form}
              />
            </div>
          </div>
        ) : (
          <ResizablePanelGroup direction="horizontal" className="flex-grow rounded-lg border overflow-hidden">
            <ResizablePanel id="slp-p0" order={1} defaultSize={paneCount === 2 ? 50 : 42} minSize={20} className="min-w-0 overflow-hidden">
              <div className="flex flex-col h-full p-1.5 min-w-0 overflow-hidden">
                <PaneHeader
                  paneIndex={0}
                  section={paneSlots[0]}
                  onSelectSection={(s) => handleSelectPane(0, s)}
                  sections={availableSections}
                  isMaximized={false}
                  onToggleMaximize={() => setMaximizedPane(0)}
                />
                <div className="flex-grow overflow-auto min-h-0 pt-1">
                  <SectionContent
                    section={paneSlots[0]}
                    isAppealProject={isAppealProject}
                    annexureMode={annexureMode}
                    factsEditor={factsEditor}
                    form={form}
                  />
                </div>
              </div>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel id="slp-p1" order={2} defaultSize={paneCount === 2 ? 50 : 33} minSize={20} className="min-w-0 overflow-hidden">
              <div className="flex flex-col h-full p-1.5 min-w-0 overflow-hidden">
                <PaneHeader
                  paneIndex={1}
                  section={paneSlots[1]}
                  onSelectSection={(s) => handleSelectPane(1, s)}
                  sections={availableSections}
                  isMaximized={false}
                  onToggleMaximize={() => setMaximizedPane(1)}
                />
                <div className="flex-grow overflow-auto min-h-0 pt-1">
                  <SectionContent
                    section={paneSlots[1]}
                    isAppealProject={isAppealProject}
                    annexureMode={annexureMode}
                    factsEditor={factsEditor}
                    form={form}
                  />
                </div>
              </div>
            </ResizablePanel>
            {paneCount === 3 && (
              <>
                <ResizableHandle withHandle />
                <ResizablePanel id="slp-p2" order={3} defaultSize={25} minSize={18} className="min-w-0 overflow-hidden">
                  <div className="flex flex-col h-full p-1.5 min-w-0 overflow-hidden">
                    <PaneHeader
                      paneIndex={2}
                      section={paneSlots[2]}
                      onSelectSection={(s) => handleSelectPane(2, s)}
                      sections={availableSections}
                      isMaximized={false}
                      onToggleMaximize={() => setMaximizedPane(2)}
                    />
                    <div className="flex-grow overflow-auto min-h-0 pt-1">
                      <SectionContent
                        section={paneSlots[2]}
                        isAppealProject={isAppealProject}
                        annexureMode={annexureMode}
                        factsEditor={factsEditor}
                        form={form}
                      />
                    </div>
                  </div>
                </ResizablePanel>
              </>
            )}
          </ResizablePanelGroup>
        )}
      </div>
    </EditorProvider>
  );
}
