"use client";

import React, { useState } from "react";
import { useFormContext } from "react-hook-form";
import { SlidersHorizontal, ArrowUpRight, ChevronDown, RotateCcw } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { getSettings } from "@/components/dialogs/settings-dialog";
import { useToast } from "@/hooks/use-toast";
import { OA_BENCHES, DEFAULT_OA_BENCH } from "@/lib/oa/oa-benches";
import type { DraftoProject } from "@/lib/schema";
import {
  HEADING_STYLE_OPTIONS,
  getFactsHeadingStyle,
  getGroundsHeadingStyle,
  type GroundsHeadingStyle,
} from "@/lib/grounds-headings";
import {
  factsRowsFromLod,
  lodRowsFromFacts,
  prepareAnnexureModeSwitch,
  remapAnnexureIdsInHtml,
} from "@/lib/wp/facts-mode";
import { buildSearchableFields } from "@/lib/find-replace";
import { useCanEdit } from "@/providers/entitlement-provider";
import { cn } from "@/lib/utils";

const WP_FACTS_STYLES = [
  { value: "lower-alpha", label: "a., b., c." },
  { value: "lower-roman", label: "i., ii., iii." },
  { value: "upper-alpha", label: "A., B., C." },
  { value: "upper-roman", label: "I., II., III." },
  { value: "decimal", label: "1., 2., 3." },
];

const oaSubparaStyles = (parentNum: number) => [
  { value: "decimal-sub", label: `${parentNum}.1, ${parentNum}.2` },
  { value: "lower-alpha", label: "a, b, c" },
  { value: "upper-alpha", label: "A, B, C" },
  { value: "lower-roman", label: "i, ii, iii" },
  { value: "upper-roman", label: "I, II, III" },
];

const SETTINGS_KEY = "drafto-settings";

function patchSettings(patch: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  try {
    const current = getSettings() as unknown as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...current, ...patch };
    // Never write heavy signature PNG blobs back into drafto-settings
    delete merged.aorSignaturePng;
    delete merged.scWpAorSignaturePng;
    delete merged.wpSignaturePng;
    delete merged.oaSignaturePng;
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
    window.dispatchEvent(new CustomEvent("drafto-settings-changed", { detail: merged }));
  } catch {
    /* ignore */
  }
}

export type TunePreset =
  | "paperbook"
  | "reliefs-wp"
  | "quotes"
  | "facts"
  | "grounds"
  | "lod"
  | "checklist"
  | "proforma"
  | "oa-bench";

export type TuneCourt = "slp" | "sc-wp" | "wp" | "oa";

interface SectionTunePopoverProps {
  preset: TunePreset;
  court?: TuneCourt;
  /** Render a compact labeled button (e.g. inside PDF dialog footer) instead of a whisper-quiet icon */
  buttonLabel?: string;
  /** Render the button as an inline dropdown chip with a trailing chevron (e.g. clickable CAT Bench selector) */
  dropdownTrigger?: boolean;
  title?: string;
  align?: "start" | "center" | "end";
  className?: string;
  onChanged?: () => void;
  /** Optional reset action rendered inside Checklist Settings popover ("Reset to Defaults") */
  onResetDefaults?: () => void;
}

/**
 * Whisper-quiet contextual settings popover (SlidersHorizontal icon) that lets
 * advocates tweak the 2–4 formatting/stamping options relevant to the exact
 * section they're looking at, without opening the full Settings modal.
 */
