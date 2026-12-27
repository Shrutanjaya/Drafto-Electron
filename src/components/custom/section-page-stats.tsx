"use client";

import React from "react";
import { useFormContext } from "react-hook-form";
import type { DraftoProject } from "@/lib/schema";
import { useDerivedFormState } from "@/hooks/use-derived-form-state";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

export type StatsSectionKind = "synopsis" | "listOfDates" | "facts" | "grounds";

function countWords(htmlOrText: unknown): number {
  if (!htmlOrText) return 0;
  const plain = String(htmlOrText).replace(/<[^>]+>/g, " ").trim();
  if (!plain) return 0;
  return plain.split(/\s+/).filter(Boolean).length;
}

function wordsForSection(vals: DraftoProject, section: StatsSectionKind): number {
  switch (section) {
    case "synopsis":
      return countWords(vals.synopsis);
    case "listOfDates": {
      let total = 0;
      for (const row of vals.listOfDates || []) {
        total += countWords((row as any)?.date) + countWords((row as any)?.event);
      }
      return total;
    }
    case "facts": {
      const isOa = vals.courtType === "OriginalApplicationCAT";
      const rows = isOa ? (vals.oa as any)?.factsRows : (vals.wp as any)?.factsRows;
      if (Array.isArray(rows) && rows.length > 0) {
        let total = 0;
        for (const row of rows) {
          total += countWords(row?.heading) + countWords(row?.event);
        }
        return total;
      }
      return countWords(isOa ? vals.oa?.facts : vals.wp?.facts);
    }
    case "grounds": {
      let total = 0;
      for (const row of vals.grounds || []) {
        total += countWords((row as any)?.heading) + countWords((row as any)?.particulars);
      }
      return total;
    }
  }
}

const SECTION_TITLES: Record<StatsSectionKind, string> = {
  synopsis: "Synopsis",
  listOfDates: "List of Dates",
  facts: "Facts",
  grounds: "Grounds",
};

/**
 * Compact per-section word & estimated page count shown directly beside
 * List of Dates, Facts, Grounds, and Synopsis pane headings across all courts.
 */
export function PaneSectionStats({
  section,
  compact = false,
}: {
  section: StatsSectionKind;
  compact?: boolean;
}) {
  const form = useFormContext<DraftoProject>();

  const { words } = useDerivedFormState(form, (vals) => ({
    words: wordsForSection(vals, section),
  }));

  if (words === 0) return null;

  // Standard court 1.5/double-spaced A4 pleading fits ~260 words per page
  const estPages = Math.max(0.1, Math.round((words / 260) * 10) / 10);
  const label = SECTION_TITLES[section];

  return (
    <span
      data-section-stats={section}
      title={`${label}: ${words.toLocaleString()} words (~${estPages} pages at ~260 words/page)`}
      className={cn(
        "inline-flex items-center text-[10px] font-normal text-muted-foreground/85 tabular-nums min-w-0 truncate select-none",
        !compact && "rounded bg-muted/60 px-1.5 py-0.5"
      )}
    >
      ~{estPages}{compact ? "p" : " pp"} · {words.toLocaleString()}w
    </span>
  );
}

/**
 * Delhi HC Writ Petition >5-page nudge for Synopsis + List of Dates combined.
 * Individual per-section counts now render directly next to each pane heading
 * via PaneSectionStats.
 */
export function SectionPageStats({ court }: { court: "wp" | "slp" }) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();

  const stats = useDerivedFormState(form, (vals) => {
    const totalWords =
      wordsForSection(vals, "synopsis") + wordsForSection(vals, "listOfDates");
    const estPages = Math.round((totalWords / 260) * 10) / 10;
    const lengthyActive = !!vals.wp?.cms?.lengthySynopsis?.active;
    return {
      totalWords,
      estPages,
      lengthyActive,
    };
  });

  if (court !== "wp" || stats.estPages <= 5 || stats.lengthyActive) return null;

  return (
    <button
      type="button"
      onClick={() => {
        form.setValue("wp.cms.lengthySynopsis.active" as any, true, { shouldDirty: true });
        toast({
          title: "Lengthy Synopsis CM enabled",
          description: "Added under Applications so your Synopsis & List of Dates complies with Delhi HC rules.",
        });
      }}
      title={`Combined Synopsis + List of Dates is ~${stats.estPages} pages (${stats.totalWords.toLocaleString()} words). Click to enable the Lengthy Synopsis CM.`}
      className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-500/20 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
    >
      <span>Synopsis + LoD ~{stats.estPages} pp</span>
      <span>·</span>
      <span className="underline underline-offset-2">Enable Lengthy Synopsis CM</span>
    </button>
  );
}
