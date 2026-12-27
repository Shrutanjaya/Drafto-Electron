"use client";

import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  Building2,
  Clock,
  FilePenLine,
  FilePlus2,
  FileText,
  FolderOpen,
  Gavel,
  Landmark,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Scale,
  Search,
  Settings,
  User,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SettingsDialog, getSettings } from "@/components/dialogs/settings-dialog";
import { NotificationsPopover } from "@/components/custom/notifications-popover";
import { useAuthContext } from "@/providers/auth-provider";
import {
  useCanDraft,
  useEntitlement,
  useHasFreeForumSlot,
} from "@/providers/entitlement-provider";
import type { CourtType } from "@/lib/entitlement/entitlement";
import type { DraftoProject } from "@/lib/schema";
import { OA_ENABLED } from "@/lib/oa/oa-enabled";
import { WP_ENABLED } from "@/lib/wp/wp-enabled";
import {
  getRecentProjects,
  removeRecentProject,
} from "@/lib/recent-projects";
import { stemOf } from "@/lib/project-name";
import { cn } from "@/lib/utils";

interface WelcomeHubProps {
  onOpenPath: (filePath: string) => void;
  onOpenFile: (file: File) => void;
  onNewProject: (courtType: DraftoProject["courtType"]) => void;
}

interface HubProjectItem {
  name: string;
  fileName: string;
  path: string;
  modifiedDate: string;
  parties?: string;
  caseNumber?: string;
  courtType: CourtType;
}

type ForumFilter = "ALL" | "SC" | "HC-DEL" | "CAT" | "OTHER";

function inferCourtType(fileNameOrPath: string, rawCourtType?: string): CourtType {
  const valid: CourtType[] = [
    "SLP",
    "Appeal",
    "WritPetitionSC",
    "WritPetitionPIL",
    "WritPetitionDHC",
    "OriginalApplicationCAT",
    "CustomCourt",
    "ExistingMatterFiling",
  ];
  if (rawCourtType && (valid as string[]).includes(rawCourtType)) {
    return rawCourtType as CourtType;
  }
  const lower = fileNameOrPath.toLowerCase();
  if (lower.endsWith(".scappeal")) return "Appeal";
  if (lower.endsWith(".scwp")) return "WritPetitionSC";
  if (lower.endsWith(".scpil")) return "WritPetitionPIL";
  if (lower.endsWith(".dhcwp")) return "WritPetitionDHC";
  if (lower.endsWith(".catoa")) return "OriginalApplicationCAT";
  if (lower.endsWith(".custom")) return "CustomCourt";
  if (lower.endsWith(".filing")) return "ExistingMatterFiling";
  return "SLP";
}

function badgesForCourtType(ct: CourtType): {
  forumKey: ForumFilter;
  courtLabel: string;
  courtClass: string;
  petitionLabel: string;
} {
  switch (ct) {
    case "Appeal":
      return {
        forumKey: "SC",
        courtLabel: "Supreme Court",
        courtClass: "bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/60",
        petitionLabel: "Appeal",
      };
    case "WritPetitionSC":
      return {
        forumKey: "SC",
        courtLabel: "Supreme Court",
        courtClass: "bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/60",
        petitionLabel: "Writ Petition",
      };
    case "WritPetitionPIL":
      return {
        forumKey: "SC",
        courtLabel: "Supreme Court",
        courtClass: "bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/60",
        petitionLabel: "PIL Writ",
      };
    case "WritPetitionDHC":
      return {
        forumKey: "HC-DEL",
        courtLabel: "Delhi HC",
        courtClass: "bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800/60",
        petitionLabel: "Writ Petition",
      };
    case "OriginalApplicationCAT":
      return {
        forumKey: "CAT",
        courtLabel: "CAT",
        courtClass: "bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/60",
        petitionLabel: "Original Application",
      };
    case "CustomCourt":
      return {
        forumKey: "OTHER",
        courtLabel: "Custom Court",
        courtClass: "bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800/60",
        petitionLabel: "Custom Petition",
      };
    case "ExistingMatterFiling":
      return {
        forumKey: "OTHER",
        courtLabel: "Existing Matter",
        courtClass: "bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/60",
        petitionLabel: "Filing",
      };
    case "SLP":
    default:
      return {
        forumKey: "SC",
        courtLabel: "Supreme Court",
        courtClass: "bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/60",
        petitionLabel: "SLP",
      };
  }
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").toLowerCase();
}

