"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface SearchableComboboxProps {
  value: string | undefined;
  onChange: (value: string) => void;
  options: readonly string[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  wrapValue?: boolean;
  className?: string;
  contentClassName?: string;
}

/**
 * Lightweight searchable dropdown built on Radix Popover with keyboard
 * Up/Down/Enter/Escape navigation. Replaces long unsearchable <Select> lists
 * (43 High Courts, Listing Proforma Main/Sub-Categories, etc.).
 */
export function SearchableCombobox({
  value,
  onChange,
  options,
  placeholder = "Select...",
  searchPlaceholder = "Type to filter...",
  emptyText = "No matches found.",
  disabled = false,
  wrapValue = false,
  className,
  contentClassName,
}: SearchableComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    const tokens = q.split(/\s+/);
    return options.filter((opt) => {
      const lower = opt.toLowerCase();
      return tokens.every((t) => lower.includes(t));
    });
  }, [options, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      const idx = value ? options.indexOf(value) : 0;
      setActiveIndex(idx >= 0 ? idx : 0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open, value, options]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.children[activeIndex] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const selectOption = (opt: string) => {
    onChange(opt);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            "flex w-full items-center justify-between gap-1.5 rounded-md border border-input bg-background px-2.5 text-left text-xs ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
            wrapValue ? "min-h-8 h-auto py-1.5" : "h-9",
            className,
          )}
        >
          <span
            className={cn(
              wrapValue ? "whitespace-normal break-words leading-snug" : "truncate",
              !value && "text-muted-foreground"
            )}
          >
            {value || placeholder}
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn("w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0", contentClassName)}
      >
        <div className="flex items-center border-b px-2.5 py-1.5 gap-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const chosen = filtered[activeIndex];
                if (chosen !== undefined) selectOption(chosen);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div ref={listRef} className="max-h-60 overflow-y-auto p-1">
          {filtered.length === 0 ? (
            <div className="px-2 py-4 text-center text-xs text-muted-foreground">{emptyText}</div>
          ) : (
            filtered.map((opt, idx) => {
              const isSelected = opt === value;
              const isHighlighted = idx === activeIndex;
              return (
                <button
                  key={opt}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectOption(opt)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs cursor-pointer",
                    isHighlighted ? "bg-accent text-accent-foreground" : "text-foreground",
                    isSelected && "font-medium",
                  )}
                >
                  <Check className={cn("h-3.5 w-3.5 shrink-0", isSelected ? "opacity-100 text-primary" : "opacity-0")} />
                  <span className="truncate">{opt}</span>
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
