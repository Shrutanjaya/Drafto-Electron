"use client";

import React from "react";
import { useFormContext } from "react-hook-form";
import type { DraftoProject } from "@/lib/schema";
import { useDerivedFormState } from "@/hooks/use-derived-form-state";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

function countWords(htmlOrText: string | undefined): number {
  if (!htmlOrText) return 0;
  const plain = String(htmlOrText).replace(/<[^>]+>/g, " ").trim();
  if (!plain) return 0;
  return plain.split(/\s+/).filter(Boolean).length;
}

/**
 * Whisper-quiet live word & estimated page count pill for Synopsis + List of Dates
 * (derived via useDerivedFormState so prose typing causes zero extra re-renders).
 * On Delhi HC Writ Petitions, gently nudges when Synopsis + LoD exceeds ~5 pages
 * and the Lengthy Synopsis CM isn't enabled yet.
 */
export function SectionPageStats({ court }: { court: "wp" | "slp" }) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();

  const stats = useDerivedFormState(form, (vals) => {
    const synWords = countWords(vals.synopsis);
    let lodWords = 0;
    for (const row of vals.listOfDates || []) {
      lodWords += countWords(row?.date) + countWords(row?.event);
    }
    const totalWords = synWords + lodWords;
    // Standard court double/1.5-spaced A4 pleading fits ~260 words/page
    const estPages = Math.round((totalWords / 260) * 10) / 10;
    const lengthyActive = !!vals.wp?.cms?.lengthySynopsis?.active;
    return {
      totalWords,
      estPages,
      lengthyActive,
    };
  });

  if (stats.totalWords < 20) return null;

  const showDhcNudge = court === "wp" && stats.estPages > 5 && !stats.lengthyActive;

  if (showDhcNudge) {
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
        title={`Synopsis + List of Dates is ~${stats.estPages} pages (${stats.totalWords.toLocaleString()} words). Click to enable the Lengthy Synopsis CM.`}
        className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-500/20 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
      >
        <span>~{stats.estPages} pp</span>
        <span>·</span>
        <span className="underline underline-offset-2">Enable Lengthy Synopsis CM</span>
      </button>
    );
  }

  return (
    <span
      title={`Synopsis + List of Dates: ${stats.totalWords.toLocaleString()} words (~${stats.estPages} pages)`}
      className={cn(
        "hidden xl:inline-flex items-center text-[10px] text-muted-foreground/80 tabular-nums shrink-0 whitespace-nowrap px-1"
      )}
    >
      ~{stats.estPages} pp · {stats.totalWords.toLocaleString()}w
    </span>
  );
}