function parentFolderName(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length < 2) return "";
  return parts[parts.length - 2];
}

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ms).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: new Date(ms).getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });
}

interface DraftTypeCard {
  courtType: CourtType;
  icon: typeof Scale;
  title: string;
  subtitle: string;
  beta?: boolean;
}

const SC_CARDS: DraftTypeCard[] = [
  {
    courtType: "SLP",
    icon: Scale,
    title: "Special Leave Petition",
    subtitle: "Article 136 of the Constitution",
  },
  {
    courtType: "Appeal",
    icon: Scale,
    title: "Appeal",
    subtitle: "Statutory right of appeal",
    beta: true,
  },
  {
    courtType: "WritPetitionSC",
    icon: Scale,
    title: "Writ Petition",
    subtitle: "Article 32 of the Constitution",
    beta: true,
  },
  {
    courtType: "WritPetitionPIL",
    icon: Scale,
    title: "Writ Petition (PIL)",
    subtitle: "Public interest litigation (Art. 32)",
    beta: true,
  },
];

const DHC_CARD: DraftTypeCard = {
  courtType: "WritPetitionDHC",
  icon: Landmark,
  title: "Writ Petition",
  subtitle: "Article 226 / 227 of the Constitution",
  beta: true,
};

const CAT_CARD: DraftTypeCard = {
  courtType: "OriginalApplicationCAT",
  icon: Building2,
  title: "Original Application",
  subtitle: "All 33 Principal, Regular & Circuit Benches",
  beta: true,
};

const CUSTOM_COURT_CARD: DraftTypeCard = {
  courtType: "CustomCourt",
  icon: Gavel,
  title: "Custom Court / Petition",
  subtitle: "Any High Court, Tribunal, Commission, or Authority",
  beta: true,
};

const EXISTING_FILING_CARD: DraftTypeCard = {
  courtType: "ExistingMatterFiling",
  icon: FilePenLine,
  title: "Filing in an Existing Matter",
  subtitle: "IA, Counter-Affidavit, Rejoinder, Addl. Affidavit, Written Submissions",
  beta: true,
};

const BetaChip = () => (
  <span className="rounded bg-amber-100 px-1 py-0.5 text-[8.5px] font-bold uppercase tracking-wider text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
    Beta
  </span>
);

