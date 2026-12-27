"use client";

import { useMemo, useRef, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { Trash2, ArrowUp, ArrowDown, Plus, ChevronDown, Pencil, SlidersHorizontal, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormControl, FormField, FormItem } from "@/components/ui/form";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AamTable } from "@/components/custom/aam-table";
import { PetitionPaneWorkspace, type WorkspaceSectionDef } from "@/components/custom/petition-pane-workspace";
import {
  ApplicationSheet,
  ApplicationHeader,
  ApplicationClauseBlock,
  ApplicationPrayerBlock,
  ApplicationInputCard,
} from "@/components/custom/application-sheet";
import { oaMaSchema, type DraftoProject } from "@/lib/schema";
import { maProvision, maFirstPrayer, oaMaAnnexLabel, oaPrayersInlinePlain } from "@/lib/oa/oa-actions";
import { useCanEdit } from "@/providers/entitlement-provider";

const RESIDUARY =
  "Pass such other/further orders as this Hon’ble Tribunal may deem fit and proper in the facts and circumstances of the case.";

const KIND_LABEL: Record<string, string> = {
  pt: "Petition for Transfer",
  delay: "Condonation of Delay",
  joinder: "Joinder of Applicants",
  exemptCopies: "Exemption — Copies",
  exemptTranslation: "Exemption — Translations",
  custom: "Custom Application",
};
const AUTO_KINDS = ["delay", "joinder", "pt"];
const ADDABLE_KINDS = ["exemptCopies", "exemptTranslation", "custom"];
const AUTO_TRIGGER_HINT: Record<string, string> = {
  delay: "Appears automatically when you record a delay in Limitation.",
  joinder: "Appears automatically when there is more than one Applicant.",
  pt: "Appears automatically when neither jurisdiction basis is asserted.",
};

const PRAYER_STYLES = [
  { value: "lower-roman", label: "i, ii, iii" },
  { value: "upper-roman", label: "I, II, III" },
  { value: "lower-alpha", label: "a, b, c" },
  { value: "upper-alpha", label: "A, B, C" },
];

