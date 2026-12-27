"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { useDerivedFormState } from "@/hooks/use-derived-form-state";
import type { DraftoProject } from "@/lib/schema";
import { LoDTable } from "@/components/custom/lod-table";
import { AamTable } from "@/components/custom/aam-table";
import { AppendixContent } from "@/components/dialogs/appendix-dialog";
import { appendixHasContent } from "@/lib/appendix";
import { DeclarationsContent } from "@/components/dialogs/declarations-dialog";
import { InterimReliefContent } from "@/components/dialogs/interim-relief-dialog";
import {
  PetitionPaneWorkspace,
  type WorkspaceSectionDef,
} from "@/components/custom/petition-pane-workspace";
import { BadhiyaBox } from "../custom/badhiya-box";
import { FormControl, FormField, FormItem } from "../ui/form";
import { Checkbox } from "@/components/ui/checkbox";
import { useCalculatedValues } from "@/hooks/use-calculated-values";
import { isAppeal } from "@/lib/court-family";
import { getPartyGrammar, adaptPartyText } from "@/lib/party-grammar";
import { FactsSection } from "@/components/custom/facts-section";
import { withSilentFormUpdate } from "@/lib/dirty-guard";
import type { MayurSectionId } from "@/lib/ai/mayur-engine";

type SlpSection =
  | "synopsis"
  | "listOfDates"
  | "facts"
  | "grounds"
  | "questionsOfLaw"
  | "reliefs"
  | "interimRelief"
  | "appendix"
  | "declarations";

const stripHtml = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const hasSubstantivePrayer = (rows: any[] | undefined): boolean =>
  Array.isArray(rows) &&
  rows.some((r: any) => {
    const plain = stripHtml(r?.particulars);
    if (!plain) return false;
    if (/^pass\s+(any\s+)?such\s+other/i.test(plain)) return false;
    if (/^allow the present appeal and set aside the impugned order;?\s*and$/i.test(plain)) return false;
    return true;
  });

function mayurSectionFor(section: SlpSection): MayurSectionId | undefined {
  switch (section) {
    case "synopsis": return "synopsis";
    case "listOfDates": return "lod";
    case "facts": return "facts";
    case "grounds": return "grounds";
    case "questionsOfLaw": return "qol";
    case "reliefs": return "reliefs";
    case "interimRelief": return "interim";
    default: return undefined;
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
    case "synopsis":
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
    case "listOfDates":
      return <LoDTable hideAnnexures={isAppealProject && annexureMode === "facts"} />;
    case "facts":
      return isAppealProject ? <>{factsEditor}</> : null;
    case "grounds":
      return <AamTable name="grounds" defaultRows={10} allowHeadings />;
    case "questionsOfLaw":
      return <AamTable name="questionsOfLaw" defaultRows={10} />;
    case "reliefs":
      return isAppealProject ? <AamTable name="appeal.prayers" defaultRows={2} /> : null;
    case "interimRelief":
      return !isAppealProject ? <InterimReliefContent /> : null;
    case "appendix":
      return <AppendixContent />;
    case "declarations":
      return !isAppealProject ? <DeclarationsContent /> : null;
    default:
      return null;
  }
}

