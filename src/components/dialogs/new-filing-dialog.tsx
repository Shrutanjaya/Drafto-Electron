"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { FilePenLine, ArrowRight, Sparkles } from "lucide-react";
import type { DraftoProject } from "@/lib/schema";
import { annexSeriesForProject, formatAnnexureLabel } from "@/lib/annex-prefix";
import { annexureRowsOf } from "@/lib/wp/facts-mode";
import { resolveCourtFormat } from "@/lib/custom-court/court-format";
import {
  newFilingFromProject,
  type ExistingFilingType,
} from "@/lib/project-defaults";
import {
  FILING_TYPES,
  recommendedAnnexureSeriesForFiling,
} from "@/lib/filing/filing-helpers";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

interface NewFilingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceProject: DraftoProject;
  onCreateFiling: (filingProject: DraftoProject) => void;
}

export function NewFilingDialog({
  open,
  onOpenChange,
  sourceProject,
  onCreateFiling,
}: NewFilingDialogProps) {
  const [filingType, setFilingType] = useState<ExistingFilingType>("ia");
  const [filingSide, setFilingSide] = useState<"petitioner" | "respondent">("petitioner");
  const [filingPartyMode, setFilingPartyMode] = useState<"sole" | "all" | "specific">("sole");
  const [filingPartyNumber, setFilingPartyNumber] = useState<number>(1);
  const [mainCaseNumber, setMainCaseNumber] = useState<string>("");
  const [continueAnnexures, setContinueAnnexures] = useState<boolean>(false);

  const sourceAnnexCount = useMemo(() => {
    const rows = annexureRowsOf(sourceProject);
    return rows.reduce((sum, r) => sum + (r?.annexures?.length || 0), 0);
  }, [sourceProject]);

  const sourceSeries = useMemo(() => annexSeriesForProject(sourceProject), [sourceProject]);

  const petCount = useMemo(
    () => (sourceProject.petitioners || []).filter((p) => p?.name?.trim()).length,
    [sourceProject.petitioners]
  );
  const resCount = useMemo(
    () => (sourceProject.respondents || []).filter((r) => r?.name?.trim()).length,
    [sourceProject.respondents]
  );

  // Derive accurate Side 1 / Side 2 labels from the source matter
  const { side1Label, side2Label } = useMemo(() => {
    const ct = sourceProject.courtType;
    if (ct === "OriginalApplicationCAT") return { side1Label: "Applicant", side2Label: "Respondent" };
    if (ct === "Appeal") return { side1Label: "Appellant", side2Label: "Respondent" };
    if (ct === "CustomCourt") {
      const fmt = resolveCourtFormat(sourceProject);
      return { side1Label: fmt.party1, side2Label: fmt.party2 };
    }
    if (ct === "ExistingMatterFiling") {
      return {
        side1Label: sourceProject.filing?.petitionerNoun || "Petitioner",
        side2Label: sourceProject.filing?.respondentNoun || "Respondent",
      };
    }
    return { side1Label: "Petitioner", side2Label: "Respondent" };
  }, [sourceProject]);

  // Reset smart defaults ONLY on the false -> true open transition (never on
  // parent Header re-renders passing a fresh sourceProject object reference!).
  const prevOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;
    setFilingType("ia");
    setFilingSide("petitioner");
    setFilingPartyMode(petCount > 1 ? "all" : "sole");
    setFilingPartyNumber(1);
    setMainCaseNumber(
      sourceProject.courtType === "ExistingMatterFiling"
        ? sourceProject.filing?.mainCaseNumber || ""
        : ""
    );
    setContinueAnnexures(false);
  }, [open, petCount, sourceProject]);

  const handleSelectType = (next: ExistingFilingType) => {
    setFilingType(next);
    if (next === "counterAffidavit") {
      setFilingSide("respondent");
      setFilingPartyMode(resCount > 1 ? "specific" : "sole");
      setFilingPartyNumber(1);
      setContinueAnnexures(false);
    } else if (next === "rejoinder") {
      setFilingSide("petitioner");
      setFilingPartyMode(petCount > 1 ? "all" : "sole");
      setContinueAnnexures(false);
    } else if (next === "additionalAffidavit") {
      setFilingSide("petitioner");
      setFilingPartyMode(petCount > 1 ? "all" : "sole");
      setContinueAnnexures(sourceAnnexCount > 0);
    } else {
      setFilingSide("petitioner");
      setFilingPartyMode(petCount > 1 ? "all" : "sole");
      setContinueAnnexures(false);
    }
  };

  const previewFirstAnnex = useMemo(() => {
    if (continueAnnexures && sourceAnnexCount > 0) {
      return formatAnnexureLabel(1, {
        ...sourceSeries,
        startNumber: (sourceSeries.startNumber || 1) + sourceAnnexCount,
      });
    }
    const rec = recommendedAnnexureSeriesForFiling({
      filingType,
      filingSide,
      filingPartyMode,
      filingPartyNumber,
      respondentCount: resCount,
      sourceSeriesStyle: sourceSeries.style,
    });
    return formatAnnexureLabel(1, {
      style: rec.style,
      customPrefix: rec.style === "custom" ? sourceSeries.customPrefix : undefined,
      respondentNo: rec.respondentNo,
      startNumber: 1,
    });
  }, [
    continueAnnexures,
    sourceAnnexCount,
    sourceSeries,
    filingType,
    filingSide,
    filingPartyMode,
    filingPartyNumber,
    resCount,
  ]);

  const handleConfirm = () => {
    const cloned = newFilingFromProject(sourceProject, {
      filingType,
      filingSide,
      filingPartyMode,
      filingPartyNumber,
      mainCaseNumber,
      continueAnnexures,
    });
    onOpenChange(false);
    onCreateFiling(cloned);
  };

  const petFirst = (sourceProject.petitioners || []).find((p) => p?.name?.trim())?.name?.trim() || side1Label;
  const resFirst = (sourceProject.respondents || []).find((r) => r?.name?.trim())?.name?.trim() || side2Label;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg p-5">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <FilePenLine className="h-4 w-4 text-primary" />
            <span>New Filing in This Matter</span>
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
              Beta
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Clones the court, parties, and advocate details from your open draft into a separate subsequent filing (.filing). Your current project will not be modified.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1 text-xs">
          {/* Source summary pill */}
          <div className="rounded-md border bg-muted/40 px-3 py-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="font-semibold text-foreground truncate">
                {petFirst} {petCount > 1 ? (petCount === 2 ? "& Anr." : "& Ors.") : ""} v. {resFirst}{" "}
                {resCount > 1 ? (resCount === 2 ? "& Anr." : "& Ors.") : ""}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {sourceAnnexCount > 0
                  ? `${sourceAnnexCount} existing annexure${sourceAnnexCount === 1 ? "" : "s"} in source draft`
                  : "Court, parties & advocate details will carry over"}
              </p>
            </div>
            <Sparkles className="h-4 w-4 text-primary shrink-0" />
          </div>

          {/* 1. Filing Type */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-foreground">1. Filing Type</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {(Object.keys(FILING_TYPES) as ExistingFilingType[]).map((ft) => {
                const meta = FILING_TYPES[ft];
                const active = filingType === ft;
                return (
                  <button
                    key={ft}
                    type="button"
                    onClick={() => handleSelectType(ft)}
                    className={cn(
                      "rounded-md border px-2.5 py-2 text-left transition-colors cursor-pointer",
                      active
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border/80 bg-background hover:bg-muted/50"
                    )}
                  >
                    <p className="text-xs font-semibold leading-tight">{meta.shortLabel}</p>
                    <p className="text-[10.5px] text-muted-foreground leading-tight mt-0.5 line-clamp-1">
                      {meta.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Filing Side & Party Scope */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-foreground">2. Filed on Behalf Of</label>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-full border p-0.5 bg-muted/40">
                {(["petitioner", "respondent"] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => {
                      setFilingSide(side);
                      if (side === "respondent") {
                        setFilingPartyMode(resCount > 1 ? "specific" : "sole");
                        setContinueAnnexures(false);
                      } else {
                        setFilingPartyMode(petCount > 1 ? "all" : "sole");
                      }
                    }}
                    className={cn(
                      "px-2.5 py-0.5 rounded-full text-[11px] font-medium cursor-pointer transition-colors",
                      filingSide === side
                        ? "bg-primary text-primary-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {side === "petitioner" ? side1Label : side2Label}
                  </button>
                ))}
              </div>

              <div className="inline-flex rounded-full border p-0.5 bg-muted/40">
                {(
                  [
                    { id: "sole", label: "Sole" },
                    { id: "all", label: "All" },
                    { id: "specific", label: "Specific No." },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setFilingPartyMode(m.id)}
                    className={cn(
                      "px-2.5 py-0.5 rounded-full text-[11px] font-medium cursor-pointer transition-colors",
                      filingPartyMode === m.id
                        ? "bg-primary text-primary-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {filingPartyMode === "specific" && (
                <Input
                  type="number"
                  min={1}
                  max={99}
                  value={filingPartyNumber}
                  onChange={(e) => setFilingPartyNumber(Math.max(1, parseInt(e.target.value || "1", 10) || 1))}
                  className="h-6 w-14 text-xs text-center"
                />
              )}
            </div>
          </div>

          {/* 3. Existing Main Case Number */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-foreground">
              3. Existing Main Case Number (optional — can fill later)
            </label>
            <Input
              value={mainCaseNumber}
              onChange={(e) => setMainCaseNumber(e.target.value)}
              placeholder="e.g. Civil Appeal No. 1234 of 2026 / W.P. (C) No. 5678 of 2026"
              className="h-8 text-xs"
            />
          </div>

          {/* 4. Smart Annexure Continuity */}
          <div className="rounded-md border border-border/80 bg-muted/20 px-3 py-2 space-y-1.5">
            {sourceAnnexCount > 0 && filingSide === "petitioner" && (
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs">
                <Checkbox
                  checked={continueAnnexures}
                  onCheckedChange={(c) => setContinueAnnexures(!!c)}
                />
                <span>
                  Continue annexure numbering from source draft (starts at{" "}
                  <strong>
                    {formatAnnexureLabel(1, {
                      ...sourceSeries,
                      startNumber: (sourceSeries.startNumber || 1) + sourceAnnexCount,
                    })}
                  </strong>
                  )
                </span>
              </label>
            )}
            <p className="text-[11px] text-muted-foreground">
              First annexure in this filing will be labelled:{" "}
              <strong className="text-primary">{previewFirstAnnex}</strong>
            </p>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleConfirm} className="gap-1.5 cursor-pointer">
            <span>Create {FILING_TYPES[filingType].shortLabel}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
