"use client";

import React from "react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * Centered pleading-sheet container for Interlocutory / Misc. Applications.
 * Keeps long lines comfortably readable while staying responsive in split panes.
 */
export function ApplicationSheet({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      data-testid="application-sheet"
      className={cn("mx-auto w-full max-w-3xl space-y-3 px-2 py-1.5", className)}
    >
      {children}
    </div>
  );
}

/**
 * Refined Title-Case application heading bar with optional statutory subtitle
 * and right-hand include toggle / status badge (replaces harsh ALL-CAPS headers).
 */
export function ApplicationHeader({
  title,
  subtitle,
  right,
  badge,
  badgeTooltip,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  badge?: string;
  /** Optional tooltip shown on hover over `badge` (keeps auto-included details clean). */
  badgeTooltip?: string;
}) {
  const badgePill = badge ? (
    <span
      className={cn(
        "inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary",
        badgeTooltip && "cursor-help underline decoration-dotted decoration-primary/50 underline-offset-2"
      )}
    >
      {badge}
    </span>
  ) : null;

  return (
    <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border/70">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="text-[13px] font-semibold tracking-tight text-foreground leading-snug">
            {title}
          </h3>
          {badgePill && badgeTooltip ? (
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>{badgePill}</TooltipTrigger>
                <TooltipContent side="bottom" align="start" className="max-w-xs text-xs">
                  {badgeTooltip}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            badgePill
          )}
        </div>
        {subtitle && (
          <p className="text-[11px] leading-snug text-muted-foreground">{subtitle}</p>
        )}
      </div>
      {right && <div className="shrink-0 flex items-center gap-2">{right}</div>}
    </div>
  );
}

/**
 * Visible fixed-boilerplate pleading paragraphs rendered with clean hanging
 * numbers (1., 2., …) inside a calm left-accented sheet so all court text
 * stays readable and visually distinct from editable cards.
 */
export function ApplicationClauseBlock({
  startNum,
  paras,
  className,
}: {
  startNum?: number;
  paras: string[];
  className?: string;
}) {
  const items = paras.filter((p) => p && p.trim() !== "");
  if (items.length === 0) return null;
  return (
    <div
      className={cn(
        "rounded-r-md border-l-2 border-primary/35 bg-muted/30 dark:bg-muted/15 px-3 py-2 space-y-1.5 text-xs leading-relaxed text-foreground/80",
        className
      )}
    >
      {items.map((p, i) => (
        <div
          key={i}
          className={cn(
            startNum != null ? "grid grid-cols-[1.4rem_1fr] gap-1 items-baseline" : ""
          )}
        >
          {startNum != null && (
            <span className="font-medium text-muted-foreground tabular-nums select-none">
              {startNum + i}.
            </span>
          )}
          <p className="text-justify">{p}</p>
        </div>
      ))}
    </div>
  );
}

/**
 * Clean hanging prayer block: numbered lead-in + indented (a), (b) clauses.
 */
export function ApplicationPrayerBlock({
  num,
  lead,
  prayers,
  markerStyle = "alpha",
  rightHeader,
}: {
  num?: number;
  lead: string;
  prayers: string[];
  markerStyle?: "alpha" | "roman" | "lower-alpha" | "upper-alpha" | "lower-roman" | "upper-roman";
  rightHeader?: React.ReactNode;
}) {
  const ROMANS = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
  const items = prayers.filter((p) => p && p.trim() !== "");
  const formatMarker = (i: number): string => {
    const roman = ROMANS[i] || String(i + 1);
    const letter = String.fromCharCode(97 + i);
    switch (markerStyle) {
      case "upper-roman":
        return `(${roman.toUpperCase()})`;
      case "lower-roman":
      case "roman":
        return `(${roman})`;
      case "upper-alpha":
        return `(${letter.toUpperCase()})`;
      case "lower-alpha":
      case "alpha":
      default:
        return `(${letter})`;
    }
  };
  return (
    <div className="rounded-r-md border-l-2 border-primary/35 bg-muted/30 dark:bg-muted/15 px-3 py-2 space-y-1.5 text-xs leading-relaxed text-foreground/80">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div
          className={cn(
            "flex-1 min-w-0",
            num != null ? "grid grid-cols-[1.4rem_1fr] gap-1 items-baseline" : ""
          )}
        >
          {num != null && (
            <span className="font-medium text-muted-foreground tabular-nums select-none">
              {num}.
            </span>
          )}
          <p className="text-justify">{lead}</p>
        </div>
        {rightHeader && <div className="shrink-0">{rightHeader}</div>}
      </div>
      {items.length > 0 && (
        <div className="pl-6 space-y-1">
          {items.map((p, i) => {
            const marker = formatMarker(i);
            return (
              <div key={i} className="grid grid-cols-[1.5rem_1fr] gap-1 items-baseline">
                <span className="font-medium text-muted-foreground select-none">{marker}</span>
                <p className="text-justify">{p}</p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Crisp white/card-surface box for editable inputs, grounds tables, and prayers,
 * separating user-authored content cleanly from the fixed boilerplate sheet.
 */
export function ApplicationInputCard({
  label,
  hint,
  right,
  children,
  className,
}: {
  label?: string;
  hint?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-md border border-border/75 bg-card px-3 py-2.5 shadow-2xs space-y-2",
        className
      )}
    >
      {(label || hint || right) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-1.5">
            {label && <span className="text-[11px] font-semibold text-foreground">{label}</span>}
            {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
          </div>
          {right}
        </div>
      )}
      {children}
    </div>
  );
}