export function SlpTab() {
  const form = useFormContext<DraftoProject>();
  const { ioText } = useCalculatedValues();

  // The statutory appeal states its Facts and has no Declarations or Interim
  // Relief. Facts live in the shared `wp.facts` field and are produced by the
  // same engine the writ tools use, with the appeal's A-series prefix.
  const courtType = useWatch({ control: form.control, name: "courtType" });
  const isAppealProject = isAppeal(courtType);

  // Always-on effect: auto-update the "Stay the operation..." prayer text
  useEffect(() => {
    const currentPrayers = form.getValues("interimReliefPrayers");
    const newPrayerText = `Stay the operation and effect of ${ioText}`;
    const prayerIndex = currentPrayers.findIndex((p: any) =>
      p.particulars.startsWith("Stay the operation")
    );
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
    const defaultResiduary =
      "Pass any such other or further order(s) as this Hon'ble Court may deem fit in the facts and circumstances of this case.";
    const autoFirstPrayer = ioText
      ? `Allow the present Appeal and set aside ${ioText}; and`
      : defaultPlaceholder;

    const current = form.getValues("appeal.prayers");
    if (!Array.isArray(current) || current.length === 0) {
      lastAutoAppealPrayerRef.current = autoFirstPrayer;
      withSilentFormUpdate(() =>
        form.setValue(
          "appeal.prayers",
          [
            { id: `item_${Date.now()}_1`, particulars: autoFirstPrayer, isHeading: false, heading: "" },
            { id: `item_${Date.now()}_2`, particulars: defaultResiduary, isHeading: false, heading: "" },
          ],
          { shouldDirty: false }
        )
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
      withSilentFormUpdate(() => form.setValue("appeal.prayers", updated, { shouldDirty: false }));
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
      withSilentFormUpdate(() =>
        form.setValue("interimReliefGrounds", updated, { shouldDirty: false })
      );
    }
  }, [watchedPetitioners, watchedRespondents, watchedCommonParties, watchedIsCommonOrder, form]);

  // Dot-active & layout flags via shallow-compared derived form state so prose/LoD
  // keystrokes never re-render the entire SlpTab tree.
  const derived = useDerivedFormState(form, (vals) => {
    const hasAamRow = (rows: any[] | undefined) =>
      Array.isArray(rows) && rows.some((r: any) => stripHtml(r?.particulars).length > 0);
    const hasLoDRow = (rows: any[] | undefined) =>
      Array.isArray(rows) &&
      rows.some(
        (r: any) =>
          String(r?.date ?? "").trim().length > 0 || stripHtml(r?.event).length > 0
      );
    const appendixRows = (vals.appendixItems ?? []) as any[];
    const factsRows = (vals.wp as any)?.factsRows;

    return {
      annexureMode: ((vals.wp as any)?.annexureMode || "lod") as string,
      synopsisActive: stripHtml(vals.synopsis).length > 0,
      listOfDatesActive: hasLoDRow(vals.listOfDates),
      groundsActive: hasAamRow(vals.grounds),
      questionsOfLawActive: hasAamRow(vals.questionsOfLaw),
      appealPrayersActive: hasSubstantivePrayer((vals as any).appeal?.prayers),
      interimReliefActive:
        Boolean(vals.wantsInterimRelief) && hasSubstantivePrayer(vals.interimReliefPrayers),
      appendixActive: appendixRows.length > 0 && appendixRows.every(appendixHasContent),
      factsActive:
        (Array.isArray(factsRows) && factsRows.some((r: any) => stripHtml(r?.event).length > 0)) ||
        stripHtml(vals.wp?.facts).length > 0,
      declarationsCount: [
        vals.declarations?.noOtherSLPFiled,
        vals.declarations?.annexuresTrueCopies,
        vals.aorCertificate?.confinedToPleadings,
        vals.aorCertificate?.annexuresNecessary,
        vals.aorCertificate?.basedOnInstructions,
      ].filter(Boolean).length,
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
    declarationsCount,
  } = derived;

  const factsEditor = (
    <FactsSection
      factsPath="wp.factsRows"
      annexureModePath="wp.annexureMode"
      storedFactsPath="wp.facts"
    />
  );

  const availableSections = useMemo<WorkspaceSectionDef<SlpSection>[]>(() => {
    const mainDocName = isAppealProject ? "Appeal" : "SLP";
    const list: WorkspaceSectionDef<SlpSection>[] = [
      {
        id: "listOfDates",
        label: "List of Dates",
        active: listOfDatesActive,
        mayurSection: mayurSectionFor("listOfDates"),
        docxExport: { action: "slod", tooltip: "Download Synopsis & List of Dates (.docx)" },
        tune: { preset: "lod", court: "slp", title: "List of Dates & copies settings" },
      },
      {
        id: "grounds",
        label: "Grounds",
        active: groundsActive,
        mayurSection: mayurSectionFor("grounds"),
        docxExport: { action: "slp", tooltip: `Download ${mainDocName} (.docx)` },
        tune: { preset: "grounds", court: "slp", title: "Grounds formatting settings" },
      },
      {
        id: "synopsis",
        label: "Synopsis",
        active: synopsisActive,
        mayurSection: mayurSectionFor("synopsis"),
        docxExport: { action: "slod", tooltip: "Download Synopsis & List of Dates (.docx)" },
        tune: { preset: "quotes", court: "slp", title: "Quote & heading formatting" },
      },
      {
        id: "questionsOfLaw",
        label: "Questions of Law",
        active: questionsOfLawActive,
        mayurSection: mayurSectionFor("questionsOfLaw"),
        docxExport: { action: "slp", tooltip: `Download ${mainDocName} (.docx)` },
      },
    ];
    if (isAppealProject) {
      list.push({
        id: "facts",
        label: "Facts",
        active: factsActive,
        mayurSection: mayurSectionFor("facts"),
        docxExport: { action: "slp", tooltip: `Download ${mainDocName} (.docx)` },
        tune: { preset: "facts", court: "slp", title: "Facts settings" },
      });
      list.push({
        id: "reliefs",
        label: "Prayers",
        active: appealPrayersActive,
        mayurSection: mayurSectionFor("reliefs"),
        docxExport: { action: "slp", tooltip: `Download ${mainDocName} (.docx)` },
      });
    } else {
      list.push({
        id: "interimRelief",
        label: "Interim Relief",
        active: interimReliefActive,
        mayurSection: mayurSectionFor("interimRelief"),
        docxExport: { action: "slp", tooltip: `Download ${mainDocName} (.docx)` },
      });
    }
    list.push({
      id: "appendix",
      label: "Appendix",
      active: appendixActive,
      docxExport: { action: "appendix", tooltip: "Download Typed Appendix (.docx)" },
    });
    if (!isAppealProject) {
      list.push({
        id: "declarations",
        label: "Declarations",
        active: declarationsCount === 5,
        docxExport: { action: "slp", tooltip: `Download ${mainDocName} (.docx)` },
      });
    }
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
    declarationsCount,
  ]);

  return (
    <PetitionPaneWorkspace<SlpSection>
      workspaceId={isAppealProject ? "appeal" : "slp"}
      sections={availableSections}
      defaultOrder={["listOfDates", "grounds", "synopsis"]}
      revealTab="slp"
      renderSection={(sec) => (
        <SectionContent
          section={sec}
          isAppealProject={isAppealProject}
          annexureMode={annexureMode}
          factsEditor={factsEditor}
          form={form}
        />
      )}
    />
  );
}
