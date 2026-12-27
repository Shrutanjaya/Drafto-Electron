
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
import { PlusCircle, Trash2, Heading, Plus } from "lucide-react"
import { BadhiyaBox } from "./badhiya-box"
import { IaAnnexureDialog } from "./ia-annexure-dialog"
import {
  headingLabelFor,
  getGroundsHeadingStyle,
  type GroundsRow,
} from "@/lib/grounds-headings"
import {
  DndContext,
  DragOverlay,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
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
import React, { useEffect, useMemo, useState } from "react"
import {
  RowGripMenu,
  ReorderModeToggle,
  DragPreviewChip,
  stripHtmlSnippet,
} from "./row-reorder-controls"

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
    // Row label style:
    // - "alpha" (default): A, B, C…
    // - "numeric": running paragraph numbers starting at `numericStart` (1., 2., 3.…)
    // - "lower-alpha": a., b., c.…
    // - "lower-alpha-parens": (a), (b), (c)…
    // - "lower-roman": i., ii., iii.…
    // - "upper-roman": I., II., III.…
    // - "decimal-sub": 5.1, 5.2, 5.3… (uses `decimalParent`, default 5)
    labelMode?: "alpha" | "numeric" | "lower-alpha" | "lower-alpha-parens" | "lower-roman" | "upper-roman" | "decimal-sub";
    numericStart?: number;
    decimalParent?: number;
    // Grounds tables let the user place headings between the rows. A heading is
    // a row of this same list (see lib/grounds-headings.ts); it takes no letter,
    // so the lettering runs on across it.
    allowHeadings?: boolean;
    // Optional per-row annexure support (e.g. CAT OA applications: Annexure-A, Annexure-B…).
    annexureLabelFormatter?: (ordinal: number) => string;
}

