
"use client"

import React, { useRef, useState } from "react";
import { useFieldArray, useFormContext } from "react-hook-form";
import { iaAnnexureSchema, type DraftoProject } from "@/lib/schema";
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
import { PlusCircle, Trash2, Paperclip, Eye, X } from "lucide-react";
import { PdfPreviewModal, type PdfPreviewTarget } from "@/components/dialogs/pdf-preview-modal";
import { Card, CardContent } from "../ui/card";
import { cn } from "@/lib/utils";
import { pickFile } from "@/lib/utils/pick-file";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface IaAnnexureDialogProps {
  groundIndex: number;
  nestingKey: `standardIas.condonationOfDelay.grounds` | `standardIas.condonationOfDelayInRefiling.grounds` | `customIas.${number}.grounds` | string;
  children: React.ReactElement;
  annexureNumberingMap: Map<string, number>;
  formatLabel?: (ordinal: number) => string;
}

export function IaAnnexureDialog({ groundIndex, nestingKey, children, annexureNumberingMap, formatLabel }: IaAnnexureDialogProps) {
  const form = useFormContext<DraftoProject>();
  const arrayPath = `${nestingKey}.${groundIndex}.annexures` as any;
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: arrayPath,
  });

  const appendAnnexure = () => {
    const item = iaAnnexureSchema.parse({});
    const before = ((form.getValues(arrayPath) as any[] | undefined) ?? []).map((r) => ({ ...r }));
    append(item);
    form.setValue(arrayPath, [...before, item], { shouldDirty: true });
  };

  const removeAnnexure = (index: number) => {
    const before = ((form.getValues(arrayPath) as any[] | undefined) ?? []).map((r) => ({ ...r }));
    remove(index);
    if (index >= 0 && index < before.length) {
      form.setValue(arrayPath, [...before.slice(0, index), ...before.slice(index + 1)], { shouldDirty: true });
    }
  };
  
  const fileInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [previewTarget, setPreviewTarget] = useState<PdfPreviewTarget | null>(null);

  const handleIconClick = async (index: number) => {
    if (window.electron?.openFileDialog) {
      const file = await pickFile();
      if (file) {
        form.setValue(`${nestingKey}.${groundIndex}.annexures.${index}.file`, file, { shouldValidate: true, shouldDirty: true });
        form.setValue(`${nestingKey}.${groundIndex}.annexures.${index}.filePath`, (file as any).path);
      }
    } else {
      // Fallback to browser file input
      fileInputRefs.current[index]?.click();
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="max-w-[90vw] w-full md:max-w-4xl p-2" side="bottom" align="end">
        <TooltipProvider>
        <div className="flex flex-col h-full">
            <div className="flex-grow overflow-y-auto pr-1 space-y-1 py-2 max-h-[60vh]">
            {fields.map((item, index) => {
                const currentAnnexure = form.watch(`${nestingKey}.${groundIndex}.annexures.${index}` as any);
                const aNumber = currentAnnexure ? annexureNumberingMap.get(currentAnnexure.id) : undefined;
                const fileValue = form.watch(`${nestingKey}.${groundIndex}.annexures.${index}.file` as any);
                const filePathValue = form.watch(`${nestingKey}.${groundIndex}.annexures.${index}.filePath` as any);
                const hasFile = fileValue instanceof File || !!filePathValue;
                const displayFileName = fileValue instanceof File ? fileValue.name : (filePathValue ? String(filePathValue).split(/[\\/]/).pop() : "");
                const labelText = aNumber !== undefined ? (formatLabel ? formatLabel(aNumber) : `Annexure A-${aNumber}`) : (formatLabel ? formatLabel(index + 1) : "Annexure");

                return (
                <Card key={item.id} className="relative">
                    <CardContent className="p-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <FormField
                            control={form.control}
                            name={`${nestingKey}.${groundIndex}.annexures.${index}.file`}
                            render={({ field: { onChange, value, ...rest } }) => (
                            <FormItem>
                                <FormControl>
                                    <div className="inline-flex items-center gap-0.5">
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <button
                                              type="button"
                                              onClick={() => handleIconClick(index)}
                                              className={cn(
                                                "h-6 w-6 inline-flex items-center justify-center rounded border transition-colors cursor-pointer",
                                                hasFile
                                                  ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/25"
                                                  : "border-input bg-background text-muted-foreground hover:text-foreground hover:bg-muted"
                                              )}
                                            >
                                              <Paperclip className="h-3.5 w-3.5" />
                                            </button>
                                          </TooltipTrigger>
                                          <TooltipContent>
                                            <p>{hasFile ? `${displayFileName} (click to replace)` : "Attach PDF"}</p>
                                          </TooltipContent>
                                        </Tooltip>
                                        {hasFile && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setPreviewTarget({
                                                  title: `${labelText} — ${currentAnnexure?.title || displayFileName}`,
                                                  file: fileValue instanceof File ? fileValue : null,
                                                  filePath: filePathValue || null,
                                                })
                                              }
                                              title={`Preview ${displayFileName}`}
                                              className="h-6 w-6 inline-flex items-center justify-center rounded text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15 cursor-pointer"
                                            >
                                              <Eye className="h-3.5 w-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                form.setValue(`${nestingKey}.${groundIndex}.annexures.${index}.file`, null, { shouldDirty: true });
                                                form.setValue(`${nestingKey}.${groundIndex}.annexures.${index}.filePath`, "", { shouldDirty: true });
                                              }}
                                              title="Detach PDF"
                                              className="h-5 w-5 inline-flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                                            >
                                              <X className="h-3 w-3" />
                                            </button>
                                          </>
                                        )}
                                        <Input 
                                            type="file" 
                                            accept=".pdf" 
                                            onChange={(e) => {
                                              const file = e.target.files?.[0];
                                              if (file) {
                                                onChange(file);
                                                // Store path if available (Electron only)
                                                if ((file as any).path) {
                                                  form.setValue(`${nestingKey}.${groundIndex}.annexures.${index}.filePath`, (file as any).path);
                                                }
                                              }
                                            }}
                                            {...rest}
                                            ref={el => { fileInputRefs.current[index] = el; }}
                                            className="hidden"
                                        />
                                    </div>
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                            )}
                        />
                        
                        <p className="font-medium text-sm whitespace-nowrap self-center">{labelText}</p>
                        <p className="font-medium text-sm whitespace-nowrap self-center">is a</p>
                        
                        <FormField
                          control={form.control}
                          name={`${nestingKey}.${groundIndex}.annexures.${index}.title`}
                          render={({ field }) => (
                            <FormItem className="flex-grow min-w-[150px]">
                              <FormControl>
                                <Input {...field} placeholder="Description" className="h-7 text-sm"/>
                              </FormControl>
                            </FormItem>
                          )}
                        />
                        
                        <p className="font-medium text-sm whitespace-nowrap self-center">dated</p>
                        
                        <FormField
                          control={form.control}
                          name={`${nestingKey}.${groundIndex}.annexures.${index}.date`}
                          render={({ field }) => (
                            <FormItem>
                              <FormControl>
                                <Input {...field} placeholder="Date" className="w-[120px] h-7 text-sm"/>
                              </FormControl>
                            </FormItem>
                          )}
                        />
                        
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => removeAnnexure(index)}
                            className="text-destructive hover:text-destructive h-6 w-6"
                            title="Remove annexure"
                        >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span className="sr-only">Remove Annexure</span>
                        </Button>
                      </div>
                    </CardContent>
                </Card>
                )
            })}
            </div>
            <div className="flex-shrink-0 pt-1 border-t flex justify-between">
            <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={appendAnnexure}
            >
                <PlusCircle className="mr-1 h-3.5 w-3.5" /> Add Annexure
            </Button>
            </div>
        </div>
        </TooltipProvider>
        <PdfPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
      </PopoverContent>
    </Popover>
  )
}

    