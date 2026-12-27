
"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { useFieldArray, useFormContext, useWatch } from "react-hook-form";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { DraftoProject } from "@/lib/schema";
import { categories } from "@/lib/categories";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { SearchableCombobox } from "@/components/ui/searchable-combobox";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { Button } from "../ui/button";
import { FileDown, PlusCircle, Trash2 } from "lucide-react";
import { PetitionPaneWorkspace, type WorkspaceSectionDef } from "@/components/custom/petition-pane-workspace";
import { cn } from "@/lib/utils";
import { MayurButton } from "@/components/custom/mayur-button";
import { SectionTunePopover } from "@/components/custom/section-tune-popover";
import { isAppeal, isScWpFamily } from "@/lib/court-family";

/** Auto-growing single-row-start wrapping textbox so long Act/Rule/Judge names stay fully visible even in 3-pane split view. */
const AutoGrowInput = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, value, onInput, ...props }, ref) => {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const syncHeight = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  useEffect(() => {
    syncHeight(innerRef.current);
  }, [value]);
  useEffect(() => {
    const el = innerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (!innerRef.current) return;
      const w = innerRef.current.clientWidth;
      if (w !== lastWidth) {
        lastWidth = w;
        syncHeight(innerRef.current);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <Textarea
      {...props}
      value={value ?? ""}
      rows={1}
      ref={(el) => {
        innerRef.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) (ref as any).current = el;
        syncHeight(el);
      }}
      onInput={(e) => {
        syncHeight(e.currentTarget);
        onInput?.(e);
      }}
      className={cn(
        "min-h-[30px] resize-none overflow-hidden py-1.5 px-2 text-xs leading-snug whitespace-pre-wrap break-words",
        className
      )}
    />
  );
});
AutoGrowInput.displayName = "AutoGrowInput";

type LpSection = 'basicInfo' | 'legalProvisions' | 'linkedMatters' | 'optionalCategories';

const petitionerCategoryItems: { id: keyof DraftoProject['listingProforma']['specialCategories']['petitionerCategories']; label: string }[] = [
  { id: 'senior', label: 'Senior Citizen' },
  { id: 'scst', label: 'SC/ST' },
  { id: 'woman', label: 'Woman' },
  { id: 'disabled', label: 'Disabled' },
  { id: 'legalaid', label: 'Legal Aid' },
  { id: 'custody', label: 'In Custody' },
];

