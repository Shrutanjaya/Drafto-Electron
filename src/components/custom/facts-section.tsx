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
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormField, FormControl } from "@/components/ui/form";
import {
  annexureModeOf,
  annexureModePath as getAnnexureModePath,
  factsRowsOf,
  factsRowsPath as getFactsRowsPath,
  legacyFactsPath as getLegacyFactsPath,
  factsRowsFromLod,
  appendNewLodRowsToFactsRows,
  convertFactsHtmlToRows,
} from "@/lib/wp/facts-mode";

const WP_FACTS_STYLES = [
  { value: "lower-alpha", label: "a., b., c." },
  { value: "lower-roman", label: "i., ii., iii." },
  { value: "upper-alpha", label: "A., B., C." },
  { value: "upper-roman", label: "I., II., III." },
  { value: "decimal", label: "1., 2., 3." },
];

interface FactsSectionProps {
  factsPath?: string;
  annexureModePath?: string;
  storedFactsPath?: string;
  headerExtra?: React.ReactNode;
  subtitle?: string;
  className?: string;
}

export function FactsSection({
  factsPath: customFactsPath,
  annexureModePath: customAnnexureModePath,
  storedFactsPath: customStoredFactsPath,
  headerExtra,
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
        form.setValue(factsPath as any, converted as any, { shouldDirty: false });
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

  const handleAnnexureModeChange = (newMode: "lod" | "facts") => {
    if (newMode === annexureMode) return;
    const proj = form.getValues();
    form.setValue(annexureModePath as any, newMode, { shouldDirty: true });

    // When switching to 'facts', carry annexures across to facts rows if facts has none
    if (newMode === "facts") {
      const currentFacts = factsRowsOf(proj);
      const factsHasAnnexures = currentFacts.some((r: any) => (r.annexures || []).length > 0);
      const currentLod = proj.listOfDates || [];
      const lodHasAnnexures = currentLod.some((r: any) => (r.annexures || []).length > 0);
      if (!factsHasAnnexures && lodHasAnnexures) {
        const lodMap = new Map(currentLod.map((l: any) => [l.id, l]));
        const updatedFacts = currentFacts.map((r: any) => {
          const matchingLod = lodMap.get(r.id);
          if (matchingLod && (matchingLod.annexures || []).length > 0) {
            return { ...r, annexures: [...matchingLod.annexures] };
          }
          return r;
        });
        form.setValue(factsPath as any, updatedFacts as any, { shouldDirty: true });
      }
    }
  };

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

  const defaultNumberingPicker = courtType !== "OriginalApplicationCAT" ? (
    <FormField
      control={form.control}
      name={"wp.numbering.facts" as any}
      render={({ field }) => (
        <div className="inline-flex items-center gap-1.5 text-xs">
          <span className="text-[11px] font-medium text-muted-foreground">Sub-para:</span>
          <Select onValueChange={field.onChange} value={field.value || "lower-alpha"}>
            <FormControl>
              <SelectTrigger className="h-6 w-[100px] px-2 text-[11px]">
                <SelectValue />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {WP_FACTS_STYLES.map((o) => (
                <SelectItem key={o.value} value={o.value} className="text-xs">
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    />
  ) : null;

  return (
    <div className={cn("flex h-full flex-col gap-2", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Mark Annexures in:</span>
            <div className="inline-flex rounded-md border p-0.5 bg-muted/30">
              <button
                type="button"
                onClick={() => handleAnnexureModeChange("lod")}
                className={cn(
                  "px-2.5 py-0.5 rounded text-xs transition-colors cursor-pointer",
                  annexureMode === "lod"
                    ? "bg-background text-foreground font-medium shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                List of Dates
              </button>
              <button
                type="button"
                onClick={() => handleAnnexureModeChange("facts")}
                className={cn(
                  "px-2.5 py-0.5 rounded text-xs transition-colors cursor-pointer",
                  annexureMode === "facts"
                    ? "bg-background text-foreground font-medium shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Facts
              </button>
            </div>
          </div>
          {headerExtra || defaultNumberingPicker}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {newLodRowCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              title="Add rows for List-of-Dates entries added after the last populate, without touching your existing rows"
              onClick={handleAppendNewRows}
            >
              <ListPlus className="mr-1 h-3.5 w-3.5" />
              Append {newLodRowCount} new row{newLodRowCount === 1 ? "" : "s"}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            title="Populate the Facts table from the List of Dates"
            onClick={handlePopulateFromLod}
          >
            <Sparkles className="mr-1 h-3.5 w-3.5" />
            Populate from List of Dates
          </Button>
        </div>
      </div>

      {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}

      <div className="flex-grow overflow-auto">
        <LoDTable key={`${factsPath}-${tableRevision}`} name={factsPath} hideDate hideAnnexures={annexureMode === "lod"} allowHeadings={true} />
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
