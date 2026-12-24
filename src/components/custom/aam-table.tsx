
"use client"

import { useFieldArray, useFormContext, useWatch } from "react-hook-form"
import type { DraftoProject } from "@/lib/schema"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  FormControl,
  FormField,
  FormItem,
} from "@/components/ui/form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PlusCircle, Trash2, GripVertical, Heading, Plus } from "lucide-react"
import { BadhiyaBox } from "./badhiya-box"
import { IaAnnexureDialog } from "./ia-annexure-dialog"
import {
  DEFAULT_GROUNDS_HEADING_STYLE,
  HEADING_STYLE_OPTIONS,
  headingLabelFor,
  getGroundsHeadingStyle,
  type GroundsHeadingStyle,
  type GroundsRow,
} from "@/lib/grounds-headings"
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cn } from "@/lib/utils";
import React, { useEffect, useState } from "react"

type AamTableName = "grounds" | "questionsOfLaw" | "interimReliefGrounds" | "interimReliefPrayers" | "standardIas.additionalDocumentsGrounds" | "customIas.0.grounds" | "customIas.0.prayers" | "customIas.1.grounds" | "customIas.1.prayers" | "customIas.2.grounds" | "customIas.2.prayers" | "customIas.3.grounds" | "customIas.3.prayers" | "customIas.4.grounds" | "customIas.4.prayers"
  // Writ Petition (Delhi HC) paths
  | "wp.reliefs"
  | "wp.cms.stay.body" | "wp.cms.lengthySynopsis.body" | "wp.cms.exemptionCopies.body"
  | "wp.cms.stay.prayers" | "wp.cms.lengthySynopsis.prayers" | "wp.cms.exemptionCopies.prayers"
  | `wp.customCms.${number}.grounds` | `wp.customCms.${number}.prayers`
  // CAT Original Application paths
  | "oa.reliefs" | "oa.interimReliefs"
  | `oa.mas.${number}.body`

interface AamTableProps {
    name: AamTableName;
    defaultRows?: number;
    disabled?: boolean;
    // Row label style. "alpha" (default) shows A, B, C… "numeric" shows running
    // paragraph numbers starting at `numericStart` — used by the Additional
    // Documents IA, whose grounds become numbered paras (3, 4, 5…) in the docx.
    labelMode?: "alpha" | "numeric";
    numericStart?: number;
    // Grounds tables let the user place headings between the rows. A heading is
    // a row of this same list (see lib/grounds-headings.ts); it takes no letter,
    // so the lettering runs on across it.
    allowHeadings?: boolean;
    // Optional per-row annexure support (e.g. CAT OA applications: Annexure-A, Annexure-B…).
    annexureLabelFormatter?: (ordinal: number) => string;
}

const SortableRow = ({ id, children }: { id: string, children: React.ReactNode }) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({id});

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <TableRow ref={setNodeRef} style={style} {...attributes} className="border-none">
      <TableCell className="p-0 align-top pt-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 cursor-grab"
          {...listeners}
        >
          <GripVertical className="h-4 w-4" />
        </Button>
      </TableCell>
      {children}
    </TableRow>
  );
};

const ClientSideDnd = ({ children }: { children: React.ReactNode }) => {
  const [isClient, setIsClient] = useState(false);
  useEffect(() => {
    setIsClient(true);
  }, []);

  return isClient ? <>{children}</> : null;
};


