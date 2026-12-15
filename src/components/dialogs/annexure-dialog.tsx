
"use client"

import React, { useRef, useState, useEffect } from "react";
import { useFieldArray, useFormContext, useWatch } from "react-hook-form";
import { annexureSchema, collyDocumentSchema, type DraftoProject } from "@/lib/schema";
import { pickFile } from "@/lib/utils/pick-file";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "../ui/form";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { PlusCircle, Trash2, Paperclip, Copy, Upload, GripHorizontal, GripVertical } from "lucide-react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { annexureNumbering } from "@/lib/annexure-numbering";
import { Checkbox } from "../ui/checkbox";
import { Card, CardContent } from "../ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { FIND_REVEAL_EVENT, getPendingReveal } from "@/lib/find-reveal";
import { isScWpFamily } from "@/lib/court-family";

interface AnnexureDialogProps {
  lodIndex: number;
  /** Which table these rows live in. Defaults to the List of Dates. */
  rowsName?: string;
  children: React.ReactElement;
  annexureNumberingMap: Map<string, number>;
}

// Single-line-looking textarea that grows vertically as the text wraps, so long
// annexure descriptions / custom text stay fully visible instead of scrolling
// inside a fixed-width input.
const AutoGrowField = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <Textarea
    {...props}
    ref={(el) => {
      if (typeof ref === "function") ref(el); else if (ref) (ref as any).current = el;
      if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; }
    }}
    rows={1}
    onInput={(e) => { const t = e.currentTarget; t.style.height = "auto"; t.style.height = `${t.scrollHeight}px`; }}
    className={cn("min-h-0 resize-none overflow-hidden py-1 leading-snug", className)}
  />
));
AutoGrowField.displayName = "AutoGrowField";

function useIsDark() {
  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return isDark;
}

// Colly constituents editor (Delhi HC writ petitions). Lets the user club several
// files under one P-number; each constituent is bookmarked separately in the PDF.
function CollyConstituents({ lodIndex, annexIndex, rowsName = "listOfDates" }: { lodIndex: number; annexIndex: number; rowsName?: string }) {
  const form = useFormContext<DraftoProject>();
  const base = `${rowsName}.${lodIndex}.annexures.${annexIndex}.collyDocuments`;
  const { fields, append, remove } = useFieldArray({ control: form.control, name: base as any });
  const snapshotDocs = () =>
    ((form.getValues(base as any) as any[] | undefined) ?? []).map((r) => ({ ...r }));
  const removeDoc = (i: number) => {
    const before = snapshotDocs();
    remove(i);
    if (i >= 0 && i < before.length) {
      form.setValue(base as any, [...before.slice(0, i), ...before.slice(i + 1)] as any, { shouldDirty: true });
    }
  };
  const appendDoc = () => {
    const doc = collyDocumentSchema.parse({});
    const before = snapshotDocs();
    append(doc as any);
    form.setValue(base as any, [...before, doc] as any, { shouldDirty: true });
  };
  const pick = async (i: number) => {
    const file = await pickFile();
    if (file) {
      form.setValue(`${base}.${i}.file` as any, file, { shouldDirty: true });
      form.setValue(`${base}.${i}.filePath` as any, (file as any).path);
    }
  };
  return (
    <div className="mt-1 ml-6 space-y-1 border-l pl-2">
      <p className="text-[10px] text-muted-foreground">Colly constituents — each is bookmarked separately in the PDF:</p>
      {fields.map((f, i) => {
        const cd: any = form.watch(`${base}.${i}` as any);
        const has = cd?.file instanceof File || !!cd?.filePath;
        return (
          <div key={f.id} className="flex items-center gap-1">
            <button type="button" onClick={() => pick(i)} title="Upload file" className={cn("rounded p-1 hover:bg-muted", has && "text-accent")}>
              <Upload className="h-3.5 w-3.5" />
            </button>
            <FormField control={form.control} name={`${base}.${i}.title` as any} render={({ field }) => (
              <FormItem className="flex-grow"><FormControl><Input {...field} placeholder="Description" className="h-7 text-xs" /></FormControl></FormItem>
            )} />
            <FormField control={form.control} name={`${base}.${i}.date` as any} render={({ field }) => (
              <FormItem><FormControl><Input {...field} placeholder="Date" className="h-7 w-[110px] text-xs" /></FormControl></FormItem>
            )} />
            <Button type="button" variant="ghost" size="icon" className="h-6 w-6 text-destructive" onClick={() => removeDoc(i)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        );
      })}
      <Button type="button" size="sm" variant="outline" className="h-6 text-xs" onClick={appendDoc}>
        <PlusCircle className="mr-1 h-3 w-3" />Add document
      </Button>
    </div>
  );
}

// One annexure row, draggable by its own grip.
//
// The grip's props are handed down to the row so that the grip — and only the
// grip — starts a drag; every field in the row stays clickable and selectable.
function SortableAnnexureRow({
  id,
  children,
}: {
  id: string;
  children: (gripProps: Record<string, any>) => React.ReactElement;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(isDragging && "relative z-10 opacity-80")}
    >
      {children({ ...attributes, ...listeners })}
    </div>
  );
}

