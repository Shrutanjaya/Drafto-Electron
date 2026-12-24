"use client";

import React, { useState } from "react";
import { SlidersHorizontal, ArrowUpRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { getSettings } from "@/components/dialogs/settings-dialog";
import { OA_BENCHES, DEFAULT_OA_BENCH } from "@/lib/oa/oa-benches";
import { cn } from "@/lib/utils";

const SETTINGS_KEY = "drafto-settings";

function patchSettings(patch: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  try {
    const current = getSettings() as unknown as Record<string, unknown>;
    const merged = { ...current, ...patch };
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
  title?: string;
  align?: "start" | "center" | "end";
  className?: string;
  onChanged?: () => void;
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
  title = "Section formatting settings",
  align = "end",
  className,
  onChanged,
}: SectionTunePopoverProps) {
  const [open, setOpen] = useState(false);
  const [snap, setSnap] = useState<Record<string, any>>(() => getSettings() as any);

  const handleOpenChange = (next: boolean) => {
    if (next) setSnap(getSettings() as any);
    setOpen(next);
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
    lod: "List of Dates & Copies",
    checklist: "Checklist Layout",
    proforma: "Listing Proforma Layout",
    "oa-bench": "CAT Bench",
  };

  const deepLinkSection =
    preset === "paperbook" || preset === "checklist" || preset === "proforma"
      ? "paperbook"
      : "formatting";

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        {buttonLabel ? (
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

        {/* ── QUOTES (Synopsis / Grounds / Facts) ── */}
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

        {/* ── LIST OF DATES ── */}
        {preset === "lod" && (
          <div className="space-y-2.5">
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
  );
}
