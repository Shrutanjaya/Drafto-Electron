
"use client";

import { useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
} from "@/components/ui/form";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ChevronDown, ChevronRight, FileDown } from "lucide-react";
import type { DraftoProject } from "@/lib/schema";
import { getChecklistQueries, CHECKLIST_DECLARATION } from "@/lib/checklist-queries";
import { isPil, isScWpFamily, isAppeal } from "@/lib/court-family";
import { MayurButton } from "@/components/custom/mayur-button";
import { SectionTunePopover } from "@/components/custom/section-tune-popover";

type ChecklistKey = keyof DraftoProject['checklist'];
type ChecklistValue = "Yes" | "No" | "NA";

const ChecklistItem = ({ name, label, options, sub }: { name: ChecklistKey; label: string; options: ChecklistValue[]; sub?: boolean }) => (
  <FormField
    name={`checklist.${name}`}
    render={({ field }) => (
      <FormItem className="flex items-center justify-between gap-3 py-1.5 border-b space-y-0">
        <FormLabel className={`text-xs font-normal leading-snug ${sub ? 'pl-4 text-muted-foreground' : ''}`}>{label}</FormLabel>
        <FormControl>
          <SegmentedControl
            size="xs"
            value={field.value as ChecklistValue}
            onChange={field.onChange}
            options={options.map((o) => ({ value: o, label: o }))}
            className="shrink-0"
          />
        </FormControl>
      </FormItem>
    )}
  />
);

// Main checklist number derived from the `q<N>_` name prefix (e.g. q13_a -> 13).
const getNumericPrefix = (name: string): number | null => {
  const match = name.match(/^q(\d+)_/);
  return match ? parseInt(match[1], 10) : null;
};

export function AdvocateChecklistTab() {
  const form = useFormContext<DraftoProject>();
  // Point 1 reads "SLP (Crl.)" in a criminal SLP, "SLP (C)" otherwise.
  const caseType = useWatch({ control: form.control, name: "caseType" });
  const courtType = useWatch({ control: form.control, name: "courtType" });
  const isPilCase = isPil(courtType);
  const [showPilItems, setShowPilItems] = useState(isPilCase);
  const checklistQueries = getChecklistQueries(caseType, courtType);

  const handleResetToDefaults = () => {
    const isSlpLike = !isScWpFamily(courtType) && !isAppeal(courtType);
    const naByDefault = new Set(["q8_certificate", "q11_secondAppeal", "q14_aft"]);
    for (const item of checklistQueries) {
      if (item.header) continue;
      if (item.name.startsWith("q13_")) {
        form.setValue(`checklist.${item.name}` as any, isPilCase ? "Yes" : "NA", { shouldDirty: true });
      } else if (!isSlpLike && (item.name === "q1_form28" || item.name === "q3_papersArranged")) {
        form.setValue(`checklist.${item.name}` as any, "NA", { shouldDirty: true });
      } else if (naByDefault.has(item.name)) {
        form.setValue(`checklist.${item.name}` as any, "NA", { shouldDirty: true });
      } else {
        form.setValue(`checklist.${item.name}` as any, "Yes", { shouldDirty: true });
      }
    }
    form.setValue("checklist.declarationVerified", false, { shouldDirty: true });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <h4 className="text-xs font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wide">Advocate&apos;s Checklist</h4>
        <div className="flex items-center gap-1.5">
          <MayurButton section="checklist" />
          <Button
            type="button"
            data-ro-nav
            data-testid="checklist-docx-btn"
            variant="ghost"
            size="icon"
            className="h-6 w-6 text-muted-foreground hover:text-primary cursor-pointer"
            title="Download Advocate's Checklist (.docx)"
            aria-label="Download Advocate's Checklist (.docx)"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("drafto-export-docx", { detail: { action: "advocateChecklist" } })
              )
            }
          >
            <FileDown className="h-3.5 w-3.5" />
          </Button>
          <SectionTunePopover
            preset="checklist"
            court={isScWpFamily(courtType) ? "sc-wp" : "slp"}
            title="Checklist settings & defaults"
            onResetDefaults={handleResetToDefaults}
          />
        </div>
      </div>
      {/* Attestation the advocate must tick before filing. */}
      <FormField
        control={form.control}
        name="checklist.declarationVerified"
        render={({ field }) => (
          <FormItem className="flex items-start gap-2 rounded-md border border-fuchsia-300 dark:border-fuchsia-800/60 bg-fuchsia-50 dark:bg-fuchsia-950/30 p-2.5 space-y-0">
            <FormControl>
              <Checkbox checked={!!field.value} onCheckedChange={field.onChange} className="mt-0.5" />
            </FormControl>
            <FormLabel className="text-xs font-normal leading-relaxed text-fuchsia-800 dark:text-fuchsia-300 cursor-pointer">
              <span className="font-semibold">Declaration: </span>
              {CHECKLIST_DECLARATION}
            </FormLabel>
          </FormItem>
        )}
      />

      <div className="space-y-0.5 rounded-md border p-2">
        {checklistQueries.map((item, index) => {
          const isPilSub = item.sub && item.name.startsWith("q13_");
          if (isPilSub && !isPilCase && !showPilItems) return null;

          const currentPrefix = getNumericPrefix(item.name);
          const prevPrefix = index > 0 ? getNumericPrefix(checklistQueries[index - 1].name) : null;
          const showNumber = currentPrefix !== null && currentPrefix !== prevPrefix;

          if (item.header && item.name === "q13_pil") {
            return (
              <div key={item.name} className="flex items-start">
                <span className="w-7 pt-2 text-xs font-medium shrink-0">13.</span>
                <div className="flex-grow">
                  <div className="flex items-center justify-between gap-2 py-1.5 border-b text-xs">
                    <span className="text-foreground/90">{item.label}</span>
                    {!isPilCase && (
                      <button
                        type="button"
                        onClick={() => setShowPilItems((v) => !v)}
                        className="inline-flex items-center gap-1 shrink-0 rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
                      >
                        {showPilItems ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                        {showPilItems ? "Hide PIL items" : "PIL only (NA)"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          }

          return (
            <div key={item.name} className="flex items-start">
              <span className="w-7 pt-2 text-xs font-medium shrink-0">
                {showNumber ? `${currentPrefix}.` : ""}
              </span>
              <div className="flex-grow">
                {item.header ? (
                  <div className="py-1.5 border-b text-xs font-normal">{item.label}</div>
                ) : (
                  <ChecklistItem name={item.name as ChecklistKey} label={item.label} options={item.options} sub={item.sub} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