export function SectionTunePopover({
  preset,
  court = "slp",
  buttonLabel,
  dropdownTrigger = false,
  title = "Section formatting settings",
  align = "end",
  className,
  onChanged,
  onResetDefaults,
}: SectionTunePopoverProps) {
  const [open, setOpen] = useState(false);
  const [snap, setSnap] = useState<Record<string, any>>(() => getSettings() as any);
  const [, setFormTick] = useState(0);
  const [emptyTargetPrompt, setEmptyTargetPrompt] = useState<null | "facts" | "lod">(null);
  const form = useFormContext<DraftoProject>();
  const canEdit = useCanEdit();
  const { toast } = useToast();

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setSnap(getSettings() as any);
      setFormTick((t) => t + 1);
    }
    setOpen(next);
  };

  const bumpForm = () => {
    setFormTick((t) => t + 1);
    onChanged?.();
  };

  const update = (patch: Record<string, unknown>) => {
    patchSettings(patch);
    setSnap((prev) => ({ ...prev, ...patch }));
    onChanged?.();
  };

  const openFullSettings = (section: string) => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent("drafto-open-settings", { detail: { section } }));
  };

  // Key resolvers per court
  const isWp = court === "wp";
  const isOa = court === "oa";
  const isScWp = court === "sc-wp";

  const quoteSpacingKey = isWp ? "wpQuoteLineSpacing" : isOa ? "oaQuoteLineSpacing" : isScWp ? "scWpQuoteLineSpacing" : "quoteLineSpacing";
  const quoteItalicsKey = isWp ? "wpQuoteItalics" : isOa ? "oaQuoteItalics" : isScWp ? "scWpQuoteItalics" : "quoteItalics";
  const pageNumSizeKey = isWp ? "wpPageNumberSizePt" : isOa ? "oaPageNumberSizePt" : isScWp ? "scWpPageNumberSizePt" : "pageNumberSizePt";
  const annexSizeKey = isWp ? "wpAnnexureLabelSizePt" : isOa ? "oaAnnexureLabelSizePt" : isScWp ? "scWpAnnexureLabelSize" : "annexureLabelSize";
  const trueCopyKey = isWp ? "wpPlaceTrueCopyText" : isOa ? "oaPlaceTrueCopyText" : isScWp ? "scWpPlaceTrueCopyText" : "placeTrueCopyText";
  const stampBgKey = isWp ? "wpStampBackground" : isOa ? "oaStampBackground" : isScWp ? "scWpAnnexureLabelBackground" : "annexureLabelBackground";
  const transFirstKey = isScWp ? "scWpTranslatedCopyFirst" : "slpTranslatedCopyFirst";

  const checklistPrefix = isScWp ? "scWpChecklist" : "checklist";
  const lpPrefix = isScWp ? "scWpLp" : "lp";

  const headingLabel: Record<TunePreset, string> = {
    paperbook: "Stamps & Volumes",
    "reliefs-wp": "Writ Title & Reliefs Style",
    quotes: "Quotes & Section Spacing",
    facts: "Facts Settings",
    grounds: "Grounds Settings",
    lod: "List of Dates & Copies",
    checklist: "Checklist Layout",
    proforma: "Listing Proforma Layout",
    "oa-bench": "CAT Bench",
  };

  // Helpers for form-bound controls inside Facts / Grounds / LoD popovers
  const splitFieldPath = isOa ? "oa.splitSynopsisAndLod" : isWp ? "wp.splitSynopsisAndLod" : "splitSynopsisAndLod";
  const splitVal = form ? Boolean(form.getValues(splitFieldPath as any)) : true;
  const annexModePath = isOa ? "oa.annexureMode" : "wp.annexureMode";
  const factsPath = isOa ? "oa.factsRows" : "wp.factsRows";
  const annexModeVal = (form ? (form.getValues(annexModePath as any) as "lod" | "facts" | undefined) : undefined) || "lod";

  const applyBadgeRemap = (proj: DraftoProject, idRemap: Map<string, string>) => {
    if (!form || idRemap.size === 0) return;
    const htmlFields = buildSearchableFields(proj).filter((f) => f.isHtml);
    const touchedTables = new Set<string>();
    for (const f of htmlFields) {
      const cur = form.getValues(f.path as any);
      if (typeof cur !== "string" || !cur.includes("data-annexure-id")) continue;
      const next = remapAnnexureIdsInHtml(cur, idRemap);
      if (next !== cur) {
        form.setValue(f.path as any, next as any, { shouldDirty: true });
        const top = f.path.split(".")[0];
        if (top === "listOfDates" || top === "grounds" || top === "questionsOfLaw") {
          touchedTables.add(top);
        } else if (f.path.startsWith("wp.factsRows.")) {
          touchedTables.add("wp.factsRows");
        } else if (f.path.startsWith("oa.factsRows.")) {
          touchedTables.add("oa.factsRows");
        }
      }
    }
    touchedTables.forEach((p) => {
      window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: p } }));
    });
  };

  const handleAnnexureModeSwitch = (newMode: "lod" | "facts") => {
    if (!canEdit || !form || newMode === annexModeVal) return;
    const proj = form.getValues();
    const res = prepareAnnexureModeSwitch(proj, newMode);

    if (res.needsPopulateFirst) {
      setOpen(false);
      setEmptyTargetPrompt(newMode);
      return;
    }

    if (res.hasChanges) {
      form.setValue(res.targetRowsPath as any, res.updatedTargetRows as any, { shouldDirty: true });
      applyBadgeRemap(proj, res.idRemap);
    }
    form.setValue(annexModePath as any, newMode, { shouldDirty: true });
    window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: res.targetRowsPath } }));
    if (res.syncedCount > 0) {
      toast({
        title: newMode === "facts" ? "Annexures moved to Facts" : "Annexures moved to List of Dates",
        description: `${res.syncedCount} annexure${res.syncedCount === 1 ? "" : "s"} and all live Annexure badges kept in sync.`,
      });
    }
    bumpForm();
  };

  const handleConfirmPopulateAndSwitch = () => {
    if (!canEdit || !form || !emptyTargetPrompt) return;
    const target = emptyTargetPrompt;
    setEmptyTargetPrompt(null);
    const proj = form.getValues();
    if (target === "facts") {
      const populated = factsRowsFromLod(proj, []);
      form.setValue(factsPath as any, populated as any, { shouldDirty: true });
      form.setValue(annexModePath as any, "facts", { shouldDirty: true });
      window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: factsPath } }));
      toast({
        title: "Facts populated & annexures switched",
        description: "All annexures and live Annexure badges are now linked to Facts.",
      });
    } else {
      const populated = lodRowsFromFacts(proj);
      form.setValue("listOfDates" as any, populated as any, { shouldDirty: true });
      form.setValue(annexModePath as any, "lod", { shouldDirty: true });
      window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: "listOfDates" } }));
      toast({
        title: "List of Dates populated & annexures switched",
        description: "All annexures and live Annexure badges are now linked to List of Dates.",
      });
    }
    bumpForm();
  };

  const renderHeadingStyleBlock = (fieldKey: "factsHeadingStyle" | "groundsHeadingStyle") => {
    if (!form) return null;
    const vals = form.getValues();
    const style =
      fieldKey === "factsHeadingStyle"
        ? getFactsHeadingStyle(vals)
        : getGroundsHeadingStyle(vals);
    const setStyle = (patch: Partial<GroundsHeadingStyle>) => {
      if (!canEdit) return;
      form.setValue(fieldKey as any, { ...style, ...patch } as any, { shouldDirty: true });
      bumpForm();
    };
    const FmtBtn = ({ on, onClick, label, tip, cls }: { on: boolean; onClick: () => void; label: string; tip: string; cls?: string }) => (
      <button
        type="button"
        disabled={!canEdit}
        onClick={onClick}
        title={canEdit ? tip : "Read-only mode"}
        aria-pressed={on}
        className={cn(
          "h-6 min-w-[26px] rounded border px-1.5 text-[11px] leading-none transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none",
          on ? "border-primary bg-primary text-primary-foreground dark:text-white" : "border-input bg-background hover:bg-accent",
          cls,
        )}
      >
        {label}
      </button>
    );
    return (
      <div className="space-y-1.5 pt-2 border-t">
        <span className="text-[11px] font-medium text-muted-foreground block">Sub-headings style</span>
        <div className="flex items-center justify-between gap-2">
          <Select disabled={!canEdit} value={style.numbering} onValueChange={(v) => setStyle({ numbering: v as GroundsHeadingStyle["numbering"] })}>
            <SelectTrigger className="h-7 flex-1 text-xs px-2">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HEADING_STYLE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value} className="text-xs">
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-0.5 shrink-0">
            <FmtBtn on={style.bold} onClick={() => setStyle({ bold: !style.bold })} label="B" tip="Bold" cls="font-bold" />
            <FmtBtn on={style.italics} onClick={() => setStyle({ italics: !style.italics })} label="I" tip="Italic" cls="italic" />
            <FmtBtn on={style.underline} onClick={() => setStyle({ underline: !style.underline })} label="U" tip="Underline" cls="underline" />
            <FmtBtn on={style.smallCaps} onClick={() => setStyle({ smallCaps: !style.smallCaps, allCaps: false })} label="Sc" tip="Small caps" />
            <FmtBtn on={style.allCaps} onClick={() => setStyle({ allCaps: !style.allCaps, smallCaps: false })} label="AA" tip="ALL CAPS" />
          </div>
        </div>
      </div>
    );
  };

  const deepLinkSection =
    preset === "paperbook" || preset === "checklist" || preset === "proforma"
      ? "paperbook"
      : "formatting";

  return (
    <>
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        {buttonLabel ? (
          dropdownTrigger ? (
            <button
              type="button"
              data-ro-nav
              title={title}
              className={cn(
                "inline-flex items-center gap-1 h-6 px-2 rounded-md border border-primary/25 bg-primary/5 hover:bg-primary/10 text-xs font-semibold text-foreground transition-colors cursor-pointer shrink-0",
                className,
              )}
            >
              <span>{buttonLabel}</span>
              <ChevronDown className="h-3 w-3 text-muted-foreground" />
            </button>
          ) : (
            <button
              type="button"
              data-ro-nav
              title={title}
              className={cn(
                "inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-input bg-background hover:bg-accent text-xs font-medium text-foreground transition-colors cursor-pointer shrink-0",
                className,
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{buttonLabel}</span>
            </button>
          )
        ) : (
          <button
            type="button"
            data-ro-nav
            title={title}
            aria-label={title}
            className={cn(
              "inline-flex items-center justify-center h-6 w-6 rounded text-muted-foreground/55 hover:text-foreground hover:bg-muted/70 transition-colors cursor-pointer shrink-0",
              open && "text-primary bg-primary/10",
              className,
            )}
          >
            <SlidersHorizontal className="h-3 w-3" />
          </button>
        )}
      </PopoverTrigger>

      <PopoverContent align={align} className="w-72 p-3 space-y-2.5 text-xs">
        <div className="flex items-center justify-between border-b pb-1.5">
          <span className="font-semibold text-foreground">{headingLabel[preset]}</span>
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            {isWp ? "HC" : isOa ? "CAT" : "SC"}
          </span>
        </div>

        {/* ── PAPERBOOK: Stamps & Volumes ── */}
        {preset === "paperbook" && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Stamp &ldquo;True Copy&rdquo;</span>
              <Switch
                checked={!!snap[trueCopyKey]}
                onCheckedChange={(v) => update({ [trueCopyKey]: v })}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">White stamp backing</span>
              <Switch
                checked={!!snap[stampBgKey]}
                onCheckedChange={(v) => update({ [stampBgKey]: v })}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Page # size (pt)</span>
                <Input
                  type="number"
                  min={8}
                  max={36}
                  value={snap[pageNumSizeKey] ?? 20}
                  onChange={(e) => update({ [pageNumSizeKey]: Number(e.target.value) || 20 })}
                  className="h-7 text-xs px-2"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Annex label (pt)</span>
                <Input
                  type="number"
                  min={8}
                  max={28}
                  value={snap[annexSizeKey] ?? 14}
                  onChange={(e) => update({ [annexSizeKey]: Number(e.target.value) || 14 })}
                  className="h-7 text-xs px-2"
                />
              </label>
            </div>
            {!isWp && !isOa && (
              <label className="flex items-center justify-between gap-2 pt-1 border-t">
                <span className="text-muted-foreground">Volume split (pp)</span>
                <Input
                  type="number"
                  min={100}
                  max={1000}
                  step={50}
                  value={snap[isScWp ? "scWpVolumeSplitThreshold" : "volumeSplitThreshold"] ?? 400}
                  onChange={(e) =>
                    update({
                      [isScWp ? "scWpVolumeSplitThreshold" : "volumeSplitThreshold"]:
                        Number(e.target.value) || 400,
                    })
                  }
                  className="h-7 w-20 text-xs px-2"
                />
              </label>
            )}
          </div>
        )}

        {/* ── RELIEFS (DHC WP): Writ Title Style & Caps ── */}
        {preset === "reliefs-wp" && (
          <div className="space-y-2.5">
            <div className="space-y-1">
              <span className="text-[11px] text-muted-foreground block">Writ Title Style</span>
              <SegmentedControl
                size="xs"
                value={snap.wpTitleStyle || "pointwise"}
                onChange={(v) => update({ wpTitleStyle: v })}
                options={[
                  { value: "pointwise", label: "Point-wise" },
                  { value: "sentence", label: "Single Sentence" },
                ]}
              />
            </div>
            {snap.wpTitleStyle === "sentence" && (
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground block">Sentence Title Caps</span>
                <SegmentedControl
                  size="xs"
                  value={snap.wpTitleSentenceCaps || "none"}
                  onChange={(v) => update({ wpTitleSentenceCaps: v })}
                  options={[
                    { value: "none", label: "Normal" },
                    { value: "small", label: "Small Caps" },
                    { value: "all", label: "ALL CAPS" },
                  ]}
                />
              </div>
            )}
          </div>
        )}

        {/* ── QUOTES (Synopsis) ── */}
        {preset === "quotes" && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Quote line spacing</span>
              <SegmentedControl
                size="xs"
                value={snap[quoteSpacingKey] || "default"}
                onChange={(v) => update({ [quoteSpacingKey]: v })}
                options={[
                  { value: "default", label: "Default" },
                  { value: "single", label: "Single" },
                ]}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Italicise blockquotes</span>
              <Switch
                checked={snap[quoteItalicsKey] !== false}
                onCheckedChange={(v) => update({ [quoteItalicsKey]: v })}
              />
            </div>
            {!isWp && !isOa && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Heading page break</span>
                <Switch
                  checked={!!snap[isScWp ? "scWpHeadingBreak" : "slpHeadingBreak"]}
                  onCheckedChange={(v) =>
                    update({ [isScWp ? "scWpHeadingBreak" : "slpHeadingBreak"]: v })
                  }
                />
              </div>
            )}
          </div>
        )}

        {/* ── FACTS (Consolidated: Annexures mode, Sub-para numbering, Headings, Quotes) ── */}
        {preset === "facts" && (
          <div className="space-y-2.5">
            {form && (
              <>
                <div className={cn("space-y-1", !canEdit && "opacity-55 pointer-events-none")}>
                  <span className="text-[11px] font-medium text-muted-foreground block">Mark Annexures in</span>
                  <SegmentedControl
                    size="xs"
                    value={annexModeVal}
                    onChange={(v) => handleAnnexureModeSwitch(v as "lod" | "facts")}
                    options={[
                      { value: "lod", label: "List of Dates" },
                      { value: "facts", label: "Facts" },
                    ]}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Sub-para numbering</span>
                  <Select
                    disabled={!canEdit}
                    value={
                      (form.getValues((isOa ? "oa.numbering.facts" : "wp.numbering.facts") as any) as string) ||
                      (isOa ? "decimal-sub" : "lower-alpha")
                    }
                    onValueChange={(v) => {
                      if (!canEdit) return;
                      form.setValue((isOa ? "oa.numbering.facts" : "wp.numbering.facts") as any, v as any, { shouldDirty: true });
                      bumpForm();
                    }}
                  >
                    <SelectTrigger className="h-7 w-[112px] text-xs px-2">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(isOa ? oaSubparaStyles(4) : WP_FACTS_STYLES).map((o) => (
                        <SelectItem key={o.value} value={o.value} className="text-xs">
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {renderHeadingStyleBlock("factsHeadingStyle")}
              </>
            )}
            <div className="space-y-2 pt-2 border-t">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Quote line spacing</span>
                <SegmentedControl
                  size="xs"
                  value={snap[quoteSpacingKey] || "default"}
                  onChange={(v) => update({ [quoteSpacingKey]: v })}
                  options={[
                    { value: "default", label: "Default" },
                    { value: "single", label: "Single" },
                  ]}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Italicise blockquotes</span>
                <Switch
                  checked={snap[quoteItalicsKey] !== false}
                  onCheckedChange={(v) => update({ [quoteItalicsKey]: v })}
                />
              </div>
            </div>
          </div>
        )}

        {/* ── GROUNDS (Consolidated: Sub-para for CAT, Headings style, Quotes) ── */}
        {preset === "grounds" && (
          <div className="space-y-2.5">
            {form && isOa && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Sub-para numbering</span>
                <Select
                  disabled={!canEdit}
                  value={(form.getValues("oa.numbering.grounds" as any) as string) || "decimal-sub"}
                  onValueChange={(v) => {
                    if (!canEdit) return;
                    form.setValue("oa.numbering.grounds" as any, v as any, { shouldDirty: true });
                    bumpForm();
                  }}
                >
                  <SelectTrigger className="h-7 w-[112px] text-xs px-2">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {oaSubparaStyles(5).map((o) => (
                      <SelectItem key={o.value} value={o.value} className="text-xs">
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {renderHeadingStyleBlock("groundsHeadingStyle")}
            <div className="space-y-2 pt-2 border-t">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Quote line spacing</span>
                <SegmentedControl
                  size="xs"
                  value={snap[quoteSpacingKey] || "default"}
                  onChange={(v) => update({ [quoteSpacingKey]: v })}
                  options={[
                    { value: "default", label: "Default" },
                    { value: "single", label: "Single" },
                  ]}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Italicise blockquotes</span>
                <Switch
                  checked={snap[quoteItalicsKey] !== false}
                  onCheckedChange={(v) => update({ [quoteItalicsKey]: v })}
                />
              </div>
              {!isWp && !isOa && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Heading page break</span>
                  <Switch
                    checked={!!snap[isScWp ? "scWpHeadingBreak" : "slpHeadingBreak"]}
                    onCheckedChange={(v) =>
                      update({ [isScWp ? "scWpHeadingBreak" : "slpHeadingBreak"]: v })
                    }
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── LIST OF DATES ── */}
        {preset === "lod" && (
          <div className="space-y-2.5">
            {form && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Start List of Dates on a fresh page</span>
                <Switch
                  disabled={!canEdit}
                  checked={splitVal}
                  onCheckedChange={(v) => {
                    if (!canEdit) return;
                    form.setValue(splitFieldPath as any, v as any, { shouldDirty: true });
                    bumpForm();
                  }}
                />
              </div>
            )}
            {!isWp && !isOa ? (
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground block">Translated / Typed Copies Order</span>
                <SegmentedControl
                  size="xs"
                  value={snap[transFirstKey] ? "translated" : "true"}
                  onChange={(v) => update({ [transFirstKey]: v === "translated" })}
                  options={[
                    { value: "true", label: "True copy first" },
                    { value: "translated", label: "Translated first" },
                  ]}
                />
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Quote italics in LoD</span>
                <Switch
                  checked={snap[quoteItalicsKey] !== false}
                  onCheckedChange={(v) => update({ [quoteItalicsKey]: v })}
                />
              </div>
            )}
          </div>
        )}

        {/* ── ADVOCATE'S CHECKLIST ── */}
        {preset === "checklist" && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Font size (pt)</span>
                <Input
                  type="number"
                  min={9}
                  max={18}
                  value={snap[`${checklistPrefix}FontSizePt`] ?? 14}
                  onChange={(e) => update({ [`${checklistPrefix}FontSizePt`]: Number(e.target.value) || 14 })}
                  className="h-7 text-xs px-2"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Line spacing</span>
                <Input
                  type="number"
                  min={1}
                  max={2.5}
                  step={0.15}
                  value={snap[`${checklistPrefix}LineSpacing`] ?? 1.5}
                  onChange={(e) => update({ [`${checklistPrefix}LineSpacing`]: Number(e.target.value) || 1.5 })}
                  className="h-7 text-xs px-2"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Top margin (in)</span>
                <Input
                  type="number"
                  min={0.5}
                  max={2.5}
                  step={0.1}
                  value={snap[`${checklistPrefix}MarginTopInches`] ?? 1}
                  onChange={(e) => update({ [`${checklistPrefix}MarginTopInches`]: Number(e.target.value) || 1 })}
                  className="h-7 text-xs px-2"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Left margin (in)</span>
                <Input
                  type="number"
                  min={0.5}
                  max={2.5}
                  step={0.1}
                  value={snap[`${checklistPrefix}MarginLeftInches`] ?? 1}
                  onChange={(e) => update({ [`${checklistPrefix}MarginLeftInches`]: Number(e.target.value) || 1 })}
                  className="h-7 text-xs px-2"
                />
              </label>
            </div>
            {onResetDefaults && (
              <div className="pt-2 border-t">
                <button
                  type="button"
                  disabled={!canEdit}
                  data-testid="checklist-reset-defaults"
                  onClick={() => {
                    if (!canEdit) return;
                    onResetDefaults();
                    setOpen(false);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 h-7 rounded-md border border-input bg-background hover:bg-accent text-xs font-medium text-foreground transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none"
                  title={canEdit ? "Restore all checklist entries to their standard defaults for this court & case type" : "Read-only mode"}
                >
                  <RotateCcw className="h-3 w-3 text-primary" />
                  <span>Reset to Defaults</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* ── LISTING PROFORMA ── */}
        {preset === "proforma" && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Follow Checklist formatting</span>
              <Switch
                checked={!!snap[`${lpPrefix}FollowChecklist`]}
                onCheckedChange={(v) => update({ [`${lpPrefix}FollowChecklist`]: v })}
              />
            </div>
            {!snap[`${lpPrefix}FollowChecklist`] && (
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Font size (pt)</span>
                  <Input
                    type="number"
                    min={9}
                    max={18}
                    value={snap[`${lpPrefix}FontSizePt`] ?? 13}
                    onChange={(e) => update({ [`${lpPrefix}FontSizePt`]: Number(e.target.value) || 13 })}
                    className="h-7 text-xs px-2"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Line spacing</span>
                  <Input
                    type="number"
                    min={1}
                    max={2.5}
                    step={0.15}
                    value={snap[`${lpPrefix}LineSpacing`] ?? 1}
                    onChange={(e) => update({ [`${lpPrefix}LineSpacing`]: Number(e.target.value) || 1 })}
                    className="h-7 text-xs px-2"
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {/* ── CAT OA BENCH ── */}
        {preset === "oa-bench" && (
          <div className="space-y-1.5">
            <span className="text-[11px] text-muted-foreground block">Tribunal Bench</span>
            <Select
              value={snap.oaBench || DEFAULT_OA_BENCH}
              onValueChange={(v) => update({ oaBench: v })}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OA_BENCHES.map((b) => (
                  <SelectItem key={b.value} value={b.value} className="text-xs">
                    {b.header}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="border-t pt-2 flex justify-end">
          <button
            type="button"
            onClick={() => openFullSettings(deepLinkSection)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline cursor-pointer"
          >
            <span>All {deepLinkSection === "paperbook" ? "Paperbook" : "Formatting"} Settings</span>
            <ArrowUpRight className="h-3 w-3" />
          </button>
        </div>
      </PopoverContent>
    </Popover>

    <AlertDialog open={emptyTargetPrompt !== null} onOpenChange={(v) => { if (!v) setEmptyTargetPrompt(null); }}>
      <AlertDialogContent className="sm:max-w-[440px]">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {emptyTargetPrompt === "facts" ? "Facts table has no rows yet" : "List of Dates has no rows yet"}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-xs leading-relaxed">
            {emptyTargetPrompt === "facts"
              ? "Your annexures are currently in the List of Dates, and the Facts table is empty. Populate Facts from the List of Dates so every annexure, attached PDF, and live Annexure badge stays intact."
              : "Your annexures are currently in Facts, and the List of Dates is empty. Copy the Facts rows into the List of Dates so every annexure, attached PDF, and live Annexure badge stays intact."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={handleConfirmPopulateAndSwitch}>
            {emptyTargetPrompt === "facts" ? "Populate Facts & Switch" : "Copy to List of Dates & Switch"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
