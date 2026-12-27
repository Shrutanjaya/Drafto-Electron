"use client";

import React, { useEffect, useMemo } from "react";
import { useFormContext } from "react-hook-form";
import { useDerivedFormState } from "@/hooks/use-derived-form-state";
import type { DraftoProject } from "@/lib/schema";
import { LoDTable } from "@/components/custom/lod-table";
import { AamTable } from "@/components/custom/aam-table";
import { AppendixContent } from "@/components/dialogs/appendix-dialog";
import { appendixHasContent } from "@/lib/appendix";
import {
  PetitionPaneWorkspace,
  type WorkspaceSectionDef,
} from "@/components/custom/petition-pane-workspace";
import { BadhiyaBox } from "@/components/custom/badhiya-box";
import { FormControl, FormField, FormItem } from "@/components/ui/form";
import { Checkbox } from "@/components/ui/checkbox";
import { FactsSection } from "@/components/custom/facts-section";
import { isPil } from "@/lib/court-family";
import { withSilentFormUpdate } from "@/lib/dirty-guard";

type ScWpPetitionSection = "synopsis" | "listOfDates" | "reliefs" | "facts" | "grounds" | "appendix";

const RESIDUAL_PRAYER =
  "Pass any such other order(s) as this Hon'ble Court may deem fit in the facts and circumstances of this case.";

const stripHtml = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const hasSubstantiveRelief = (rows: any[] | undefined): boolean =>
  Array.isArray(rows) &&
  rows.some((r: any) => {
    const plain = stripHtml(r?.particulars);
    return plain.length > 0 && !/^pass\s+(any\s+)?such\s+other/i.test(plain);
  });

export function ScWpPetitionTab() {
  const form = useFormContext<DraftoProject>();

  // Ensure residual prayer exists in wp.reliefs (silent hydration on mount)
  useEffect(() => {
    const currentReliefs = form.getValues("wp.reliefs") || [];
    if (currentReliefs.length === 0) {
      withSilentFormUpdate(() =>
        form.setValue(
          "wp.reliefs",
          [
            { id: `r_${Date.now()}_1`, particulars: "" },
            { id: `r_${Date.now()}_2`, particulars: RESIDUAL_PRAYER },
          ],
          { shouldDirty: false }
        )
      );
    } else if (
      !currentReliefs.some((r: any) =>
        (r.particulars || "").trim().toLowerCase().startsWith("pass any such other")
      )
    ) {
      withSilentFormUpdate(() =>
        form.setValue(
          "wp.reliefs",
          [...currentReliefs, { id: `r_${Date.now()}_res`, particulars: RESIDUAL_PRAYER }],
          { shouldDirty: false }
        )
      );
    }
  }, [form]);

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
      isPilProject: isPil(vals.courtType),
      synopsisActive: stripHtml(vals.synopsis).length > 0,
      lodActive: hasLoDRow(vals.listOfDates),
      reliefsActive: hasSubstantiveRelief(vals.wp?.reliefs),
      factsActive:
        (Array.isArray(factsRows) && factsRows.some((r: any) => stripHtml(r?.event).length > 0)) ||
        stripHtml(vals.wp?.facts).length > 0,
      groundsActive: hasAamRow(vals.grounds),
      appendixActive: appendixRows.length > 0 && appendixRows.every(appendixHasContent),
    };
  });

  const {
    annexureMode,
    isPilProject,
    synopsisActive,
    lodActive,
    reliefsActive,
    factsActive,
    groundsActive,
    appendixActive,
  } = derived;

  const synopsisEditor = (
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

  const lodEditor = (
    <div className="space-y-1.5 h-full flex flex-col">
      <p className="text-[11px] text-muted-foreground">
        Chronology of events with attached annexures. In Writ Petitions, annexure sentences appear only in the Facts section, while Impugned Orders (marked IO) appear in Paragraph 1.
      </p>
      <div className="flex-grow overflow-auto">
        <LoDTable hideAnnexures={annexureMode === "facts"} />
      </div>
    </div>
  );

  const reliefsEditor = (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Synced to Paragraph 1 and final Prayers (residuary prayer last).
        Type each relief&rsquo;s own punctuation (&ldquo;; and&rdquo; between, a full stop after the last).
      </p>
      <AamTable name="wp.reliefs" />
    </div>
  );

  const factsEditor = (
    <div className="flex h-full flex-col gap-2 min-w-0">
      {isPilProject && (
        <FormField
          control={form.control}
          name="pil.injuryToPublic"
          render={({ field }) => (
            <FormItem className="flex flex-col space-y-1">
              <p className="text-xs font-medium">
                Nature of injury caused or likely to be caused to the public:
              </p>
              <FormControl>
                <div className="h-28">
                  <BadhiyaBox value={field.value} onChange={field.onChange} path={field.name} />
                </div>
              </FormControl>
            </FormItem>
          )}
        />
      )}
      <FactsSection
        factsPath="wp.factsRows"
        annexureModePath="wp.annexureMode"
        storedFactsPath="wp.facts"
      />
    </div>
  );

  const groundsEditor = <AamTable name="grounds" defaultRows={10} allowHeadings />;

  const sections = useMemo<WorkspaceSectionDef<ScWpPetitionSection>[]>(
    () => [
      {
        id: "listOfDates",
        label: "List of Dates",
        active: lodActive,
        mayurSection: "lod",
        docxExport: { action: "slod", tooltip: "Download Synopsis & List of Dates (.docx)" },
        tune: { preset: "lod", court: "sc-wp", title: "List of Dates & copies settings" },
      },
      {
        id: "grounds",
        label: "Grounds",
        active: groundsActive,
        mayurSection: "grounds",
        docxExport: { action: "slp", tooltip: "Download Writ Petition (.docx)" },
        tune: { preset: "grounds", court: "sc-wp", title: "Grounds formatting settings" },
      },
      {
        id: "synopsis",
        label: "Synopsis",
        active: synopsisActive,
        mayurSection: "synopsis",
        docxExport: { action: "slod", tooltip: "Download Synopsis & List of Dates (.docx)" },
        tune: { preset: "quotes", court: "sc-wp", title: "Quote & heading formatting" },
      },
      {
        id: "facts",
        label: "Facts",
        active: factsActive,
        mayurSection: "facts",
        docxExport: { action: "slp", tooltip: "Download Writ Petition (.docx)" },
        tune: { preset: "facts", court: "sc-wp", title: "Facts settings" },
      },
      {
        id: "reliefs",
        label: "Relief(s)",
        active: reliefsActive,
        mayurSection: "reliefs",
        docxExport: { action: "slp", tooltip: "Download Writ Petition (.docx)" },
      },
      {
        id: "appendix",
        label: "Appendix",
        active: appendixActive,
        docxExport: { action: "appendix", tooltip: "Download Typed Appendix (.docx)" },
      },
    ],
    [lodActive, groundsActive, synopsisActive, factsActive, reliefsActive, appendixActive]
  );

  const renderSectionContent = (sec: ScWpPetitionSection) => {
    switch (sec) {
      case "synopsis": return synopsisEditor;
      case "listOfDates": return lodEditor;
      case "reliefs": return reliefsEditor;
      case "facts": return factsEditor;
      case "grounds": return groundsEditor;
      case "appendix": return <AppendixContent />;
      default: return null;
    }
  };

  return (
    <PetitionPaneWorkspace<ScWpPetitionSection>
      workspaceId="scwp"
      sections={sections}
      defaultOrder={["listOfDates", "grounds", "synopsis"]}
      revealTab="slp"
      renderSection={renderSectionContent}
    />
  );
}