const SortableRow = ({
  id,
  index,
  total,
  onMoveTo,
  compact = false,
  disabled = false,
  children,
}: {
  id: string;
  index: number;
  total: number;
  onMoveTo: (targetIndex: number) => void;
  compact?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <TableRow
      ref={setNodeRef}
      style={style}
      className={cn(
        "border-none",
        compact && "border-b border-border/40 hover:bg-muted/40",
        isDragging && "opacity-35"
      )}
    >
      <TableCell className={cn("p-0", compact ? "align-middle py-0.5" : "align-top pt-1")}>
        <RowGripMenu
          index={index}
          total={total}
          onMoveTo={onMoveTo}
          dragAttributes={attributes}
          dragListeners={listeners}
          isDragging={isDragging}
          disabled={disabled}
        />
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

function AamTableInner({ name, defaultRows = 10, disabled = false, labelMode = "alpha", numericStart = 1, decimalParent = 5, allowHeadings = false, annexureLabelFormatter }: AamTableProps) {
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

  const toRoman = (num: number): string => {
    const map: [number, string][] = [
      [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
      [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
      [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
    ];
    let n = Math.max(1, num);
    let out = "";
    for (const [val, sym] of map) {
      while (n >= val) { out += sym; n -= val; }
    }
    return out;
  };

  const rowLabel = (index: number): string => {
    let ordinal = 0;
    for (let i = 0; i < index; i++) if (!labelRows[i]?.isHeading) ordinal++;
    switch (labelMode) {
      case "numeric":
        return `${numericStart + ordinal}.`;
      case "lower-alpha":
        return `${alphaLabel(ordinal).toLowerCase()}.`;
      case "lower-alpha-parens":
        return `(${alphaLabel(ordinal).toLowerCase()})`;
      case "lower-roman":
        return `${toRoman(ordinal + 1).toLowerCase()}.`;
      case "upper-roman":
        return `${toRoman(ordinal + 1)}.`;
      case "decimal-sub":
        return `${decimalParent}.${ordinal + 1}`;
      default:
        return alphaLabel(ordinal);
    }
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

  const [reorderMode, setReorderMode] = useState(false);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  // Automatically exit compact reorder mode if rows are deleted down to <= 1
  useEffect(() => {
    if (reorderMode && fields.length <= 1) {
      setReorderMode(false);
    }
  }, [reorderMode, fields.length]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const moveRowToIndex = (oldIndex: number, newIndex: number) => {
    if (oldIndex === newIndex || oldIndex < 0 || newIndex < 0 || newIndex >= fields.length) return;
    const before = (form.getValues(name) as any[] | undefined)?.map((r) => ({ ...r })) ?? [];
    move(oldIndex, newIndex);
    if (before.length > 0) {
      form.setValue(name as any, arrayMove(before, oldIndex, newIndex) as any, { shouldDirty: true });
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);

    if (over && active.id !== over.id) {
      const oldIndex = rowKeys.indexOf(String(active.id));
      const newIndex = rowKeys.indexOf(String(over.id));
      if (oldIndex >= 0 && newIndex >= 0) {
        moveRowToIndex(oldIndex, newIndex);
      }
    }
  };

  const activeDragPreview = useMemo(() => {
    if (!activeDragId) return null;
    const idx = rowKeys.indexOf(activeDragId);
    if (idx < 0) return null;
    const liveRow = ((form.getValues(name) as any[] | undefined)?.[idx] || fields[idx]) as any;
    const isH = allowHeadings && !!labelRows[idx]?.isHeading;
    return {
      badge: isH ? (headingLabelFor(labelRows, idx, headingStyle) || "Heading") : rowLabel(idx),
      snippet: isH ? String(liveRow?.heading || "(Untitled heading)") : stripHtmlSnippet(liveRow?.particulars),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDragId, rowKeys, fields, allowHeadings, name]);

  return (
    <fieldset disabled={disabled} className="space-y-1 group">
      {!disabled && (fields.length > 1 || reorderMode) && (
        <div className="flex items-center justify-end px-1">
          <ReorderModeToggle
            active={reorderMode}
            onToggle={() => setReorderMode((v) => !v)}
            total={fields.length}
          />
        </div>
      )}
      <div className="rounded-md group-disabled:opacity-50 group-disabled:blur-sm">
        <ClientSideDnd>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragCancel={() => setActiveDragId(null)}
          >
            <Table wrapperClassName="overflow-visible" className="table-fixed w-full">
              <TableHeader>
                <TableRow className="border-none">
                  <TableHead className="w-[28px] p-0 text-xs"></TableHead>
                  <TableHead className="w-[34px] text-center p-0 text-xs"></TableHead>
                  <TableHead className="text-center p-0 text-xs">Particulars</TableHead>
                  {annexureLabelFormatter && <TableHead className="w-[72px] text-center p-0 text-xs">Annex</TableHead>}
                  <TableHead className="w-[28px] text-center p-0 text-xs"></TableHead>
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

                      if (reorderMode) {
                        const liveRow = ((form.getValues(name) as any[] | undefined)?.[index] || item) as any;
                        const snippet = isHeading
                          ? (String(liveRow?.heading || "").trim() || "(Untitled heading)")
                          : (stripHtmlSnippet(liveRow?.particulars, 120) || "(Empty row)");
                        return (
                          <SortableRow
                            key={rowKey}
                            id={rowKey}
                            index={index}
                            total={fields.length}
                            onMoveTo={(to) => moveRowToIndex(index, to)}
                            compact
                            disabled={disabled}
                          >
                            <TableCell className="py-1 font-medium text-xs p-0 text-center text-muted-foreground whitespace-nowrap truncate">
                              {isHeading ? headingLabelFor(labelRows, index, headingStyle) : rowLabel(index)}
                            </TableCell>
                            <TableCell className="py-1 px-1.5 min-w-0 overflow-hidden">
                              <span className={cn("block text-xs truncate", isHeading ? "font-semibold text-primary" : "text-foreground/90")}>
                                {snippet}
                              </span>
                            </TableCell>
                            {annexureLabelFormatter && <TableCell className="py-1 p-0" />}
                            <TableCell className="py-1 p-0 text-center">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="text-destructive hover:text-destructive h-6 w-6"
                                onClick={() => removeAt(index)}
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            </TableCell>
                          </SortableRow>
                        );
                      }

                      return (
                      <React.Fragment key={rowKey}>
                      {allowHeadings && <InsertHeadingStrip at={index} />}
                      <SortableRow
                        id={rowKey}
                        index={index}
                        total={fields.length}
                        onMoveTo={(to) => moveRowToIndex(index, to)}
                        disabled={disabled}
                      >
                        <TableCell className={cn("font-medium text-xs p-0 text-center", isHeading ? "align-middle text-muted-foreground" : "align-top pt-2")}>
                          {isHeading ? headingLabelFor(labelRows, index, headingStyle) : rowLabel(index)}
                        </TableCell>
                        <TableCell className="p-0 min-w-0 overflow-hidden">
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
                                      lazy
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
                    {allowHeadings && fields.length > 0 && !reorderMode && <InsertHeadingStrip at={fields.length} />}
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
            <DragOverlay dropAnimation={null}>
              {activeDragPreview ? (
                <DragPreviewChip badge={activeDragPreview.badge} snippet={activeDragPreview.snippet} />
              ) : null}
            </DragOverlay>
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
        )}
      </div>
    </fieldset>
  )
}
