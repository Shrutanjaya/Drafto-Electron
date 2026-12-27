"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { useDerivedFormState } from "@/hooks/use-derived-form-state";
import type { DraftoProject } from "@/lib/schema";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Sparkles, ListPlus } from "lucide-react";
import { LoDTable } from "@/components/custom/lod-table";
import { withSilentFormUpdate } from "@/lib/dirty-guard";
import { cn } from "@/lib/utils";
import {
  annexureModePath as getAnnexureModePath,
  factsRowsPath as getFactsRowsPath,
  legacyFactsPath as getLegacyFactsPath,
  factsRowsFromLod,
  appendNewLodRowsToFactsRows,
  convertFactsHtmlToRows,
} from "@/lib/wp/facts-mode";

interface FactsSectionProps {
  factsPath?: string;
  annexureModePath?: string;
  storedFactsPath?: string;
  subtitle?: string;
  className?: string;
}

export function FactsSection({
  factsPath: customFactsPath,
  annexureModePath: customAnnexureModePath,
  storedFactsPath: customStoredFactsPath,
  subtitle,
  className,
}: FactsSectionProps) {
  const form = useFormContext<DraftoProject>();
  const courtType = useWatch({ control: form.control, name: "courtType" });

  const factsPath = customFactsPath || getFactsRowsPath(courtType);
  const annexureModePath = customAnnexureModePath || getAnnexureModePath(courtType);
  const storedFactsPath = customStoredFactsPath || getLegacyFactsPath(courtType);

  const annexureMode = useWatch({ control: form.control, name: annexureModePath as any }) || "lod";
  const [tableRevision, setTableRevision] = React.useState(0);
  const hasMigratedRef = React.useRef(false);

  // Auto-migrate legacy monolithic facts HTML to factsRows on load if factsRows is empty (only once)
  useEffect(() => {
    if (hasMigratedRef.current) return;
    hasMigratedRef.current = true;
    const currentRows = form.getValues(factsPath as any) || [];
    const storedHtml = form.getValues(storedFactsPath as any) || "";
    if (currentRows.length === 0 && typeof storedHtml === "string" && storedHtml.trim()) {
      const converted = convertFactsHtmlToRows(storedHtml);
      if (converted.length > 0) {
        withSilentFormUpdate(() => form.setValue(factsPath as any, converted as any, { shouldDirty: false }));
      }
    }
  }, [form, factsPath, storedFactsPath]);

  // Compute how many new LoD rows exist that are not yet in factsRows (drives "Append new rows")
  // without re-rendering FactsSection on every List of Dates keystroke.
  const { newLodRowCount } = useDerivedFormState(form, (vals) => {
    const lod = vals.listOfDates || [];
    const fRows = (factsPath === "oa.factsRows" ? vals.oa?.factsRows : vals.wp?.factsRows) || [];
    const existingIds = new Set((fRows as any[]).map((r) => r?.id));
    let count = 0;
    for (const l of lod as any[]) {
      if (
        (String(l?.date ?? "").trim() || String(l?.event ?? "").trim() || (l?.annexures || []).length > 0) &&
        !existingIds.has(l?.id)
      ) {
        count++;
      }
    }
    return { newLodRowCount: count };
  });

  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);

  const executePopulateFromLod = () => {
    const proj = form.getValues();
    const currentRows = form.getValues(factsPath as any) || [];
    const newRows = factsRowsFromLod(proj, currentRows);
    form.setValue(factsPath as any, newRows as any, { shouldDirty: true });
    window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: factsPath } }));
    setTableRevision((v) => v + 1);
  };

  const handlePopulateFromLod = () => {
    const currentRows = form.getValues(factsPath as any) || [];
    const hasExistingText = currentRows.some((r: any) => (r.event || "").trim());
    if (hasExistingText) {
      setConfirmReplaceOpen(true);
      return;
    }
    executePopulateFromLod();
  };

  const handleAppendNewRows = () => {
    const proj = form.getValues();
    const currentRows = form.getValues(factsPath as any) || [];
    const updated = appendNewLodRowsToFactsRows(proj, currentRows);
    form.setValue(factsPath as any, updated as any, { shouldDirty: true });
    window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: factsPath } }));
    setTableRevision((v) => v + 1);
  };

  const populateControls = (
    <>
      {newLodRowCount > 0 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 px-2 text-[11px] cursor-pointer"
          title="Add rows for List-of-Dates entries added after the last populate, without touching your existing rows"
          onClick={handleAppendNewRows}
        >
          <ListPlus className="mr-1 h-3 w-3 shrink-0" />
          Append {newLodRowCount} new
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="h-6 px-2 text-[11px] cursor-pointer"
        title="Populate the Facts table from the List of Dates"
        onClick={handlePopulateFromLod}
      >
        <Sparkles className="mr-1 h-3 w-3 shrink-0" />
        Populate from LoD
      </Button>
    </>
  );

  return (
    <div className={cn("flex h-full flex-col gap-1 min-w-0 w-full", className)}>
      {subtitle && <p className="text-[11px] text-muted-foreground px-1">{subtitle}</p>}

      <div className="flex-grow overflow-y-auto overflow-x-hidden min-w-0">
        <LoDTable
          key={`${factsPath}-${tableRevision}`}
          name={factsPath}
          hideDate
          hideAnnexures={annexureMode === "lod"}
          allowHeadings={true}
          topBarExtra={populateControls}
        />
      </div>

      <AlertDialog open={confirmReplaceOpen} onOpenChange={setConfirmReplaceOpen}>
        <AlertDialogContent className="sm:max-w-[420px]">
          <AlertDialogHeader>
            <AlertDialogTitle>Replace existing Facts?</AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              This will regenerate the Facts table from the List of Dates and overwrite edits made to existing Facts rows.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmReplaceOpen(false);
                executePopulateFromLod();
              }}
            >
              Replace Facts
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
