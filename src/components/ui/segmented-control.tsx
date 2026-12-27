"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  title?: string;
}

interface SegmentedControlProps<T extends string> {
  value: T | undefined;
  onChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  size?: "xs" | "sm";
  /** Allow options to wrap onto multiple lines cleanly inside narrow panes without overflowing. */
  wrap?: boolean;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

/**
 * Compact 1-click segmented pill group replacing 2–4 option <Select> dropdowns
 * (Civil/Criminal, Yes/No/NA, Art. 226/227, s/o / d/o / w/o / h/o, etc.).
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  size = "sm",
  wrap = false,
  disabled = false,
  className,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "rounded-md border border-input/80 bg-muted/40 p-0.5 select-none",
        wrap ? "inline-flex flex-wrap items-center gap-0.5 max-w-full" : "inline-flex items-center",
        disabled && "opacity-50 pointer-events-none",
        className,
      )}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={opt.title}
            disabled={disabled}
            onClick={() => onChange(opt.value)}
            className={cn(
              "rounded-[4px] font-medium transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
              size === "xs" ? "h-5 px-2 text-[11px] leading-none" : "h-6 px-2.5 text-xs leading-none",
              active
                ? "bg-background text-primary shadow-xs font-semibold ring-1 ring-primary/25 dark:bg-primary/25 dark:text-indigo-200 dark:ring-primary/50"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
