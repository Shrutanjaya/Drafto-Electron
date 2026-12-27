"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFieldArray, useFormContext, useWatch } from "react-hook-form";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import type { DraftoProject, Annexure } from "@/lib/schema";
import { customIaSchema } from "@/lib/schema";
import { Checkbox } from "@/components/ui/checkbox";
import { IaGroundTable } from "@/components/custom/ia-ground-table";
import { Button } from "@/components/ui/button";
import { Plus, Trash2 } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { AamTable } from "@/components/custom/aam-table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PetitionPaneWorkspace, type WorkspaceSectionDef } from "@/components/custom/petition-pane-workspace";
import { wpAnnexureOrderFromLods } from "@/lib/wp/wp-annexures";
import { withSilentFormUpdate } from "@/lib/dirty-guard";
import { annexureRowsOf } from "@/lib/wp/facts-mode";
import { isPil } from "@/lib/court-family";
import { countParties } from "@/lib/party-grammar";
import { useCanEdit } from "@/providers/entitlement-provider";
import {
  ApplicationSheet,
  ApplicationHeader,
  ApplicationClauseBlock,
  ApplicationPrayerBlock,
  ApplicationInputCard,
} from "@/components/custom/application-sheet";
import {
  getIaCommonClosing,
  IA_PRAYER_LEAD,
  IA_PRAYER_TAIL,
} from "@/lib/ia-preview";

const getScWpIaOpening = (docNoun: string = "Writ Petition") =>
  `The accompanying ${docNoun} has been filed under Article 32 of the Constitution of India. The contents of the ${docNoun} may kindly be treated as part and parcel of this application and are not being repeated herein for the sake of brevity.`;

