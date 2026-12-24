"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface SectionPillItem<T extends string> {
  id: T;
  label: string;
  shortLabel?: string;
  active: boolean;
}

interface SectionPillStripProps<T extends string> {
  sections: SectionPillItem<T>[];
  openSections: T[];
  maximizedSection?: T | null;
  onSelectSection: (section: T) => void;
  className?: string;
}

/**
 * Compact live section pill bar replacing the opaque "View Next" cycling button.
 * Shows every section with its completion dot and highlights which sections are
 * currently open in the split panes — 1 click opens any hidden section or focuses
 * an already-visible one.
 */
export function SectionPillStrip<T extends string>({
  sections,
  openSections,
  maximizedSection,
  onSelectSection,
  className,
}: SectionPillStripProps<T>) {
  return (
    <div
      className={cn(
        "inline-flex items-center gap-0.5 rounded-md border border-border/70 bg-muted/35 p-0.5 overflow-x-auto max-w-full",
        className,
      )}
      role="group"
      aria-label="Petition sections"
    >
      {sections.map((sec) => {
        const isOpen = maximizedSection ? maximizedSection === sec.id : openSections.includes(sec.id);
        return (
          <button
            key={sec.id}
            type="button"
            data-ro-nav
            onClick={() => onSelectSection(sec.id)}
            title={isOpen ? `${sec.label} (visible)` : `Open ${sec.label}`}
            className={cn(
              "inline-flex items-center gap-1.5 rounded px-2 h-6 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer select-none",
              isOpen
                ? "bg-background text-foreground shadow-xs ring-1 ring-border/70 font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-background/60",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full shrink-0",
                sec.active ? "bg-green-500" : "bg-muted-foreground/35",
              )}
            />
            <span>{sec.shortLabel ?? sec.label}</span>
          </button>
        );
      })}
    </div>
  );
}
