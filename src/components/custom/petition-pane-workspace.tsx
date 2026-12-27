"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ImperativePanelGroupHandle } from "react-resizable-panels";
import {
  FileDown,
  GripVertical,
  LayoutPanelLeft,
  LayoutPanelTop,
  Lock,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EditorProvider } from "@/components/custom/editor-provider";
import { EditorToolbar } from "@/components/custom/editor-toolbar";
import { MayurButton } from "@/components/custom/mayur-button";
import { SectionTunePopover } from "@/components/custom/section-tune-popover";
import { PaneSectionStats, type StatsSectionKind } from "@/components/custom/section-page-stats";
import { getSettings, setSectionBarPosition } from "@/components/dialogs/settings-dialog";
import { FIND_REVEAL_EVENT, getPendingReveal } from "@/lib/find-reveal";
import type { MayurSectionId } from "@/lib/ai/mayur-engine";

export interface WorkspaceSectionDef<T extends string> {
  id: T;
  label: string;
  active: boolean;
  /** Optional short count badge shown on the pill */
  badge?: string;
  /** When true, the section is not eligible for the current matter and renders locked & faded */
  locked?: boolean;
  /** Tooltip explaining why a locked pill is unavailable */
  lockedReason?: string;
  /** Optional filing-inclusion flag (used in Applications tabs to distinguish included vs optional-not-included) */
  included?: boolean;
  mayurSection?: MayurSectionId;
  mayurLabel?: string;
  tune?: {
    preset: "quotes" | "facts" | "grounds" | "lod" | "reliefs-wp" | "oa-bench" | "proforma";
    court: "slp" | "wp" | "sc-wp" | "oa";
    title: string;
  };
  /** Optional 1-click DOCX download button rendered in this pane's header */
  docxExport?: {
    action: string;
    tooltip: string;
  };
}

interface PetitionPaneWorkspaceProps<T extends string> {
  /** Stable identifier per court & tab (used for panel ids) */
  workspaceId: string;
  /** Ordered list of all sections for this tab */
  sections: WorkspaceSectionDef<T>[];
  /** Default 3-pane order used by Petition tabs (respects settings.defaultPanes) */
  defaultOrder?: [T, T, T];
  /** Explicit initial open panes (used by Preliminary, Applications, Listing Proforma) */
  defaultOpen?: T[];
  /** Render the editor body for a given section */
  renderSection: (section: T) => React.ReactNode;
  /** Tab id matched against FIND_REVEAL_EVENT (e.g. `"slp"` | `"petition"` | `"oa"` | `"preliminary"` | `"cms"`) */
  revealTab?: string;
  /** Which field of PendingReveal holds the section id (defaults to `"section"`) */
  revealField?: "section" | "subSection";
  /** Whether to show the rich-text Formatting Toolbar + EditorProvider (defaults to `true`) */
  showToolbar?: boolean;
  /** Optional extra controls rendered beside the pill bar on the left */
  topBarLeft?: React.ReactNode;
  /** Optional extra controls rendered on the right when showToolbar is false */
  topBarRight?: React.ReactNode;
  /** Optional action control rendered inside the pill bar (e.g. "+ Custom IA") */
  pillBarExtra?: React.ReactNode;
  /** Optional per-pane extra header buttons (e.g. reorder arrows / delete button for custom IAs/MAs) */
  paneHeaderRight?: (section: T) => React.ReactNode;
  /** Optional empty state when no unlocked panes are available */
  emptyState?: React.ReactNode;
  /** Signal to auto-open a newly created section (e.g. a newly appended Custom IA/MA) */
  autoOpenSignal?: { id: T; seq: number } | null;
  /** Inner pane content padding (defaults to `"pt-1"`) */
  paneContentClass?: string;
  /** Aria label for the pill bar (defaults to `"Workspace sections"`) */
  ariaLabel?: string;
  /** Container height class (defaults to `h-[calc(100vh-160px)]`) */
  heightClass?: string;
}

type DragPayload<T extends string> =
  | { source: "pill"; section: T }
  | { source: "pane"; paneIndex: number; section: T };

const RAIL_OPEN_STORAGE_KEY = "drafto-section-rail-open";
const DND_MIME = "application/x-drafto-section";
const STATS_SECTIONS = new Set<string>(["synopsis", "listOfDates", "facts", "grounds"]);