export function ScWpIasTab() {
  const form = useFormContext<DraftoProject>();
  const canEdit = useCanEdit();

  const { fields: customIaFields, append: appendCustomIa, remove: removeCustomIa } = useFieldArray({
    control: form.control,
    name: "customIas",
    keyName: "_rhfId",
  });

  const watchedCustomIas = useWatch({ control: form.control, name: "customIas" }) || [];
  const listOfDates = useWatch({ control: form.control, name: "listOfDates" });
  const wpFactsRows = useWatch({ control: form.control, name: "wp.factsRows" as any });
  const wpAnnexureMode = useWatch({ control: form.control, name: "wp.annexureMode" as any });
  const otActive = useWatch({ control: form.control, name: "standardIas.exemptionOfficialTranslation.active" });
  const otReason = useWatch({ control: form.control, name: "standardIas.exemptionOfficialTranslation.reason" });
  const otUserReason = useWatch({ control: form.control, name: "standardIas.exemptionOfficialTranslation.userReason" });
  const scWpCourtType = useWatch({ control: form.control, name: "courtType" });
  const watchedPetitioners = useWatch({ control: form.control, name: "petitioners" });
  const watchedRespondents = useWatch({ control: form.control, name: "respondents" });
  const multiPet = countParties(watchedPetitioners) > 1;
  const multiRes = countParties(watchedRespondents) > 1;
  const petLabel = multiPet ? "Petitioners" : "Petitioner";
  const petUndertakes = multiPet ? "undertake" : "undertakes";
  const commonClosing = getIaCommonClosing("Petitioner", multiPet, multiRes);
  const isPilProject = isPil(scWpCourtType);
  const wpDocNoun = isPilProject ? "Writ Petition (PIL)" : "Writ Petition";

  const [autoOpenSignal, setAutoOpenSignal] = useState<{ id: string; seq: number } | null>(null);
  const autoOpenSeqRef = useRef(0);
  const prevCustomCountRef = useRef(customIaFields.length);
  useEffect(() => {
    if (customIaFields.length > prevCustomCountRef.current && customIaFields.length > 0) {
      autoOpenSeqRef.current += 1;
      setAutoOpenSignal({
        id: customIaFields[customIaFields.length - 1].id,
        seq: autoOpenSeqRef.current,
      });
    }
    prevCustomCountRef.current = customIaFields.length;
  }, [customIaFields]);

  const hasTranslatedAnnexures = useMemo(() => {
    const activeAnnexureRows = annexureRowsOf(form.getValues());
    return activeAnnexureRows.some((lod) =>
      (lod.annexures || []).some(
        (a) => a.copyType === "translated copy" || a.copyType === "true and translated copy"
      )
    );
  }, [listOfDates, wpFactsRows, wpAnnexureMode, form]);

  // Auto-sync official translation active and reason based on translated copies in active annexure table
  useEffect(() => {
    const activeAnnexureRows = annexureRowsOf(form.getValues());
    const allAnnexures: Annexure[] = activeAnnexureRows.flatMap((lod) => lod.annexures || []);
    const hasTranslated = allAnnexures.some(
      (a) => a.copyType === "translated copy" || a.copyType === "true and translated copy"
    );
    if (hasTranslated !== form.getValues("standardIas.exemptionOfficialTranslation.active")) {
      withSilentFormUpdate(() =>
        form.setValue("standardIas.exemptionOfficialTranslation.active", hasTranslated, { shouldDirty: false })
      );
    }

    const orderedAnnexures = wpAnnexureOrderFromLods(activeAnnexureRows);
    const translatedPNums = orderedAnnexures
      .filter((e) => e.annex.copyType === "translated copy" || e.annex.copyType === "true and translated copy")
      .map((e) => `P-${e.pNumber}`);

    let newReason = "";
    if (translatedPNums.length > 0) {
      const last = translatedPNums.pop();
      newReason =
        translatedPNums.length > 0
          ? `Annexures ${translatedPNums.join(", ")} and ${last}`
          : `Annexure ${last}`;
    }
    if (newReason !== form.getValues("standardIas.exemptionOfficialTranslation.reason")) {
      withSilentFormUpdate(() =>
        form.setValue("standardIas.exemptionOfficialTranslation.reason", newReason, { shouldDirty: false })
      );
    }
  }, [listOfDates, wpFactsRows, wpAnnexureMode, form]);

  const sections = useMemo<WorkspaceSectionDef<string>[]>(() => {
    const list: WorkspaceSectionDef<string>[] = [
      {
        id: "ot",
        label: "Official Translation",
        active: !!otActive,
        included: !!otActive,
        locked: !hasTranslatedAnnexures,
        lockedReason: "Appears automatically when an annexure is marked as a Translated Copy.",
        mayurSection: "ia:ot",
      },
    ];
    customIaFields.forEach((field, index) => {
      const title = String((watchedCustomIas[index] as any)?.title || "").trim();
      list.push({
        id: field.id,
        label: title || `Custom IA ${index + 1}`,
        active: true,
        included: true,
        mayurSection: `ia:custom:${index}` as any,
        mayurLabel: title || `Custom IA #${index + 1}`,
      });
    });
    return list;
  }, [otActive, hasTranslatedAnnexures, customIaFields, watchedCustomIas]);

  const defaultOpen = useMemo<string[]>(() => {
    const first = sections.find((s) => !s.locked);
    return first ? [first.id] : [];
  }, [sections]);

  const renderSection = (secId: string) => {
    if (secId === "ot") {
      return (
        <ApplicationSheet>
          <ApplicationHeader
            title={`Application for Exemption from Filing Official Translation of ${otReason || "Annexures"}`}
            right={
              <FormField
                control={form.control}
                name="standardIas.exemptionOfficialTranslation.active"
                render={({ field }) => (
                  <FormItem className="flex items-center gap-1.5 space-y-0 shrink-0">
                    <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} id="ot-active" /></FormControl>
                    <FormLabel htmlFor="ot-active" className="text-xs font-normal cursor-pointer">Include in Paper-Book</FormLabel>
                  </FormItem>
                )}
              />
            }
          />

          <ApplicationClauseBlock startNum={1} paras={[getScWpIaOpening(wpDocNoun)]} />

          <ApplicationInputCard label="Reason for Not Obtaining Official Translation(s)" hint="(optional)">
            <FormField
              control={form.control}
              name="standardIas.exemptionOfficialTranslation.userReason"
              render={({ field }) => (
                <FormItem>
                  <FormControl><Textarea {...field} className="text-xs" placeholder="e.g. in view of the urgency involved..." /></FormControl>
                </FormItem>
              )}
            />
          </ApplicationInputCard>

          <ApplicationClauseBlock
            startNum={2}
            paras={[
              `This application seeks exemption from filing official translation of ${otReason || "certain annexures"}. ${otUserReason?.trim() ? `${otUserReason.trim()} ` : ""}It is respectfully submitted that true and correct translations of the said documents have been placed on record. The ${petLabel} ${petUndertakes} to file official translations as and when directed by this Hon'ble Court.`,
              ...commonClosing,
            ]}
          />
          <ApplicationPrayerBlock
            num={5}
            lead={IA_PRAYER_LEAD}
            prayers={[
              `Grant exemption to the ${petLabel} from filing official translation of ${otReason || "certain annexures"}; and`,
              IA_PRAYER_TAIL,
            ]}
          />
        </ApplicationSheet>
      );
    }

    const customIdx = customIaFields.findIndex((f) => f.id === secId);
    if (customIdx !== -1) {
      return (
        <ApplicationSheet>
          <ApplicationInputCard label="Application Title">
            <FormField
              control={form.control}
              name={`customIas.${customIdx}.title`}
              render={({ field: tf }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      {...tf}
                      className="text-xs font-medium h-8"
                      placeholder="Application for..."
                    />
                  </FormControl>
                </FormItem>
              )}
            />
          </ApplicationInputCard>
          <ApplicationClauseBlock startNum={1} paras={[getScWpIaOpening(wpDocNoun)]} />
          <ApplicationInputCard label="Para 2 — Purpose of Application">
            <p className="text-xs text-muted-foreground">
              <span className="font-medium mr-1">2.</span>The present application is being filed by the {petLabel}…
            </p>
            <FormField
              control={form.control}
              name={`customIas.${customIdx}.para2`}
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Textarea {...field} className="text-xs" placeholder="…continue the sentence (e.g. for seeking permission to …)" />
                  </FormControl>
                </FormItem>
              )}
            />
          </ApplicationInputCard>
          <ApplicationClauseBlock startNum={3} paras={[`The ${petLabel} ${multiPet ? "are" : "is"} approaching this Hon'ble Court on the following amongst other grounds:`]} />
          <ApplicationInputCard label="Grounds">
            <IaGroundTable name={`customIas.${customIdx}.grounds`} />
          </ApplicationInputCard>
          <ApplicationClauseBlock startNum={4} paras={commonClosing} />
          <ApplicationClauseBlock startNum={6} paras={[IA_PRAYER_LEAD]} />
          <ApplicationInputCard label="Prayers">
            <AamTable name={`customIas.${customIdx}.prayers`} />
          </ApplicationInputCard>
        </ApplicationSheet>
      );
    }

    return null;
  };

  const renderPaneHeaderRight = (secId: string) => {
    const customIdx = customIaFields.findIndex((f) => f.id === secId);
    if (customIdx === -1) return null;
    const rowLabel = String((watchedCustomIas[customIdx] as any)?.title || "").trim() || `Custom IA ${customIdx + 1}`;
    return (
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-5 w-5 text-muted-foreground hover:text-destructive cursor-pointer"
            title={`Delete ${rowLabel}`}
            aria-label="Delete custom IA"
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Custom IA</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to remove &ldquo;{rowLabel}&rdquo;? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => removeCustomIa(customIdx)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  };

  return (
    <TooltipProvider>
      <PetitionPaneWorkspace<string>
        workspaceId="scwp-ias"
        sections={sections}
        defaultOpen={defaultOpen}
        showToolbar={true}
        revealTab="ias"
        revealField="subSection"
        ariaLabel="Applications"
        autoOpenSignal={autoOpenSignal}
        paneHeaderRight={renderPaneHeaderRight}
        pillBarExtra={
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => {
              if (!canEdit) return;
              appendCustomIa(customIaSchema.parse({}));
            }}
            title={canEdit ? "Add a custom Interlocutory Application" : "Read-only mode"}
            className="inline-flex items-center gap-0.5 h-[22px] px-1.5 rounded text-[10.5px] font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none whitespace-nowrap shrink-0"
          >
            <Plus className="h-3 w-3" />
            <span>Custom IA</span>
          </button>
        }
        emptyState={
          <div className="space-y-2 max-w-sm">
            <p className="text-xs text-muted-foreground">
              No applications triggered yet. Mark a translated annexure in List of Dates / Facts, or add a custom IA.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => appendCustomIa(customIaSchema.parse({}))}
              className="h-7 text-xs gap-1"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Custom IA
            </Button>
          </div>
        }
        renderSection={renderSection}
      />
    </TooltipProvider>
  );
}