export function WelcomeHub({ onOpenPath, onOpenFile, onNewProject }: WelcomeHubProps) {
  const { user, signOut } = useAuthContext();
  const { openManageSubscription } = useEntitlement();
  const hasFreeSlot = useHasFreeForumSlot();

  const canDraftSlp = useCanDraft("SLP");
  const canDraftAppeal = useCanDraft("Appeal");
  const canDraftScWp = useCanDraft("WritPetitionSC");
  const canDraftPil = useCanDraft("WritPetitionPIL");
  const canDraftWp = useCanDraft("WritPetitionDHC");
  const canDraftOa = useCanDraft("OriginalApplicationCAT");
  const canDraftCustom = useCanDraft("CustomCourt");
  const canDraftFiling = useCanDraft("ExistingMatterFiling");
  const allowed: Record<CourtType, boolean> = {
    SLP: canDraftSlp,
    Appeal: canDraftAppeal,
    WritPetitionSC: canDraftScWp,
    WritPetitionPIL: canDraftPil,
    WritPetitionDHC: canDraftWp,
    OriginalApplicationCAT: canDraftOa,
    CustomCourt: canDraftCustom,
    ExistingMatterFiling: canDraftFiling,
  };

  const [recentItems, setRecentItems] = useState<HubProjectItem[]>([]);
  const [folderItems, setFolderItems] = useState<HubProjectItem[]>([]);
  const [folderLabel, setFolderLabel] = useState<string>("Saved Projects");
  const [defaultFolderPath, setDefaultFolderPath] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [search, setSearch] = useState<string>("");
  const [forumFilter, setForumFilter] = useState<ForumFilter>("ALL");
  const [updateAvailable, setUpdateAvailable] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const settings = getSettings();
      const customFolder = (settings.defaultDraftoPath || "").trim();
      setDefaultFolderPath(customFolder);
      setFolderLabel(
        customFolder
          ? customFolder.split(/[\\/]/).filter(Boolean).pop() || customFolder
          : "Drafto Projects Folder"
      );

      if (window.electron) {
        const [electronRecents, folderFiles] = await Promise.all([
          window.electron.getRecentFiles?.().catch(() => []) ?? [],
          customFolder && window.electron.listDraftoFilesFromPath
            ? window.electron.listDraftoFilesFromPath(customFolder).catch(() => [])
            : window.electron.listDraftoFiles?.().catch(() => []) ?? [],
        ]);

        // Merge Electron recents (authoritative metadata + existsSync) with any
        // localStorage recents that Electron hasn't indexed yet.
        const seenRecent = new Set<string>();
        const mergedRecents: HubProjectItem[] = [];

        for (const f of electronRecents || []) {
          const norm = normalizePath(f.path);
          if (seenRecent.has(norm)) continue;
          seenRecent.add(norm);
          mergedRecents.push({
            name: f.name || stemOf(f.path),
            fileName: f.fileName,
            path: f.path,
            modifiedDate: f.modifiedDate,
            parties: f.parties,
            caseNumber: f.caseNumber,
            courtType: inferCourtType(f.fileName || f.path, f.courtType),
          });
        }

        for (const rp of getRecentProjects()) {
          const norm = normalizePath(rp.path);
          if (seenRecent.has(norm)) continue;
          if (window.electron.pathExists) {
            const ok = await window.electron.pathExists(rp.path).catch(() => false);
            if (!ok) continue;
          }
          seenRecent.add(norm);
          mergedRecents.push({
            name: stemOf(rp.path),
            fileName: rp.name,
            path: rp.path,
            modifiedDate: new Date(rp.at || Date.now()).toISOString(),
            courtType: inferCourtType(rp.path),
          });
        }

        setRecentItems(mergedRecents.slice(0, 12));

        // Other projects in default save folder, excluding anything already in Recent
        const otherFolderItems: HubProjectItem[] = [];
        for (const f of folderFiles || []) {
          const norm = normalizePath(f.path);
          if (seenRecent.has(norm)) continue;
          otherFolderItems.push({
            name: f.name || stemOf(f.path),
            fileName: f.fileName,
            path: f.path,
            modifiedDate: f.modifiedDate,
            parties: f.parties,
            caseNumber: f.caseNumber,
            courtType: inferCourtType(f.fileName || f.path, f.courtType),
          });
        }
        setFolderItems(otherFolderItems);
      } else {
        setRecentItems([]);
        setFolderItems([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    const onRefresh = () => {
      void loadProjects();
    };
    window.addEventListener("drafto-recent-projects-changed", onRefresh);
    window.addEventListener("drafto-settings-changed", onRefresh);
    return () => {
      window.removeEventListener("drafto-recent-projects-changed", onRefresh);
      window.removeEventListener("drafto-settings-changed", onRefresh);
    };
  }, [loadProjects]);

  // Check auto-update indicator in header settings icon
  useEffect(() => {
    if (!window.electron) return;
    window.electron.auGetState?.().then((state: { status: string }) => {
      if (state?.status === "available" || state?.status === "downloading" || state?.status === "downloaded") {
        setUpdateAvailable(true);
      }
    });
    const offAvail = window.electron.onAuUpdateAvailable?.(() => setUpdateAvailable(true));
    const offDone = window.electron.onAuUpdateDownloaded?.(() => setUpdateAvailable(true));
    return () => {
      if (typeof offAvail === "function") offAvail();
      if (typeof offDone === "function") offDone();
    };
  }, []);

  const matchesFilter = useCallback(
    (item: HubProjectItem) => {
      const badge = badgesForCourtType(item.courtType);
      if (forumFilter !== "ALL" && badge.forumKey !== forumFilter) return false;
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.parties || "").toLowerCase().includes(q) ||
        (item.caseNumber || "").toLowerCase().includes(q) ||
        badge.courtLabel.toLowerCase().includes(q) ||
        badge.petitionLabel.toLowerCase().includes(q)
      );
    },
    [forumFilter, search]
  );

  const filteredRecent = useMemo(() => recentItems.filter(matchesFilter), [recentItems, matchesFilter]);
  const filteredFolder = useMemo(() => folderItems.filter(matchesFilter), [folderItems, matchesFilter]);

  const handleRemoveRecent = async (e: React.MouseEvent, filePath: string) => {
    e.stopPropagation();
    removeRecentProject(filePath);
    if (window.electron?.removeRecentFile) {
      await window.electron.removeRecentFile(filePath).catch(() => {});
    }
    setRecentItems((prev) => prev.filter((item) => normalizePath(item.path) !== normalizePath(filePath)));
    void loadProjects();
  };

  const handleBrowseDisk = async () => {
    if (window.electron?.openDraftoFileDialog) {
      const fp = await window.electron.openDraftoFileDialog();
      if (fp) onOpenPath(fp);
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleBrowserFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onOpenFile(file);
      e.target.value = "";
    }
  };

  const handleOpenDefaultFolder = () => {
    if (defaultFolderPath && window.electron?.openFolderPath) {
      window.electron.openFolderPath(defaultFolderPath);
    } else if (window.electron?.openProjectsFolder) {
      window.electron.openProjectsFolder();
    }
  };

  const firstName = useMemo(() => {
    const raw = (user?.displayName || "").trim();
    if (!raw) return "";
    return raw.split(/\s+/)[0];
  }, [user?.displayName]);

  const renderProjectRow = (item: HubProjectItem, isRecent: boolean) => {
    const badge = badgesForCourtType(item.courtType);
    const folder = parentFolderName(item.path);
    const relTime = formatRelativeTime(item.modifiedDate);

    return (
      <div
        key={item.path}
        role="button"
        tabIndex={0}
        onClick={() => onOpenPath(item.path)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenPath(item.path);
          }
        }}
        title={item.path}
        className="group flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-card px-3.5 py-2.5 text-left transition-all hover:border-primary/45 hover:bg-accent/30 hover:shadow-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted/70 text-primary/80 group-hover:bg-primary/10 group-hover:text-primary transition-colors">
            <FileText className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-foreground leading-tight">
                {item.name}
              </span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none",
                  badge.courtClass
                )}
              >
                {badge.courtLabel}
              </span>
              <span className="inline-flex shrink-0 items-center rounded-full border border-border/70 bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
                {badge.petitionLabel}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              {item.parties && (
                <span className="truncate max-w-[340px]">{item.parties}</span>
              )}
              {item.parties && item.caseNumber && (
                <span className="text-border">•</span>
              )}
              {item.parties && !item.caseNumber && folder && (
                <span className="hidden sm:inline text-border">•</span>
              )}
              {item.caseNumber && (
                <span className="truncate max-w-[160px]">{item.caseNumber}</span>
              )}
              {!item.parties && !item.caseNumber && folder && (
                <span className="truncate max-w-[260px] opacity-80">in {folder}</span>
              )}
              {(item.parties || item.caseNumber) && folder && (
                <>
                  {item.caseNumber && <span className="hidden sm:inline text-border">•</span>}
                  <span className="hidden sm:inline truncate max-w-[140px] opacity-75">
                    {folder}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {relTime && (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
              <Clock className="h-3 w-3 opacity-60" />
              {relTime}
            </span>
          )}
          {window.electron?.revealFilePath && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                window.electron?.revealFilePath?.(item.path);
              }}
              title="Show in folder"
              className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          )}
          {isRecent && (
            <button
              type="button"
              onClick={(e) => handleRemoveRecent(e, item.path)}
              title="Remove from recent list"
              className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-destructive group-hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderDraftCard = (o: DraftTypeCard) => {
    const Icon = o.icon;
    const unlocked = allowed[o.courtType];

    if (unlocked) {
      return (
        <button
          key={o.courtType}
          type="button"
          onClick={() => onNewProject(o.courtType)}
          className="group flex w-full flex-col items-start gap-0.5 rounded-lg border border-border/70 bg-background px-3 py-2 text-left transition-all hover:border-primary/50 hover:bg-accent/40 hover:shadow-xs cursor-pointer"
        >
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground leading-snug">
            <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary transition-colors" />
            <span>{o.title}</span>
            {o.beta && <BetaChip />}
          </span>
          <span className="text-[11px] text-muted-foreground leading-tight pl-5">
            {o.subtitle}
          </span>
        </button>
      );
    }

    return (
      <div
        key={o.courtType}
        className="flex w-full flex-col items-start gap-0.5 rounded-lg border border-dashed border-border/70 bg-muted/20 px-3 py-2 text-left opacity-75"
      >
        <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground leading-snug">
          <Icon className="h-3.5 w-3.5 shrink-0" />
          <span>{o.title}</span>
          {o.beta && <BetaChip />}
        </span>
        <span className="text-[11px] text-muted-foreground leading-tight pl-5">
          {o.subtitle}
        </span>
        <button
          type="button"
          onClick={openManageSubscription}
          className="mt-1 ml-5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold text-primary transition hover:bg-accent"
        >
          <Lock className="h-2.5 w-2.5 shrink-0" />
          {hasFreeSlot ? "Add this court" : "Upgrade to access"}
        </button>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-muted/20">
      {/* Minimal Welcome Header */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b bg-card px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <img src="./drafto-logo.png" alt="Drafto Logo" className="h-7 w-auto" />
            <h1 className="text-base font-bold tracking-tight" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
              Drafto
            </h1>
          </div>
          <span className="hidden sm:inline-block h-4 w-px bg-border" />
          <span className="hidden sm:inline-block text-xs text-muted-foreground">
            {firstName ? `Welcome back, ${firstName}` : "Welcome back"}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <NotificationsPopover />
          <SettingsDialog>
            <Button variant="ghost" size="sm" className="relative" title="Settings">
              <Settings className="h-4 w-4" />
              {updateAvailable && (
                <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-orange-500" />
              )}
            </Button>
          </SettingsDialog>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" title="Account">
                <User className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{user?.displayName || user?.email}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => signOut()}>
                <LogOut className="mr-2 h-4 w-4" />
                Sign Out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Main Two-Column Hub */}
      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px] items-start">
          {/* Left Column: Search + Recent + Default Save Folder */}
          <div className="min-w-0 space-y-5">
            {/* Search & Actions Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by name, party, or case no…"
                  className="h-9 bg-card pl-8 pr-8 text-xs"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                    title="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleBrowseDisk}
                className="h-9 gap-1.5 bg-card text-xs"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Open from Disk…
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void loadProjects()}
                className="h-9 w-9 text-muted-foreground"
                title="Refresh project list"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              </Button>
            </div>

            {/* Court Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "ALL", label: "All Courts" },
                  { id: "SC", label: "Supreme Court" },
                  { id: "HC-DEL", label: "Delhi HC" },
                  ...(OA_ENABLED ? [{ id: "CAT", label: "CAT" }] : []),
                  { id: "OTHER", label: "Custom & Filings" },
                ] as Array<{ id: ForumFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setForumFilter(tab.id)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                    forumFilter === tab.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border/70 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border bg-card py-14 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading your projects…</span>
              </div>
            ) : (
              <>
                {/* Section 1: Recent Projects */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Recent Projects
                    </h2>
                    {filteredRecent.length > 0 && (
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {filteredRecent.length}
                      </span>
                    )}
                  </div>

                  {filteredRecent.length === 0 ? (
                    <div className="rounded-xl border border-dashed bg-card/60 px-4 py-7 text-center text-xs text-muted-foreground">
                      {recentItems.length === 0
                        ? "No recent projects yet. Pick a petition type on the right to start your first draft, or open an existing file from disk."
                        : "No recent projects match your current search or court filter."}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredRecent.map((item) => renderProjectRow(item, true))}
                    </div>
                  )}
                </section>

                {/* Section 2: Other Projects in Default Save Folder */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground truncate">
                        Other Projects in {folderLabel}
                      </h2>
                      {filteredFolder.length > 0 && (
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          ({filteredFolder.length})
                        </span>
                      )}
                    </div>
                    {window.electron && (
                      <button
                        type="button"
                        onClick={handleOpenDefaultFolder}
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary/80 hover:text-primary hover:underline cursor-pointer"
                      >
                        <FolderOpen className="h-3 w-3" />
                        Open Folder
                      </button>
                    )}
                  </div>

                  {filteredFolder.length === 0 ? (
                    <div className="rounded-xl border border-dashed bg-card/50 px-4 py-5 text-center text-xs text-muted-foreground">
                      {folderItems.length === 0
                        ? defaultFolderPath
                          ? "All projects from your default save folder are already listed above (or the folder is empty)."
                          : "No additional projects in the default folder. You can set a preferred folder anytime in Settings → Save Locations."
                        : "No other folder projects match your current search or court filter."}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredFolder.map((item) => renderProjectRow(item, false))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>

          {/* Right Column: 1-Click Start New Draft Panel */}
          <aside className="rounded-xl border border-border/80 bg-card p-4 shadow-xs lg:sticky lg:top-6 space-y-4">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5">
                <FilePlus2 className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-bold tracking-tight">Start a New Draft</h2>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Choose a forum and petition type to begin.
              </p>
            </div>

            {/* Supreme Court of India */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                <Scale className="h-3 w-3 text-indigo-500" />
                <span>Supreme Court of India</span>
              </div>
              <div className="space-y-1.5">
                {SC_CARDS.map(renderDraftCard)}
              </div>
            </div>

            {/* High Court of Delhi */}
            {WP_ENABLED && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                  <Landmark className="h-3 w-3 text-teal-500" />
                  <span>High Court of Delhi</span>
                </div>
                <div>{renderDraftCard(DHC_CARD)}</div>
              </div>
            )}

            {/* Central Administrative Tribunal */}
            {OA_ENABLED && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                  <Building2 className="h-3 w-3 text-amber-500" />
                  <span>Central Administrative Tribunal</span>
                </div>
                <div>{renderDraftCard(CAT_CARD)}</div>
              </div>
            )}

            {/* Any Other Court / Subsequent Filings */}
            <div className="space-y-1.5 pt-1 border-t border-border/60">
              <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                <Gavel className="h-3 w-3 text-violet-500" />
                <span>Custom Court &amp; Subsequent Filings</span>
              </div>
              <div className="space-y-1.5">
                {renderDraftCard(CUSTOM_COURT_CARD)}
                {renderDraftCard(EXISTING_FILING_CARD)}
              </div>
            </div>
          </aside>
        </div>
      </div>

      <input
        type="file"
        ref={fileInputRef}
        onChange={handleBrowserFileChange}
        accept=".drafto,.scappeal,.scwp,.scpil,.dhcwp,.catoa,.custom,.filing"
        className="hidden"
      />
    </div>
  );
}
