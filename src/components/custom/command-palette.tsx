"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Save,
  Settings,
  Home,
  Sun,
  Moon,
  FileUp,
  FileDiff,
  Plus,
  LayoutGrid,
  Sparkles,
  Keyboard,
  FolderOpen,
  Paperclip,
  Scissors,
} from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { DraftoProject } from "@/lib/schema";
import { isAppeal, isScWpFamily } from "@/lib/court-family";
import { cn } from "@/lib/utils";

interface CommandItem {
  id: string;
  group: "Navigation" | "Actions" | "Settings" | "New Draft";
  label: string;
  hint?: string;
  shortcut?: string;
  keywords?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  viewMode: "welcome" | "workspace";
  courtType: DraftoProject["courtType"];
  onNewProject: (ct: DraftoProject["courtType"]) => void;
  onGoHome: () => void;
}

export function CommandPalette({
  viewMode,
  courtType,
  onNewProject,
  onGoHome,
}: CommandPaletteProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Global keyboard shortcuts:
  //   • Ctrl/Cmd + K  → toggle Command Palette
  //   • Ctrl/Cmd + ,  → open Settings
  //   • Ctrl/Cmd + 1..5 → switch workspace tabs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;

      if (e.key.toLowerCase() === "k" && !e.shiftKey) {
        e.preventDefault();
        setOpen((v) => !v);
        return;
      }

      if (e.key === "," && !e.shiftKey) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("drafto-open-settings", { detail: { section: "app-ui" } }));
        return;
      }

      if (viewMode === "workspace" && !e.shiftKey && /^[1-5]$/.test(e.key)) {
        const idx = parseInt(e.key, 10) - 1;
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("drafto-switch-tab", { detail: { index: idx } }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewMode]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const toggleTheme = () => {
    const root = document.documentElement;
    const isDark = root.classList.contains("dark");
    const next = isDark ? "light" : "dark";
    root.classList.toggle("dark", !isDark);
    try {
      const raw = localStorage.getItem("drafto-settings");
      const parsed = raw ? JSON.parse(raw) : {};
      parsed.theme = next;
      localStorage.setItem("drafto-settings", JSON.stringify(parsed));
    } catch {
      /* ignore */
    }
  };

  const commands = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];

    if (viewMode === "workspace") {
      const isThreeTab = courtType === "WritPetitionDHC" || courtType === "OriginalApplicationCAT";
      const mainTabLabel =
        courtType === "OriginalApplicationCAT"
          ? "Original Application"
          : isAppeal(courtType)
            ? "Appeal"
            : "Petition";

      items.push(
        {
          id: "tab-0",
          group: "Navigation",
          label: "Go to Preliminary",
          shortcut: "Ctrl+1",
          keywords: "parties advocate deponent impugned order disclosures",
          icon: <LayoutGrid className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new CustomEvent("drafto-switch-tab", { detail: { index: 0 } })),
        },
        {
          id: "tab-1",
          group: "Navigation",
          label: `Go to ${mainTabLabel}`,
          shortcut: "Ctrl+2",
          keywords: "synopsis lod list of dates grounds facts reliefs prayers",
          icon: <LayoutGrid className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new CustomEvent("drafto-switch-tab", { detail: { index: 1 } })),
        },
        {
          id: "tab-2",
          group: "Navigation",
          label: "Go to Applications",
          shortcut: "Ctrl+3",
          keywords: "ia cm ma interim delay stay exemption custom",
          icon: <LayoutGrid className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new CustomEvent("drafto-switch-tab", { detail: { index: 2 } })),
        },
      );

      if (!isThreeTab && (isScWpFamily(courtType) || courtType === "SLP" || isAppeal(courtType))) {
        items.push(
          {
            id: "tab-3",
            group: "Navigation",
            label: "Go to Listing Proforma",
            shortcut: "Ctrl+4",
            keywords: "proforma category provisions linked matters",
            icon: <LayoutGrid className="h-3.5 w-3.5" />,
            run: () => window.dispatchEvent(new CustomEvent("drafto-switch-tab", { detail: { index: 3 } })),
          },
          {
            id: "tab-4",
            group: "Navigation",
            label: "Go to Advocate's Checklist",
            shortcut: "Ctrl+5",
            keywords: "checklist form 28 declaration",
            icon: <LayoutGrid className="h-3.5 w-3.5" />,
            run: () => window.dispatchEvent(new CustomEvent("drafto-switch-tab", { detail: { index: 4 } })),
          },
        );
      }

      items.push(
        {
          id: "act-save",
          group: "Actions",
          label: "Save Project",
          shortcut: "Ctrl+S",
          icon: <Save className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new CustomEvent("drafto-save-project", { detail: {} })),
        },
        {
          id: "act-find",
          group: "Actions",
          label: "Find & Replace across Project",
          shortcut: "Ctrl+F",
          icon: <Search className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true })),
        },
        {
          id: "act-annexure-drawer",
          group: "Actions",
          label: "Open Master Annexure Manager",
          keywords: "annexures pdf attach preview missing drawer",
          icon: <Paperclip className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new CustomEvent("drafto-open-annexure-drawer")),
        },
        {
          id: "act-pdf-splitter",
          group: "Actions",
          label: "Split PDF Bundle into Annexures",
          keywords: "slice bundle whatsapp pdf split annexures",
          icon: <Scissors className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new CustomEvent("drafto-open-pdf-splitter")),
        },
        {
          id: "act-borrow",
          group: "Actions",
          label: "Borrow List of Dates from Another Project",
          keywords: "import project dates annexures",
          icon: <FileUp className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new CustomEvent("drafto-open-import-dialog")),
        },
        {
          id: "act-tracked",
          group: "Actions",
          label: "Import Tracked Changes from Word (.docx)",
          keywords: "review redline comments word",
          icon: <FileDiff className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new CustomEvent("drafto-open-tracked-changes")),
        },
        {
          id: "act-home",
          group: "Actions",
          label: "Return to Welcome Hub",
          keywords: "home recent projects switch",
          icon: <Home className="h-3.5 w-3.5" />,
          run: () => window.dispatchEvent(new CustomEvent("drafto-go-home")),
        },
      );
    }

    items.push(
      {
        id: "act-theme",
        group: "Actions",
        label: "Toggle Dark / Light Theme",
        keywords: "appearance mode night",
        icon: typeof document !== "undefined" && document.documentElement.classList.contains("dark")
          ? <Sun className="h-3.5 w-3.5" />
          : <Moon className="h-3.5 w-3.5" />,
        run: toggleTheme,
      },
      {
        id: "set-ui",
        group: "Settings",
        label: "Open Settings",
        shortcut: "Ctrl+,",
        keywords: "preferences fonts autosave",
        icon: <Settings className="h-3.5 w-3.5" />,
        run: () => window.dispatchEvent(new CustomEvent("drafto-open-settings", { detail: { section: "app-ui" } })),
      },
      {
        id: "set-formatting",
        group: "Settings",
        label: "Settings: Formatting (DOCX)",
        keywords: "font margins quotes headings",
        icon: <Settings className="h-3.5 w-3.5" />,
        run: () => window.dispatchEvent(new CustomEvent("drafto-open-settings", { detail: { section: "formatting" } })),
      },
      {
        id: "set-paperbook",
        group: "Settings",
        label: "Settings: Paperbook (PDF & Stamps)",
        keywords: "true copy signature page numbers volumes",
        icon: <Settings className="h-3.5 w-3.5" />,
        run: () => window.dispatchEvent(new CustomEvent("drafto-open-settings", { detail: { section: "paperbook" } })),
      },
      {
        id: "set-mayur",
        group: "Settings",
        label: "Settings: Mayur (AI Provider & API Key)",
        keywords: "gemini claude openai model",
        icon: <Sparkles className="h-3.5 w-3.5" />,
        run: () => window.dispatchEvent(new CustomEvent("drafto-open-settings", { detail: { section: "customize" } })),
      },
      {
        id: "set-save",
        group: "Settings",
        label: "Settings: Save Locations",
        keywords: "folders directory default path",
        icon: <FolderOpen className="h-3.5 w-3.5" />,
        run: () => window.dispatchEvent(new CustomEvent("drafto-open-settings", { detail: { section: "save" } })),
      },
      {
        id: "set-shortcuts",
        group: "Settings",
        label: "Settings: Keyboard Shortcuts",
        icon: <Keyboard className="h-3.5 w-3.5" />,
        run: () => window.dispatchEvent(new CustomEvent("drafto-open-settings", { detail: { section: "shortcuts" } })),
      },
    );

    if (viewMode === "welcome") {
      const newDrafts: { ct: DraftoProject["courtType"]; label: string; hint: string }[] = [
        { ct: "SLP", label: "New Special Leave Petition", hint: "Supreme Court" },
        { ct: "WritPetitionDHC", label: "New Writ Petition (Delhi HC)", hint: "High Court" },
        { ct: "WritPetitionSC", label: "New Writ Petition (Art. 32)", hint: "Supreme Court" },
        { ct: "OriginalApplicationCAT", label: "New Original Application", hint: "CAT" },
        { ct: "Appeal", label: "New Statutory Appeal", hint: "Supreme Court" },
      ];
      for (const d of newDrafts) {
        items.push({
          id: `new-${d.ct}`,
          group: "New Draft",
          label: d.label,
          hint: d.hint,
          icon: <Plus className="h-3.5 w-3.5" />,
          run: () => onNewProject(d.ct),
        });
      }
    }

    return items;
  }, [viewMode, courtType, onNewProject, onGoHome]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    const tokens = q.split(/\s+/);
    return commands.filter((c) => {
      const hay = `${c.label} ${c.group} ${c.hint ?? ""} ${c.keywords ?? ""}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-cmd-idx="${activeIndex}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const execute = (item: CommandItem) => {
    setOpen(false);
    requestAnimationFrame(() => item.run());
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg p-0 gap-0 overflow-hidden [&>button]:hidden">
        <DialogTitle className="sr-only">Command Palette</DialogTitle>
        <div className="flex items-center border-b px-3 py-2.5 gap-2">
          <Search className="h-4 w-4 text-muted-foreground shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to tab, setting, or action…"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const chosen = filtered[activeIndex];
                if (chosen) execute(chosen);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          />
          <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground shrink-0">
            Esc
          </kbd>
        </div>

        <div ref={listRef} className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">No matching commands.</p>
          ) : (
            filtered.map((item, idx) => {
              const showGroup = idx === 0 || filtered[idx - 1].group !== item.group;
              const isHighlighted = idx === activeIndex;
              return (
                <React.Fragment key={item.id}>
                  {showGroup && (
                    <div className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80 first:pt-0.5">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-cmd-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => execute(item)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs cursor-pointer transition-colors",
                      isHighlighted ? "bg-accent text-accent-foreground" : "text-foreground",
                    )}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="text-muted-foreground shrink-0">{item.icon}</span>
                      <span className="truncate font-medium">{item.label}</span>
                      {item.hint && (
                        <span className="text-[11px] text-muted-foreground shrink-0">{item.hint}</span>
                      )}
                    </span>
                    {item.shortcut && (
                      <kbd className="rounded border bg-muted/80 px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground shrink-0">
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t bg-muted/20 px-3 py-1.5 text-[10px] text-muted-foreground">
          <span>Use &uarr;&darr; and Enter to run</span>
          <span>Ctrl+K anywhere</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