function readInitialRailOpen(): boolean {
  try {
    const raw = window.localStorage.getItem(RAIL_OPEN_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== "false";
  } catch {
    return true;
  }
}

function readBarPosition(): "top" | "left" {
  return getSettings().sectionBarPosition === "left" ? "left" : "top";
}

function buildInitialPanes<T extends string>(
  sections: WorkspaceSectionDef<T>[],
  defaultOrder?: [T, T, T],
  defaultOpen?: T[],
): T[] {
  const unlocked = sections.filter((s) => !s.locked);
  if (unlocked.length === 0) return [];
  const allowed = new Set(unlocked.map((s) => s.id));

  if (defaultOpen && defaultOpen.length > 0) {
    const valid = defaultOpen.filter((id) => allowed.has(id));
    if (valid.length > 0) return valid;
    return [unlocked[0].id];
  }

  const desired = getSettings().defaultPanes === 2 ? 2 : 3;
  const picked: T[] = [];
  if (defaultOrder) {
    for (const id of defaultOrder) {
      if (allowed.has(id) && !picked.includes(id)) picked.push(id);
      if (picked.length >= desired) break;
    }
  }
  for (const s of unlocked) {
    if (picked.length >= desired) break;
    if (!picked.includes(s.id)) picked.push(s.id);
  }
  return picked.length > 0 ? picked : [unlocked[0].id];
}

function LayoutSettingsPopover({
  position,
  onChangePosition,
  onResetDefault,
}: {
  position: "top" | "left";
  onChangePosition: (pos: "top" | "left") => void;
  onResetDefault: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          data-ro-nav
          variant="ghost"
          size="icon"
          className="h-5 w-5 text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
          title="Section pill bar layout & settings"
          aria-label="Section bar layout settings"
        >
          <SlidersHorizontal className="h-3 w-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-60 p-2.5 space-y-2.5">
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-foreground">Section Pill Bar Position</p>
          <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Section pill bar position">
            <button
              type="button"
              data-ro-nav
              onClick={() => {
                onChangePosition("top");
                setOpen(false);
              }}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                position === "top"
                  ? "border-primary bg-primary/10 text-primary dark:bg-primary/25 dark:text-indigo-200 font-semibold"
                  : "border-border text-muted-foreground hover:text-foreground hover:bg-muted/60"
              )}
            >
              <LayoutPanelTop className="h-3.5 w-3.5 shrink-0" />
              <span>Top Bar</span>
            </button>
            <button
              type="button"
              data-ro-nav
              onClick={() => {
                onChangePosition("left");
                setOpen(false);
              }}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                position === "left"
                  ? "border-primary bg-primary/10 text-primary dark:bg-primary/25 dark:text-indigo-200 font-semibold"
                  : "border-border text-muted-foreground hover:text-foreground hover:bg-muted/60"
              )}
            >
              <LayoutPanelLeft className="h-3.5 w-3.5 shrink-0" />
              <span>Left Rail</span>
            </button>
          </div>
          <p className="text-[10px] leading-snug text-muted-foreground">
            Click pills to show or hide any number of panes. Drag pane headers to reorder.
          </p>
        </div>

        <div className="border-t pt-2 flex items-center justify-between gap-1.5">
          <button
            type="button"
            data-ro-nav
            onClick={() => {
              onResetDefault();
              setOpen(false);
            }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset panes</span>
          </button>
          <button
            type="button"
            data-ro-nav
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(
                new CustomEvent("drafto-open-settings", { detail: { section: "app-ui" } })
              );
            }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-primary hover:bg-primary/10 font-medium cursor-pointer"
          >
            <Settings className="h-3 w-3" />
            <span>All Settings…</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function PaneHeader<T extends string>({
  paneCount,
  section,
  sections,
  isMaximized,
  canDragHeader,
  onToggleMaximize,
  onClosePane,
  onHeaderDragStart,
  onHeaderDragEnd,
  extraRight,
}: {
  paneCount: number;
  section: T;
  sections: WorkspaceSectionDef<T>[];
  isMaximized: boolean;
  canDragHeader: boolean;
  onToggleMaximize: () => void;
  onClosePane?: () => void;
  onHeaderDragStart: (e: React.DragEvent) => void;
  onHeaderDragEnd: () => void;
  extraRight?: React.ReactNode;
}) {
  const current = sections.find((s) => s.id === section);
  const compactHeader = !isMaximized && paneCount >= 3;
  const showInlineStats = isMaximized || paneCount <= 3;
  const statsKind = STATS_SECTIONS.has(section) ? (section as StatsSectionKind) : null;

  return (
    <div
      draggable={canDragHeader}
      onDragStart={onHeaderDragStart}
      onDragEnd={onHeaderDragEnd}
      className={cn(
        "flex items-center justify-between gap-1 mb-1 px-1 pb-1 border-b border-border/60 shrink-0 min-w-0",
        canDragHeader && "cursor-grab active:cursor-grabbing select-none"
      )}
      title={canDragHeader ? `${current?.label || section} — drag header onto another pane to swap` : current?.label || section}
    >
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        {canDragHeader && (
          <GripVertical
            className="h-3.5 w-3.5 text-muted-foreground/45 hover:text-muted-foreground shrink-0"
            aria-hidden="true"
          />
        )}
        <span
          className={cn(
            "h-2 w-2 rounded-full shrink-0 transition-colors",
            current?.active ? "bg-green-500" : "bg-muted-foreground/30"
          )}
        />
        <span
          data-pane-title
          className={cn(
            "text-xs font-semibold text-foreground truncate min-w-0",
            statsKind && showInlineStats && "shrink-0"
          )}
        >
          {current?.label || section}
        </span>
        {statsKind && showInlineStats && (
          <PaneSectionStats section={statsKind} compact={compactHeader} />
        )}
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        {extraRight}
        {current?.mayurSection && (
          <MayurButton
            section={current.mayurSection}
            label={current.mayurLabel}
            variant={compactHeader ? "compact" : "heading"}
          />
        )}
        {current?.docxExport && (
          <Button
            type="button"
            data-ro-nav
            data-testid={`pane-docx-${section}`}
            variant="ghost"
            size="icon"
            className="h-5 w-5 text-muted-foreground hover:text-primary cursor-pointer"
            title={current.docxExport.tooltip}
            aria-label={current.docxExport.tooltip}
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("drafto-export-docx", {
                  detail: { action: current.docxExport!.action },
                })
              )
            }
          >
            <FileDown className="h-3 w-3" />
          </Button>
        )}
        {current?.tune && (
          <SectionTunePopover
            preset={current.tune.preset}
            court={current.tune.court}
            title={current.tune.title}
          />
        )}
        <Button
          type="button"
          data-ro-nav
          variant="ghost"
          size="icon"
          className="h-5 w-5 text-muted-foreground hover:text-foreground cursor-pointer"
          title={isMaximized ? "Restore open panes" : "Maximize this pane"}
          aria-label={isMaximized ? "Restore open panes" : `Maximize ${current?.label || section}`}
          onClick={onToggleMaximize}
        >
          {isMaximized ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
        </Button>
        {onClosePane && !isMaximized && paneCount > 1 && (
          <Button
            type="button"
            data-ro-nav
            variant="ghost"
            size="icon"
            className="h-5 w-5 text-muted-foreground hover:text-foreground cursor-pointer"
            title={`Close ${current?.label || section}`}
            aria-label={`Close ${current?.label || section} pane`}
            onClick={onClosePane}
          >
            <X className="h-3 w-3" />
          </Button>
        )}
      </div>
    </div>
  );
}