// Style and formatting for the headings in this section — one choice for all of
// them (a sequence in mixed styles would be wrong, and it keeps the editor
// uncluttered). Tucked into a popover so it costs one small button on screen.
function HeadingStyleControl() {
  const form = useFormContext<DraftoProject>();
  const watched = useWatch({ control: form.control, name: "groundsHeadingStyle" as any });
  const style = getGroundsHeadingStyle(watched ? { groundsHeadingStyle: watched } : form.getValues());

  const set = (patch: Partial<GroundsHeadingStyle>) =>
    form.setValue("groundsHeadingStyle" as any, { ...style, ...patch } as any, { shouldDirty: true });

  const FormatToggle = ({
    on, onClick, label, title, className,
  }: { on: boolean; onClick: () => void; label: string; title: string; className?: string }) => (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={on}
      className={cn(
        "h-6 min-w-[26px] rounded border px-1.5 text-[11px] leading-none transition-colors",
        on ? "border-primary bg-primary text-primary-foreground dark:text-white" : "border-input bg-background hover:bg-accent",
        className,
      )}
    >
      {label}
    </button>
  );

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-[11px] text-muted-foreground">
          Heading style
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[230px] space-y-2 p-3">
        <div className="space-y-1">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Numbering</p>
          <Select value={style.numbering} onValueChange={(v) => set({ numbering: v as GroundsHeadingStyle["numbering"] })}>
            <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {HEADING_STYLE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value} className="text-xs">{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Formatting</p>
          <div className="flex flex-wrap gap-1">
            <FormatToggle on={style.bold} onClick={() => set({ bold: !style.bold })} label="B" title="Bold" className="font-bold" />
            <FormatToggle on={style.italics} onClick={() => set({ italics: !style.italics })} label="I" title="Italics" className="italic font-serif" />
            <FormatToggle on={style.underline} onClick={() => set({ underline: !style.underline })} label="U" title="Underline" className="underline" />
            <FormatToggle on={style.smallCaps} onClick={() => set({ smallCaps: !style.smallCaps })} label="Aa" title="Small capitals" />
            <FormatToggle on={style.allCaps} onClick={() => set({ allCaps: !style.allCaps })} label="AA" title="All capitals" />
          </div>
        </div>
        <p className="text-[10px] leading-snug text-muted-foreground">
          Applies to every heading in this section. The grounds keep their own lettering, running on across headings.
        </p>
      </PopoverContent>
    </Popover>
  );
}

/**
 * A table of rows bound to `name`.
 *
 * The wrapper exists to force a remount whenever `name` changes. These tables
 * are often bound to an indexed path — `oa.mas.2.body` — and the array ABOVE
 * them can be reordered or have an entry removed. The field-array inside keeps
 * its own copy of the rows keyed to the path it mounted with, so after such a
 * move it is pointing at one application's data while displaying another's, and
 * the user sees their content vanish. Remounting on a path change forces a fresh
 * read of whatever now lives there.
 */
export function AamTable(props: AamTableProps) {
  return <AamTableInner key={props.name} {...props} />;
}