// Drag-and-drop needs the browser; render the plain list until it is there.
function ClientSideDnd({ children }: { children: React.ReactNode }) {
  const [isClient, setIsClient] = useState(false);
  useEffect(() => { setIsClient(true); }, []);
  return isClient ? <>{children}</> : null;
}

export function AnnexureDialog(props: AnnexureDialogProps) {
  return <AnnexureDialogInner key={`${props.rowsName ?? "listOfDates"}.${props.lodIndex}`} {...props} />;
}

function AnnexureDialogInner({ lodIndex, children, annexureNumberingMap, rowsName = "listOfDates" }: AnnexureDialogProps) {
  const form = useFormContext<DraftoProject>();
  const arrayPath = `${rowsName}.${lodIndex}.annexures` as `listOfDates.${number}.annexures`;
  const { fields, append, remove, move } = useFieldArray({
    control: form.control,
    name: arrayPath,
  });

  const snapshotAnnexures = () =>
    ((form.getValues(arrayPath as any) as any[] | undefined) ?? []).map((r) => ({ ...r }));

  const removeAnnex = (index: number) => {
    const before = snapshotAnnexures();
    remove(index);
    if (index >= 0 && index < before.length) {
      form.setValue(arrayPath as any, [...before.slice(0, index), ...before.slice(index + 1)] as any, { shouldDirty: true });
    }
  };

  const appendAnnex = (item: any) => {
    const before = snapshotAnnexures();
    append(item);
    form.setValue(arrayPath as any, [...before, item] as any, { shouldDirty: true });
  };
  const isDark = useIsDark();
  const courtType = useWatch({ control: form.control, name: "courtType" }) as string | undefined;
  const isWp = courtType === "WritPetitionDHC";
  const isOa = courtType === "OriginalApplicationCAT";
  const isScWp = isScWpFamily(courtType);
  // HC (writ), CAT (OA), and SC (writ) use the Impugned-Order checkbox.
  // Colly is Delhi HC only; AD is SLP only.
  const isIoDoctype = isWp || isOa;
  const annexPrefix = isOa ? "A" : "P";
  const showIoCheckbox = isIoDoctype || isScWp;
  const showAdCheckbox = !isIoDoctype && !isScWp;
  const showCollyCheckbox = isWp;

  // Controlled open state so Find & Replace can pop this dialog open to reveal a
  // matching annexure field. Each List-of-Dates row has its own AnnexureDialog;
  // on a Find reveal, the one whose row matches opens and the rest close. Checked
  // both on the FIND_REVEAL_EVENT and on mount (the dialog may mount *after* the
  // event fires, when the reveal first switches to the Petition tab/section).
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const applyPending = () => {
      const p = getPendingReveal();
      setOpen(p?.annexureLodIndex === lodIndex);
    };
    window.addEventListener(FIND_REVEAL_EVENT, applyPending);
    applyPending();
    return () => window.removeEventListener(FIND_REVEAL_EVENT, applyPending);
  }, [lodIndex]);

  // Drag-to-move: the popover opens anchored to its trigger, then the user can
  // drag it around by its header bar. The offset is a translate applied on top
  // of Radix's positioning; it resets each time the popover reopens.
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  useEffect(() => { if (open) setDragOffset({ x: 0, y: 0 }); }, [open]);
  const onDragStart = (e: React.MouseEvent) => {
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startY: e.clientY, baseX: dragOffset.x, baseY: dragOffset.y };
    const onMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      setDragOffset({ x: d.baseX + (ev.clientX - d.startX), y: d.baseY + (ev.clientY - d.startY) });
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // ── Reordering the annexures of this date ────────────────────────────────
  //
  // Order is the only thing on offer: a number is never entered. Dragging a row
  // changes where the annexure sits, and the number follows from that position
  // together with the tool's own grouping (an Impugned Order still sorts to the
  // front, an Additional Document still sorts to the end). Order across dates
  // comes from the List of Dates itself, which is why this list holds one date.
  //
  // While a row is in flight every number is recomputed from the order the drop
  // would produce, so each row shows the number it is about to carry rather
  // than the one it had. That is done on each drag movement rather than by
  // watching the form: one of these dialogs is mounted for every date, and a
  // standing subscription to the whole List of Dates would re-render all of
  // them on every keystroke.
  const [previewNumbering, setPreviewNumbering] = useState<Map<string, number> | null>(null);
  const liveNumbering = previewNumbering ?? annexureNumberingMap;

  const projectNumbering = (from: number, to: number) => {
    const rows = (form.getValues(rowsName as "listOfDates") as any[]) || [];
    const projected = rows.map((row: any, i: number) =>
      i === lodIndex ? { ...row, annexures: arrayMove(row?.annexures || [], from, to) } : row
    );
    setPreviewNumbering(annexureNumbering(projected, courtType));
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const rowIndexOf = (id?: string | number | null) => fields.findIndex(f => f.id === id);

  const handleDragOver = (event: DragOverEvent) => {
    const from = rowIndexOf(event.active.id);
    const to = rowIndexOf(event.over?.id);
    if (from < 0 || to < 0 || from === to) setPreviewNumbering(null);
    else projectNumbering(from, to);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setPreviewNumbering(null);
    const from = rowIndexOf(event.active.id);
    const to = rowIndexOf(event.over?.id);
    if (from < 0 || to < 0 || from === to) return;
    const before = snapshotAnnexures();
    move(from, to);
    if (before.length > 0) {
      form.setValue(arrayPath as any, arrayMove(before, from, to) as any, { shouldDirty: true });
    }
  };

  const fileInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const typedFileInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [cloneSelectValue, setCloneSelectValue] = useState("");

  const cloneOptions = (() => {
    const allLods = form.getValues(rowsName as "listOfDates") ?? [];
    return allLods
      .flatMap(lod => lod.annexures ?? [])
      .filter(a => annexureNumberingMap.has(a.id))
      .map(a => ({ id: a.id, pNumber: annexureNumberingMap.get(a.id)!, title: a.title }))
      .sort((a, b) => a.pNumber - b.pNumber);
  })();

  const handleClone = (sourceId: string) => {
    const allLods = form.getValues(rowsName as "listOfDates") ?? [];
    const source = allLods.flatMap(lod => lod.annexures ?? []).find(a => a.id === sourceId);
    if (!source) return;
    appendAnnex({
      id: `annex_${Math.random()}`,
      isAdditionalDocument: source.isAdditionalDocument,
      copyType: source.copyType,
      title: source.title,
      date: source.date,
      customText: source.customText,
    });
  };


  const handleIconClick = async (index: number, isTyped: boolean = false) => {
    if (window.electron?.openFileDialog) {
      const file = await pickFile();
      if (file) {
        if (isTyped) {
          form.setValue(`${rowsName}.${lodIndex}.annexures.${index}.typedOrTranslatedFile`, file, { shouldValidate: true, shouldDirty: true, shouldTouch: true });
          form.setValue(`${rowsName}.${lodIndex}.annexures.${index}.typedOrTranslatedFilePath`, (file as any).path);
        } else {
          form.setValue(`${rowsName}.${lodIndex}.annexures.${index}.file`, file, { shouldValidate: true, shouldDirty: true, shouldTouch: true });
          form.setValue(`${rowsName}.${lodIndex}.annexures.${index}.filePath`, (file as any).path);
        }
      }
    } else {
      // Fallback to browser file input
      if (isTyped) {
        typedFileInputRefs.current[index]?.click();
      } else {
        fileInputRefs.current[index]?.click();
      }
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-[min(92vw,760px)] p-0 shadow-none border-0 bg-transparent" side="bottom" align="end" sideOffset={6} collisionPadding={12}>
        <div
          className={cn(isDark ? 'force-light' : 'dark', 'rounded-xl border border-border/80 bg-background text-foreground shadow-2xl')}
          style={{ transform: `translate(${dragOffset.x}px, ${dragOffset.y}px)` }}
        >
        <TooltipProvider>
          {/* Drag handle — grab here to move the bubble around. */}
          <div
            onMouseDown={onDragStart}
            className="flex cursor-move select-none items-center gap-1.5 rounded-t-xl border-b bg-muted/50 px-2.5 py-1 text-[11px] font-medium text-muted-foreground"
          >
            <GripHorizontal className="h-3.5 w-3.5" />
            <span>Annexures — drag to move</span>
          </div>
          <div className="flex flex-col h-full p-2.5 pt-2">
              <div className="flex-grow overflow-y-auto pr-1 space-y-1 py-2 max-h-[60vh]">
              <ClientSideDnd>
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragOver={handleDragOver}
                onDragEnd={handleDragEnd}
                onDragCancel={() => setPreviewNumbering(null)}
              >
              <SortableContext items={fields.map(f => f.id)} strategy={verticalListSortingStrategy}>
              <div className="space-y-1">
              {fields.map((item, index) => {
                  const currentAnnexure = form.watch(`${rowsName}.${lodIndex}.annexures.${index}`);
                  const pNumber = currentAnnexure ? liveNumbering.get(currentAnnexure.id) : undefined;
                  const fileValue = form.watch(`${rowsName}.${lodIndex}.annexures.${index}.file`);
                  const typedFileValue = form.watch(`${rowsName}.${lodIndex}.annexures.${index}.typedOrTranslatedFile`);
                  const showTypedUpload = currentAnnexure.copyType === 'true and typed copy' || currentAnnexure.copyType === 'true and translated copy';
                  
                  const hasFile = fileValue instanceof File;
                  const hasTypedFile = typedFileValue instanceof File;

                  return (
                  <SortableAnnexureRow key={item.id} id={item.id}>
                  {(gripProps) => (
                  <Card className="relative">
                      <CardContent className="p-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                {...gripProps}
                                className="cursor-grab touch-none rounded p-0.5 text-muted-foreground hover:bg-muted active:cursor-grabbing"
                              >
                                <GripVertical className="h-4 w-4" />
                                <span className="sr-only">Drag to reorder this annexure</span>
                              </button>
                            </TooltipTrigger>
                            <TooltipContent><p>Drag to reorder. The {annexPrefix}-numbers follow the order.</p></TooltipContent>
                          </Tooltip>
                          <FormField
                              control={form.control}
                              name={`${rowsName}.${lodIndex}.annexures.${index}.file`}
                              render={({ field: { onChange, value, ...rest } }) => (
                              <FormItem>
                                  <FormControl>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <button type="button" onClick={() => handleIconClick(index)} className={cn("p-1 rounded-md hover:bg-muted", hasFile && "text-accent")}>
                                            <Paperclip className="h-4 w-4" />
                                        </button>
                                      </TooltipTrigger>
                                      {hasFile && (
                                        <TooltipContent>
                                          <p>{fileValue.name}</p>
                                        </TooltipContent>
                                      )}
                                    </Tooltip>
                                  </FormControl>
                                  <FormMessage />
                                  <Input 
                                      type="file" 
                                      accept=".pdf" 
                                      onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        if (file) {
                                          onChange(file);
                                          // Store path if available (Electron only)
                                          if ((file as any).path) {
                                            form.setValue(`${rowsName}.${lodIndex}.annexures.${index}.filePath`, (file as any).path);
                                          }
                                        }
                                      }}
                                      {...rest}
                                      ref={el => { fileInputRefs.current[index] = el; }}
                                      className="hidden"
                                  />
                              </FormItem>
                              )}
                          />
                          
                          {showAdCheckbox && (
                          <FormField
                              control={form.control}
                              name={`${rowsName}.${lodIndex}.annexures.${index}.isAdditionalDocument`}
                              render={({ field }) => (
                              <FormItem className="flex flex-row items-center space-y-0">
                                  <FormControl>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <button
                                                type="button"
                                                onClick={() => field.onChange(!field.value)}
                                                className={cn(
                                                    "px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors select-none cursor-pointer",
                                                    field.value
                                                        ? "border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                                        : "border-border bg-muted/40 text-muted-foreground hover:text-foreground hover:bg-muted"
                                                )}
                                            >
                                                AD
                                            </button>
                                        </TooltipTrigger>
                                        <TooltipContent>
                                            <p>Additional Document — enable if this annexure was not before the court below.</p>
                                        </TooltipContent>
                                    </Tooltip>
                                  </FormControl>
                              </FormItem>
                              )}
                          />
                          )}

                          {showIoCheckbox && (
                          <FormField
                              control={form.control}
                              name={`${rowsName}.${lodIndex}.annexures.${index}.isImpugnedOrder`}
                              render={({ field }) => (
                              <FormItem className="flex flex-row items-center space-y-0">
                                  <FormControl>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <button
                                                type="button"
                                                onClick={() => field.onChange(!field.value)}
                                                className={cn(
                                                    "px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors select-none cursor-pointer",
                                                    field.value
                                                        ? "border-primary/60 bg-primary/15 text-primary"
                                                        : "border-border bg-muted/40 text-muted-foreground hover:text-foreground hover:bg-muted"
                                                )}
                                            >
                                                IO
                                            </button>
                                        </TooltipTrigger>
                                        <TooltipContent><p>Impugned Order (sorts to {annexPrefix}-1).</p></TooltipContent>
                                    </Tooltip>
                                  </FormControl>
                              </FormItem>
                              )}
                          />
                          )}

                          {showCollyCheckbox && (
                          <FormField
                              control={form.control}
                              name={`${rowsName}.${lodIndex}.annexures.${index}.isColly`}
                              render={({ field }) => (
                              <FormItem className="flex flex-row items-center space-y-0">
                                  <FormControl>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <button
                                                type="button"
                                                onClick={() => field.onChange(!field.value)}
                                                className={cn(
                                                    "px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors select-none cursor-pointer",
                                                    field.value
                                                        ? "border-primary/60 bg-primary/15 text-primary"
                                                        : "border-border bg-muted/40 text-muted-foreground hover:text-foreground hover:bg-muted"
                                                )}
                                            >
                                                Colly
                                            </button>
                                        </TooltipTrigger>
                                        <TooltipContent><p>Colly (collectively): clubs several documents under one {annexPrefix}-number, each bookmarked separately.</p></TooltipContent>
                                    </Tooltip>
                                  </FormControl>
                              </FormItem>
                              )}
                          />
                          )}

                          <p className="font-medium text-xs whitespace-nowrap self-center">Annexure {annexPrefix}-{pNumber !== undefined && pNumber}</p>
                          <p className="font-medium text-xs whitespace-nowrap self-center">is a</p>

                          <FormField
                            control={form.control}
                            name={`${rowsName}.${lodIndex}.annexures.${index}.copyType`}
                            render={({ field }) => {
                              const val = (field.value || "true copy") as string;
                              const isTrue = val === "true copy" || val === "true and typed copy" || val === "true and translated copy";
                              const isTyped = val === "typed copy" || val === "true and typed copy";
                              const isTranslated = val === "translated copy" || val === "true and translated copy";
                              const commit = (t: boolean, ty: boolean, tr: boolean) => {
                                if (t && ty) field.onChange("true and typed copy");
                                else if (t && tr) field.onChange("true and translated copy");
                                else if (ty) field.onChange("typed copy");
                                else if (tr) field.onChange("translated copy");
                                else field.onChange("true copy");
                              };
                              const pillCls = (on: boolean) =>
                                cn(
                                  "px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors select-none cursor-pointer",
                                  on
                                    ? "border-primary/60 bg-primary text-primary-foreground"
                                    : "border-border bg-muted/40 text-muted-foreground hover:text-foreground hover:bg-muted"
                                );
                              return (
                                <FormItem className="flex flex-row items-center gap-1 space-y-0 flex-shrink-0">
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <div className="inline-flex items-center gap-1">
                                        <button type="button" onClick={() => commit(!isTrue, isTyped, isTranslated)} className={pillCls(isTrue)}>True</button>
                                        <button type="button" onClick={() => commit(isTrue, !isTyped, false)} className={pillCls(isTyped)}>Typed</button>
                                        <button type="button" onClick={() => commit(isTrue, false, !isTranslated)} className={pillCls(isTranslated)}>Translated</button>
                                      </div>
                                    </TooltipTrigger>
                                    <TooltipContent><p>Copy type: <strong>{val}</strong> (combine True + Typed or True + Translated)</p></TooltipContent>
                                  </Tooltip>
                                </FormItem>
                              );
                            }}
                          />
                          
                          {showTypedUpload && (
                            <FormField
                                control={form.control}
                                name={`${rowsName}.${lodIndex}.annexures.${index}.typedOrTranslatedFile`}
                                render={({ field: { onChange, value, ...rest } }) => (
                                <FormItem>
                                    <FormControl>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <button type="button" onClick={() => handleIconClick(index, true)} className={cn("p-1 rounded-md hover:bg-muted", hasTypedFile && "text-accent")}>
                                              <Paperclip className="h-4 w-4" />
                                          </button>
                                        </TooltipTrigger>
                                        {hasTypedFile && (
                                          <TooltipContent>
                                            <p>{typedFileValue.name}</p>
                                          </TooltipContent>
                                        )}
                                      </Tooltip>
                                    </FormControl>
                                    <FormMessage />
                                    <Input 
                                        type="file" 
                                        accept=".pdf" 
                                        onChange={(e) => {
                                          const file = e.target.files?.[0];
                                          if (file) {
                                            onChange(file);
                                            // Store path if available (Electron only)
                                            if ((file as any).path) {
                                              form.setValue(`${rowsName}.${lodIndex}.annexures.${index}.typedOrTranslatedFilePath`, (file as any).path);
                                            }
                                          }
                                        }}
                                        {...rest}
                                        ref={el => { typedFileInputRefs.current[index] = el; }}
                                        className="hidden"
                                    />
                                </FormItem>
                                )}
                            />
                          )}

                          <p className="font-medium text-xs whitespace-nowrap self-center">of</p>
                          
                          <FormField
                            control={form.control}
                            name={`${rowsName}.${lodIndex}.annexures.${index}.title`}
                            render={({ field }) => (
                              <FormItem className="flex-grow min-w-[150px]">
                                <FormControl>
                                  <AutoGrowField {...field} placeholder="Description" className="text-xs"/>
                                </FormControl>
                              </FormItem>
                            )}
                          />
                          
                          <p className="font-medium text-xs whitespace-nowrap self-center">dated</p>
                          
                          <FormField
                            control={form.control}
                            name={`${rowsName}.${lodIndex}.annexures.${index}.date`}
                            render={({ field }) => (
                              <FormItem>
                                <FormControl>
                                  <Input {...field} placeholder="Date" className="w-[120px] h-7 text-xs"/>
                                </FormControl>
                              </FormItem>
                            )}
                          />
                          
                          <FormField
                            control={form.control}
                            name={`${rowsName}.${lodIndex}.annexures.${index}.customText`}
                            render={({ field }) => (
                              <FormItem className="flex-grow min-w-[100px]">
                                <FormControl>
                                  <AutoGrowField {...field} placeholder="Custom text" className="text-xs"/>
                                </FormControl>
                              </FormItem>
                            )}
                          />
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="text-destructive hover:text-destructive h-6 w-6"
                              >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span className="sr-only">Remove Annexure</span>
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Are you sure?</AlertDialogTitle>
                                <AlertDialogDescription>
                                  This action cannot be undone. This will permanently delete this annexure.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction onClick={() => removeAnnex(index)}>Delete</AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                        {isIoDoctype && currentAnnexure.isColly && (
                          <CollyConstituents lodIndex={lodIndex} annexIndex={index} rowsName={rowsName} />
                        )}
                      </CardContent>
                  </Card>
                  )}
                  </SortableAnnexureRow>
                  )
              })}
              </div>
              </SortableContext>
              </DndContext>
              </ClientSideDnd>
              </div>
              <div className="flex-shrink-0 pt-1 border-t flex items-center gap-2">
              <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => appendAnnex(annexureSchema.parse({}))}
              >
                  <PlusCircle className="mr-1 h-3.5 w-3.5" /> Add Annexure
              </Button>
              <Select
                value={cloneSelectValue}
                onValueChange={(id) => { handleClone(id); setCloneSelectValue(""); }}
                disabled={cloneOptions.length === 0}
              >
                <SelectTrigger className="h-8 text-xs w-auto gap-1.5 px-3">
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                  <SelectValue placeholder="Clone Annexure..." />
                </SelectTrigger>
                <SelectContent>
                  {cloneOptions.map(opt => (
                    <SelectItem key={opt.id} value={opt.id} className="text-xs">
                      {annexPrefix}-{opt.pNumber}{opt.title ? ` — ${opt.title}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              </div>
          </div>
        </TooltipProvider>
        </div>
      </PopoverContent>
    </Popover>
  )
}
    
    