export function PetitionPaneWorkspace<T extends string>({
  workspaceId,
  sections,
  defaultOrder,
  defaultOpen,
  renderSection,
  revealTab,
  revealField = "section",
  showToolbar = true,
  topBarLeft,
  topBarRight,
  pillBarExtra,
  paneHeaderRight,
  emptyState,
  autoOpenSignal,
  paneContentClass = "pt-1",
  ariaLabel = "Petition sections",
  heightClass = "h-[calc(100vh-160px)]",
}: PetitionPaneWorkspaceProps<T>) {
  const [barPosition, setBarPosition] = useState<"top" | "left">(readBarPosition);
  const [railOpen, setRailOpen] = useState<boolean>(readInitialRailOpen);
  const [openPanes, setOpenPanes] = useState<T[]>(() =>
    buildInitialPanes(sections, defaultOrder, defaultOpen)
  );
  const [maximizedSection, setMaximizedSection] = useState<T | null>(null);
  const [flashedSection, setFlashedSection] = useState<T | null>(null);
  const [dragPayload, setDragPayload] = useState<DragPayload<T> | null>(null);
  const dragPayloadRef = useRef<DragPayload<T> | null>(null);
  const [dropPaneIndex, setDropPaneIndex] = useState<number | null>(null);

  const flashTimerRef = useRef<number | null>(null);

  const flashSection = useCallback((sec: T) => {
    setFlashedSection(sec);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashedSection(null);
      flashTimerRef.current = null;
    }, 650);
  }, []);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Stay synced when user changes Section Pill Bar position in Settings → App UI or another tab
  useEffect(() => {
    const syncPos = () => setBarPosition(readBarPosition());
    window.addEventListener("drafto-settings-changed", syncPos);
    return () => window.removeEventListener("drafto-settings-changed", syncPos);
  }, []);

  const handleChangeBarPosition = useCallback((next: "top" | "left") => {
    setBarPosition(next);
    setSectionBarPosition(next);
    if (next === "left") {
      setRailOpen(true);
      try {
        window.localStorage.setItem(RAIL_OPEN_STORAGE_KEY, "true");
      } catch {
        /* ignore */
      }
    }
  }, []);

  const toggleRail = useCallback(() => {
    setRailOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(RAIL_OPEN_STORAGE_KEY, String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  // Sanitize open panes whenever available/unlocked sections change (e.g. SLP <-> Appeal, or IA becomes locked/removed)
  const unlockedKey = sections.map((s) => `${s.id}:${s.locked ? "L" : "U"}`).join("|");
  const defaultOpenKey = (defaultOpen || []).join("|");
  const defaultOrderKey = (defaultOrder || []).join("|");

  const handleResetDefaultPanes = useCallback(() => {
    setOpenPanes(buildInitialPanes(sections, defaultOrder, defaultOpen));
    setMaximizedSection(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlockedKey, defaultOrderKey, defaultOpenKey]);

  useEffect(() => {
    const unlockedIds = new Set(sections.filter((s) => !s.locked).map((s) => s.id));
    setOpenPanes((prev) => {
      const valid = prev.filter((id, idx) => unlockedIds.has(id) && prev.indexOf(id) === idx);
      if (valid.length === prev.length && (valid.length > 0 || unlockedIds.size === 0)) return prev;
      if (valid.length > 0) return valid;
      return buildInitialPanes(sections, defaultOrder, defaultOpen);
    });
    setMaximizedSection((prev) => (prev && unlockedIds.has(prev) ? prev : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlockedKey]);

  // Auto-open newly added custom IA/MA/CM when signalled
  const lastAutoOpenSeqRef = useRef<number>(-1);
  useEffect(() => {
    if (!autoOpenSignal || autoOpenSignal.seq === lastAutoOpenSeqRef.current) return;
    lastAutoOpenSeqRef.current = autoOpenSignal.seq;
    const target = sections.find((s) => s.id === autoOpenSignal.id && !s.locked);
    if (!target) return;
    setOpenPanes((prev) => (prev.includes(target.id) ? prev : [...prev, target.id]));
    setMaximizedSection(null);
    flashSection(target.id);
  }, [autoOpenSignal, sections, flashSection]);

  // Reset panes cleanly to defaults whenever a new or different project is loaded
  useEffect(() => {
    const onProjectReset = () => {
      setOpenPanes(buildInitialPanes(sections, defaultOrder, defaultOpen));
      setMaximizedSection(null);
    };
    window.addEventListener("drafto-reset-history", onProjectReset);
    return () => window.removeEventListener("drafto-reset-history", onProjectReset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlockedKey, defaultOrderKey, defaultOpenKey]);

  // Find & Replace navigation: ensure target section is toggled ON
  useEffect(() => {
    if (!revealTab) return;
    const applyPending = () => {
      const p = getPendingReveal();
      if (!p || p.tab !== revealTab) return;
      const rawTarget = revealField === "subSection" ? p.subSection : p.section;
      if (!rawTarget) return;
      const sec = rawTarget as T;
      if (!sections.some((s) => s.id === sec && !s.locked)) return;
      setOpenPanes((prev) => (prev.includes(sec) ? prev : [...prev, sec]));
      setMaximizedSection(null);
    };
    window.addEventListener(FIND_REVEAL_EVENT, applyPending);
    applyPending();
    return () => window.removeEventListener(FIND_REVEAL_EVENT, applyPending);
  }, [revealTab, revealField, sections]);

  // Pure toggle pill click: active -> close (keep >= 1 open); inactive -> open new pane!
  const handleTogglePill = useCallback(
    (secId: T) => {
      const meta = sections.find((s) => s.id === secId);
      if (meta?.locked) return;

      if (maximizedSection !== null) {
        if (maximizedSection === secId) {
          setMaximizedSection(null);
        } else {
          setOpenPanes((prev) => (prev.includes(secId) ? prev : [...prev, secId]));
          setMaximizedSection(secId);
        }
        return;
      }

      if (openPanes.includes(secId)) {
        if (openPanes.length <= 1) {
          flashSection(secId);
          return;
        }
        setOpenPanes((prev) => prev.filter((id) => id !== secId));
      } else {
        setOpenPanes((prev) => [...prev, secId]);
        flashSection(secId);
      }
    },
    [sections, maximizedSection, openPanes, flashSection]
  );

  const handleClosePane = useCallback((secId: T) => {
    setOpenPanes((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((id) => id !== secId);
    });
    setMaximizedSection((prev) => (prev === secId ? null : prev));
  }, []);

  // ── Drag-and-Drop Handlers (reorder headers or drop pill onto pane) ────────
  const handlePillDragStart = (sec: WorkspaceSectionDef<T>) => (e: React.DragEvent) => {
    if (sec.locked) {
      e.preventDefault();
      return;
    }
    const payload: DragPayload<T> = { source: "pill", section: sec.id };
    dragPayloadRef.current = payload;
    setDragPayload(payload);
    e.dataTransfer.setData(DND_MIME, sec.id);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleHeaderDragStart = (paneIndex: number, secId: T) => (e: React.DragEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, [role='combobox'], input, textarea")) {
      e.preventDefault();
      return;
    }
    const payload: DragPayload<T> = { source: "pane", paneIndex, section: secId };
    dragPayloadRef.current = payload;
    setDragPayload(payload);
    e.dataTransfer.setData(DND_MIME, secId);
    e.dataTransfer.effectAllowed = "move";
  };

  const clearDrag = useCallback(() => {
    dragPayloadRef.current = null;
    setDragPayload(null);
    setDropPaneIndex(null);
  }, []);

  const handlePaneDragOver = (paneIndex: number) => (e: React.DragEvent) => {
    const active = dragPayloadRef.current;
    if (!active) return;
    if (active.source === "pane" && active.paneIndex === paneIndex) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDropPaneIndex((prev) => (prev === paneIndex ? prev : paneIndex));
  };

  const handlePaneDrop = (paneIndex: number) => (e: React.DragEvent) => {
    const active = dragPayloadRef.current;
    if (!active) return;
    e.preventDefault();
    e.stopPropagation();

    const draggedSec = active.section;
    if (active.source === "pane") {
      const fromIdx = active.paneIndex;
      if (fromIdx !== paneIndex) {
        setOpenPanes((prev) => {
          const next = [...prev];
          const tmp = next[fromIdx];
          next[fromIdx] = next[paneIndex];
          next[paneIndex] = tmp;
          return next;
        });
        flashSection(draggedSec);
      }
    } else {
      setOpenPanes((prev) => {
        const existingIdx = prev.indexOf(draggedSec);
        if (existingIdx !== -1) {
          if (existingIdx === paneIndex) return prev;
          const next = [...prev];
          const tmp = next[existingIdx];
          next[existingIdx] = next[paneIndex];
          next[paneIndex] = tmp;
          return next;
        }
        const next = [...prev];
        next.splice(paneIndex, 0, draggedSec);
        return next;
      });
      setMaximizedSection(null);
      flashSection(draggedSec);
    }
    clearDrag();
  };

  const draggedLabel = useMemo(() => {
    if (!dragPayload) return "";
    return sections.find((s) => s.id === dragPayload.section)?.label ?? dragPayload.section;
  }, [dragPayload, sections]);

  const { panelSizes, minPanelSize } = useMemo(() => {
    const n = openPanes.length;
    if (n <= 1) return { panelSizes: [100], minPanelSize: 100 };
    if (n === 2) return { panelSizes: [52, 48], minPanelSize: 18 };
    if (n === 3) return { panelSizes: [36, 32, 32], minPanelSize: 14 };
    const base = Math.floor(100 / n);
    const rem = 100 - base * n;
    const sizes = Array.from({ length: n }, (_, i) => (i === 0 ? base + rem : base));
    const minSz = Math.max(6, Math.min(12, Math.floor(85 / n)));
    return { panelSizes: sizes, minPanelSize: minSz };
  }, [openPanes.length]);

  const panelGroupRef = useRef<ImperativePanelGroupHandle | null>(null);
  const openPanesSignature = openPanes.join("|");

  // Imperatively rebalance panel widths when panes are added, removed, or reordered
  // WITHOUT changing the ResizablePanelGroup key — keeping every already-open pane
  // mounted in place (no TipTap destroy/remount, no scroll-position loss, ~20 ms toggle).
  useLayoutEffect(() => {
    if (maximizedSection !== null || openPanes.length === 0) return;
    try {
      panelGroupRef.current?.setLayout(panelSizes);
    } catch {
      /* panel group may still be registering a newly added panel on this tick */
    }
  }, [openPanesSignature, maximizedSection, panelSizes]);

  const renderPillButton = (sec: WorkspaceSectionDef<T>, vertical: boolean) => {
    const isLocked = Boolean(sec.locked);
    const isOpen = !isLocked && openPanes.includes(sec.id);
    const isMax = !isLocked && maximizedSection === sec.id;
    const isActiveVisual = maximizedSection !== null ? isMax : isOpen;
    const isNotIncluded = sec.included === false && !isLocked;
    const isDraggingThis = dragPayload?.source === "pill" && dragPayload.section === sec.id;

    return (
      <button
        key={sec.id}
        type="button"
        data-ro-nav={!isLocked ? "" : undefined}
        data-section-pill={sec.id}
        data-pill-active={isActiveVisual ? "true" : "false"}
        data-pill-locked={isLocked ? "true" : "false"}
        aria-pressed={isLocked ? undefined : isActiveVisual}
        aria-disabled={isLocked || undefined}
        disabled={isLocked}
        draggable={!isLocked}
        onDragStart={handlePillDragStart(sec)}
        onDragEnd={clearDrag}
        onClick={() => handleTogglePill(sec.id)}
        title={
          isLocked
            ? sec.lockedReason || `${sec.label} (not applicable)`
            : isActiveVisual
            ? openPanes.length === 1 && maximizedSection === null
              ? `${sec.label} (only open pane)`
              : `Click to hide ${sec.label}, or drag onto a pane to reorder`
            : isNotIncluded
            ? `${sec.label} (optional — not currently included in paper-book; click to open & configure)`
            : `Click to open ${sec.label} alongside open panes, or drag onto a specific pane`
        }
        className={cn(
          "group inline-flex items-center rounded border transition-all select-none",
          vertical
            ? "w-full gap-1.5 px-2 py-1 text-left text-xs"
            : "h-[22px] gap-1 px-1.5 text-[10.5px] whitespace-nowrap shrink-0",
          isLocked
            ? "border-transparent bg-transparent text-muted-foreground/45 opacity-55 cursor-not-allowed"
            : isActiveVisual
            ? "border-primary/50 bg-primary/12 text-primary dark:bg-primary/25 dark:text-indigo-200 font-semibold shadow-xs cursor-pointer"
            : isNotIncluded
            ? "border-dashed border-border/60 bg-transparent text-muted-foreground/75 hover:text-foreground hover:bg-background/80 font-normal cursor-pointer"
            : "border-transparent bg-transparent text-muted-foreground hover:text-foreground hover:bg-background/80 hover:border-border/60 font-medium cursor-pointer",
          isDraggingThis && "opacity-50"
        )}
      >
        {isLocked ? (
          <Lock className="h-2.5 w-2.5 shrink-0 opacity-70" aria-hidden="true" />
        ) : (
          <span
            className={cn(
              "rounded-full shrink-0 transition-colors",
              vertical ? "h-2 w-2" : "h-1.5 w-1.5",
              sec.active ? "bg-green-500" : "bg-muted-foreground/35"
            )}
          />
        )}
        <span className={cn("leading-tight", vertical ? "truncate flex-1" : "max-w-[170px] truncate")}>
          {sec.label}
        </span>
        {sec.badge && !isLocked && (
          <span
            className={cn(
              "text-[9.5px] tabular-nums shrink-0",
              isActiveVisual ? "text-primary/80 dark:text-indigo-200/80" : "text-muted-foreground/80"
            )}
          >
            {sec.badge}
          </span>
        )}
      </button>
    );
  };

  const innerContent = (
    <div className={cn("flex flex-col min-w-0", heightClass)}>
      {/* Single Combined Top Bar: Compact Toggle Pills (Option A) OR Left Rail Toggle + Optional Formatting Toolbar */}
      <div
        data-combined-top-bar
        className="flex flex-wrap items-center justify-between gap-1 mb-1 min-w-0"
      >
        <div className="flex items-center gap-1 min-w-0 max-w-full flex-wrap">
          {barPosition === "top" ? (
            <div
              role="group"
              aria-label={ariaLabel}
              data-section-bar-position="top"
              className="inline-flex items-center gap-0.5 rounded-md border border-border/70 bg-muted/35 dark:bg-muted/20 p-0.5 min-w-0 max-w-full"
            >
              <div className="flex items-center gap-0.5 min-w-0 overflow-x-auto">
                {sections.map((sec) => renderPillButton(sec, false))}
              </div>
              {pillBarExtra && (
                <>
                  <span className="h-3.5 w-px bg-border/60 mx-0.5 shrink-0" aria-hidden="true" />
                  <div className="shrink-0 flex items-center">{pillBarExtra}</div>
                </>
              )}
              <span className="h-3.5 w-px bg-border/60 mx-0.5 shrink-0" aria-hidden="true" />
              <div className="shrink-0 flex items-center">
                <LayoutSettingsPopover
                  position={barPosition}
                  onChangePosition={handleChangeBarPosition}
                  onResetDefault={handleResetDefaultPanes}
                />
              </div>
            </div>
          ) : (
            <Button
              type="button"
              data-ro-nav
              variant="outline"
              size="sm"
              onClick={toggleRail}
              className="h-7 text-xs gap-1.5 px-2 font-medium cursor-pointer select-none shrink-0"
              title={railOpen ? "Hide section rail" : "Show section rail"}
              aria-expanded={railOpen}
              aria-label={railOpen ? "Hide section rail" : "Show section rail"}
            >
              {railOpen ? (
                <PanelLeftClose className="h-3.5 w-3.5 text-muted-foreground" />
              ) : (
                <PanelLeftOpen className="h-3.5 w-3.5 text-primary" />
              )}
              <span>Sections</span>
              {!railOpen && (
                <span className="ml-0.5 rounded bg-primary/15 px-1 text-[10px] font-semibold text-primary tabular-nums">
                  {openPanes.length}
                </span>
              )}
            </Button>
          )}

          {topBarLeft}
        </div>

        {showToolbar ? <EditorToolbar /> : topBarRight}
      </div>

      {/* Workspace Row: Optional Left Rail (Mode B) + Auto-Squeezing Panes */}
      <div className="flex flex-1 min-h-0 min-w-0 gap-1.5">
        {barPosition === "left" && railOpen && (
          <aside
            aria-label={ariaLabel}
            data-section-bar-position="left"
            className="w-[172px] shrink-0 rounded-lg border bg-muted/25 dark:bg-muted/15 flex flex-col min-h-0 select-none"
          >
            <div className="flex items-center justify-between px-2 pt-1.5 pb-1 border-b border-border/50">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Sections
              </span>
              <LayoutSettingsPopover
                position={barPosition}
                onChangePosition={handleChangeBarPosition}
                onResetDefault={handleResetDefaultPanes}
              />
            </div>

            <div className="flex-1 overflow-y-auto p-1 space-y-0.5">
              {sections.map((sec) => renderPillButton(sec, true))}
            </div>

            {pillBarExtra && (
              <div className="border-t border-border/50 p-1.5 flex items-center justify-center">
                {pillBarExtra}
              </div>
            )}

            <div className="border-t border-border/50 px-2 py-1.5">
              <p className="text-[10px] leading-tight text-muted-foreground/75">
                Toggle pills to open or close panes. Drag headers to reorder.
              </p>
            </div>
          </aside>
        )}

        {/* Panes Canvas */}
        <div className="flex flex-1 min-w-0 min-h-0">
          {openPanes.length === 0 ? (
            <div className="flex-1 rounded-lg border bg-card flex items-center justify-center p-6 text-center">
              {emptyState || (
                <p className="text-xs text-muted-foreground">
                  No sections active yet. Toggle a pill above or add a custom item.
                </p>
              )}
            </div>
          ) : maximizedSection !== null ? (
            <div
              data-pane-index={0}
              data-pane-section={maximizedSection}
              onDragOver={handlePaneDragOver(0)}
              onDragLeave={() => setDropPaneIndex(null)}
              onDrop={handlePaneDrop(0)}
              className={cn(
                "relative flex-1 rounded-lg border p-1.5 flex flex-col min-h-0 min-w-0 bg-card transition-shadow",
                dropPaneIndex === 0 && "ring-2 ring-primary ring-inset"
              )}
            >
              <PaneHeader
                paneCount={1}
                section={maximizedSection}
                sections={sections}
                isMaximized={true}
                canDragHeader={false}
                onToggleMaximize={() => setMaximizedSection(null)}
                onHeaderDragStart={() => {}}
                onHeaderDragEnd={clearDrag}
                extraRight={paneHeaderRight?.(maximizedSection)}
              />
              <div
                key={maximizedSection}
                className={cn("flex-1 overflow-auto min-h-0 min-w-0", paneContentClass)}
              >
                {renderSection(maximizedSection)}
              </div>
              {dropPaneIndex === 0 && (
                <div className="pointer-events-none absolute inset-1.5 rounded-md border-2 border-dashed border-primary bg-primary/10 flex items-center justify-center z-20">
                  <span className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground shadow">
                    Drop to open {draggedLabel}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <ResizablePanelGroup
              ref={panelGroupRef}
              id={workspaceId}
              direction="horizontal"
              className="flex-1 rounded-lg border overflow-hidden min-w-0 bg-card"
            >
              {openPanes.map((secId, idx) => {
                const isDropHere = dropPaneIndex === idx;
                const isFlashed = flashedSection === secId;
                return (
                  <React.Fragment key={secId}>
                    {idx > 0 && <ResizableHandle withHandle />}
                    <ResizablePanel
                      id={`${workspaceId}-${secId}`}
                      order={idx + 1}
                      defaultSize={panelSizes[idx]}
                      minSize={minPanelSize}
                      className="min-w-0 overflow-hidden"
                    >
                      <div
                        data-pane-index={idx}
                        data-pane-section={secId}
                        onDragOver={handlePaneDragOver(idx)}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                            setDropPaneIndex((prev) => (prev === idx ? null : prev));
                          }
                        }}
                        onDrop={handlePaneDrop(idx)}
                        className={cn(
                          "relative flex flex-col h-full p-1.5 min-w-0 overflow-hidden transition-shadow",
                          isFlashed && "ring-2 ring-primary/60 ring-inset rounded-sm",
                          isDropHere && "ring-2 ring-primary ring-inset rounded-sm"
                        )}
                      >
                        <PaneHeader
                          paneCount={openPanes.length}
                          section={secId}
                          sections={sections}
                          isMaximized={false}
                          canDragHeader={openPanes.length > 1}
                          onToggleMaximize={() => setMaximizedSection(secId)}
                          onClosePane={openPanes.length > 1 ? () => handleClosePane(secId) : undefined}
                          onHeaderDragStart={handleHeaderDragStart(idx, secId)}
                          onHeaderDragEnd={clearDrag}
                          extraRight={paneHeaderRight?.(secId)}
                        />
                        <div
                          className={cn("flex-1 overflow-auto min-h-0 min-w-0", paneContentClass)}
                        >
                          {renderSection(secId)}
                        </div>
                        {isDropHere && (
                          <div className="pointer-events-none absolute inset-1.5 rounded-md border-2 border-dashed border-primary bg-primary/10 flex items-center justify-center z-20">
                            <span className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground shadow">
                              {dragPayload?.source === "pane"
                                ? `Swap with ${sections.find((s) => s.id === secId)?.label || secId}`
                                : `Place ${draggedLabel} here`}
                            </span>
                          </div>
                        )}
                      </div>
                    </ResizablePanel>
                  </React.Fragment>
                );
              })}
            </ResizablePanelGroup>
          )}
        </div>
      </div>
    </div>
  );

  return showToolbar ? <EditorProvider>{innerContent}</EditorProvider> : innerContent;
}