function AamTableInner({ name, defaultRows = 10, disabled = false, labelMode = "alpha", numericStart = 1, allowHeadings = false, annexureLabelFormatter }: AamTableProps) {
  const form = useFormContext<DraftoProject>()
  const { fields, append, remove, move, insert, replace } = useFieldArray({
    control: form.control,
    name: name,
    keyName: "_rhfId",
  })

  // Stable React / dnd-kit keys based on each row's domain `id` (deduped with
  // `_rhfId` fallback) so undo/redo and replace() never unmount/remount
  // unchanged TipTap editors.
  const rowKeys = React.useMemo(() => {
    const seen = new Set<string>();
    return fields.map((f: any) => {
      const base = typeof f?.id === "string" && f.id ? f.id : f._rhfId;
      if (!seen.has(base)) {
        seen.add(base);
        return base;
      }
      return f._rhfId;
    });
  }, [fields]);

  // Watch rows only when annexures are enabled on this table so we can number
  // annexures sequentially across all rows of this application.
  const watchedRowsForAnnex = useWatch({
    control: form.control,
    name: name as any,
    disabled: !annexureLabelFormatter,
  }) as any[] | undefined;

  const annexureNumberingMap = React.useMemo(() => {
    const map = new Map<string, number>();
    if (!annexureLabelFormatter) return map;
    let counter = 1;
    (watchedRowsForAnnex || []).forEach((row: any) => {
      (row?.annexures || []).forEach((a: any) => {
        if (a?.id) map.set(a.id, counter++);
      });
    });
    return map;
  }, [annexureLabelFormatter, watchedRowsForAnnex]);

  const getRowAnnexLabel = (rowIndex: number): string => {
    if (!annexureLabelFormatter) return "+";
    const row = watchedRowsForAnnex?.[rowIndex];
    const list: any[] = row?.annexures || [];
    if (list.length === 0) return "+";
    const labels = list
      .map((a: any) => {
        const ord = annexureNumberingMap.get(a.id);
        return ord !== undefined ? annexureLabelFormatter(ord) : null;
      })
      .filter((s): s is string => !!s);
    if (labels.length === 0) return "+";
    if (labels.length === 1) return labels[0];
    // Compact form for multiple annexures on the same row: e.g. "Annexure-A, B"
    const shortLabels = labels.map((l, i) => (i === 0 ? l : l.replace(/^Annexure[-\s]+/i, "")));
    return shortLabels.join(", ");
  };

  // Reload the field array when notified of an external bulk update (e.g. Mayur or import)
  useEffect(() => {
    const handleTableReload = (e: any) => {
      if (!e?.detail?.path || e.detail.path === name) {
        const latest = form.getValues(name as any);
        if (latest && Array.isArray(latest)) {
          replace(latest);
        }
      }
    };
    window.addEventListener("drafto-table-reload", handleTableReload);
    return () => window.removeEventListener("drafto-table-reload", handleTableReload);
  }, [form, name, replace]);

  // Id of a just-inserted row whose editor should grab focus. Cleared implicitly
  // once matched (ids are unique, so it focuses exactly one row, once).
  const [focusId, setFocusId] = useState<string | null>(null);

  const snapshotRows = () =>
    ((form.getValues(name) as any[] | undefined) ?? []).map((r) => ({ ...r }));

  // Mirror handleDragEnd's snapshot + setValue pattern for remove/insert/append:
  // when AamTable is bound inside an untracked parent array (like oa.mas.<n>.body),
  // useFieldArray's own remove()/insert() can truncate or misalign the underlying
  // form values without shifting subsequent rows down, causing deleted rows to
  // reappear blank and tail rows to vanish after switching tabs.
  const removeAt = (index: number) => {
    const before = snapshotRows();
    remove(index);
    if (index >= 0 && index < before.length) {
      const next = [...before.slice(0, index), ...before.slice(index + 1)];
      form.setValue(name as any, next as any, { shouldDirty: true });
    }
  };

  const appendRow = () => {
    const row: any = annexureLabelFormatter
      ? { id: `item_${Date.now()}`, particulars: "", annexures: [] }
      : { id: `item_${Date.now()}`, particulars: "" };
    const before = snapshotRows();
    append(row);
    form.setValue(name as any, [...before, row] as any, { shouldDirty: true });
  };

  const insertAfter = (index: number) => {
    const id = `item_${Date.now()}`;
    const row: any = annexureLabelFormatter
      ? { id, particulars: "", annexures: [] }
      : { id, particulars: "" };
    const before = snapshotRows();
    insert(index + 1, row);
    const at = Math.min(index + 1, before.length);
    form.setValue(name as any, [...before.slice(0, at), row, ...before.slice(at)] as any, { shouldDirty: true });
    setFocusId(id);
  };

  // What the labels need to know about the rows — and NOTHING more. Watching the
  // whole array would re-render every rich-text editor in the table on each
  // keystroke, so this subscribes to the heading titles alone: whether a row is
  // a heading never changes after it is created, so that comes from the field
  // array's own (structural) snapshot.
  const headingRowIndexes = React.useMemo(
    () => fields.map((f: any, i: number) => (f?.isHeading ? i : -1)).filter((i) => i >= 0),
    [fields],
  );
  const headingTexts = (useWatch({
    control: form.control,
    name: headingRowIndexes.map((i) => `${name}.${i}.heading`) as any,
    disabled: !allowHeadings || headingRowIndexes.length === 0,
  }) as (string | undefined)[] | undefined) ?? [];

  // A labelling-only view of the rows. Ground text is stood in for, because no
  // label depends on it: the letters go by position and the heading numbers by
  // the headings before them.
  const labelRows: GroundsRow[] = React.useMemo(
    () =>
      fields.map((f: any, i: number) => {
        if (!f?.isHeading) return { particulars: "-" };
        const at = headingRowIndexes.indexOf(i);
        return { isHeading: true, heading: (at >= 0 ? headingTexts[at] : undefined) ?? f.heading ?? "" };
      }),
    [fields, headingRowIndexes, headingTexts],
  );

  const watchedGroundsHeadingStyle = useWatch({ control: form.control, name: "groundsHeadingStyle" as any });
  const headingStyle = getGroundsHeadingStyle(watchedGroundsHeadingStyle ? { groundsHeadingStyle: watchedGroundsHeadingStyle } : form.getValues());

  const insertHeadingAt = (index: number) => {
    const id = `item_${Date.now()}`;
    const row: any = { id, particulars: "", isHeading: true, heading: "" };
    const before = snapshotRows();
    insert(index, row);
    const at = Math.min(index, before.length);
    form.setValue(name as any, [...before.slice(0, at), row, ...before.slice(at)] as any, { shouldDirty: true });
    setFocusId(id);
  };

  // A heading takes no letter, so the grounds either side of it carry on: the
  // letter is the row's position among the NON-heading rows. Supports >26
  // grounds cleanly (A..Z, AA..AZ, BA..BZ) instead of printing `[` `\` `]`.
  const alphaLabel = (idx: number): string => {
    let n = idx;
    let out = "";
    while (n >= 0) {
      out = String.fromCharCode(65 + (n % 26)) + out;
      n = Math.floor(n / 26) - 1;
    }
    return out;
  };

  const rowLabel = (index: number): string => {
    let ordinal = 0;
    for (let i = 0; i < index; i++) if (!labelRows[i]?.isHeading) ordinal++;
    return labelMode === "numeric" ? `${numericStart + ordinal}.` : alphaLabel(ordinal);
  };

  const moveRowByDelta = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= fields.length) return;
    const before = snapshotRows();
    move(index, target);
    if (before.length > 0) {
      form.setValue(name as any, arrayMove(before, index, target) as any, { shouldDirty: true });
    }
  };

  const handleSplitRow = (index: number, editor: any) => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    const doc = editor.state.doc;
    const isAtEnd = to >= doc.content.size - 1;
    if (isAtEnd) {
      insertAfter(index);
      return;
    }
    const textAfter = doc.textBetween(from, doc.content.size, "\n").trim();
    editor.chain().deleteRange({ from, to: doc.content.size }).run();
    const id = `item_${Date.now()}`;
    const newRow: any = annexureLabelFormatter
      ? { id, particulars: textAfter ? `<p>${textAfter}</p>` : "", annexures: [] }
      : { id, particulars: textAfter ? `<p>${textAfter}</p>` : "" };
    const before = snapshotRows();
    insert(index + 1, newRow);
    const at = Math.min(index + 1, before.length);
    form.setValue(name as any, [...before.slice(0, at), newRow, ...before.slice(at)] as any, { shouldDirty: true });
    setFocusId(id);
  };

  // A thin strip between two rows: invisible until pointed at, so the table
  // stays as quiet as it is today.
  const InsertHeadingStrip = ({ at }: { at: number }) => (
    <TableRow className="border-none">
      <TableCell colSpan={4} className="p-0">
        <button
          type="button"
          onClick={() => insertHeadingAt(at)}
          className="group/ins relative flex h-3 w-full items-center opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100"
          title="Insert a heading here"
        >
          <span className="h-px w-full bg-border" />
          <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-background px-1.5 text-[9px] leading-[13px] text-muted-foreground">
            <Plus className="mr-0.5 inline h-2.5 w-2.5" />heading
          </span>
        </button>
      </TableCell>
    </TableRow>
  );

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const {active, over} = event;

    if (over && active.id !== over.id) {
      const oldIndex = rowKeys.indexOf(String(active.id));
      const newIndex = rowKeys.indexOf(String(over.id));
      if (oldIndex < 0 || newIndex < 0) return;

      // Snapshot BEFORE the move, then re-assert the intended order afterwards.
      //
      // The field array's own move() reorders its internal copy, but where this
      // table is bound inside an array the form does not track as a field array
      // — oa.mas.<n>.body, the CAT applications — the rows that changed index
      // could come back with no value at all. Every editor from the drop point
      // down then read "nothing", blanked itself, and wrote that blank back:
      // drag row D above row C and both lost their text.
      //
      // Writing the reordered array explicitly makes the stored data
      // authoritative. It is idempotent: where move() already did the right
      // thing, this writes exactly the same array.
      const before = (form.getValues(name) as any[] | undefined)?.map((r) => ({ ...r })) ?? [];
      move(oldIndex, newIndex);
      if (before.length > 0) {
        form.setValue(name as any, arrayMove(before, oldIndex, newIndex) as any, { shouldDirty: true });
      }
    }
  }

  return (
    <fieldset disabled={disabled} className="space-y-1 group">
      <div className="rounded-md group-disabled:opacity-50 group-disabled:blur-sm">
        <ClientSideDnd>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <Table wrapperClassName="overflow-visible">
              <TableHeader>
                <TableRow className="border-none">
                  <TableHead className="w-[30px] p-0 text-xs"></TableHead>
                  <TableHead className="w-[30px] text-center p-0 text-xs"></TableHead>
                  <TableHead className="text-center p-0 text-xs">Particulars</TableHead>
                  {annexureLabelFormatter && <TableHead className="w-[80px] text-center p-0 text-xs">Annex</TableHead>}
                  <TableHead className="w-[30px] text-center p-0 text-xs"></TableHead>
                </TableRow>
              </TableHeader>
              <SortableContext
                items={rowKeys}
                strategy={verticalListSortingStrategy}
              >
                <TableBody>
                    {fields.map((item, index) => {
                      const rowKey = rowKeys[index];
                      const isHeading = allowHeadings && !!labelRows[index]?.isHeading;
                      return (
                      <React.Fragment key={rowKey}>
                      {allowHeadings && <InsertHeadingStrip at={index} />}
                      <SortableRow id={rowKey}>
                        <TableCell className={cn("font-medium text-xs p-0 text-center", isHeading ? "align-middle text-muted-foreground" : "align-top pt-2")}>
                          {isHeading ? headingLabelFor(labelRows, index, headingStyle) : rowLabel(index)}
                        </TableCell>
                        <TableCell className="p-0">
                          {isHeading ? (
                            // The heading is shown the way it will print, so the
                            // formatting choice is visible where it is made.
                            <FormField
                              control={form.control}
                              name={`${name}.${index}.heading` as any}
                              render={({ field }) => (
                                <FormItem>
                                  <FormControl>
                                    <Input
                                      {...field}
                                      value={field.value ?? ""}
                                      disabled={disabled}
                                      autoFocus={item.id === focusId}
                                      placeholder="Heading"
                                      style={headingStyle.smallCaps ? { fontVariant: "small-caps" } : undefined}
                                      className={cn(
                                        "h-7 border-dashed bg-muted/40 text-xs tracking-wide text-justify",
                                        headingStyle.bold && "font-semibold",
                                        headingStyle.italics && "italic",
                                        headingStyle.underline && "underline",
                                        headingStyle.allCaps && "uppercase",
                                      )}
                                    />
                                  </FormControl>
                                </FormItem>
                              )}
                            />
                          ) : (
                            <FormField
                              control={form.control}
                              name={`${name}.${index}.particulars`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormControl>
                                    <BadhiyaBox
                                      value={field.value}
                                      onChange={field.onChange}
                                      disabled={disabled}
                                      path={field.name}
                                      autoFocus={item.id === focusId}
                                      onCtrlSpace={() => insertAfter(index)}
                                      onCtrlEnter={(ed) => handleSplitRow(index, ed)}
                                      onMoveRow={(dir) => moveRowByDelta(index, dir)}
                                    />
                                  </FormControl>
                                </FormItem>
                              )}
                            />
                          )}
                        </TableCell>
                        {annexureLabelFormatter && (
                          <TableCell className="align-top pt-1 p-0 text-center">
                            {!isHeading && (
                              <IaAnnexureDialog
                                groundIndex={index}
                                nestingKey={name}
                                annexureNumberingMap={annexureNumberingMap}
                                formatLabel={annexureLabelFormatter}
                              >
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className={cn(
                                    "h-7 justify-center border-0 text-xs px-1.5 whitespace-nowrap",
                                    (watchedRowsForAnnex?.[index]?.annexures?.length ?? 0) > 0 &&
                                      "bg-accent/20 text-accent-foreground dark:text-green-200 hover:bg-accent/30"
                                  )}
                                  title="Attach annexures to this paragraph"
                                >
                                  {getRowAnnexLabel(index)}
                                </Button>
                              </IaAnnexureDialog>
                            )}
                          </TableCell>
                        )}
                        <TableCell className="p-0">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="text-destructive hover:text-destructive h-7 w-7"
                            onClick={() => removeAt(index)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      </SortableRow>
                      </React.Fragment>
                      );
                    })}
                    {allowHeadings && fields.length > 0 && <InsertHeadingStrip at={fields.length} />}
                </TableBody>
              </SortableContext>
              {fields.length === 0 && (
                <TableBody>
                  <TableRow>
                    <TableCell colSpan={annexureLabelFormatter ? 5 : 4} className="h-24 text-center text-muted-foreground p-0">
                      No items.
                    </TableCell>
                  </TableRow>
                </TableBody>
              )}
            </Table>
          </DndContext>
        </ClientSideDnd>
      </div>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-7 w-7"
          onClick={appendRow}
          title="Add a row"
        >
          <PlusCircle className="h-4 w-4" />
        </Button>
        {allowHeadings && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-[11px]"
              onClick={() => insertHeadingAt(fields.length)}
              title="Add a heading at the end (or use the line between any two rows)"
            >
              <Heading className="h-3.5 w-3.5" />
              Heading
            </Button>
            <HeadingStyleControl />
          </>
        )}
      </div>
    </fieldset>
  )
}