export function OaApplications() {
  const form = useFormContext<DraftoProject>();
  const canEdit = useCanEdit();
  const mas = useWatch({ control: form.control, name: "oa.mas" }) || [];
  const oaReliefs = useWatch({ control: form.control, name: "oa.reliefs" as any });
  const oaPrayerStyle = useWatch({ control: form.control, name: "oa.numbering.prayer" as any });
  const oaDelayDays = useWatch({ control: form.control, name: "oa.delayDays" as any });
  const writeMas = (next: any[]) => form.setValue("oa.mas", next, { shouldDirty: true });
  const removeMaById = (id: string) =>
    writeMas((form.getValues("oa.mas") || []).filter((m: any) => m.id !== id));
  const moveMaById = (id: string, dir: -1 | 1) => {
    const cur = [...(form.getValues("oa.mas") || [])];
    const i = cur.findIndex((m: any) => m.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= cur.length) return;
    [cur[i], cur[j]] = [cur[j], cur[i]];
    writeMas(cur);
  };
  const petitioners = useWatch({ control: form.control, name: "petitioners" });
  const applicantCount = (petitioners || []).filter((p: any) => p?.name?.trim()).length;

  const [autoOpenSignal, setAutoOpenSignal] = useState<{ id: string; seq: number } | null>(null);
  const autoOpenSeqRef = useRef(0);
  const [editingWordingIds, setEditingWordingIds] = useState<Record<string, boolean>>({});

  const hasContent = (m: any) =>
    (m.body || []).some(
      (b: any) =>
        (b.particulars || "").replace(/<[^>]+>/g, "").trim() || (b.annexures || []).length > 0
    );

  const addKind = (kind: string) => {
    if (!canEdit) return;
    const created = oaMaSchema.parse({ kind });
    writeMas([...(form.getValues("oa.mas") || []), created]);
    autoOpenSeqRef.current += 1;
    setAutoOpenSignal({ id: created.id, seq: autoOpenSeqRef.current });
  };

  const addableOptions = ADDABLE_KINDS.filter(
    (k) => k === "custom" || !mas.some((m: any) => m.kind === k)
  );

  const sections = useMemo<WorkspaceSectionDef<string>[]>(() => {
    const list: WorkspaceSectionDef<string>[] = mas.map((m: any, idx: number) => ({
      id: m.id,
      label: KIND_LABEL[m.kind] || "Application",
      active: hasContent(m),
      included: true,
      mayurSection: `ma:${idx}` as any,
      mayurLabel: KIND_LABEL[m.kind],
    }));

    // Locked & faded pills for untriggered automatic applications
    for (const k of AUTO_KINDS) {
      if (!mas.some((m: any) => m.kind === k)) {
        list.push({
          id: `locked-${k}`,
          label: KIND_LABEL[k],
          active: false,
          locked: true,
          lockedReason: AUTO_TRIGGER_HINT[k],
        });
      }
    }

    return list;
  }, [mas]);

  const defaultOpen = useMemo<string[]>(() => {
    const first = sections.find((s) => !s.locked);
    return first ? [first.id] : [];
  }, [sections]);

  const liveOaProjectSnap = useMemo(() => {
    const vals = form.getValues();
    return {
      ...vals,
      oa: {
        ...(vals.oa || {}),
        reliefs: oaReliefs ?? vals.oa?.reliefs,
        delayDays: oaDelayDays ?? vals.oa?.delayDays,
        numbering: {
          ...(vals.oa?.numbering || {}),
          prayer: oaPrayerStyle ?? vals.oa?.numbering?.prayer,
        },
      },
    } as DraftoProject;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oaReliefs, oaPrayerStyle, oaDelayDays, applicantCount]);

  const oaPrayersText = useMemo(
    () => oaPrayersInlinePlain(liveOaProjectSnap),
    [liveOaProjectSnap]
  );

  const plural = applicantCount > 1;
  const Appl = plural ? "Applicants" : "Applicant";
  const delayDaysText = (() => {
    const d = String(oaDelayDays ?? "").trim();
    if (!d) return "";
    return `${d} ${d === "1" ? "day" : "days"}`;
  })();

  const renderSection = (secId: string) => {
    const idx = mas.findIndex((m: any) => m.id === secId);
    if (idx < 0) return null;
    const ma: any = mas[idx];

    const stdProvision = maProvision(liveOaProjectSnap, { ...ma, provision: "" });
    const stdFirstPrayer = maFirstPrayer(liveOaProjectSnap, { ...ma, firstPrayer: "" });
    const effFirstPrayer = maFirstPrayer(liveOaProjectSnap, ma);
    const rawPraySubstance = effFirstPrayer.replace(/;\s*and\s*$/i, "").trim();
    const praySubstance =
      rawPraySubstance.length >= 2 && /[A-Z]/.test(rawPraySubstance[0]) && /[a-z]/.test(rawPraySubstance[1])
        ? rawPraySubstance[0].toLowerCase() + rawPraySubstance.slice(1)
        : rawPraySubstance;
    const shortLabel = ma.kind === "pt" ? "Petition for Transfer" : "MA";

    const presetAbove = 2 + (ma.kind === "joinder" ? 1 : 0);
    const userParaCount = (ma.body || []).filter(
      (b: any) =>
        (b.particulars || "").replace(/<[^>]+>/g, "").trim() || (b.annexures || []).length > 0
    ).length;
    const closingStart = presetAbove + userParaCount + 1;

    const appKindTitle = KIND_LABEL[ma.kind] || "Miscellaneous Application";
    const provDisplay = ma.provision?.trim() || stdProvision;
    const isAutoKind = AUTO_KINDS.includes(ma.kind);
    const isCustomKind = ma.kind === "custom";
    const hasCustomWording = Boolean((ma.provision || "").trim() || (ma.firstPrayer || "").trim());
    const showWordingEditor = isCustomKind || Boolean(editingWordingIds[ma.id]);

    const autoTooltip =
      ma.kind === "delay"
        ? `Delay: ${delayDaysText || "not set"} — synced from Limitation in Preliminary · Under ${provDisplay}`
        : ma.kind === "joinder"
        ? `Auto-included because there are ${applicantCount} Applicants · Under ${provDisplay}`
        : ma.kind === "pt"
        ? `Auto-included for outstation bench transfer · Under ${provDisplay}`
        : undefined;

    return (
      <ApplicationSheet>
        <ApplicationHeader
          title={appKindTitle}
          badge={isAutoKind ? "Auto-included" : undefined}
          badgeTooltip={autoTooltip}
          subtitle={!isAutoKind ? `Under ${provDisplay}` : undefined}
          right={
            <div className="flex items-center gap-1.5">
              {!isCustomKind && (
                <button
                  type="button"
                  onClick={() =>
                    setEditingWordingIds((prev) => ({ ...prev, [ma.id]: !showWordingEditor }))
                  }
                  className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors cursor-pointer"
                  title="Customize statutory provision or main prayer wording"
                >
                  <Pencil className="h-3 w-3" />
                  <span>{showWordingEditor ? "Done" : hasCustomWording ? "Custom wording" : "Edit wording"}</span>
                </button>
              )}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    title="Application prayer numbering style"
                    aria-label="Application settings"
                    className="inline-flex items-center justify-center h-6 w-6 rounded text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors cursor-pointer"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-56 p-3 space-y-2 text-xs">
                  <div className="font-semibold text-foreground border-b pb-1">Application Settings</div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Prayer style</span>
                    <FormField
                      control={form.control}
                      name={`oa.mas.${idx}.numbering` as const}
                      render={({ field }) => (
                        <FormItem className="space-y-0">
                          <Select onValueChange={field.onChange} value={field.value || "lower-roman"}>
                            <FormControl>
                              <SelectTrigger className="h-7 w-[104px] px-2 text-xs bg-background">
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {PRAYER_STYLES.map((o) => (
                                <SelectItem key={o.value} value={o.value} className="text-xs">
                                  {o.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </FormItem>
                      )}
                    />
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          }
        />

        {/* Custom wording card: always shown for Custom MA; collapsed on demand for standard/auto MAs */}
        {showWordingEditor && (
          <ApplicationInputCard
            label={isCustomKind ? "Application Particulars" : "Custom Wording Override"}
            right={
              !isCustomKind && hasCustomWording ? (
                <button
                  type="button"
                  onClick={() => {
                    form.setValue(`oa.mas.${idx}.provision` as const, "", { shouldDirty: true });
                    form.setValue(`oa.mas.${idx}.firstPrayer` as const, "", { shouldDirty: true });
                  }}
                  className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                  title="Reset to standard statutory provision and prayer"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  Reset to standard
                </button>
              ) : undefined
            }
          >
            <div className="grid grid-cols-1 gap-2">
              <div className="space-y-0.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  Statutory provision (Under)
                </span>
                <FormField
                  control={form.control}
                  name={`oa.mas.${idx}.provision` as const}
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <Textarea
                          {...field}
                          rows={1}
                          placeholder={stdProvision || "e.g. Section 24 of the Administrative Tribunals Act, 1985"}
                          className="text-xs"
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              </div>
              <div className="space-y-0.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  Main prayer clause <span className="font-normal">(end with “; and”)</span>
                </span>
                <FormField
                  control={form.control}
                  name={`oa.mas.${idx}.firstPrayer` as const}
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <Textarea
                          {...field}
                          rows={2}
                          placeholder={stdFirstPrayer || "e.g. Grant leave to ...; and"}
                          className="text-xs"
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              </div>
            </div>
          </ApplicationInputCard>
        )}

        {/* Essential inline controls only when relevant to this MA kind */}
        {ma.kind === "delay" && (
          <FormField
            control={form.control}
            name={`oa.mas.${idx}.delayWithoutPrejudice` as const}
            render={({ field }) => (
              <div className="flex items-center gap-2 px-1">
                <Checkbox id={`ma-wp-${idx}`} checked={field.value} onCheckedChange={field.onChange} />
                <label htmlFor={`ma-wp-${idx}`} className="text-xs text-muted-foreground cursor-pointer">
                  Without prejudice — pray to condone &ldquo;the delay, if any&rdquo;
                </label>
              </div>
            )}
          />
        )}

        {(ma.kind === "exemptCopies" || ma.kind === "exemptTranslation") && (
          <ApplicationInputCard label="Annexures Covered">
            <FormField
              control={form.control}
              name={`oa.mas.${idx}.annexureList` as const}
              render={({ field }) => (
                <Input
                  {...field}
                  placeholder="e.g., A-1, A-3 and A-5  (or  A-3 to A-6)"
                  className="h-7 text-xs"
                />
              )}
            />
          </ApplicationInputCard>
        )}

        {/* Live boilerplate paragraphs ABOVE user submissions (with dynamically spliced OA prayers!) */}
        <ApplicationClauseBlock
          startNum={1}
          paras={[
            `The accompanying OA has been filed praying that this Hon’ble Tribunal may be pleased to ${oaPrayersText} The contents of the OA are not being repeated herein for the sake of brevity and may kindly be read as part and parcel of this ${shortLabel}.`,
            `By this ${shortLabel}, the ${Appl} ${plural ? "pray" : "prays"} that this Hon’ble Tribunal may be pleased to ${praySubstance || "<first prayer>"}.`,
            ...(ma.kind === "joinder"
              ? [
                  "The Applicants submit that they have a common interest in the matter having regard to the cause of action and nature of relief prayed for.",
                ]
              : []),
          ]}
        />

        {/* The user's own paragraphs */}
        <ApplicationInputCard
          label="Your Submissions / Grounds"
          hint={`Inserted as Para ${presetAbove + 1}${userParaCount > 1 ? `–${presetAbove + userParaCount}` : ""}`}
        >
          <AamTable
            name={`oa.mas.${idx}.body`}
            labelMode="numeric"
            numericStart={presetAbove + 1}
            annexureLabelFormatter={oaMaAnnexLabel}
          />
        </ApplicationInputCard>

        {/* Closing paragraph & Prayer block */}
        <ApplicationClauseBlock
          startNum={closingStart}
          paras={[`This ${shortLabel} is filed in good faith and in the interests of justice.`]}
        />
        <ApplicationPrayerBlock
          num={closingStart + 1}
          lead="In view of the foregoing submissions, it is most respectfully prayed that this Hon’ble Tribunal may be pleased to:"
          prayers={[effFirstPrayer || "<first prayer>; and", RESIDUARY]}
          markerStyle={(ma.numbering as any) || "lower-roman"}
        />
        <p className="text-[11px] italic text-muted-foreground text-right px-1">
          And for which act of kindness, the humble {Appl} shall ever pray.
        </p>
      </ApplicationSheet>
    );
  };

  const renderPaneHeaderRight = (secId: string) => {
    const idx = mas.findIndex((m: any) => m.id === secId);
    if (idx < 0) return null;
    const ma = mas[idx];
    return (
      <span className="inline-flex items-center gap-0.5">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-5 w-5"
          disabled={idx === 0}
          onClick={() => moveMaById(ma.id, -1)}
          title="Move earlier in paperbook"
        >
          <ArrowUp className="h-3 w-3" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-5 w-5"
          disabled={idx === mas.length - 1}
          onClick={() => moveMaById(ma.id, 1)}
          title="Move later in paperbook"
        >
          <ArrowDown className="h-3 w-3" />
        </Button>
        {!AUTO_KINDS.includes(ma.kind) && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-5 w-5 text-muted-foreground hover:text-destructive"
            onClick={() => removeMaById(ma.id)}
            title="Remove this application"
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        )}
      </span>
    );
  };

  const addMenu = !canEdit ? (
    <button
      type="button"
      disabled
      title="Read-only mode"
      className="inline-flex items-center gap-0.5 h-[22px] px-1.5 rounded text-[10.5px] font-medium text-primary/45 cursor-not-allowed whitespace-nowrap shrink-0"
    >
      <Plus className="h-3 w-3" />
      <span>Add MA</span>
      <ChevronDown className="h-2.5 w-2.5 opacity-60" />
    </button>
  ) : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="Add a Miscellaneous Application"
          className="inline-flex items-center gap-0.5 h-[22px] px-1.5 rounded text-[10.5px] font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="h-3 w-3" />
          <span>Add MA</span>
          <ChevronDown className="h-2.5 w-2.5 opacity-75" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[190px]">
        {addableOptions.map((k) => (
          <DropdownMenuItem
            key={k}
            onSelect={() => addKind(k)}
            className="text-xs cursor-pointer"
          >
            {KIND_LABEL[k]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <TooltipProvider>
      <PetitionPaneWorkspace<string>
        workspaceId="oa-apps"
        sections={sections}
        defaultOpen={defaultOpen}
        showToolbar={true}
        revealTab="applications"
        revealField="subSection"
        ariaLabel="Applications"
        heightClass="h-[calc(100vh-170px)]"
        autoOpenSignal={autoOpenSignal}
        paneHeaderRight={renderPaneHeaderRight}
        pillBarExtra={addMenu}
        emptyState={
          <div className="space-y-2 max-w-sm">
            <p className="text-xs text-muted-foreground">
              No applications yet. Automatic applications (Delay, Joinder, Transfer Petition) appear when triggered, or you can add an MA above.
            </p>
            <div className="flex items-center justify-center gap-2">
              {addableOptions.map((k) => (
                <Button
                  key={k}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => addKind(k)}
                  className="h-7 text-xs"
                >
                  + {KIND_LABEL[k]}
                </Button>
              ))}
            </div>
          </div>
        }
        renderSection={renderSection}
      />
    </TooltipProvider>
  );
}
