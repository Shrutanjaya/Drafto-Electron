"use client";

import React, { useMemo, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { BookmarkPlus, Check, Sparkles, Trash2 } from "lucide-react";
import type { DraftoProject } from "@/lib/schema";
import {
  resolveCourtFormat,
  STARTER_COURT_PRESETS,
  loadUserCourtPresets,
  saveUserCourtPreset,
  deleteUserCourtPreset,
  type CustomCourtFormValues,
  type CustomCourtPreset,
} from "@/lib/custom-court/court-format";
import { formatAnnexureLabel } from "@/lib/annex-prefix";
import { getPartyHeader } from "@/lib/docx-helpers";
import { FormControl, FormField, FormItem } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/custom/date-input";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

function PillPicker<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (next: T) => void;
  options: Array<{ value: T; label: string }>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={active}
            className={cn(
              "h-6 px-2 rounded-full border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap",
              active
                ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                : "border-border/80 bg-background text-muted-foreground hover:text-foreground hover:bg-muted/60"
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function SectionCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border/75 bg-card p-3 space-y-2.5">
      <div>
        <h4 className="text-xs font-semibold text-foreground">{title}</h4>
        {subtitle && <p className="text-[11px] text-muted-foreground mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function CustomCourtFormatPanel() {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();

  const watchedCustom = useWatch({ control: form.control, name: "customCourt" as any }) as
    | Partial<CustomCourtFormValues>
    | undefined;
  const watchedPetitioners = useWatch({ control: form.control, name: "petitioners" }) || [];
  const watchedRespondents = useWatch({ control: form.control, name: "respondents" }) || [];

  const [userPresets, setUserPresets] = useState<CustomCourtPreset[]>(() => loadUserCourtPresets());
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState("");

  const fmt = useMemo(
    () => resolveCourtFormat({ courtType: "CustomCourt", customCourt: watchedCustom as any }),
    [watchedCustom]
  );

  const applyPreset = (preset: CustomCourtPreset) => {
    const cur = (form.getValues("customCourt" as any) || {}) as Partial<CustomCourtFormValues>;
    const merged = {
      ...cur,
      ...preset.config,
    };
    form.setValue("customCourt" as any, merged, { shouldDirty: true, shouldTouch: true });
    toast({
      title: `Applied preset: ${preset.name}`,
      description: "Court name, salutation, parties, and annexure style updated.",
    });
  };

  const handleSavePreset = () => {
    const trimmed = presetName.trim();
    if (!trimmed) return;
    const cur = (form.getValues("customCourt" as any) || {}) as Partial<CustomCourtFormValues>;
    const updated = saveUserCourtPreset(trimmed, cur);
    setUserPresets(updated);
    setPresetName("");
    setSavingPreset(false);
    toast({
      title: "Court preset saved",
      description: `“${trimmed}” can now be reused in 1 click for future drafts.`,
    });
  };

  const handleDeletePreset = (id: string, name: string) => {
    const updated = deleteUserCourtPreset(id);
    setUserPresets(updated);
    toast({ title: "Preset deleted", description: `Removed “${name}”.` });
  };

  const validPets = (watchedPetitioners || []).filter((p: any) => p?.name?.trim());
  const validResps = (watchedRespondents || []).filter((r: any) => r?.name?.trim());

  const petPreviewName = getPartyHeader(validPets) || `[${fmt.party1} Name]`;
  const resPreviewName = getPartyHeader(validResps) || `[${fmt.party2} Name]`;

  const petIsPlural = validPets.length > 1;
  const resIsPlural = validResps.length > 1;

  const headingTitlePreview = [fmt.documentType, fmt.provisionSubtitle].filter(Boolean).join(" ");

  const annexSample1 = formatAnnexureLabel(1, fmt.annexureSeries, false);
  const annexSample2 = formatAnnexureLabel(2, fmt.annexureSeries, false);

  return (
    <div className="space-y-3 text-xs pb-6">
      {/* ── Saved Presets Strip ── */}
      <div className="rounded-lg border border-border/75 bg-muted/20 px-3 py-2 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            <span>Quick Court Presets</span>
          </div>
          {!savingPreset ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px] gap-1 cursor-pointer"
              onClick={() => {
                setPresetName(
                  [fmt.courtName, fmt.documentType].filter(Boolean).join(" — ").slice(0, 60)
                );
                setSavingPreset(true);
              }}
            >
              <BookmarkPlus className="h-3 w-3 text-primary" />
              Save Current as Preset
            </Button>
          ) : (
            <div className="flex items-center gap-1.5">
              <Input
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSavePreset();
                  } else if (e.key === "Escape") {
                    setSavingPreset(false);
                  }
                }}
                placeholder="e.g. Bombay HC — Writ Petition"
                className="h-6 w-52 text-[11px] bg-background"
                autoFocus
              />
              <Button
                type="button"
                size="sm"
                className="h-6 px-2 text-[11px] gap-1 cursor-pointer"
                disabled={!presetName.trim()}
                onClick={handleSavePreset}
              >
                <Check className="h-3 w-3" /> Save
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-[11px] cursor-pointer"
                onClick={() => setSavingPreset(false)}
              >
                Cancel
              </Button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {userPresets.map((p) => (
            <div
              key={p.id}
              className="inline-flex items-center rounded-full border border-primary/35 bg-primary/10 text-primary text-[11px] overflow-hidden"
            >
              <button
                type="button"
                onClick={() => applyPreset(p)}
                className="px-2.5 py-0.5 font-medium hover:bg-primary/15 transition-colors cursor-pointer"
                title={`Apply saved preset “${p.name}”`}
              >
                {p.name}
              </button>
              <button
                type="button"
                onClick={() => handleDeletePreset(p.id, p.name)}
                className="px-1.5 py-0.5 hover:bg-destructive/15 hover:text-destructive transition-colors cursor-pointer border-l border-primary/20"
                title={`Delete preset “${p.name}”`}
                aria-label={`Delete preset ${p.name}`}
              >
                <Trash2 className="h-2.5 w-2.5" />
              </button>
            </div>
          ))}
          {STARTER_COURT_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p)}
              className="h-6 px-2.5 rounded-full border border-border/80 bg-background text-[11px] text-muted-foreground hover:text-foreground hover:border-primary/40 hover:bg-accent/50 transition-colors cursor-pointer"
              title={`Load template: ${p.name}`}
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>

      {/* ── Main Grid: Config Controls + Sticky Live Header Preview ── */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_330px] gap-3 items-start">
        <div className="space-y-3 min-w-0">
          {/* 1. Court, Jurisdiction & Document Type */}
          <SectionCard
            title="Court / Forum & Petition Type"
            subtitle="Printed at the top of every generated DOCX and PDF component."
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <FormField
                control={form.control}
                name={"customCourt.courtName" as any}
                render={({ field }) => (
                  <FormItem className="md:col-span-2 space-y-1">
                    <label className="text-[11px] font-medium">Court / Forum Name *</label>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder="e.g. High Court of Judicature at Bombay / National Company Law Tribunal, New Delhi Bench"
                        className="h-8 text-xs"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name={"customCourt.jurisdiction" as any}
                render={({ field }) => (
                  <FormItem className="md:col-span-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-medium">Jurisdiction (optional)</label>
                      <span className="text-[10px] text-muted-foreground">
                        Leave blank to omit the jurisdiction line completely
                      </span>
                    </div>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder="e.g. Civil Extraordinary Writ Jurisdiction (leave blank if not applicable)"
                        className="h-8 text-xs"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name={"customCourt.documentType" as any}
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <label className="text-[11px] font-medium">Document / Petition Type *</label>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder="e.g. Writ Petition (Civil), Company Petition, Consumer Complaint"
                        className="h-8 text-xs"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name={"customCourt.provisionSubtitle" as any}
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <label className="text-[11px] font-medium">Statutory Provision (optional)</label>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder="e.g. Under Article 226 of the Constitution of India"
                        className="h-8 text-xs"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name={"customCourt.caseNumberPlaceholder" as any}
                render={({ field }) => (
                  <FormItem className="md:col-span-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-medium">Case Number Line Format (optional)</label>
                      <span className="text-[10px] text-muted-foreground">
                        Defaults to “NO. ______ OF {new Date().getFullYear()}”
                      </span>
                    </div>
                    <FormControl>
                      <Input
                        {...field}
                        value={field.value ?? ""}
                        placeholder={`e.g. NO. ______ OF ${new Date().getFullYear()}`}
                        className="h-8 text-xs"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>
          </SectionCard>

          {/* 2. Salutation, Forum Noun & Party Designations */}
          <SectionCard
            title="Salutation & Party Designations"
            subtitle={`Used automatically throughout pleadings, applications, affidavits, and Vakalatnama (currently: “this ${fmt.courtPhrase}”).`}
          >
            <div className="space-y-2.5">
              {/* Honorific */}
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Salutation Honorific</label>
                <div className="flex flex-wrap items-center gap-2">
                  <FormField
                    control={form.control}
                    name={"customCourt.salutationHonorific" as any}
                    render={({ field }) => (
                      <PillPicker
                        value={field.value || "Hon'ble"}
                        onChange={field.onChange}
                        options={[
                          { value: "Hon'ble", label: "Hon’ble" },
                          { value: "Ld.", label: "Ld." },
                          { value: "custom", label: "Custom…" },
                        ]}
                      />
                    )}
                  />
                  {watchedCustom?.salutationHonorific === "custom" && (
                    <FormField
                      control={form.control}
                      name={"customCourt.salutationHonorificCustom" as any}
                      render={({ field }) => (
                        <Input
                          {...field}
                          value={field.value ?? ""}
                          placeholder="e.g. Learned / Worthy"
                          className="h-6 w-40 text-xs"
                        />
                      )}
                    />
                  )}
                </div>
              </div>

              {/* Forum Noun */}
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Forum Noun</label>
                <div className="flex flex-wrap items-center gap-2">
                  <FormField
                    control={form.control}
                    name={"customCourt.forumNoun" as any}
                    render={({ field }) => (
                      <PillPicker
                        value={field.value || "Court"}
                        onChange={field.onChange}
                        options={[
                          { value: "Court", label: "Court" },
                          { value: "Tribunal", label: "Tribunal" },
                          { value: "Commission", label: "Commission" },
                          { value: "Authority", label: "Authority" },
                          { value: "Ombudsman", label: "Ombudsman" },
                          { value: "Bench", label: "Bench" },
                          { value: "Arbitral Tribunal", label: "Arbitral Tribunal" },
                          { value: "custom", label: "Custom…" },
                        ]}
                      />
                    )}
                  />
                  {watchedCustom?.forumNoun === "custom" && (
                    <FormField
                      control={form.control}
                      name={"customCourt.forumNounCustom" as any}
                      render={({ field }) => (
                        <Input
                          {...field}
                          value={field.value ?? ""}
                          placeholder="e.g. Board / Forum"
                          className="h-6 w-44 text-xs"
                        />
                      )}
                    />
                  )}
                </div>
              </div>

              {/* Side 1 */}
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Side 1 (Filing Party)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <FormField
                    control={form.control}
                    name={"customCourt.petitionerNoun" as any}
                    render={({ field }) => (
                      <PillPicker
                        value={field.value || "Petitioner"}
                        onChange={field.onChange}
                        options={[
                          { value: "Petitioner", label: "Petitioner" },
                          { value: "Appellant", label: "Appellant" },
                          { value: "Applicant", label: "Applicant" },
                          { value: "Plaintiff", label: "Plaintiff" },
                          { value: "Complainant", label: "Complainant" },
                          { value: "Claimant", label: "Claimant" },
                          { value: "custom", label: "Custom…" },
                        ]}
                      />
                    )}
                  />
                  {watchedCustom?.petitionerNoun === "custom" && (
                    <FormField
                      control={form.control}
                      name={"customCourt.petitionerNounCustom" as any}
                      render={({ field }) => (
                        <Input
                          {...field}
                          value={field.value ?? ""}
                          placeholder="e.g. Revisionist"
                          className="h-6 w-40 text-xs"
                        />
                      )}
                    />
                  )}
                </div>
              </div>

              {/* Side 2 */}
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Side 2 (Opposing Party)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <FormField
                    control={form.control}
                    name={"customCourt.respondentNoun" as any}
                    render={({ field }) => (
                      <PillPicker
                        value={field.value || "Respondent"}
                        onChange={field.onChange}
                        options={[
                          { value: "Respondent", label: "Respondent" },
                          { value: "Defendant", label: "Defendant" },
                          { value: "Opposite Party", label: "Opposite Party" },
                          { value: "Non-Applicant", label: "Non-Applicant" },
                          { value: "custom", label: "Custom…" },
                        ]}
                      />
                    )}
                  />
                  {watchedCustom?.respondentNoun === "custom" && (
                    <FormField
                      control={form.control}
                      name={"customCourt.respondentNounCustom" as any}
                      render={({ field }) => (
                        <Input
                          {...field}
                          value={field.value ?? ""}
                          placeholder="e.g. Counter-Claimant"
                          className="h-6 w-40 text-xs"
                        />
                      )}
                    />
                  )}
                </div>
              </div>
            </div>
          </SectionCard>

          {/* 3. Annexure Series & Application Term */}
          <SectionCard
            title="Annexures & Applications Labelling"
            subtitle={`Live annexure preview: ${annexSample1}, ${annexSample2} · Applications labelled: ${fmt.appNoPrefix} No. ___`}
          >
            <div className="space-y-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Annexure Series</label>
                <div className="flex flex-wrap items-center gap-2">
                  <FormField
                    control={form.control}
                    name={"customCourt.annexureSeries" as any}
                    render={({ field }) => (
                      <PillPicker
                        value={field.value || "P"}
                        onChange={field.onChange}
                        options={[
                          { value: "P", label: "Annexure P-1, P-2" },
                          { value: "A", label: "Annexure A-1, A-2" },
                          { value: "numeric", label: "Annexure-1, -2" },
                          { value: "alpha", label: "Annexure-A, -B" },
                          { value: "R", label: "Annexure R-1, R-2" },
                          { value: "custom", label: "Custom…" },
                        ]}
                      />
                    )}
                  />
                  {watchedCustom?.annexureSeries === "custom" && (
                    <FormField
                      control={form.control}
                      name={"customCourt.annexureCustomPrefix" as any}
                      render={({ field }) => (
                        <Input
                          {...field}
                          value={field.value ?? ""}
                          placeholder="e.g. C, P/, Ex. PW-1/"
                          className="h-6 w-44 text-xs"
                        />
                      )}
                    />
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Applications Label</label>
                <div className="flex flex-wrap items-center gap-2">
                  <FormField
                    control={form.control}
                    name={"customCourt.applicationTerm" as any}
                    render={({ field }) => (
                      <PillPicker
                        value={field.value || "IA"}
                        onChange={field.onChange}
                        options={[
                          { value: "IA", label: "IA (I.A. No.)" },
                          { value: "CM", label: "CM (C.M. Appl.)" },
                          { value: "MA", label: "MA (M.A. No.)" },
                          { value: "custom", label: "Custom…" },
                        ]}
                      />
                    )}
                  />
                  {watchedCustom?.applicationTerm === "custom" && (
                    <FormField
                      control={form.control}
                      name={"customCourt.applicationTermCustom" as any}
                      render={({ field }) => (
                        <Input
                          {...field}
                          value={field.value ?? ""}
                          placeholder="e.g. C.A. / Misc. Appl."
                          className="h-6 w-44 text-xs"
                        />
                      )}
                    />
                  )}
                </div>
              </div>
            </div>
          </SectionCard>

          {/* 4. Optional Front Matter & Dates */}
          <SectionCard
            title="Optional Front Matter & Dates"
            subtitle="Notice of Motion and Urgency Application are off by default; enable them only if your court requires them."
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <FormField
                  control={form.control}
                  name={"customCourt.includeNoticeOfMotion" as any}
                  render={({ field }) => (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs">
                      <Checkbox checked={!!field.value} onCheckedChange={field.onChange} />
                      <span>Include Notice of Motion</span>
                    </label>
                  )}
                />
                <FormField
                  control={form.control}
                  name={"customCourt.includeUrgencyApplication" as any}
                  render={({ field }) => (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs">
                      <Checkbox checked={!!field.value} onCheckedChange={field.onChange} />
                      <span>Include Urgency Application</span>
                    </label>
                  )}
                />
                <FormField
                  control={form.control}
                  name={"customCourt.includeSalutationBlock" as any}
                  render={({ field }) => (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs">
                      <Checkbox checked={!!field.value} onCheckedChange={field.onChange} />
                      <span>Include “To, The Hon’ble…” Salutation Block</span>
                    </label>
                  )}
                />
              </div>

              {watchedCustom?.includeSalutationBlock && (
                <FormField
                  control={form.control}
                  name={"customCourt.salutationLines" as any}
                  render={({ field }) => (
                    <FormItem className="space-y-1">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        Salutation Lines (one line per row)
                      </label>
                      <FormControl>
                        <Textarea
                          {...field}
                          value={field.value ?? ""}
                          rows={3}
                          placeholder={"To\nThe Hon’ble Chief Justice and His Companion Justices\nof the Hon’ble High Court"}
                          className="text-xs"
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}

              <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-border/50">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted-foreground">Drawn on (optional):</span>
                  <FormField
                    control={form.control}
                    name="wp.drawnOnDate"
                    render={({ field }) => (
                      <DateInput value={field.value as Date} onChange={field.onChange} />
                    )}
                  />
                </div>
                {watchedCustom?.includeNoticeOfMotion && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">Likely Listing Date:</span>
                    <FormField
                      control={form.control}
                      name="wp.listingDate"
                      render={({ field }) => (
                        <DateInput value={field.value as Date} onChange={field.onChange} />
                      )}
                    />
                  </div>
                )}
              </div>
            </div>
          </SectionCard>
        </div>

        {/* ── Sticky Live Header Preview ── */}
        <div className="xl:sticky xl:top-2 space-y-2">
          <div className="rounded-lg border border-border bg-white dark:bg-slate-950 p-4 shadow-xs space-y-2.5 text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between border-b border-border/60 pb-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Live Header Preview
              </span>
              <span className="text-[10px] text-muted-foreground">
                {fmt.jurisdiction ? "With jurisdiction" : "No jurisdiction line"}
              </span>
            </div>

            <div className="font-serif text-center space-y-1.5 py-1 leading-snug">
              <p className="text-[11.5px] font-bold tracking-wide">
                {fmt.courtHeaderLine || "IN THE [COURT / FORUM NAME]"}
              </p>
              {fmt.jurisdiction ? (
                <p className="text-[11px] italic text-slate-700 dark:text-slate-300">
                  {fmt.jurisdiction}
                </p>
              ) : null}
              <p className="text-[11px] font-bold">
                {fmt.caseNumberLine}
              </p>
            </div>

            <div className="font-serif text-[10.5px] space-y-1 pt-1 border-t border-dashed border-border/60">
              <p className="font-medium">IN THE MATTER OF:</p>
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate font-medium">{petPreviewName}</span>
                <span className="shrink-0 text-slate-600 dark:text-slate-400">
                  …{petIsPlural ? fmt.party1Plural : fmt.party1}
                </span>
              </div>
              <p className="text-center text-[10px] italic text-slate-500">Versus</p>
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate font-medium">{resPreviewName}</span>
                <span className="shrink-0 text-slate-600 dark:text-slate-400">
                  …{resIsPlural ? fmt.party2Plural : fmt.party2}
                </span>
              </div>
            </div>

            {headingTitlePreview ? (
              <div className="font-serif text-center pt-1.5 border-t border-dashed border-border/60">
                <p className="text-[10.5px] font-bold leading-snug">{headingTitlePreview}</p>
              </div>
            ) : null}

            <div className="pt-2 border-t border-border/60 flex flex-wrap gap-1 text-[10px] text-muted-foreground">
              <span className="rounded bg-muted px-1.5 py-0.5">
                Address: <strong className="text-foreground">{fmt.courtPhrase}</strong>
              </span>
              <span className="rounded bg-muted px-1.5 py-0.5">
                Annexures: <strong className="text-foreground">{annexSample1}</strong>
              </span>
              <span className="rounded bg-muted px-1.5 py-0.5">
                Apps: <strong className="text-foreground">{fmt.appNoPrefix}</strong>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
