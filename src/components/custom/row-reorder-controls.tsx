"use client";

import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpDown,
  ArrowUpToLine,
  Check,
  GripVertical,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCanEdit } from "@/providers/entitlement-provider";
import { cn } from "@/lib/utils";

/** Strips HTML tags and normalizes whitespace into a clean single-line preview snippet. */
export function stripHtmlSnippet(html: unknown, maxLen = 110): string {
  if (typeof html !== "string" || !html) return "";
  const plain = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxLen) return plain;
  return plain.slice(0, maxLen - 1).trimEnd() + "…";
}

interface RowGripMenuProps {
  index: number;
  total: number;
  onMoveTo: (targetIndex: number) => void;
  dragAttributes?: Record<string, any>;
  dragListeners?: Record<string, any>;
  isDragging?: boolean;
  disabled?: boolean;
}

/**
 * Row drag handle that supports both:
 *  - Dragging (>= 6px pointer travel via dnd-kit PointerSensor activationConstraint)
 *  - Clicking (< 6px) to open a crisp quick-move menu (Up / Down / Top / Bottom / Move to row #)
 */
export function RowGripMenu({
  index,
  total,
  onMoveTo,
  dragAttributes,
  dragListeners,
  isDragging = false,
  disabled = false,
}: RowGripMenuProps) {
  const canEdit = useCanEdit();
  const effectivelyDisabled = disabled || !canEdit;
  const [open, setOpen] = useState(false);
  const [targetRow, setTargetRow] = useState("");

  useEffect(() => {
    if ((isDragging || effectivelyDisabled) && open) setOpen(false);
  }, [isDragging, effectivelyDisabled, open]);

  useEffect(() => {
    if (open) setTargetRow(String(index + 1));
  }, [open, index]);

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (effectivelyDisabled) return;
    const n = parseInt(targetRow, 10);
    if (!Number.isFinite(n)) return;
    const clamped = Math.max(1, Math.min(total, n)) - 1;
    if (clamped !== index) onMoveTo(clamped);
    setOpen(false);
  };

  const canUp = index > 0;
  const canDown = index < total - 1;

  if (effectivelyDisabled || total <= 1) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={effectivelyDisabled}
        className={cn(
          "h-7 w-7 text-muted-foreground/60 hover:text-foreground",
          effectivelyDisabled ? "cursor-not-allowed opacity-40" : "cursor-grab"
        )}
        title={effectivelyDisabled ? "Reordering disabled in read-only mode" : "Drag to reorder"}
        {...(effectivelyDisabled ? {} : dragAttributes)}
        {...(effectivelyDisabled ? {} : dragListeners)}
      >
        <GripVertical className="h-4 w-4" />
      </Button>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-testid={`row-grip-${index}`}
          className={cn(
            "h-7 w-7 cursor-grab active:cursor-grabbing text-muted-foreground/70 hover:text-foreground",
            open && "bg-accent text-foreground"
          )}
          title="Drag to reorder — or click to move to a specific row"
          {...dragAttributes}
          {...dragListeners}
        >
          <GripVertical className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="right"
        sideOffset={4}
        className="w-48 p-1.5 text-xs space-y-1"
      >
        <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
          <span>Move Row #{index + 1}</span>
          <span className="font-normal">of {total}</span>
        </div>
        <div className="space-y-0.5">
          <button
            type="button"
            disabled={!canUp}
            onClick={() => { onMoveTo(index - 1); setOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-accent disabled:opacity-35 disabled:pointer-events-none text-left cursor-pointer"
          >
            <ArrowUp className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Move up</span>
          </button>
          <button
            type="button"
            disabled={!canDown}
            onClick={() => { onMoveTo(index + 1); setOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-accent disabled:opacity-35 disabled:pointer-events-none text-left cursor-pointer"
          >
            <ArrowDown className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Move down</span>
          </button>
          <button
            type="button"
            disabled={!canUp}
            onClick={() => { onMoveTo(0); setOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-accent disabled:opacity-35 disabled:pointer-events-none text-left cursor-pointer"
          >
            <ArrowUpToLine className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Move to top (#1)</span>
          </button>
          <button
            type="button"
            disabled={!canDown}
            onClick={() => { onMoveTo(total - 1); setOpen(false); }}
            className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-accent disabled:opacity-35 disabled:pointer-events-none text-left cursor-pointer"
          >
            <ArrowDownToLine className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Move to bottom (#{total})</span>
          </button>
        </div>

        <form onSubmit={handleJumpSubmit} className="pt-1 border-t border-border/70 flex items-center gap-1 px-1">
          <label className="text-[11px] text-muted-foreground whitespace-nowrap">Row #</label>
          <input
            type="number"
            min={1}
            max={total}
            value={targetRow}
            onChange={(e) => setTargetRow(e.target.value)}
            className="h-6 w-14 rounded border border-input bg-background px-1.5 text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <button
            type="submit"
            className="h-6 px-2 rounded bg-primary text-primary-foreground text-[11px] font-medium hover:bg-primary/90 cursor-pointer"
          >
            Go
          </button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** Compact toggle button to collapse rows into 1-line strips for effortless multi-row reordering. */
export function ReorderModeToggle({
  active,
  onToggle,
  total,
}: {
  active: boolean;
  onToggle: () => void;
  total: number;
}) {
  const canEdit = useCanEdit();
  if (!canEdit) return null;
  if (total <= 1 && !active) return null;
  return (
    <Button
      type="button"
      variant={active ? "default" : "outline"}
      size="sm"
      data-testid="toggle-reorder-mode"
      onClick={onToggle}
      title={
        active
          ? "Exit compact reorder view and return to editing"
          : "Collapse rows to 1-line strips for easy drag-and-drop reordering"
      }
      className={cn(
        "h-6 px-2 text-[11px] gap-1 cursor-pointer shrink-0",
        !active && "text-foreground/80 hover:text-primary"
      )}
    >
      {active ? (
        <>
          <Check className="h-3 w-3" />
          <span>Done Reordering</span>
        </>
      ) : (
        <>
          <ArrowUpDown className="h-3 w-3 text-primary" />
          <span>Reorder</span>
        </>
      )}
    </Button>
  );
}

/** Floating compact preview chip shown in DragOverlay while dragging a row. */
export function DragPreviewChip({
  badge,
  snippet,
}: {
  badge?: string;
  snippet: string;
}) {
  return (
    <div className="flex items-center gap-2 max-w-[460px] rounded-md border border-primary/50 bg-popover/95 px-2.5 py-1.5 text-xs shadow-lg backdrop-blur-xs">
      <GripVertical className="h-3.5 w-3.5 text-primary shrink-0" />
      {badge && (
        <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary font-semibold text-[10px] shrink-0">
          {badge}
        </span>
      )}
      <span className="truncate text-foreground/90">
        {snippet || "(Empty row)"}
      </span>
    </div>
  );
}
