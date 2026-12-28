"use client";

import { useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import { FileDiff, Loader2, Upload, MessageSquare } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import type { DraftoProject } from "@/lib/schema";
import {
  parseTrackedChanges,
  parseWordComments,
  matchWordComments,
  parseUntrackedDiffChanges,
  matchChanges,
  applyChangeToValue,
  type MatchedChange,
  type WordComment,
} from "@/lib/tracked-changes";
import { cn } from "@/lib/utils";

interface ImportChangesDialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function ImportChangesDialog({ open: controlledOpen, onOpenChange }: ImportChangesDialogProps = {}) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const setOpen = (o: boolean) => { if (isControlled) onOpenChange?.(o); else setUncontrolledOpen(o); };
  const [loading, setLoading] = useState(false);
  const [fileName, setFileName] = useState("");
  const [results, setResults] = useState<MatchedChange[] | null>(null);
  const [usedUntrackedDiff, setUsedUntrackedDiff] = useState(false);
  const [comments, setComments] = useState<WordComment[]>([]);
  const [resolvedComments, setResolvedComments] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<"revisions" | "comments">("revisions");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setResults(null);
    setComments([]);
    setResolvedComments(new Set());
    setUsedUntrackedDiff(false);
    setActiveTab("revisions");
    setFileName("");
    setSelectedIds(new Set());
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    setFileName(file.name);
    setLoading(true);
    setResults(null);
    setComments([]);
    setUsedUntrackedDiff(false);
    try {
      const buf = await file.arrayBuffer();
      const values = form.getValues();
      const [changes, rawComments] = await Promise.all([
        parseTrackedChanges(buf),
        parseWordComments(buf),
      ]);
      const matchedComments = matchWordComments(values, rawComments);
      setComments(matchedComments);

      let matchedList = matchChanges(values, changes);
      let untracked = false;
      if (changes.length === 0) {
        const diffList = await parseUntrackedDiffChanges(buf, values);
        if (diffList.length > 0) {
          matchedList = diffList;
          untracked = true;
        }
      }
      setUsedUntrackedDiff(untracked);
      setResults(matchedList);
      setSelectedIds(new Set(matchedList.filter((r) => r.path).map((r) => r.id)));
      if (matchedList.length === 0 && matchedComments.length > 0) {
        setActiveTab("comments");
      } else {
        setActiveTab("revisions");
      }
    } catch (err) {
      toast({ variant: "destructive", title: "Couldn't read that file", description: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  };

  const matched = (results ?? []).filter((r) => r.path);
  const unmatched = (results ?? []).filter((r) => !r.path);
  const selectedMatched = matched.filter((r) => selectedIds.has(r.id));

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleCommentResolved = (id: string) => {
    setResolvedComments((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyAll = () => {
    let applied = 0;
    for (const r of selectedMatched) {
      const cur = form.getValues(r.path as any);
      if (typeof cur !== "string") continue;
      const next = applyChangeToValue(cur, !!r.isHtml, r);
      if (next !== cur) {
        form.setValue(r.path as any, next, { shouldDirty: true });
        applied += 1;
      }
    }
    if (applied > 0) {
      window.dispatchEvent(new CustomEvent("drafto-table-reload"));
    }
    toast({
      title: applied > 0 ? `Applied ${applied} change${applied === 1 ? "" : "s"}` : "Nothing applied",
      description: applied > 0 ? "Review the affected tabs, then save your project." : "The matched text no longer appears in those fields.",
    });
    setOpen(false);
    reset();
  };

  const authors = Array.from(new Set((results ?? []).flatMap((r) => r.authors)));

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      {!isControlled && (
        <DialogTrigger asChild>
          <Button variant="ghost" size="icon" title="Import tracked changes & comments from an edited draft">
            <FileDiff className="h-5 w-5" />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="flex flex-col max-w-2xl w-[calc(100vw-2rem)] overflow-hidden p-4 gap-3">
        <DialogHeader className="min-w-0">
          <DialogTitle>Import Review Changes &amp; Word Comments</DialogTitle>
          <DialogDescription className="text-xs">
            Upload a .docx returned from review. Drafto reads Word Track Changes, margin comments, and even compares untracked prose edits against your draft.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Button type="button" variant="outline" size="sm" className="h-8 text-xs gap-1.5 cursor-pointer shrink-0" onClick={() => fileRef.current?.click()} disabled={loading}>
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Choose .docx
            </Button>
            {fileName && <span className="text-xs text-muted-foreground truncate">{fileName}</span>}
            <input ref={fileRef} type="file" accept=".docx" onChange={handleFile} className="hidden" />
          </div>

          {results !== null && comments.length > 0 && (
            <div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5 text-[11px] shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab("revisions")}
                className={cn(
                  "px-2.5 py-1 rounded font-medium cursor-pointer transition-colors",
                  activeTab === "revisions" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                Revisions ({results.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("comments")}
                className={cn(
                  "px-2.5 py-1 rounded font-medium cursor-pointer transition-colors inline-flex items-center gap-1",
                  activeTab === "comments" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <MessageSquare className="h-3 w-3" />
                Comments ({comments.length})
              </button>
            </div>
          )}
        </div>

        {results !== null && activeTab === "revisions" && (
          <div className="space-y-2 min-w-0">
            {usedUntrackedDiff && (
              <div className="rounded-md border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-[11px] text-blue-800 dark:text-blue-300">
                No Word Track Changes were enabled in this file — Drafto compared paragraphs against your current fields and found {results.length} untracked edit{results.length === 1 ? "" : "s"}.
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {results.length === 0
                ? comments.length > 0
                  ? `No text revisions found, but ${comments.length} Word margin comment${comments.length === 1 ? "" : "s"} were extracted — switch to the Comments tab.`
                  : "No tracked changes or differing paragraphs found in that file."
                : `${results.length} change${results.length === 1 ? "" : "s"} found · ${matched.length} matched to fields${unmatched.length ? ` · ${unmatched.length} not matched` : ""}${authors.length ? ` · by ${authors.join(", ")}` : ""}.`}
            </p>

            <div className="max-h-80 overflow-y-auto overflow-x-hidden space-y-1.5 pr-1 min-w-0">
              {matched.map((r) => {
                const checked = selectedIds.has(r.id);
                return (
                  <label key={r.id} className="flex items-start gap-2 rounded-md border p-2 text-[11px] leading-relaxed cursor-pointer hover:bg-muted/30 min-w-0">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleId(r.id)}
                      className="mt-0.5 shrink-0"
                    />
                    <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                      <div className="text-[10px] font-medium text-muted-foreground mb-0.5">
                        {r.group}{r.isNewParagraph ? " (New paragraph)" : ""}
                      </div>
                      {r.original && <div><span className="line-through text-red-600 dark:text-red-400">{r.original}</span></div>}
                      {r.accepted && <div><span className="text-green-700 dark:text-green-400">{r.accepted}</span></div>}
                    </div>
                  </label>
                );
              })}
              {unmatched.length > 0 && (
                <div className="rounded-md border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-900/20 p-2 text-[10px] text-amber-800 dark:text-amber-200 space-y-1 min-w-0">
                  <p className="font-medium">Couldn't locate {unmatched.length} change{unmatched.length === 1 ? "" : "s"} in your project:</p>
                  {unmatched.map((r) => (
                    <div key={r.id} className="line-clamp-2 break-words [overflow-wrap:anywhere]">• {r.accepted || r.original}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {results !== null && activeTab === "comments" && (
          <div className="space-y-2 min-w-0">
            <p className="text-xs text-muted-foreground">
              {comments.length} margin comment{comments.length === 1 ? "" : "s"} extracted from Word ({resolvedComments.size} marked addressed).
            </p>
            <div className="max-h-80 overflow-y-auto overflow-x-hidden space-y-1.5 pr-1 min-w-0">
              {comments.map((c) => {
                const done = resolvedComments.has(c.id);
                return (
                  <label
                    key={c.id}
                    className={cn(
                      "flex items-start gap-2 rounded-md border p-2.5 text-xs cursor-pointer transition-colors min-w-0",
                      done ? "bg-muted/20 opacity-60" : "bg-card hover:bg-muted/30"
                    )}
                  >
                    <Checkbox
                      checked={done}
                      onCheckedChange={() => toggleCommentResolved(c.id)}
                      className="mt-0.5 shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground min-w-0">
                        <span className="font-semibold text-foreground truncate">{c.author}</span>
                        <span className="shrink-0">{c.group || "Document"}</span>
                      </div>
                      <p className={cn("leading-relaxed whitespace-normal break-words [overflow-wrap:anywhere]", done && "line-through")}>{c.text}</p>
                      {c.anchorText && (
                        <p className="text-[10px] text-muted-foreground italic border-l-2 pl-2 whitespace-normal break-words [overflow-wrap:anywhere] line-clamp-3">
                          &ldquo;{c.anchorText}&rdquo;
                        </p>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <DialogFooter className="min-w-0">
          <Button type="button" onClick={applyAll} disabled={selectedMatched.length === 0}>
            Apply {selectedMatched.length} selected change{selectedMatched.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
