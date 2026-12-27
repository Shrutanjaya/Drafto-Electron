
"use client"

import { useFieldArray, useFormContext, useWatch } from "react-hook-form"
import type { DraftoProject, IaAnnexure } from "@/lib/schema"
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
import { PlusCircle, Trash2, FileText } from "lucide-react"
import { BadhiyaBox } from "./badhiya-box"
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
import React, { useEffect, useMemo, useState } from "react"
import { cn } from "@/lib/utils"
import { IaAnnexureDialog } from "./ia-annexure-dialog"
import {
  RowGripMenu,
  ReorderModeToggle,
  DragPreviewChip,
  stripHtmlSnippet,
} from "./row-reorder-controls"

type IaGroundTableName = "standardIas.condonationOfDelay.grounds" | "standardIas.condonationOfDelayInRefiling.grounds" | `customIas.${number}.grounds` | "standardIas.exemptionFromSurrendering.grounds" | "standardIas.suspensionOfSentence.grounds" | `wp.customCms.${number}.grounds`;

interface IaGroundTableProps {
    name: IaGroundTableName;
    disabled?: boolean;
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

export function IaGroundTable(props: IaGroundTableProps) {
  return <IaGroundTableInner key={props.name} {...props} />;
}

function IaGroundTableInner({ name, disabled = false }: IaGroundTableProps) {
  const form = useFormContext<DraftoProject>()
  const { fields, append, remove, move } = useFieldArray({
    control: form.control,
    name: name,
  })

  const snapshotGrounds = () =>
    ((form.getValues(name) as any[] | undefined) ?? []).map((r) => ({ ...r }));

  const removeAt = (index: number) => {
    const before = snapshotGrounds();
    remove(index);
    if (index >= 0 && index < before.length) {
      form.setValue(name as any, [...before.slice(0, index), ...before.slice(index + 1)] as any, { shouldDirty: true });
    }
  };

  const appendGround = () => {
    const item = { id: `ia_ground_${Date.now()}`, particulars: "", annexures: [] };
    const before = snapshotGrounds();
    append(item as any);
    form.setValue(name as any, [...before, item] as any, { shouldDirty: true });
  };

  const allGrounds = useWatch({ control: form.control, name: name });
  
  const annexureNumberingMap = useMemo(() => {
    const map = new Map<string, number>();
    const allAnnexures: IaAnnexure[] = [];

    allGrounds.forEach(ground => {
      if (ground.annexures) {
        allAnnexures.push(...ground.annexures);
      }
    });

    let counter = 1;
    allAnnexures.forEach(annex => {
      map.set(annex.id, counter++);
    });
    
    return map;
  }, [allGrounds]);

  const getAnnexureLabel = (groundId: string) => {
    const annexuresInRow = allGrounds.find(g => g.id === groundId)?.annexures || [];
    if (annexuresInRow.length === 0) return <FileText className="h-4 w-4" />;
    
    const numbers = annexuresInRow
      .map(annex => annexureNumberingMap.get(annex.id))
      .filter(Boolean);

    if (numbers.length === 0) return <FileText className="h-4 w-4" />;
    
    return `A-${numbers.join(', ')}`;
  }
  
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
    const before = snapshotGrounds();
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
      const oldIndex = fields.findIndex(field => field.id === active.id);
      const newIndex = fields.findIndex(field => field.id === over.id);
      if (oldIndex >= 0 && newIndex >= 0) {
        moveRowToIndex(oldIndex, newIndex);
      }
    }
  };

  const activeDragPreview = useMemo(() => {
    if (!activeDragId) return null;
    const idx = fields.findIndex((f) => f.id === activeDragId);
    if (idx < 0) return null;
    const liveRow = ((form.getValues(name) as any[] | undefined)?.[idx] || allGrounds?.[idx]) as any;
    return {
      badge: String.fromCharCode(65 + idx),
      snippet: stripHtmlSnippet(liveRow?.particulars),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDragId, fields, allGrounds, name]);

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
                  <TableHead className="w-[28px] text-center p-0 text-xs"></TableHead>
                  <TableHead className="text-center p-0 text-xs">Particulars</TableHead>
                  <TableHead className="w-[56px] text-center p-0 text-xs">Annex</TableHead>
                  <TableHead className="w-[28px] text-center p-0 text-xs"></TableHead>
                </TableRow>
              </TableHeader>
              <SortableContext
                items={fields}
                strategy={verticalListSortingStrategy}
              >
                <TableBody>
                    {fields.map((item, index) => {
                      const currentGround = allGrounds[index];
                      const hasAnnexures = currentGround?.annexures && currentGround.annexures.length > 0;
                      if (reorderMode) {
                        const liveRow = ((form.getValues(name) as any[] | undefined)?.[index] || currentGround) as any;
                        return (
                          <SortableRow
                            key={item.id}
                            id={item.id}
                            index={index}
                            total={fields.length}
                            onMoveTo={(to) => moveRowToIndex(index, to)}
                            compact
                            disabled={disabled}
                          >
                            <TableCell className="py-1 font-medium text-xs p-0 text-center text-muted-foreground">
                              {String.fromCharCode(65 + index)}
                            </TableCell>
                            <TableCell className="py-1 px-1.5 min-w-0 overflow-hidden">
                              <span className="block text-xs truncate text-foreground/90">
                                {stripHtmlSnippet(liveRow?.particulars, 120) || "(Empty ground)"}
                              </span>
                            </TableCell>
                            <TableCell className="py-1 p-0" />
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
                        <SortableRow
                          key={item.id}
                          id={item.id}
                          index={index}
                          total={fields.length}
                          onMoveTo={(to) => moveRowToIndex(index, to)}
                          disabled={disabled}
                        >
                          <TableCell className="font-medium text-xs align-top pt-2 p-0 text-center">{String.fromCharCode(65 + index)}</TableCell>
                          <TableCell className="p-0 min-w-0 overflow-hidden">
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
                                    />
                                  </FormControl>
                                </FormItem>
                              )}
                            />
                          </TableCell>
                          <TableCell className="align-top pt-1 p-0 text-center">
                            <IaAnnexureDialog 
                              groundIndex={index}
                              nestingKey={name as "standardIas.condonationOfDelay.grounds"} // This is a bit of a hack, but should work for now
                              annexureNumberingMap={annexureNumberingMap}
                            >
                              <Button 
                                variant="ghost"
                                size="sm" 
                                className={cn(
                                  "h-7 justify-center border-0 text-xs w-full",
                                  hasAnnexures && "bg-accent/20 text-accent-foreground dark:text-green-200 hover:bg-accent/30"
                                )}
                              >
                                {getAnnexureLabel(item.id)}
                              </Button>
                            </IaAnnexureDialog>
                          </TableCell>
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
                      );
                    })}
                </TableBody>
              </SortableContext>
              {fields.length === 0 && (
                <TableBody>
                  <TableRow>
                    <TableCell colSpan={5} className="h-24 text-center text-muted-foreground p-0">
                      No grounds.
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
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-7 w-7"
        onClick={appendGround}
      >
        <PlusCircle className="h-4 w-4" />
      </Button>
    </fieldset>
  )
}