export function ListingProformaTab() {
  const form = useFormContext<DraftoProject>();
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "listingProforma.legalProvisions",
  });

  const mainCategory = useWatch({ control: form.control, name: "listingProforma.general.mainCategory" });
  const caseType = useWatch({ control: form.control, name: "caseType" });
  const courtType = useWatch({ control: form.control, name: "courtType" });
  const partyLabel = isAppeal(courtType) ? "Appellant" : "Petitioner";
  const mainCategoryRef = useRef(mainCategory);

  useEffect(() => {
    if (mainCategory !== mainCategoryRef.current) {
      if (mainCategoryRef.current !== undefined) {
        form.setValue("listingProforma.general.subCategory", "");
      }
      mainCategoryRef.current = mainCategory;
    }
  }, [mainCategory, form]);

  const subCategoryOptions = mainCategory ? categories[mainCategory as keyof typeof categories] || [] : [];

  // Dot-active watches
  const petPhone = useWatch({ control: form.control, name: "listingProforma.general.petitionerPhone" });
  const petEmail = useWatch({ control: form.control, name: "listingProforma.general.petitionerEmail" });
  const resPhone = useWatch({ control: form.control, name: "listingProforma.general.respondentPhone" });
  const resEmail = useWatch({ control: form.control, name: "listingProforma.general.respondentEmail" });
  const mainCat = useWatch({ control: form.control, name: "listingProforma.general.mainCategory" });
  const notBefore = useWatch({ control: form.control, name: "listingProforma.general.notToListBefore" });
  const judgesPassed = useWatch({ control: form.control, name: "listingProforma.general.judgesPassedImpugned" });
  const similarDisposed = useWatch({ control: form.control, name: "listingProforma.general.similarDisposed" });
  const similarPending = useWatch({ control: form.control, name: "listingProforma.general.similarPending" });
  const litigationSame = useWatch({ control: form.control, name: "listingProforma.general.litigationOnSamePoint" });
  const firNoAndDate = useWatch({ control: form.control, name: "listingProforma.specialCategories.firNoAndDate" });
  const taxEffect = useWatch({ control: form.control, name: "listingProforma.specialCategories.taxEffect" });
  const landS4 = useWatch({ control: form.control, name: "listingProforma.specialCategories.landAcqS4" });

  const basicInfoActive = !!(petPhone || petEmail || resPhone || resEmail || mainCat || notBefore || judgesPassed);
  const legalProvisionsActive = fields.length > 0 && fields.some((f: any) => String(f?.act ?? "").trim().length > 0);
  const linkedMattersActive = !!(similarDisposed || similarPending || litigationSame);
  const optionalActive = !!(firNoAndDate || taxEffect || landS4);

  const sections = useMemo<WorkspaceSectionDef<LpSection>[]>(() => [
    { id: "basicInfo", label: "Basic Information", active: basicInfoActive },
    { id: "legalProvisions", label: "Legal Provisions", active: legalProvisionsActive },
    { id: "linkedMatters", label: "Linked Matters", active: linkedMattersActive },
    {
      id: "optionalCategories",
      label: caseType === "Criminal" ? "Criminal & Special" : "Optional Categories",
      active: optionalActive,
    },
  ], [basicInfoActive, legalProvisionsActive, linkedMattersActive, optionalActive, caseType]);

  const renderSection = (sec: LpSection) => {
    if (sec === "basicInfo") {
      return (
        <div className="space-y-4 p-2">
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wide">Contact</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <FormField control={form.control} name="listingProforma.general.petitionerPhone" render={({ field }) => (<FormItem><FormLabel className="text-xs">{partyLabel} Phone</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
              <FormField control={form.control} name="listingProforma.general.petitionerEmail" render={({ field }) => (<FormItem><FormLabel className="text-xs">{partyLabel} Email</FormLabel><FormControl><Input type="email" {...field} /></FormControl></FormItem>)} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <FormField control={form.control} name="listingProforma.general.respondentPhone" render={({ field }) => (<FormItem><FormLabel className="text-xs">Respondent Phone</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
              <FormField control={form.control} name="listingProforma.general.respondentEmail" render={({ field }) => (<FormItem><FormLabel className="text-xs">Respondent Email</FormLabel><FormControl><Input type="email" {...field} /></FormControl></FormItem>)} />
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wide">Category</h4>
            <div className="grid grid-cols-1 gap-2">
              <FormField control={form.control} name="listingProforma.general.mainCategory" render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">Main Category</FormLabel>
                  <FormControl>
                    <SearchableCombobox
                      value={field.value}
                      onChange={field.onChange}
                      options={Object.keys(categories)}
                      placeholder="Select main category..."
                      searchPlaceholder="Search categories..."
                      wrapValue
                    />
                  </FormControl>
                </FormItem>
              )} />
              <FormField control={form.control} name="listingProforma.general.subCategory" render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">Sub-Category</FormLabel>
                  <FormControl>
                    <SearchableCombobox
                      value={field.value}
                      onChange={field.onChange}
                      options={subCategoryOptions}
                      placeholder={mainCategory ? "Select sub-category..." : "Pick Main Category first"}
                      searchPlaceholder="Search sub-categories..."
                      disabled={!mainCategory}
                      wrapValue
                    />
                  </FormControl>
                </FormItem>
              )} />
              <FormField control={form.control} name="listingProforma.general.specialCategory" render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">Priority / Urgent Category</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      {["N.A.", "Death Penalty", "Habeas Corpus", "Demolition of Property", "Eviction", "Bail or Anticipatory Bail"].map(opt => <SelectItem key={opt} value={opt}>{opt}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormItem>
              )} />
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wide">Judges</h4>
            <div className="grid grid-cols-1 gap-2">
              <FormField control={form.control} name="listingProforma.general.notToListBefore" render={({ field }) => (<FormItem><FormLabel className="text-xs">Not to be listed before</FormLabel><FormControl><AutoGrowInput {...field} /></FormControl></FormItem>)} />
              <FormField control={form.control} name="listingProforma.general.judgesPassedImpugned" render={({ field }) => (<FormItem><FormLabel className="text-xs">Judges who passed the Impugned Order</FormLabel><FormControl><AutoGrowInput {...field} /></FormControl></FormItem>)} />
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wide">{partyLabel} Profile</h4>
            <div className="flex flex-wrap gap-2">
              {petitionerCategoryItems.map(item => (
                <FormField key={item.id} control={form.control} name={`listingProforma.specialCategories.petitionerCategories.${item.id}`} render={({ field }) => (
                  <button
                    type="button"
                    onClick={() => field.onChange(!field.value)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer select-none",
                      field.value
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"
                    )}
                  >
                    {item.label}
                  </button>
                )} />
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (sec === "legalProvisions") {
      return (
        <div className="space-y-2 p-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              {fields.length} provision{fields.length === 1 ? "" : "s"}
            </span>
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs cursor-pointer" onClick={() => append({ type: "Central Act", act: "", section: "" })}>
              <PlusCircle className="mr-1.5 h-3.5 w-3.5" /> Add Provision
            </Button>
          </div>
          {fields.length === 0 ? (
            <div className="rounded-md border border-dashed py-6 text-center text-xs text-muted-foreground">
              No legal provisions added.
            </div>
          ) : (
            <div className="space-y-2">
              {fields.map((item, index) => (
                <div
                  key={item.id}
                  className="rounded-md border border-border/75 bg-card p-2 space-y-1.5 shadow-2xs"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <FormField control={form.control} name={`listingProforma.legalProvisions.${index}.type`} render={({ field }) => (
                      <FormItem className="space-y-0 min-w-0 flex-1">
                        <FormControl>
                          <SegmentedControl
                            size="xs"
                            wrap
                            ariaLabel="Legal provision type"
                            value={field.value || "Central Act"}
                            onChange={field.onChange}
                            options={[
                              { value: "Central Act", label: "Central Act" },
                              { value: "Central Rule", label: "Central Rules" },
                              { value: "State Act", label: "State Act" },
                              { value: "State Rule", label: "State Rules" },
                            ]}
                          />
                        </FormControl>
                      </FormItem>
                    )} />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-muted-foreground hover:text-destructive cursor-pointer shrink-0"
                      onClick={() => remove(index)}
                      title="Remove provision"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <div className="space-y-1">
                    <FormField
                      control={form.control}
                      name={`listingProforma.legalProvisions.${index}.act`}
                      render={({ field }) => (
                        <FormItem className="space-y-0.5">
                          <FormLabel className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            Act / Rules
                          </FormLabel>
                          <FormControl>
                            <AutoGrowInput placeholder="Name of Act / Rules" {...field} />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name={`listingProforma.legalProvisions.${index}.section`}
                      render={({ field }) => (
                        <FormItem className="space-y-0.5">
                          <FormLabel className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            Section / Rule No.
                          </FormLabel>
                          <FormControl>
                            <AutoGrowInput placeholder="Section / Rule No." {...field} />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (sec === "linkedMatters") {
      return (
        <div className="space-y-3 p-2">
          <FormField control={form.control} name="listingProforma.general.similarDisposed" render={({ field }) => (<FormItem><FormLabel className="text-xs">Similar disposed matter (citation)</FormLabel><FormControl><AutoGrowInput {...field} /></FormControl></FormItem>)} />
          <FormField control={form.control} name="listingProforma.general.similarPending" render={({ field }) => (<FormItem><FormLabel className="text-xs">Similar pending matter (case details)</FormLabel><FormControl><AutoGrowInput {...field} /></FormControl></FormItem>)} />
          <FormField control={form.control} name="listingProforma.general.litigationOnSamePoint" render={({ field }) => (<FormItem><FormLabel className="text-xs">Decided cases on same point (citation)</FormLabel><FormControl><AutoGrowInput {...field} /></FormControl></FormItem>)} />
        </div>
      );
    }

    return (
      <div className="space-y-5 p-2 min-w-0">
        <div className="space-y-2.5 min-w-0">
          <h4 className="text-xs font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wide">Criminal Matters</h4>
          <FormField control={form.control} name="listingProforma.specialCategories.surrenderStatus" render={({ field }) => (
            <FormItem className="space-y-1 min-w-0">
              <FormLabel className="text-xs block">Surrender Status</FormLabel>
              <FormControl>
                <SegmentedControl
                  wrap
                  ariaLabel="Surrender Status"
                  value={field.value || "N.A."}
                  onChange={field.onChange}
                  options={[
                    { value: "N.A.", label: "N.A." },
                    { value: "Has Surrendered", label: "Surrendered" },
                    { value: "Has Not Surrendered", label: "Not Surrendered" },
                  ]}
                />
              </FormControl>
            </FormItem>
          )} />
          <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2">
            <FormField control={form.control} name="listingProforma.specialCategories.firNoAndDate" render={({ field }) => (<FormItem><FormLabel className="text-xs">FIR No. and Date</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
            <FormField control={form.control} name="listingProforma.specialCategories.policeStation" render={({ field }) => (<FormItem><FormLabel className="text-xs">Police Station</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2">
            <FormField control={form.control} name="listingProforma.specialCategories.sentenceAwarded" render={({ field }) => (<FormItem><FormLabel className="text-xs">Sentence Awarded</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
            <FormField control={form.control} name="listingProforma.specialCategories.sentenceUndergone" render={({ field }) => (<FormItem><FormLabel className="text-xs">Sentence Undergone</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
          </div>
          <FormField control={form.control} name="listingProforma.specialCategories.earlierCaseSameParties" render={({ field }) => (
            <FormItem className="flex flex-wrap items-center gap-2 space-y-0">
              <FormLabel className="text-xs">Earlier case between same parties?</FormLabel>
              <FormControl>
                <SegmentedControl
                  size="xs"
                  value={field.value || "No"}
                  onChange={field.onChange}
                  options={[
                    { value: "No", label: "No" },
                    { value: "Yes", label: "Yes" },
                  ]}
                />
              </FormControl>
            </FormItem>
          )} />
          <FormField control={form.control} name="listingProforma.specialCategories.firAndCaseParticulars" render={({ field }) => (<FormItem><FormLabel className="text-xs">FIR &amp; Case Particulars</FormLabel><FormControl><AutoGrowInput {...field} /></FormControl></FormItem>)} />
          <FormField control={form.control} name="listingProforma.specialCategories.bailApplicationHistory" render={({ field }) => (<FormItem><FormLabel className="text-xs">Bail application history &amp; decision</FormLabel><FormControl><AutoGrowInput {...field} /></FormControl></FormItem>)} />
        </div>

        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wide">Tax &amp; MACT</h4>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2">
            <FormField control={form.control} name="listingProforma.specialCategories.taxEffect" render={({ field }) => (<FormItem><FormLabel className="text-xs">Tax Effect</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
            <FormField control={form.control} name="listingProforma.specialCategories.vehicleNo" render={({ field }) => (<FormItem><FormLabel className="text-xs">Vehicle No.</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-muted-foreground dark:text-slate-300 uppercase tracking-wide">Land Acquisition</h4>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(100px,1fr))] gap-2">
            <FormField control={form.control} name="listingProforma.specialCategories.landAcqS4" render={({ field }) => (<FormItem><FormLabel className="text-xs">Section 4</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
            <FormField control={form.control} name="listingProforma.specialCategories.landAcqS6" render={({ field }) => (<FormItem><FormLabel className="text-xs">Section 6</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
            <FormField control={form.control} name="listingProforma.specialCategories.landAcqS17" render={({ field }) => (<FormItem><FormLabel className="text-xs">Section 17</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>)} />
          </div>
        </div>
      </div>
    );
  };

  return (
    <PetitionPaneWorkspace<LpSection>
      workspaceId="listing-proforma"
      sections={sections}
      defaultOpen={["basicInfo", "legalProvisions", "linkedMatters"]}
      showToolbar={false}
      revealTab="proforma"
      revealField="subSection"
      ariaLabel="Listing Proforma sections"
      topBarRight={
        <div className="flex items-center gap-1.5 shrink-0">
          <MayurButton section="proforma" />
          <Button
            type="button"
            data-ro-nav
            data-testid="lp-docx-btn"
            variant="ghost"
            size="icon"
            className="h-6 w-6 text-muted-foreground hover:text-primary cursor-pointer"
            title="Download Listing Proforma (.docx)"
            aria-label="Download Listing Proforma (.docx)"
            onClick={() =>
              window.dispatchEvent(new CustomEvent("drafto-export-docx", { detail: { action: "lp" } }))
            }
          >
            <FileDown className="h-3.5 w-3.5" />
          </Button>
          <SectionTunePopover
            preset="proforma"
            court={isScWpFamily(courtType) ? "sc-wp" : "slp"}
            title="Listing Proforma formatting"
          />
        </div>
      }
      renderSection={renderSection}
    />
  );
}
