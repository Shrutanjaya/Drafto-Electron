import React, { useRef, useTransition, useState, useEffect } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import {
  FolderOpen,
  Save,
  FilePlus,
  Undo,
  Redo,
  FileDown,
  FileText,
  FileDiff,
  Settings,
  LogOut,
  User,
  Loader2,
  History,
  ChevronDown,
  ArrowRightLeft,
  GitFork,
  FileUp,
  Pencil,
  Home,
  Archive,
  FolderKanban,
  FilePenLine,
} from "lucide-react";
import { attachRelativePaths, resolveAgainstProject, baseNameOf, exportPortablePack } from "@/lib/utils/portable-paths";
import { isSilentFormUpdate } from "@/lib/dirty-guard";
import { saveAs } from "file-saver";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { DraftoProject } from "@/lib/schema";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { generateCiDocx, generateOrDocx, generateCiorDocx, generateLpDocx, generateSlodDocx, generateSlpDocx, generatePdf, generateAppendixDocx, generateIaDocx, generateFilingMemoDocx, generateVakalatnamaDocx, generateAffidavitsDocx, generateAdvocateChecklistDocx } from "@/lib/actions";
import { useToast } from "@/hooks/use-toast";
import { draftoProjectSchema } from "@/lib/schema";
import { PdfGenerationDialog } from "./dialogs/pdf-generation-dialog";
import { ImportChangesDialog } from "./dialogs/import-changes-dialog";
import { AnnexureDrawer } from "./dialogs/annexure-drawer";
import { LoadProjectDialog } from "./dialogs/load-project-dialog";
import { ConvertProjectDialog } from "./dialogs/convert-project-dialog";
import { ForkProjectDialog } from "./dialogs/fork-project-dialog";
import { ImportProjectDataDialog } from "./dialogs/import-project-data-dialog";
import { NewFilingDialog } from "./dialogs/new-filing-dialog";
import { FilingPdfGenerationDialog } from "./dialogs/filing-pdf-generation-dialog";
import {
  generateFilingIndex,
  generateFilingMainDoc,
  generateFilingIaAffidavit,
  generateFilingOtIa,
  generateFilingVakalatnama,
  isFilingOtActive,
} from "@/lib/filing/filing-actions";
import { resolveFilingFormat } from "@/lib/filing/filing-helpers";
import { getRecentProjects, pushRecentProject, removeRecentProject, type RecentProject } from "@/lib/recent-projects";
import { ModeSelectDialog } from "./dialogs/mode-select-dialog";
import { generateWpIndex, generateWpNoticeOfMotion, generateWpUrgencyApplication, generateWpMemoOfParties, generateWpSynopsisAndLod, generateWpPetition, generateWpVakalatnama, generateWpCms } from "@/lib/wp/wp-actions";
import { generateWpPdf } from "@/lib/wp/wp-pdf";
import { WpPdfGenerationDialog } from "./dialogs/wp-pdf-generation-dialog";
import { resolveCourtFormat } from "@/lib/custom-court/court-format";
import {
  generateScWpCiDocx,
  generateScWpSlodDocx,
  generateScWpPetitionDocx,
  generateScWpFilingMemoDocx,
  generateScWpIaDocx,
  generateScWpAffidavitsDocx,
  getScWpIaList,
} from "@/lib/sc-wp/sc-wp-actions";
import { WP_ENABLED } from "@/lib/wp/wp-enabled";
import { OA_ENABLED } from "@/lib/oa/oa-enabled";
import {
  generateOaAll, generateOaBody, generateOaIndexDoc, generateOaMemoDoc,
  generateOaSynopsisDoc, generateOaApplicationsDoc, generateOaSigningPagesDoc,
} from "@/lib/oa/oa-actions";
import { OaPdfGenerationDialog } from "./dialogs/oa-pdf-generation-dialog";
import { SettingsDialog, getSettings } from "./dialogs/settings-dialog";
import { generateBriefingNoteDocx, getCachedPaperbookPages } from "@/lib/briefing-note";
import { NotificationsPopover } from "./custom/notifications-popover";
import { newBlankProject } from "@/lib/project-defaults";
import { stemOf, cleanProjectName } from "@/lib/project-name";
import { getIaList } from "@/lib/ia-list-utils";
import {
  isScWpFamily,
  isAppeal,
  convertProjectCourtType,
  getDocumentTypeOption,
  forkProjectToCourt,
  importProjectData,
  type ProjectCourtType,
  type ImportDataOptions,
} from "@/lib/court-family";
import { getActiveAppendixItems } from "@/lib/appendix";
import { markFileAvailable, markFileUnavailable } from "@/lib/file-availability";
import { createLazyDiskFile, restoreFileFromPath } from "@/lib/utils/pick-file";
import { cn } from "@/lib/utils";
import { useAuthContext } from "@/providers/auth-provider";
import { useEntitlement, useExportPermission } from "@/providers/entitlement-provider";
import { allowsCourtType, forumOf, FORUM_LABEL, type CourtType } from "@/lib/entitlement/entitlement";
import { ENTITLEMENT_ENABLED } from "@/lib/entitlement/entitlement-enabled";
import { ToastAction } from "@/components/ui/toast";
import { incrementGenerationCount } from "@/lib/firebase/usage-service";
import { MayurButton } from "@/components/custom/mayur-button";

/** The court a document type belongs to, in the words a lawyer would use. */
function courtLabel(courtType: string | undefined): string {
  const forum = forumOf((courtType ?? "SLP") as CourtType);
  return forum ? FORUM_LABEL[forum] : "This court";
}

/** Returns first N words of a string, trimmed. */
const firstWords = (str: string, n: number) =>
  str.trim().split(/\s+/).slice(0, n).join(' ');

/**
 * On load, the advocate's signing dates (Filed by / Drawn on / Settled on) default
 * to "today" for a fresh draft. A saved project carries the date it was last filed,
 * which is almost always stale by the time it is reopened — so any of these dates
 * that falls before today is bumped forward to today. Mutates `data` in place.
 */
const bumpStaleAdvocateDates = (data: any) => {
  const adv = data?.advocate;
  if (!adv) return;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const next = { ...adv };
  (['filingDate', 'drawnByDate', 'settledByDate'] as const).forEach((key) => {
    const d = next[key] ? new Date(next[key]) : null;
    if (d && d < today) next[key] = today;
  });
  data.advocate = next;
};

/**
 * Sanitizes enum fields in loaded project data that may have been wrapped in <p>...</p>
 * tags by earlier drafts or AI operations before schema validation runs.
 */
const sanitizeLoadedProjectEnums = (data: any) => {
  if (!data || typeof data !== "object") return;
  const strip = (s: any) =>
    typeof s === "string" ? s.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() : s;

  if (data.deponent && typeof data.deponent === "object") {
    if (typeof data.deponent.relationship === "string") {
      data.deponent.relationship = strip(data.deponent.relationship);
    }
    if (typeof data.deponent.role === "string") {
      data.deponent.role = strip(data.deponent.role);
    }
  }

  if (Array.isArray(data.listOfDates)) {
    for (const row of data.listOfDates) {
      if (Array.isArray(row?.annexures)) {
        for (const annex of row.annexures) {
          if (typeof annex?.copyType === "string") {
            annex.copyType = strip(annex.copyType);
          }
        }
      }
    }
  }
};

/**
 * Generates a clean file/folder name in the form "Petitioner v. Respondent".
 * Uses up to the first 3 words of each party's name.
 * Falls back gracefully when either side is absent.
 */
export function getProjectFileName(data: { petitioners?: Array<{ name?: string }>; respondents?: Array<{ name?: string }> }): string {
  const petName = data.petitioners?.[0]?.name?.trim();
  const resName = data.respondents?.[0]?.name?.trim();
  const pet = petName ? firstWords(petName, 3) : '';
  const res = resName ? firstWords(resName, 3) : '';
  if (pet && res) return `${pet} v. ${res}`;
  if (pet) return pet;
  if (res) return `v. ${res}`;
  return 'Untitled';
}

// Project-file extension by document type.
export function projectExtensionFor(data: { courtType?: string }): string {
  if (data.courtType === "Appeal") return "scappeal";
  if (data.courtType === "WritPetitionPIL") return "scpil";
  if (data.courtType === "WritPetitionSC") return "scwp";
  if (data.courtType === "WritPetitionDHC") return "dhcwp";
  if (data.courtType === "OriginalApplicationCAT") return "catoa";
  if (data.courtType === "CustomCourt") return "custom";
  if (data.courtType === "ExistingMatterFiling") return "filing";
  return "drafto";
}

// ── The project name, in the header ─────────────────────────────────────────
// Click it to rename. What is typed shows immediately; the file on disk is
// renamed when the name is finished — on Enter, or on clicking away — because
// renaming per keystroke would leave a trail of half-named files behind and
// race the autosave. Escape abandons the edit.
function ProjectNameField({
  name,
  chosen,
  filePath,
  saveStatus,
  onCommit,
}: {
  name: string;
  chosen: boolean;
  filePath: string | null;
  saveStatus?: string;
  onCommit: (typed: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);

  useEffect(() => { if (!editing) setDraft(name); }, [name, editing]);
  useEffect(() => { if (editing) inputRef.current?.select(); }, [editing]);

  // `stayOpen` is true when the user pressed Enter: a name that is refused
  // stays in the field so they can correct it. When they simply clicked away,
  // the edit is abandoned instead — holding focus hostage over a bad name
  // would be worse than losing it, and the message says what went wrong.
  const commit = async (stayOpen: boolean) => {
    if (busyRef.current) return;            // Enter, then blur, must not fire twice
    busyRef.current = true;
    try {
      const ok = await onCommit(draft);
      if (ok || !stayOpen) {
        setDraft(ok ? draft : name);
        setEditing(false);
      } else {
        inputRef.current?.focus();
        busyRef.current = false;
      }
    } catch {
      busyRef.current = false;
    }
  };

  if (editing) {
    return (
      <div className="flex min-w-0 flex-1 justify-center px-2 overflow-hidden">
        <Input
          ref={inputRef}
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(true); }
            if (e.key === "Escape") { e.preventDefault(); setDraft(name); setEditing(false); }
          }}
          className="project-name-field h-7 w-full max-w-[360px] rounded-full border-primary/40 bg-background px-3.5 text-center text-xs font-medium tracking-tight shadow-xs focus-visible:ring-1"
          aria-label="Project name"
        />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 items-center justify-center gap-2 px-2 overflow-hidden">
      <button
        type="button"
        onClick={() => { busyRef.current = false; setEditing(true); }}
        title={filePath || "Not saved yet — click to name this project"}
        className={cn(
          "project-name-field group inline-flex min-w-0 max-w-full sm:max-w-[360px] items-center gap-1.5 overflow-hidden rounded-full border border-border/60 bg-muted/40 px-3 py-1 text-xs tracking-tight transition-all hover:border-primary/30 hover:bg-muted/75 hover:shadow-xs cursor-pointer",
          chosen ? "font-semibold text-foreground" : "italic text-muted-foreground font-normal"
        )}
      >
        <FileText className="h-3.5 w-3.5 shrink-0 text-primary/70 transition-colors group-hover:text-primary" />
        <span className="truncate">{name}</span>
        <Pencil className="h-2.5 w-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-60" />
      </button>
      {saveStatus && (
        <span
          title={
            saveStatus === "Unsaved"
              ? (() => {
                  const interval = getSettings().autosaveInterval;
                  return interval > 0
                    ? `Unsaved changes — autosaves every ${interval}s (Ctrl+S to save now)`
                    : "Unsaved changes — autosave is turned off in Settings (press Ctrl+S to save)";
                })()
              : "All changes saved"
          }
          className={cn(
            "hidden sm:inline-flex shrink-0 items-center gap-1 text-[10px] select-none",
            saveStatus === "Unsaved" ? "text-amber-600 dark:text-amber-400 font-medium" : "text-muted-foreground"
          )}
        >
          {saveStatus === "Unsaved" && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
          {saveStatus}
        </span>
      )}
    </div>
  );
}

export type PendingOpenAction =
  | { type: "path"; filePath: string; skipConfirm?: boolean }
  | { type: "file"; file: File }
  | null;

function hasMeaningfulProjectContent(data: DraftoProject): boolean {
  const hasText = (v: unknown) =>
    typeof v === "string" &&
    v.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim().length > 0;

  if ((data.petitioners || []).some((p) => hasText(p?.name) || hasText(p?.address))) return true;
  if ((data.respondents || []).some((r) => hasText(r?.name) || hasText(r?.address))) return true;
  if (hasText(data.synopsis)) return true;
  if (
    (data.listOfDates || []).some(
      (r) => hasText(r?.date) || hasText(r?.event) || hasText(r?.heading) || (r?.annexures && r.annexures.length > 0)
    )
  ) {
    return true;
  }
  if ((data.questionsOfLaw || []).some((r) => hasText(r?.particulars))) return true;
  if ((data.grounds || []).some((r) => hasText(r?.particulars) || hasText(r?.heading))) return true;
  if ((data.impugnedOrders || []).some((io) => hasText(io?.caseNumber) || hasText(io?.court) || hasText(io?.customCourt))) return true;
  if (hasText(data.wp?.facts)) return true;
  if (
    (data.wp?.factsRows || []).some(
      (r) => hasText(r?.event) || hasText(r?.heading) || (r?.annexures && r.annexures.length > 0)
    )
  ) {
    return true;
  }
  if (hasText(data.oa?.facts)) return true;
  if (
    (data.oa?.factsRows || []).some(
      (r) => hasText(r?.event) || hasText(r?.heading) || (r?.annexures && r.annexures.length > 0)
    )
  ) {
    return true;
  }
  if (
    hasText(data.advocate?.aorName) ||
    hasText(data.wp?.advocate?.name) ||
    hasText(data.oa?.advocate?.name) ||
    hasText(data.deponent?.name)
  ) {
    return true;
  }
  return false;
}

interface HeaderProps {
    undo: () => void;
    redo: () => void;
    canUndo: boolean;
    canRedo: boolean;
    pendingOpen?: PendingOpenAction;
    onPendingOpenConsumed?: () => void;
    onGoHome?: () => void;
}

type DocType = "ci" | "or" | "cior" | "lp" | "slod" | "slp" | "pdf" | "ia" | "filingMemo" | "appendix" | "vakalatnama" | "advocateChecklist";

const draftOptions = [
    { id: 'ci', label: 'Cover Page and Index' },
    { id: 'or', label: 'Office Report' },
    { id: 'advocateChecklist', label: 'Advocate\'s Checklist' },
    { id: 'lp', label: 'Listing Proforma' },
    { id: 'slod', label: 'Synopsis and List of Dates' },
    { id: 'slp', label: 'SLP with Certificate' },
    { id: 'appendix', label: 'Appendix' },
    { id: 'ias', label: 'IAs' },
    { id: 'filingMemo', label: 'Filing Memo' },
] as const;

const appealDraftOptions = [
    { id: 'ci', label: 'Cover Page and Index' },
    { id: 'or', label: 'Office Report' },
    { id: 'advocateChecklist', label: 'Advocate\'s Checklist' },
    { id: 'lp', label: 'Listing Proforma' },
    { id: 'slod', label: 'Synopsis and List of Dates' },
    { id: 'slp', label: 'Appeal with Certificate' },
    { id: 'appendix', label: 'Appendix' },
    { id: 'ias', label: 'IAs' },
    { id: 'filingMemo', label: 'Filing Memo' },
] as const;

const scWpDraftOptions = [
    { id: 'ci', label: 'Cover Page and Index' },
    { id: 'advocateChecklist', label: 'Advocate\'s Checklist' },
    { id: 'lp', label: 'Listing Proforma' },
    { id: 'slod', label: 'Synopsis and List of Dates' },
    { id: 'slp', label: 'Writ Petition (Article 32)' },
    { id: 'appendix', label: 'Appendix' },
    { id: 'ias', label: 'IAs' },
    { id: 'filingMemo', label: 'Filing Memo' },
] as const;

type DraftSelection = Record<typeof draftOptions[number]['id'], boolean>;

export function Header({
  undo,
  redo,
  canUndo,
  canRedo,
  pendingOpen,
  onPendingOpenConsumed,
  onGoHome,
}: HeaderProps) {
  const form = useFormContext<DraftoProject>();
  const { toast } = useToast();
  const { user, signOut } = useAuthContext();
  const { entitlement, loading: entLoading, openManageSubscription } = useEntitlement();
  const courtType = useWatch({ control: form.control, name: "courtType" });
  // Generation is gated on the subscription AND on this court being on the plan.
  const exportPermission = useExportPermission((courtType ?? "SLP") as CourtType);
  const [isPending, startTransition] = useTransition();
  const [draftSelection, setDraftSelection] = useState<DraftSelection>(
    draftOptions.reduce((acc, opt) => ({ ...acc, [opt.id]: false }), {} as DraftSelection)
  );
  const [draftsSubOpen, setDraftsSubOpen] = useState(false);
  const keepDraftsSubOpenRef = useRef(false);
  const pinDraftsSubOpen = () => {
    keepDraftsSubOpenRef.current = true;
    setDraftsSubOpen(true);
    setTimeout(() => { keepDraftsSubOpenRef.current = false; }, 350);
  };
  const [showLoadDialog, setShowLoadDialog] = useState(false);
  const [showConvertDialog, setShowConvertDialog] = useState(false);
  const [showForkDialog, setShowForkDialog] = useState(false);
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [showAnnexureDrawer, setShowAnnexureDrawer] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [currentFilePath, setCurrentFilePath] = useState<string | null>(null);
  // ── The project's name ────────────────────────────────────────────────────
  // Once saved, the file on disk holds the name and nothing else does, so the
  // header reads it straight off the path. Before the first save there is no
  // file, so a name typed now waits here until there is one. Either way, the
  // party-derived name is only a suggestion: the moment the user types their
  // own, `nameOverride` is set and nothing regenerates it.
  const [nameOverride, setNameOverride] = useState<string | null>(null);
  const nameOverrideRef = useRef<string | null>(null);
  useEffect(() => {
    nameOverrideRef.current = nameOverride;
  }, [nameOverride]);
  // A rename in flight must not be undone by an autosave firing a second later
  // and re-creating the file under its old name.
  const renamingRef = useRef(false);
  // Import-tracked-changes dialog, now opened from the DOCX menu.
  const [importOpen, setImportOpen] = useState(false);
  // Recent projects (Quick Load). Kept in sync with the MRU store.
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>(() => getRecentProjects());
  useEffect(() => {
    const onChange = () => setRecentProjects(getRecentProjects());
    window.addEventListener("drafto-recent-projects-changed", onChange);
    return () => window.removeEventListener("drafto-recent-projects-changed", onChange);
  }, []);
  useEffect(() => {
    const handleOpenImport = () => setShowImportDialog(true);
    window.addEventListener("drafto-open-import-dialog", handleOpenImport);
    return () => window.removeEventListener("drafto-open-import-dialog", handleOpenImport);
  }, []);
  // Any project opened/saved to a real path becomes the most-recent entry.
  useEffect(() => {
    if (currentFilePath) pushRecentProject(currentFilePath);
  }, [currentFilePath]);
  // Draft-type prompt (SLP vs Delhi HC writ petition). Opened from Project → New Project.
  const [modeDialog, setModeDialog] = useState<null | "startup" | "new">(null);
  const [showNewFilingDialog, setShowNewFilingDialog] = useState(false);

  const hasMountedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  // Ctrl+S keyboard shortcut for save
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSaveRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Register global auto-update listeners so we catch updates even when settings dialog is closed
  useEffect(() => {
    if (!window.electron) return;
    // Query persisted state from main process (handles case where update fired before mount)
    window.electron.auGetState?.().then((state: { status: string; version: string | null }) => {
      if (state?.status === 'available' || state?.status === 'downloading' || state?.status === 'downloaded') {
        setUpdateAvailable(true);
      }
    });
    const disposers: Array<(() => void) | void> = [];
    disposers.push(window.electron.onAuUpdateAvailable?.(() => {
      setUpdateAvailable(true);
    }));
    disposers.push(window.electron.onAuUpdateDownloaded?.(() => {
      setUpdateAvailable(true);
    }));
    return () => {
      for (const dispose of disposers) {
        if (typeof dispose === "function") dispose();
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track unsaved edits via a lightweight revision counter (avoids form.reset side-effects during autosave)
  const dirtyRevRef = useRef(0);
  const savedRevRef = useRef(0);
  const dirtySinceRef = useRef<number | null>(null);
  const suppressDirtyRef = useRef(false);
  const suppressDirtyUntilRef = useRef<number>(Date.now() + 450);
  const lastCleanFingerprintRef = useRef<string | null>(null);
  const saveInFlightRef = useRef(false);
  const saveStatusTextRef = useRef<string>("");
  const [saveStatusText, setSaveStatusTextState] = useState<string>("");
  const setSaveStatusText = (next: string) => {
    if (saveStatusTextRef.current === next) return;
    saveStatusTextRef.current = next;
    setSaveStatusTextState(next);
  };

  const computeFingerprint = (vals: any): string => {
    try {
      return JSON.stringify(extractFilePaths(vals));
    } catch {
      return "";
    }
  };

  useEffect(() => {
    // Capture initial baseline fingerprint on mount so lazy tab hydrations
    // that emit identical values never flip the header to "Unsaved".
    if (lastCleanFingerprintRef.current === null) {
      lastCleanFingerprintRef.current = computeFingerprint(form.getValues());
    }
    const sub = form.watch(() => {
      if (suppressDirtyRef.current || isSilentFormUpdate() || Date.now() < suppressDirtyUntilRef.current) {
        if (dirtyRevRef.current <= savedRevRef.current) {
          lastCleanFingerprintRef.current = computeFingerprint(form.getValues());
        }
        return;
      }
      if (dirtyRevRef.current <= savedRevRef.current) {
        const baseline = lastCleanFingerprintRef.current;
        if (baseline !== null) {
          const current = computeFingerprint(form.getValues());
          if (current === baseline) return;
        }
      }
      if (dirtyRevRef.current <= savedRevRef.current || dirtySinceRef.current === null) {
        dirtySinceRef.current = Date.now();
      }
      dirtyRevRef.current += 1;
      setSaveStatusText("Unsaved");
    });
    return () => sub.unsubscribe();
  }, [form]);

  const markClean = (label = "") => {
    savedRevRef.current = dirtyRevRef.current;
    dirtySinceRef.current = null;
    suppressDirtyUntilRef.current = Date.now() + 450;
    lastCleanFingerprintRef.current = computeFingerprint(form.getValues());
    setSaveStatusText(label);
  };

  const goHomeHandlerRef = useRef<() => void>(() => {});
  goHomeHandlerRef.current = () => {
    if (onGoHome) guardUnsaved(() => onGoHome());
  };

  useEffect(() => {
    const handleGoHomeEvent = () => goHomeHandlerRef.current();
    const handleTrackedEvent = () => setImportOpen(true);
    const handleOpenDrawer = () => setShowAnnexureDrawer(true);
    window.addEventListener("drafto-go-home", handleGoHomeEvent);
    window.addEventListener("drafto-open-tracked-changes", handleTrackedEvent);
    window.addEventListener("drafto-open-annexure-drawer", handleOpenDrawer);
    return () => {
      window.removeEventListener("drafto-go-home", handleGoHomeEvent);
      window.removeEventListener("drafto-open-tracked-changes", handleTrackedEvent);
      window.removeEventListener("drafto-open-annexure-drawer", handleOpenDrawer);
    };
  }, []);

  const [unsavedDialogOpen, setUnsavedDialogOpen] = useState(false);
  const [savingBeforeContinue, setSavingBeforeContinue] = useState(false);
  const pendingUnsavedActionRef = useRef<(() => void | Promise<void>) | null>(null);

  // OneDrive / shared-drive conflict guard + 5-min lock heartbeat
  const lastKnownMtimeRef = useRef<number | null>(null);
  const [conflictDialogOpen, setConflictDialogOpen] = useState(false);
  const pendingConflictSaveRef = useRef<{ jsonString: string; targetRev: number; silent: boolean } | null>(null);

  useEffect(() => {
    if (!currentFilePath || !window.electron?.writeLockFile) return;
    const id = setInterval(() => {
      window.electron?.writeLockFile?.(currentFilePath).catch(() => {});
    }, 5 * 60 * 1000);
    return () => clearInterval(id);
  }, [currentFilePath]);

  const guardUnsaved = (action: () => void | Promise<void>) => {
    if (dirtyRevRef.current <= savedRevRef.current) {
      void action();
      return;
    }
    pendingUnsavedActionRef.current = action;
    setUnsavedDialogOpen(true);
  };

  const handleUnsavedDiscard = () => {
    const fn = pendingUnsavedActionRef.current;
    pendingUnsavedActionRef.current = null;
    setUnsavedDialogOpen(false);
    if (fn) void fn();
  };

  const handleUnsavedSaveAndContinue = async () => {
    const fn = pendingUnsavedActionRef.current;
    setSavingBeforeContinue(true);
    try {
      const ok = await handleSave({ silent: false });
      if (ok) {
        pendingUnsavedActionRef.current = null;
        setUnsavedDialogOpen(false);
        if (fn) void fn();
      }
    } finally {
      setSavingBeforeContinue(false);
    }
  };

  // Warn before closing tab/window with unsaved edits
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRevRef.current > savedRevRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Keep a stable ref to currentFilePath so the lock-file cleanup doesn't re-register listeners
  const currentFilePathRef = useRef<string | null>(null);
  useEffect(() => {
    currentFilePathRef.current = currentFilePath;
    // Expose the saved .drafto path so the AI panel can place split annexures
    // in a managed folder next to it.
    (window as unknown as { __draftoProjectPath?: string | null }).__draftoProjectPath = currentFilePath;
  }, [currentFilePath]);

  // Release advisory lock on window close (OS file-open listener lives in DraftoClientInner)
  useEffect(() => {
    const cleanup = () => {
      if (currentFilePathRef.current) window.electron?.deleteLockFile?.(currentFilePathRef.current);
    };
    window.addEventListener('beforeunload', cleanup);
    return () => {
      window.removeEventListener('beforeunload', cleanup);
    };
  }, []);

  // Keep a ref to handleSave so the autosave interval always calls the latest version
  const handleSaveRef = useRef<(opts?: { silent?: boolean }) => Promise<boolean>>(async () => true);
  const handleLoadFromPathRef = useRef<(fp: string, opts?: { skipConfirm?: boolean }) => void>(() => {});
  const loadBrowserFileRef = useRef<(file: File, opts?: { skipConfirm?: boolean }) => void>(() => {});

  // Dirty-only silent autosave using real wall-clock time (immune to Chromium
  // background timer throttling) plus flush-on-blur when autosave is enabled.
  // Only autosaves projects that have already been explicitly saved to disk
  // once (currentFilePath set), so brand-new unsaved drafts never pollute the
  // Projects folder with stray "Untitled.drafto" files.
  useEffect(() => {
    const tryAutosave = (force = false) => {
      const { autosaveInterval } = getSettings();
      if (autosaveInterval <= 0) return;
      if (dirtyRevRef.current <= savedRevRef.current) return;
      if (saveInFlightRef.current || renamingRef.current) return;
      if (!currentFilePathRef.current) return;
      const since = dirtySinceRef.current;
      if (!force && (since === null || Date.now() - since < autosaveInterval * 1000)) return;
      void handleSaveRef.current({ silent: true });
    };

    const tick = setInterval(() => tryAutosave(false), 1000);
    const onBlur = () => tryAutosave(true);
    const onVis = () => { if (document.hidden) tryAutosave(true); };

    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(tick);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [form]);
  
  // Helper function to extract file paths from File objects for Electron
  // Reads the .path property that pickFile() attaches to every File object,
  // strips the binary File from the serialised data, and saves the path string.
  const extractFilePaths = (data: any): any => {
    const getPath = (f: any): string | undefined =>
      f instanceof File ? (f as any).path ?? undefined : undefined;

    const FILE_PAIRS: Array<[string, string]> = [
      ["file", "filePath"],
      ["typedOrTranslatedFile", "typedOrTranslatedFilePath"],
      ["userFile", "userFilePath"],
      ["receiptFile", "receiptFilePath"],
      ["appendixFile", "appendixFilePath"],
    ];

    const walk = (node: any): any => {
      if (node instanceof File) return undefined;
      if (node instanceof Date) return node.toISOString();
      if (Array.isArray(node)) return node.map(walk);
      if (node && typeof node === "object") {
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(node)) {
          if (v instanceof File) continue;
          out[k] = walk(v);
        }
        for (const [fileKey, pathKey] of FILE_PAIRS) {
          const p = getPath(node[fileKey]);
          if (p) out[pathKey] = p;
        }
        return out;
      }
      return node;
    };

    return JSON.parse(JSON.stringify(walk(data)));
  };
  
  // ── The name shown in the header ─────────────────────────────────────────
  // A saved project is named by its file; an unsaved one by whatever the user
  // has typed; and failing both, by the parties — as a suggestion only, which
  // is why it keeps up with the party names until the moment it is overridden.
  const firstPetitioner = useWatch({ control: form.control, name: "petitioners.0.name" });
  const firstRespondent = useWatch({ control: form.control, name: "respondents.0.name" });
  const suggestedName = getProjectFileName({
    petitioners: [{ name: firstPetitioner }],
    respondents: [{ name: firstRespondent }],
  });
  const projectName = currentFilePath ? stemOf(currentFilePath) : (nameOverride ?? suggestedName);
  const nameIsChosen = !!currentFilePath || nameOverride !== null;

  /**
   * A path in `dir` that no other project already occupies. Drafto never writes
   * over a project it does not already own — that is the whole of the "two SLPs
   * for the same parties" problem — so a clash becomes "Name (2)" instead.
   */
  const freeFilePath = async (dir: string, stem: string, ext: string, ownPath?: string | null) => {
    const sep = dir.includes("/") ? "/" : "\\";
    const base = stem.replace(/ \(\d+\)$/, "");
    let name = stem;
    for (let n = 2; n < 1000; n++) {
      const candidate = `${dir}${sep}${name}.${ext}`;
      // A file that is this very project is not in the way of itself — saving
      // back to where it already lives must not spawn a "(2)".
      if (ownPath && candidate.toLowerCase() === ownPath.toLowerCase()) return { path: candidate, name };
      if (!window.electron?.pathExists || !(await window.electron.pathExists(candidate))) {
        return { path: candidate, name };
      }
      name = `${base} (${n})`;
    }
    return { path: `${dir}${sep}${base} (${Date.now()}).${ext}`, name: `${base} (${Date.now()})` };
  };

  /**
   * Rename the project. Before the first save this only remembers the name;
   * afterwards it renames the file on disk and carries the advisory lock and
   * both recent-project lists along with it. Returns false if nothing changed,
   * having already explained why.
   */
  const commitProjectName = async (typed: string): Promise<boolean> => {
    const cleaned = cleanProjectName(typed);
    if (!cleaned) {
      toast({
        variant: "destructive",
        title: "That name can't be used",
        description: "A project name can't be blank, and can't contain \\ / : * ? \" < > |.",
      });
      return false;
    }
    if (cleaned === projectName) return true;

    // Not saved anywhere yet — the name simply waits for the first save.
    if (!currentFilePath || !window.electron?.renameProjectFile) {
      setNameOverride(cleaned);
      return true;
    }

    renamingRef.current = true;
    try {
      const res = await window.electron.renameProjectFile({ filePath: currentFilePath, newStem: cleaned });
      if (res?.ok && res.path) {
        removeRecentProject(currentFilePath);
        pushRecentProject(res.path);
        setNameOverride(cleaned);
        setCurrentFilePath(res.path);
        return true;
      }
      if (res?.reason === "missing") {
        // The file has been moved or deleted behind our back. Keep the name and
        // let the next save write it afresh rather than failing.
        setNameOverride(cleaned);
        setCurrentFilePath(null);
        toast({ title: "Renamed", description: "The old file is no longer there, so this name will be used the next time you save." });
        return true;
      }
      const why =
        res?.reason === "exists" ? `A project called “${cleaned}” is already saved in this folder.`
        : res?.reason === "locked" ? `${res.user || "Someone else"} has this project open. Ask them to close it first.`
        : res?.reason === "busy" ? "The file is in use — close it in Explorer or your sync app and try again."
        : res?.detail ? `The name has ${res.detail}.`
        : "The file could not be renamed.";
      toast({ variant: "destructive", title: "Not renamed", description: why });
      return false;
    } catch (err) {
      toast({ variant: "destructive", title: "Not renamed", description: String(err) });
      return false;
    } finally {
      renamingRef.current = false;
    }
  };

  const handleSave = async (opts?: { silent?: boolean }): Promise<boolean> => {
    const silent = !!opts?.silent;
    // An autosave landing in the middle of a rename or another save must wait/skip
    if (renamingRef.current || saveInFlightRef.current) return false;
    saveInFlightRef.current = true;
    const targetRev = dirtyRevRef.current;

    const finishSuccess = () => {
      savedRevRef.current = Math.max(savedRevRef.current, targetRev);
      const stillDirty = dirtyRevRef.current > savedRevRef.current;
      dirtySinceRef.current = stillDirty ? Date.now() : null;
      if (!stillDirty) {
        lastCleanFingerprintRef.current = computeFingerprint(form.getValues());
      }
      const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setSaveStatusText(stillDirty ? "Unsaved" : `Saved ${timeStr}`);
      if (!silent) toast({ variant: "success", title: "Saved" });
    };

    try {
      const data = form.getValues();
      const petitionerName = projectName;

      // Extract file paths and attach companion relative paths for cross-laptop portability
      const dataWithPaths = extractFilePaths(data);
      attachRelativePaths(dataWithPaths, currentFilePath);
      const jsonString = JSON.stringify(dataWithPaths, null, 2);

      // Shared-path save (overwrite file in-place atomically, with OneDrive mtime conflict guard)
      if (currentFilePath && window.electron?.saveProjectToPath) {
        if (lastKnownMtimeRef.current !== null && window.electron.getFileMtime) {
          const diskMtime = await window.electron.getFileMtime(currentFilePath).catch(() => null);
          if (diskMtime !== null && diskMtime > lastKnownMtimeRef.current + 2000) {
            pendingConflictSaveRef.current = { jsonString, targetRev, silent };
            setConflictDialogOpen(true);
            return false;
          }
        }
        try {
          await window.electron.saveProjectToPath({ filePath: currentFilePath, content: jsonString });
          if (window.electron.getFileMtime) {
            lastKnownMtimeRef.current = await window.electron.getFileMtime(currentFilePath).catch(() => Date.now());
          }
          finishSuccess();
          return true;
        } catch (err) {
          console.error("Shared path save failed:", err);
          toast({ variant: "destructive", title: "Save Failed", description: String(err) });
          return false;
        }
      }

      // If user has configured a default .drafto folder, save there on first save
      const defaultDraftoPath = getSettings().defaultDraftoPath;
      if (defaultDraftoPath && window.electron?.saveProjectToPath) {
        try {
          const { path: destPath, name: usedName } = await freeFilePath(defaultDraftoPath, petitionerName, projectExtensionFor(data));
          await window.electron.saveProjectToPath({ filePath: destPath, content: jsonString });
          setCurrentFilePath(destPath);
          if (usedName !== petitionerName) {
            toast({
              title: "Saved under a different name",
              description: `“${petitionerName}” was already taken in that folder, so this project is “${usedName}”. Rename it at the top if you'd rather.`,
            });
          }
          if (window.electron.writeLockFile) await window.electron.writeLockFile(destPath);
          finishSuccess();
          return true;
        } catch (err) {
          console.error("Default drafto path save failed, falling back:", err);
        }
      }

      // Local save (userData/projects/)
      try {
        if (typeof window !== "undefined" && window.electron?.saveProject) {
          const savedPath = await window.electron.saveProject({
            petitionerName,
            content: jsonString,
            extension: projectExtensionFor(data),
          });
          if (savedPath) setCurrentFilePath(savedPath);
          finishSuccess();
          return true;
        }
      } catch (err) {
        console.error("Electron save failed, falling back to download:", err);
        if (silent) return false; // Never trigger a browser Save-As download popup on background autosave
      }

      if (silent) return false;
      const blob = new Blob([jsonString], { type: "application/json" });
      saveAs(blob, `${petitionerName}.${projectExtensionFor(data)}`);
      finishSuccess();
      return true;
    } finally {
      saveInFlightRef.current = false;
    }
  };

  // Keep the ref current so the autosave interval always calls the latest handleSave closure
  useEffect(() => { handleSaveRef.current = handleSave; });
  // Keep the ref current so the OS file-open listener always calls the latest handleLoadFromPath
  useEffect(() => { handleLoadFromPathRef.current = handleLoadFromPath; });
  useEffect(() => { loadBrowserFileRef.current = loadBrowserFile; });

  // Consume any file-open action handed off from the Welcome Hub or OS double-click
  // (declared after the ref-sync effects so handleLoadFromPathRef is ready on mount)
  useEffect(() => {
    const isInitialMount = !hasMountedRef.current;
    hasMountedRef.current = true;
    if (!pendingOpen) return;
    const action = pendingOpen;
    onPendingOpenConsumed?.();
    if (action.type === "path") {
      handleLoadFromPathRef.current(action.filePath, { skipConfirm: Boolean(isInitialMount || action.skipConfirm) });
    } else if (action.type === "file") {
      loadBrowserFileRef.current(action.file, { skipConfirm: isInitialMount });
    }
  }, [pendingOpen, onPendingOpenConsumed]);

  // Listen for programmatic save requests (e.g. before app restart/update or via MCP)
  useEffect(() => {
    const handleSaveRequest = async (e: Event) => {
      const customEvent = e as CustomEvent<{ handled?: boolean; force?: boolean; callback?: (ok: boolean) => void }>;
      if (customEvent.detail) customEvent.detail.handled = true;
      let ok = true;
      try {
        if (customEvent.detail?.force || dirtyRevRef.current > savedRevRef.current) {
          ok = await handleSaveRef.current({ silent: true });
        }
      } catch (err) {
        console.error("Programmatic save failed:", err);
        ok = false;
      } finally {
        customEvent.detail?.callback?.(ok);
      }
    };
    const handleDetachFilePath = () => {
      setCurrentFilePath((prev) => {
        if (prev && window.electron?.deleteLockFile) {
          window.electron.deleteLockFile(prev).catch(() => {});
        }
        return null;
      });
      setNameOverride(null);
      (window as unknown as { __draftoProjectPath?: string | null }).__draftoProjectPath = null;
    };
    window.addEventListener("drafto-save-project", handleSaveRequest);
    window.addEventListener("drafto-request-save", handleSaveRequest);
    window.addEventListener("drafto-detach-file-path", handleDetachFilePath);
    return () => {
      window.removeEventListener("drafto-save-project", handleSaveRequest);
      window.removeEventListener("drafto-request-save", handleSaveRequest);
      window.removeEventListener("drafto-detach-file-path", handleDetachFilePath);
    };
  }, []);

  const loadBrowserFile = (file: File, opts?: { skipConfirm?: boolean }) => {
    const run = () => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const content = e.target?.result as string;
          const data = JSON.parse(content);
          
          // If running in Electron, restore File objects from saved paths
          if (window.electron?.readFileByPath) {
            await restoreFilesFromPaths(data);
          }
          
          sanitizeLoadedProjectEnums(data);
          const validatedData = draftoProjectSchema.parse(data);
          bumpStaleAdvocateDates(validatedData);
          suppressDirtyRef.current = true;
          form.reset(validatedData);
          suppressDirtyRef.current = false;
          markClean();
          window.dispatchEvent(new CustomEvent('drafto-reset-history'));
          setCurrentFilePath(null);
          setNameOverride(stemOf(file.name) || null);
          window.dispatchEvent(new CustomEvent('drafto-project-loaded', { detail: { filePath: file.name } }));
          noticeIfUncovered(validatedData);
          toast({ title: "Project Loaded", description: "Your project has been loaded successfully." });
        } catch (error) {
          console.error("Load error:", error);
          toast({ variant: "destructive", title: "Load Failed", description: "The selected file is not a valid .drafto project." });
        }
      };
      reader.readAsText(file);
    };
    if (opts?.skipConfirm) run();
    else guardUnsaved(run);
  };

  const handleLoad = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      loadBrowserFile(file);
      // allow reloading the same file again
      event.target.value = "";
    }
  };

  const handleLoadFromDialog = async (content: string) => {
    guardUnsaved(async () => {
    try {
      const data = JSON.parse(content);
      
      // If running in Electron, restore File objects from saved paths
      if (window.electron?.readFileByPath) {
        await restoreFilesFromPaths(data);
      }
      
      sanitizeLoadedProjectEnums(data);
      const validatedData = draftoProjectSchema.parse(data);
      bumpStaleAdvocateDates(validatedData);
      suppressDirtyRef.current = true;
      form.reset(validatedData);
      suppressDirtyRef.current = false;
      markClean();
      window.dispatchEvent(new CustomEvent('drafto-reset-history'));
      // Release lock on any previously open file
      if (currentFilePath && window.electron?.deleteLockFile) {
        await window.electron.deleteLockFile(currentFilePath);
      }
      setCurrentFilePath(null); // loaded from local userData — clear any shared path
      setNameOverride(null);
      noticeIfUncovered(validatedData);
    } catch (error) {
      console.error("Load error:", error);
      toast({ variant: "destructive", title: "Load Failed", description: "The selected file is not a valid .drafto project." });
    }
    });
  };

  /**
   * Open a .drafto file from an absolute path.
   * Checks for an advisory lock, loads, restores File objects, resets the form,
   * writes our own lock, and tracks the current file path.
   */
  const handleLoadFromPath = async (filePath: string, opts?: { skipConfirm?: boolean }) => {
    if (!window.electron) return;
    const run = async () => {
    try {
      // Release lock on the previously open file before switching
      if (currentFilePath && currentFilePath !== filePath && window.electron.deleteLockFile) {
        await window.electron.deleteLockFile(currentFilePath);
      }
      // Advisory lock check + write our own lock
      if (window.electron.writeLockFile) {
        const lockResult = await window.electron.writeLockFile(filePath);
        if (lockResult?.locked) {
          const since = lockResult.since ? new Date(lockResult.since).toLocaleTimeString() : 'recently';
          toast({
            variant: "destructive",
            title: "File in Use",
            description: `${lockResult.user} has had this file open since ${since}. You can still open it, but coordinate before saving.`,
          });
          // Proceed anyway — advisory only
        }
      }
      const content = await window.electron.loadProjectFromPath(filePath);
      const data = JSON.parse(content);
      if (window.electron.readFileByPath) await restoreFilesFromPaths(data, filePath);
      sanitizeLoadedProjectEnums(data);
      const validatedData = draftoProjectSchema.parse(data);
      bumpStaleAdvocateDates(validatedData);
      suppressDirtyRef.current = true;
      form.reset(validatedData);
      suppressDirtyRef.current = false;
      markClean();
      window.dispatchEvent(new CustomEvent('drafto-reset-history'));
      (window as unknown as { __draftoProjectPath?: string | null }).__draftoProjectPath = filePath;
      setCurrentFilePath(filePath);
      if (window.electron.getFileMtime) {
        lastKnownMtimeRef.current = await window.electron.getFileMtime(filePath).catch(() => Date.now());
      }
      setNameOverride(null);
      window.dispatchEvent(new CustomEvent('drafto-project-loaded', { detail: { filePath } }));
      noticeIfUncovered(validatedData);
      toast({ title: "Project Loaded", description: filePath.split(/[\\/]/).pop() });
    } catch (err) {
      console.error("Load from path error:", err);
      toast({ variant: "destructive", title: "Load Failed", description: String(err) });
      throw err; // let Quick Load prune a path that no longer opens
    }
    };
    if (opts?.skipConfirm) await run();
    else guardUnsaved(run);
  };

  // Quick Load: reopen a recent project; drop it from the list if it's gone.
  const handleQuickLoad = async (rp: RecentProject) => {
    try {
      await handleLoadFromPath(rp.path);
    } catch {
      removeRecentProject(rp.path);
    }
  };

  /** Save project to the configured shared folder and switch to saving there. */
  const handleChangeSaveLocation = async () => {
    if (!window.electron?.selectDirectory || !window.electron?.saveProjectToPath) return;
    const dir = await window.electron.selectDirectory();
    if (!dir) return;
    const data = form.getValues();
    const { path: destPath, name: usedName } = await freeFilePath(dir, projectName, projectExtensionFor(data), currentFilePath);
    try {
      const dataWithPaths = extractFilePaths(data);
      const jsonString = JSON.stringify(dataWithPaths, null, 2);
      // Remove the old location from recent files before saving to the new one
      if (currentFilePath && window.electron.removeRecentFile) {
        await window.electron.removeRecentFile(currentFilePath);
      }
      // Release the lock on the old file
      if (currentFilePath && window.electron.deleteLockFile) {
        await window.electron.deleteLockFile(currentFilePath);
      }
      await window.electron.saveProjectToPath({ filePath: destPath, content: jsonString });
      setCurrentFilePath(destPath);
      if (window.electron.writeLockFile) await window.electron.writeLockFile(destPath);
      toast({
        variant: "success",
        title: "Save Location Changed",
        description: usedName !== projectName ? `Saved as “${usedName}” — that folder already had a “${projectName}”.` : destPath,
      });
    } catch (err) {
      toast({ variant: "destructive", title: "Failed to Change Location", description: String(err) });
    }
  };

  // Helper function to restore lightweight lazy File handles from saved paths (Electron only).
  // Uses ONE batched existence-check IPC call (~10 ms for 150+ annexures) instead of reading
  // tens of megabytes of PDF bytes into RAM at project-open time. Bytes are loaded on-demand
  // only when previewing a PDF or generating a Paperbook.
  const restoreFilesFromPaths = async (data: any, projectFilePath?: string | null) => {
    if (!window.electron?.readFileByPath) return;

    const needsTypedOrTranslated = (copyType: string) =>
      copyType === 'true and typed copy' || copyType === 'true and translated copy';

    const FILE_PAIRS: Array<[string, string, string]> = [
      ["file", "filePath", "relativeFilePath"],
      ["typedOrTranslatedFile", "typedOrTranslatedFilePath", "relativeTypedOrTranslatedFilePath"],
      ["userFile", "userFilePath", "relativeUserFilePath"],
      ["receiptFile", "receiptFilePath", "relativeReceiptFilePath"],
      ["appendixFile", "appendixFilePath", "relativeAppendixFilePath"],
    ];

    interface PendingSlot {
      node: any;
      fileKey: string;
      pathKey: string;
      label: string;
      origPath?: string;
      origRel?: string;
      candidates: string[];
    }

    const slots: PendingSlot[] = [];
    const allCandidates: string[] = [];

    const collectSlots = (node: any, pathTrace: string): void => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          collectSlots(node[i], `${pathTrace}[${i}]`);
        }
        return;
      }
      for (const [fileKey, pathKey, relKey] of FILE_PAIRS) {
        if (
          fileKey === "typedOrTranslatedFile" &&
          typeof node.copyType === "string" &&
          !needsTypedOrTranslated(node.copyType)
        ) {
          continue;
        }
        const fp = typeof node[pathKey] === "string" && node[pathKey].trim() ? node[pathKey] : undefined;
        const rp = typeof node[relKey] === "string" && node[relKey].trim() ? node[relKey] : undefined;
        if ((fp || rp) && !(node[fileKey] instanceof File)) {
          const candidates: string[] = [];
          if (fp) candidates.push(fp);
          if (projectFilePath && rp) {
            const relCandidate = resolveAgainstProject(projectFilePath, rp);
            if (relCandidate && !candidates.includes(relCandidate)) candidates.push(relCandidate);
          }
          if (projectFilePath && fp) {
            const bundledCandidate = resolveAgainstProject(projectFilePath, `annexures/${baseNameOf(fp)}`);
            if (bundledCandidate && !candidates.includes(bundledCandidate)) candidates.push(bundledCandidate);
          }
          for (const c of candidates) allCandidates.push(c);
          slots.push({ node, fileKey, pathKey, label: `${pathTrace}.${fileKey}`, origPath: fp, origRel: rp, candidates });
        }
      }
      for (const [k, v] of Object.entries(node)) {
        if (v && typeof v === "object" && !(v instanceof File) && !(v instanceof Date)) {
          collectSlots(v, pathTrace ? `${pathTrace}.${k}` : k);
        }
      }
    };

    collectSlots(data, "project");
    if (slots.length === 0) return;

    const missing: string[] = [];

    if (typeof window.electron.pathsExistBatch === "function") {
      // Fast path: ONE batched parallel stat call across all candidate paths (~10 ms)
      const existsMap = (await window.electron.pathsExistBatch(allCandidates).catch(() => ({}))) || {};
      for (const slot of slots) {
        const resolved = slot.candidates.find((c) => existsMap[c]);
        if (resolved) {
          markFileAvailable(resolved);
          if (resolved !== slot.origPath) {
            slot.node[slot.pathKey] = resolved;
          }
          slot.node[slot.fileKey] = createLazyDiskFile(resolved);
        } else {
          const display = slot.origPath || slot.origRel || "";
          console.warn(`[RESTORE] MISSING: "${display}" (${slot.label})`);
          missing.push(display.split('\\').pop() || display.split('/').pop() || display);
          if (slot.origPath) markFileUnavailable(slot.origPath);
          slot.node[slot.fileKey] = null;
        }
      }
    } else {
      // Legacy fallback if running against an older preload without pathsExistBatch
      for (const slot of slots) {
        let found: File | null = null;
        for (const c of slot.candidates) {
          const file = await restoreFileFromPath(c);
          if (file) {
            markFileAvailable(c);
            if (c !== slot.origPath) slot.node[slot.pathKey] = c;
            found = file;
            break;
          }
        }
        if (found) {
          slot.node[slot.fileKey] = found;
        } else {
          const display = slot.origPath || slot.origRel || "";
          missing.push(display.split('\\').pop() || display.split('/').pop() || display);
          if (slot.origPath) markFileUnavailable(slot.origPath);
          slot.node[slot.fileKey] = null;
        }
      }
    }

    if (missing.length > 0) {
      toast({
        variant: "destructive",
        title: "Some files could not be restored",
        description: `${missing.length} file(s) were not found on disk and will need to be re-selected: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`,
      });
    }
  };

  // New Project now asks the user which document type to start.
  const handleNew = () => {
    guardUnsaved(() => {
    if (WP_ENABLED || OA_ENABLED) { setModeDialog("new"); return; }
    // Production (WP hidden): New Project creates a blank SLP directly.
    suppressDirtyRef.current = true;
    form.reset(newBlankProject("SLP"));
    suppressDirtyRef.current = false;
    markClean();
    setCurrentFilePath(null);
    setNameOverride(null);
    const defaultView = getSettings().slpTabView ?? 'splitter';
    window.dispatchEvent(new CustomEvent('drafto-new-project', { detail: { mode: defaultView } }));
    toast({ title: "New Project", description: "A new blank project has been created." });
    });
  };

  // Apply the chosen draft type. On startup, if the user keeps SLP the launch
  // project already matches, so we leave it untouched; otherwise we reset to a
  // fresh blank project of the chosen type.
  const applyDraftMode = (courtType: DraftoProject["courtType"]) => {
    const reason = modeDialog;
    setModeDialog(null);
    if (reason === "startup" && courtType === form.getValues("courtType")) return;
    suppressDirtyRef.current = true;
    form.reset(newBlankProject(courtType));
    suppressDirtyRef.current = false;
    markClean();
    setCurrentFilePath(null);
    setNameOverride(null);
    const defaultView = getSettings().slpTabView ?? 'splitter';
    window.dispatchEvent(new CustomEvent('drafto-new-project', { detail: { mode: defaultView } }));
    if (reason === "new") {
      const label = courtType === "WritPetitionDHC" ? "Writ Petition (Delhi HC)"
        : courtType === "OriginalApplicationCAT" ? "Original Application (CAT)"
        : courtType === "CustomCourt" ? "Custom Court / Petition"
        : courtType === "ExistingMatterFiling" ? "Filing in an Existing Matter"
        : courtType === "Appeal" ? "Appeal"
        : courtType === "WritPetitionSC" ? "Writ Petition (SC)"
        : courtType === "WritPetitionPIL" ? "Writ Petition (PIL)"
        : "SLP";
      toast({ title: "New Project", description: `A new blank ${label} project has been created.` });
    }
  };

  const handleConvertProject = (targetCourtType: ProjectCourtType) => {
    try {
      const currentData = form.getValues();
      const currentType = currentData.courtType ?? "SLP";
      const converted = convertProjectCourtType(currentData, targetCourtType);

      const prevExt = projectExtensionFor({ courtType: currentType });
      const nextExt = projectExtensionFor({ courtType: targetCourtType });

      // If switching file extension (e.g. .drafto <-> .scwp), clear currentFilePath
      // and delete lock file so the user saves cleanly under the new extension.
      if (prevExt !== nextExt && currentFilePath) {
        if (window.electron?.deleteLockFile) {
          window.electron.deleteLockFile(currentFilePath).catch(() => {});
        }
        setCurrentFilePath(null);
        toast({
          title: `Project converted to ${getDocumentTypeOption(targetCourtType).label}`,
          description: `Format changed from .${prevExt} to .${nextExt}. Please Save your project to create the new file.`,
        });
      } else {
        toast({
          title: `Project converted to ${getDocumentTypeOption(targetCourtType).label}`,
          description: "All entered dates, annexures, and case details have been preserved.",
        });
      }

      form.reset(converted);
      window.dispatchEvent(new CustomEvent('drafto-reset-history'));
    } catch (err) {
      console.error("Project conversion error:", err);
      toast({
        variant: "destructive",
        title: "Conversion Failed",
        description: String(err),
      });
    }
  };

  const handleCreateFilingFromMatter = (filingProject: DraftoProject) => {
    guardUnsaved(() => {
      try {
        if (currentFilePath && window.electron?.deleteLockFile) {
          window.electron.deleteLockFile(currentFilePath).catch(() => {});
        }
        suppressDirtyRef.current = true;
        setCurrentFilePath(null);
        setNameOverride(null);
        form.reset(filingProject);
        suppressDirtyRef.current = false;
        markClean();
        window.dispatchEvent(new CustomEvent("drafto-reset-history"));
        const fmt = resolveFilingFormat(filingProject);
        toast({
          title: `Created ${fmt.meta.shortLabel}`,
          description: `Cloned court, parties, and advocate details into a new filing. Save with Ctrl+S.`,
        });
      } catch (err) {
        console.error("Create filing error:", err);
        toast({
          variant: "destructive",
          title: "Could not create filing",
          description: String(err),
        });
      }
    });
  };

  const handleForkProject = (targetCourtType: ProjectCourtType) => {
    try {
      const currentData = form.getValues();
      const forked = forkProjectToCourt(currentData, targetCourtType);
      // Clean up lock file for the original project if any so the user doesn't stay locked to it
      if (currentFilePath && window.electron?.deleteLockFile) {
        window.electron.deleteLockFile(currentFilePath).catch(() => {});
      }
      setCurrentFilePath(null);
      setNameOverride(null);
      form.reset(forked);
      window.dispatchEvent(new CustomEvent('drafto-reset-history'));
      const targetOpt = getDocumentTypeOption(targetCourtType);
      toast({
        title: `Forked to ${targetOpt.label}`,
        description: `Created a fresh draft for ${targetOpt.forumName}. Click 'Save Project' to save this new draft to your chosen path.`,
      });
    } catch (err) {
      console.error("Fork project error:", err);
      toast({
        variant: "destructive",
        title: "Fork Failed",
        description: String(err),
      });
    }
  };

  const handleImportData = (sourceProject: DraftoProject, options: ImportDataOptions) => {
    try {
      const currentData = form.getValues();
      const merged = importProjectData(currentData, sourceProject, options);
      form.reset(merged);
      toast({
        title: "Import Successful",
        description: "Selected project data merged gracefully into your active draft.",
      });
    } catch (err) {
      console.error("Import data error:", err);
      toast({
        variant: "destructive",
        title: "Import Failed",
        description: String(err),
      });
    }
  };
  
  // Paper-book generation requires an active subscription. The SLP paper-book
  // checks this inside its own submit handler; the HC and CAT paper-books are
  // generated from here, so they are refused at the same point rather than only
  // by a disabled button — a button can be bypassed by a future shortcut or
  // menu entry, a refusal at the action cannot.
  /**
   * After a project is opened, say plainly if its court is not on the plan.
   * The file always opens — it is the user's own work, and refusing to show it
   * helps nobody — but they should be told at the moment they are wondering,
   * not discover it later by finding they cannot type.
   */
  const noticeIfUncovered = (loaded: { courtType?: string } | null | undefined) => {
    if (!ENTITLEMENT_ENABLED || entLoading || !loaded) return;
    const ct = (loaded.courtType ?? "SLP") as CourtType;
    if (allowsCourtType(entitlement, ct)) return;
    toast({
      title: "Opened read-only",
      description: `The file has been opened in read-only mode since your plan does not include drafts for the ${courtLabel(ct)}.`,
      duration: 8000,
    });
  };

  const blockedByEntitlement = () => {
    if (exportPermission.allowed) return false;
    if (exportPermission.reason === "court") {
      toast({
        variant: "destructive",
        title: "Not on your plan",
        description: `${courtLabel(courtType)} is not included in your plan, so this paper-book cannot be generated.`,
        action: (
          <ToastAction altText="Upgrade" onClick={openManageSubscription}>
            Upgrade
          </ToastAction>
        ),
      });
      return true;
    }
    toast({
      variant: "destructive",
      title: "Subscription required",
      description:
        "Paper-book generation is disabled because your subscription isn’t active. Renew to continue.",
      action: (
        <ToastAction altText="Renew" onClick={openManageSubscription}>
          Renew
        </ToastAction>
      ),
    });
    return true;
  };

  const downloadDocx = async (docx: string, fileName: string, intoFolder?: string) => {
    // Same gate as the paper-book: an active subscription AND this court on the
    // plan. A document is a document, whichever button produced it.
    if (blockedByEntitlement()) return;

    // Try Electron first (with default path)
    try {
      if (typeof window !== "undefined" && window.electron?.saveDocx) {
        const settings = getSettings();
        
        // Get case name for subfolder
        const petitionerName = projectName;
        
        const savedPath = await window.electron.saveDocx({
          fileName,
          content: docx,
          // A folder chosen for this batch is used as-is; the default folder
          // from Settings still gets a subfolder per case.
          defaultPath: intoFolder || settings.defaultDocxPath || undefined,
          projectFolder: intoFolder ? undefined : petitionerName,
        });
        if (savedPath) {
          incrementGenerationCount('docx');
          toast({ title: "DOCX Generated", description: `Saved to ${savedPath}` });
          const dir = savedPath.replace(/[\\/][^\\/]+$/, '');
          window.electron.revealFilePath?.(savedPath);
          return;
        }
      }
    } catch (err) {
      console.error("Electron DOCX save failed, falling back to download:", err);
    }
    
    // Fallback to browser download
    const byteCharacters = atob(docx);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    const blob = new Blob([byteArray], {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    incrementGenerationCount('docx');
    saveAs(blob, fileName);
    toast({ title: "DOCX Generated", description: `Your document ${fileName} has been downloaded.` });
  };


  // ── Writ Petition (Delhi HC) & Custom Court document generation ───────────
  const getWpGenerators = (proj: DraftoProject): { id: string; label: string; fn: (d: DraftoProject) => Promise<{ success: boolean; docx?: string; fileName: string }> }[] => {
    const fmt = resolveCourtFormat(proj);
    const list: { id: string; label: string; fn: (d: DraftoProject) => Promise<{ success: boolean; docx?: string; fileName: string }> }[] = [
      { id: "index", label: "Index", fn: generateWpIndex },
    ];
    if (fmt.includeNoticeOfMotion) list.push({ id: "notice", label: "Notice of Motion", fn: generateWpNoticeOfMotion });
    if (fmt.includeUrgencyApplication) list.push({ id: "urgency", label: "Urgency Application", fn: generateWpUrgencyApplication });
    list.push(
      { id: "memo", label: "Memo of Parties", fn: generateWpMemoOfParties },
      { id: "slod", label: "Synopsis & List of Dates", fn: generateWpSynopsisAndLod },
      { id: "petition", label: `${fmt.documentType} (with Affidavit)`, fn: generateWpPetition },
      { id: "cms", label: `Applications (${fmt.appPluralLabel})`, fn: generateWpCms },
      { id: "vakalatnama", label: "Vakalatnama", fn: generateWpVakalatnama },
    );
    return list;
  };

  // ── CAT Original Application ──
  // Make the finished paper-book text-searchable. Windows only (the bundled
  // Tesseract pipeline); a failure is reported but never loses the PDF.
  const runOcrPass = async (pdfBase64: string): Promise<string> => {
    if (!window.electron?.processOcr) return pdfBase64;
    toast({ title: "Running OCR…", description: "Making the scanned pages text-searchable. This takes a while." });
    try {
      const r = await window.electron.processOcr(pdfBase64);
      if (r.success && r.pdf) return r.pdf;
      if (r.error === "cancelled") return pdfBase64;
      throw new Error(r.error || "OCR failed");
    } catch (err) {
      toast({
        variant: "destructive",
        title: "OCR failed",
        description: `${err instanceof Error ? err.message : String(err)} — saving the paper-book without it.`,
      });
      return pdfBase64;
    }
  };


  const handleExportOa = (fn: (d: DraftoProject) => Promise<{ success: boolean; docx?: string; fileName: string }>) => {
    startTransition(async () => {
      const result = await fn(form.getValues());
      if (result?.success && result.docx) await downloadDocx(result.docx, result.fileName);
      else toast({ variant: "destructive", title: "Export Failed", description: "Could not generate the document." });
    });
  };

  // Individual CAT components, in filing order. "Signing Pages" bundles the
  // Last Page(s), Vakalatnama and every application's Affidavit.
  const oaGenerators: { id: string; label: string; fn: (d: DraftoProject) => Promise<{ success: boolean; docx?: string; fileName: string }> }[] = [
    { id: "index", label: "Index", fn: (d) => generateOaIndexDoc(d) },
    { id: "memo", label: "Memo of Parties", fn: generateOaMemoDoc },
    { id: "synopsis", label: "Synopsis and List of Dates", fn: generateOaSynopsisDoc },
    { id: "applications", label: "MA / Petition for Transfer", fn: generateOaApplicationsDoc },
    { id: "oa", label: "Original Application", fn: generateOaBody },
    { id: "signing", label: "Signing Pages", fn: generateOaSigningPagesDoc },
  ];

  const handleExportWp = (fn: (d: DraftoProject) => Promise<{ success: boolean; docx?: string; fileName: string }>) => {
    startTransition(async () => {
      const result = await fn(form.getValues());
      if (result?.success && result.docx) await downloadDocx(result.docx, result.fileName);
      else toast({ variant: "destructive", title: "Export Failed", description: "Could not generate the document." });
    });
  };

  const handleGenerateBriefingNoteStandalone = () => {
    startTransition(async () => {
      try {
        toast({ title: "Generating Skeletal Briefing Note…", description: "Preparing Skeletal Briefing Note (.docx)…" });
        const project = form.getValues();
        const cachedPages = getCachedPaperbookPages(project.projectId);
        const res = await generateBriefingNoteDocx(project, cachedPages);
        if (!res.success || !res.docx) {
          throw new Error("Could not assemble Skeletal Briefing Note");
        }
        await downloadDocx(res.docx, res.fileName);
      } catch (err) {
        toast({
          variant: "destructive",
          title: "Skeletal Briefing Note Failed",
          description: err instanceof Error ? err.message : String(err),
        });
      }
    });
  };

  const handleGenerateAllWp = () => {
    startTransition(async () => {
      const target = await askBatchFolder();
      if (!target) return;
      const data = form.getValues();
      for (const g of getWpGenerators(data)) {
        const r = await g.fn(data);
        if (r?.success && r.docx) await downloadDocx(r.docx, r.fileName, target.folder);
      }
    });
  };

  // ── Existing-Matter Filing document generation ────────────────────────────
  const getFilingGenerators = (proj: DraftoProject): { id: string; label: string; fn: (d: DraftoProject) => Promise<{ success: boolean; docx?: string; fileName: string }> }[] => {
    const fmt = resolveFilingFormat(proj);
    const list: { id: string; label: string; fn: (d: DraftoProject) => Promise<{ success: boolean; docx?: string; fileName: string }> }[] = [
      { id: "index", label: "Index", fn: generateFilingIndex },
      {
        id: "main",
        label: fmt.filingType === "ia" ? `${fmt.appShort} (with Affidavit)` : fmt.meta.shortLabel,
        fn: generateFilingMainDoc,
      },
    ];
    if (fmt.filingType === "ia") {
      list.push({ id: "ia-aff", label: `Standalone Affidavit (${fmt.appShort})`, fn: generateFilingIaAffidavit });
    }
    if (isFilingOtActive(proj)) {
      list.push({ id: "otia", label: "Exemption from Official Translation IA", fn: generateFilingOtIa });
    }
    if (proj.filing?.includeVakalatnama) {
      list.push({ id: "vakalatnama", label: "Vakalatnama", fn: generateFilingVakalatnama });
    }
    return list;
  };

  const handleGenerateAllFiling = () => {
    startTransition(async () => {
      const target = await askBatchFolder();
      if (!target) return;
      const data = form.getValues();
      for (const g of getFilingGenerators(data)) {
        const r = await g.fn(data);
        if (r?.success && r.docx) await downloadDocx(r.docx, r.fileName, target.folder);
      }
    });
  };

  const handleGenerateWpPdf = (opts?: { ocr?: boolean }) => {
    if (blockedByEntitlement()) return;
    startTransition(async () => {
      toast({ title: "Generating PDF…", description: "Assembling the writ-petition paper-book." });
      const result = await generateWpPdf(form.getValues());
      if (!result.success || !result.pdfBase64) {
        toast({ variant: "destructive", title: "PDF Failed", description: result.error || "Could not assemble the PDF." });
        return;
      }
      if (opts?.ocr) result.pdfBase64 = await runOcrPass(result.pdfBase64);
      const offerBriefing = () => window.dispatchEvent(new CustomEvent("drafto-offer-briefing", {
        detail: {
          pageByAnnexId: result.annexureFirstPages || {},
          shortBookmarksPdf: result.shortPdfBase64,
          shortBookmarksFileName: result.shortBookmarksFileName,
        }
      }));
      const settings = getSettings();
      try {
        if (typeof window !== "undefined" && window.electron?.savePdf) {
          const savedPath = await window.electron.savePdf({ fileName: result.fileName, content: result.pdfBase64, defaultPath: (settings as any).defaultPdfPath || undefined });
          if (savedPath) {
            incrementGenerationCount('paperbook');
            toast({ title: "PDF Saved", description: savedPath });
            window.electron.revealFilePath?.(savedPath);
            offerBriefing();
            return;
          }
        }
      } catch { /* fall through to browser download */ }
      const bytes = Uint8Array.from(atob(result.pdfBase64), c => c.charCodeAt(0));
      saveAs(new Blob([bytes], { type: "application/pdf" }), result.fileName);
      offerBriefing();
    });
  };

  // Generating several documents at once has to save them ONE AT A TIME.
  // Without a default save folder each file opens a native Save dialog, and a
  // second dialog requested while the first is still open is dropped by the
  // system — which is how "Affidavits & Vakalatnama" saved the affidavit and
  // silently lost the vakalatnama. runExport resolves once its file is written,
  // so the callers below can await each in turn.
  const runExport = async (type: DocType, iaDetails?: { identifier: string; customText?: string; }, intoFolder?: string) => {
      const data = form.getValues();
      const isScWpDoc = isScWpFamily(data.courtType);
      
      if (type === 'pdf') {
         // This is now handled by the PdfGenerationDialog
         return;
      }
      
      let result;
      try {
        switch (type) {
          case 'ci':
              result = isScWpDoc ? await generateScWpCiDocx(data) : await generateCiDocx(data);
              break;
          case 'or':
              result = await generateOrDocx(data);
              break;
          case 'cior':
              // Legacy: Generate both CI and OR as one file
              result = isScWpDoc ? await generateScWpCiDocx(data) : await generateCiorDocx(data);
              break;
          case 'advocateChecklist':
              result = await generateAdvocateChecklistDocx(data);
              break;
          case 'lp':
              result = await generateLpDocx(data);
              break;
          case 'slod':
              result = isScWpDoc ? await generateScWpSlodDocx(data) : await generateSlodDocx(data);
              break;
          case 'slp':
              result = isScWpDoc ? await generateScWpPetitionDocx(data) : await generateSlpDocx(data);
              break;
          case 'appendix':
              // Only typed-out Appendix documents can be exported as a DOCX;
              // uploaded PDFs go straight into the paper-book.
              if (getActiveAppendixItems(data).some(i => i.useManual && (i.manualEntry || '').trim())) {
                  result = await generateAppendixDocx(data);
              } else {
                  toast({ variant: "destructive", title: "Export Skipped", description: "There is no typed-out Appendix to export." });
                  return;
              }
              break;
          case 'filingMemo':
              result = isScWpDoc ? await generateScWpFilingMemoDocx(data) : await generateFilingMemoDocx(data);
              break;
          case 'vakalatnama':
              result = await generateVakalatnamaDocx(data);
              break;
          case 'ia':
              if (iaDetails) {
                  result = isScWpDoc
                    ? await generateScWpIaDocx(data, iaDetails.identifier, iaDetails.customText)
                    : await generateIaDocx(data, iaDetails.identifier, iaDetails.customText);
              }
              break;
          default:
              toast({ variant: "destructive", title: "Export Failed", description: "Invalid document type." });
              return;
        }

        if (result && result.success && result.docx) {
          await downloadDocx(result.docx, result.fileName, intoFolder);
        } else if (result && !result.success) {
          toast({ variant: "destructive", title: "Export Failed", description: result.message || "Could not generate DOCX file." });
        }
      } catch (err: any) {
        console.error(`Export failed for ${type}:`, err);
        toast({ variant: "destructive", title: "Export Failed", description: err?.message || String(err) });
      }
  };

  const startExport = (run: () => Promise<void>) => { startTransition(() => { void run(); }); };

  // Where a batch of documents goes. With a default folder set in Settings,
  // straight there; otherwise the user is asked ONCE and every file in the
  // batch lands in the folder they choose, rather than a Save dialog per file.
  // Returns undefined if they cancel, which abandons the batch.
  const askBatchFolder = async (): Promise<{ folder?: string } | null> => {
    if (getSettings().defaultDocxPath) return {};
    const picked = await window.electron?.pickSaveFolder?.();
    if (!picked) return null;
    return { folder: picked };
  };

  const handleExport = (type: DocType, iaDetails?: { identifier: string; customText?: string; }) => {
    startExport(() => runExport(type, iaDetails));
  };

  // Per-section 1-click DOCX export event dispatched from pane headers across all courts
  const sectionExportHandlerRef = useRef<(action: string) => void>(() => {});
  sectionExportHandlerRef.current = (action: string) => {
    switch (action) {
      case "slod":
      case "slp":
      case "appendix":
      case "lp":
      case "advocateChecklist":
        handleExport(action);
        break;
      case "wp-slod":
        handleExportWp(generateWpSynopsisAndLod);
        break;
      case "wp-petition":
        handleExportWp(generateWpPetition);
        break;
      case "wp-cms":
        handleExportWp(generateWpCms);
        break;
      case "oa-slod":
        handleExportOa(generateOaSynopsisDoc);
        break;
      case "oa-petition":
        handleExportOa(generateOaBody);
        break;
      case "oa-applications":
        handleExportOa(generateOaApplicationsDoc);
        break;
      case "filing-main":
        handleExportWp(generateFilingMainDoc);
        break;
    }
  };
  useEffect(() => {
    const onSectionDocx = (e: Event) => {
      const action = (e as CustomEvent<{ action?: string }>)?.detail?.action;
      if (action) sectionExportHandlerRef.current(action);
    };
    window.addEventListener("drafto-export-docx", onSectionDocx);
    return () => window.removeEventListener("drafto-export-docx", onSectionDocx);
  }, []);
  
  const runExportAllIas = async (intoFolder?: string) => {
    const data = form.getValues();
    const allIas = isScWpFamily(data.courtType) ? getScWpIaList(data) : getIaList(data);

    for (const ia of allIas) {
        await runExport("ia", { identifier: ia.id, customText: ia.title }, intoFolder);
    }
    
    if (allIas.length === 0) {
        toast({ variant: "destructive", title: "No IAs to Export", description: "There are no active IAs to export." });
    }
  };

  const handleExportAllIas = () => startExport(async () => {
    const batch = await askBatchFolder();
    if (!batch) return;
    await runExportAllIas(batch.folder);
  });
  
  const handleDraftSelectionChange = (id: keyof DraftSelection, checked: boolean) => {
    setDraftSelection(prev => ({ ...prev, [id]: checked }));
  };

  const activeDraftOptions = isScWpFamily(courtType)
    ? scWpDraftOptions
    : isAppeal(courtType)
      ? appealDraftOptions
      : draftOptions;

  const handleSelectAllDrafts = () => {
    setDraftSelection(
      activeDraftOptions.reduce((acc, opt) => ({ ...acc, [opt.id]: true }), {} as DraftSelection)
    );
  };
  
  const handleClearAllDrafts = () => {
    setDraftSelection(
      activeDraftOptions.reduce((acc, opt) => ({ ...acc, [opt.id]: false }), {} as DraftSelection)
    );
  };

  const handleGenerateDrafts = () => {
    startExport(async () => {
        const batch = await askBatchFolder();
        if (!batch) return;
        const into = batch.folder;
        if (draftSelection.ci) await runExport('ci', undefined, into);
        if (draftSelection.or) await runExport('or', undefined, into);
        if (draftSelection.advocateChecklist) await runExport('advocateChecklist', undefined, into);
        if (draftSelection.lp) await runExport('lp', undefined, into);
        if (draftSelection.slod) await runExport('slod', undefined, into);
        if (draftSelection.slp) await runExport('slp', undefined, into);
        if (draftSelection.appendix) await runExport('appendix', undefined, into);
        if (draftSelection.filingMemo) await runExport('filingMemo', undefined, into);
        if (draftSelection.ias) await runExportAllIas(into);
    });
  }

  const handleGenerateAffidavitsAndVakalatnama = () => {
    startTransition(async () => {
        const data = form.getValues();

        const batch = await askBatchFolder();
        if (!batch) return;
        const into = batch.folder;

        const affidavitResult = isScWpFamily(data.courtType)
          ? await generateScWpAffidavitsDocx(data)
          : await generateAffidavitsDocx(data);
        if (affidavitResult.success && affidavitResult.documents) {
            for (const doc of affidavitResult.documents) {
                if (doc.success && doc.docx) {
                    await downloadDocx(doc.docx, doc.fileName, into);
                }
            }
        } else if (!affidavitResult.success) {
            toast({ variant: "destructive", title: "Affidavit Generation Failed", description: affidavitResult.message || "Could not generate affidavit files." });
        }

        const vakalatnamaResult = await generateVakalatnamaDocx(data);
        if (vakalatnamaResult.success && vakalatnamaResult.docx) {
            await downloadDocx(vakalatnamaResult.docx, vakalatnamaResult.fileName, into);
        } else if (!vakalatnamaResult.success) {
            toast({ variant: "destructive", title: "Vakalatnama Generation Failed", description: vakalatnamaResult.message || "Could not generate Vakalatnama." });
        }
    });
  };

  const handleGoHome = () => {
    if (!onGoHome) return;
    guardUnsaved(async () => {
      if (currentFilePath && window.electron?.deleteLockFile) {
        await window.electron.deleteLockFile(currentFilePath).catch(() => {});
      }
      markClean();
      setCurrentFilePath(null);
      setNameOverride(null);
      onGoHome();
    });
  };

  return (
    <header className="flex h-12 items-center justify-between gap-2 border-b bg-card px-2 overflow-hidden">
      <div className="flex shrink-0 items-center">
        {onGoHome ? (
          <button
            type="button"
            onClick={handleGoHome}
            title="Home — All Projects & Templates"
            aria-label="Home — All Projects & Templates"
            className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-accent/70 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src="./drafto-logo.png" alt="Drafto" className="h-[22px] w-[22px] object-contain" />
          </button>
        ) : (
          <div className="flex h-8 w-8 items-center justify-center">
            <img src="./drafto-logo.png" alt="Drafto" className="h-[22px] w-[22px] object-contain" />
          </div>
        )}
      </div>
      <ProjectNameField
        name={projectName}
        chosen={nameIsChosen}
        filePath={currentFilePath}
        saveStatus={saveStatusText}
        onCommit={commitProjectName}
      />
      <div className="flex shrink-0 items-center gap-1">
        <MayurButton section="master" variant="master" />
        <Separator orientation="vertical" className="h-6" />
        <Button variant="ghost" size="icon" title="Undo" onClick={undo} disabled={!canUndo}><Undo /></Button>
        <Button variant="ghost" size="icon" title="Redo" onClick={redo} disabled={!canRedo}><Redo /></Button>

        <Separator orientation="vertical" className="h-6" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">Project</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-[220px]">
            <DropdownMenuItem onSelect={handleNew}>
              <FilePlus className="mr-2" />New Project
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => {
              if (window.electron?.listDraftoFiles) {
                setShowLoadDialog(true);
              } else {
                fileInputRef.current?.click();
              }
            }}>
              <FolderOpen className="mr-2" />Open / Load Project…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={handleSave} className="justify-between">
              <span className="flex items-center"><Save className="mr-2" />Save Project</span>
              <span className="ml-4 text-[10px] text-muted-foreground font-mono">Ctrl+S</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={handleChangeSaveLocation} disabled={!window.electron?.saveProjectToPath}>
              <FolderOpen className="mr-2" />Save As / Change Folder…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setShowNewFilingDialog(true)}>
              <FilePenLine className="mr-2 h-4 w-4" />
              <span>New Filing in This Matter…</span>
              <span className="ml-auto pl-2 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">Beta</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setShowConvertDialog(true)}>
              <ArrowRightLeft className="mr-2" />Convert / Fork Draft…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setShowImportDialog(true)}>
              <FileUp className="mr-2 h-4 w-4" />Import Data from Project…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={async () => {
                try {
                  const raw = form.getValues();
                  const serialized = extractFilePaths(raw);
                  const res = await exportPortablePack(raw, serialized, projectName, projectExtensionFor(raw));
                  toast({
                    variant: "success",
                    title: "Portable Pack Exported",
                    description: `${res.fileName} (${res.fileCount} attached PDF${res.fileCount === 1 ? "" : "s"} bundled).`,
                  });
                } catch (err) {
                  toast({ variant: "destructive", title: "Export Failed", description: String(err) });
                }
              }}
            >
              <Archive className="mr-2 h-4 w-4" />Export Portable Pack (.zip)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Separator orientation="vertical" className="h-6" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 px-2 text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-500/10 hover:text-blue-700 dark:hover:text-blue-300 data-[state=open]:bg-blue-500/10 focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
              title="Export Word Document (.docx)"
              disabled={isPending}
            >
              {isPending
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : <FileText className="h-3.5 w-3.5 shrink-0" />
              }
              <span>DOCX</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {courtType === "OriginalApplicationCAT" ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                    <FileDown className="mr-2" />
                    <span>Original Application</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="p-1">
                    <DropdownMenuItem onSelect={() => handleExportOa(generateOaAll)}>
                        <FileDown className="mr-2" />Complete Document
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {oaGenerators.map(g => (
                        <DropdownMenuItem key={g.id} onSelect={() => handleExportOa(g.fn)}>
                            {g.label}
                        </DropdownMenuItem>
                    ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : courtType === "ExistingMatterFiling" ? (
              (() => {
                const liveVals = form.getValues();
                const fmt = resolveFilingFormat(liveVals);
                const gens = getFilingGenerators(liveVals);
                return (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                        <FileDown className="mr-2" />
                        <span>{fmt.meta.shortLabel}</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="p-1">
                        <DropdownMenuItem onSelect={handleGenerateAllFiling}>
                            <FileDown className="mr-2" />All Documents (.docx)
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {gens.map(g => (
                            <DropdownMenuItem key={g.id} onSelect={() => handleExportWp(g.fn)}>
                                {g.label}
                            </DropdownMenuItem>
                        ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                );
              })()
            ) : courtType === "WritPetitionDHC" || courtType === "CustomCourt" ? (
              (() => {
                const liveVals = form.getValues();
                const fmt = resolveCourtFormat(liveVals);
                const gens = getWpGenerators(liveVals);
                return (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                        <FileDown className="mr-2" />
                        <span>{courtType === "CustomCourt" ? (fmt.documentType || "Petition") : "Writ Petition"}</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="p-1">
                        <DropdownMenuItem onSelect={handleGenerateAllWp}>
                            <FileDown className="mr-2" />All Documents (.docx)
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {gens.map(g => (
                            <DropdownMenuItem key={g.id} onSelect={() => handleExportWp(g.fn)}>
                                {g.label}
                            </DropdownMenuItem>
                        ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                );
              })()
            ) : (
              <>
              <DropdownMenuSub
                open={draftsSubOpen}
                onOpenChange={(next) => {
                  if (!next && keepDraftsSubOpenRef.current) return;
                  setDraftsSubOpen(next);
                }}
              >
                <DropdownMenuSubTrigger>
                    <FileDown className="mr-2" />
                    <span>Drafts</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="p-2 min-w-[240px]">
                    {activeDraftOptions.map(option => (
                        <DropdownMenuItem
                            key={option.id}
                            onSelect={(e) => {
                                e.preventDefault();
                                pinDraftsSubOpen();
                                handleDraftSelectionChange(option.id, !draftSelection[option.id]);
                            }}
                            className="flex items-center gap-2 cursor-pointer"
                        >
                            <Checkbox
                                checked={!!draftSelection[option.id]}
                                className="h-3.5 w-3.5 pointer-events-none"
                                aria-hidden="true"
                            />
                            <span className="text-xs">{option.label}</span>
                        </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    {(() => {
                        const selectedCount = activeDraftOptions.filter(o => draftSelection[o.id]).length;
                        return (
                            <div
                                className="flex flex-col gap-1.5 pt-1"
                                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); pinDraftsSubOpen(); }}
                                onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); pinDraftsSubOpen(); }}
                            >
                                <div className="flex justify-between gap-1">
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 flex-1 text-xs cursor-pointer"
                                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); pinDraftsSubOpen(); handleSelectAllDrafts(); }}
                                    >
                                        Select All
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 flex-1 text-xs cursor-pointer"
                                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); pinDraftsSubOpen(); handleClearAllDrafts(); }}
                                    >
                                        Clear All
                                    </Button>
                                </div>
                                <Button
                                    type="button"
                                    size="sm"
                                    className="h-7 w-full text-xs cursor-pointer"
                                    disabled={selectedCount === 0}
                                    onClick={() => {
                                        keepDraftsSubOpenRef.current = false;
                                        setDraftsSubOpen(false);
                                        handleGenerateDrafts();
                                    }}
                                >
                                    {selectedCount > 0 ? `Generate Selected (${selectedCount})` : "Generate Selected"}
                                </Button>
                            </div>
                        );
                    })()}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem onSelect={handleGenerateAffidavitsAndVakalatnama}>
                  <FileDown className="mr-2" />Affidavit(s) and Vakalatnama(s)
              </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={handleGenerateBriefingNoteStandalone}>
              <FileText className="mr-2 h-4 w-4" />Skeletal Briefing Note (.docx)
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setImportOpen(true)}>
              <FileDiff className="mr-2" />Import tracked changes…
              <span className="ml-2 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">Beta</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Controlled: opened from the DOCX menu above (no standalone button). */}
        <ImportChangesDialog open={importOpen} onOpenChange={setImportOpen} />
        <AnnexureDrawer
          open={showAnnexureDrawer}
          onOpenChange={setShowAnnexureDrawer}
        />

        {(() => {
          const pdfBtnClass =
            "h-8 gap-1.5 px-2 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-500/10 hover:text-red-700 dark:hover:text-red-300 data-[state=open]:bg-red-500/10 focus-visible:ring-1 focus-visible:ring-ring cursor-pointer";
          const pdfButtonInner = (
            <>
              {isPending
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : <FileText className="h-3.5 w-3.5 shrink-0" />
              }
              <span>PDF</span>
            </>
          );
          // A loaded writ petition uses the WP paper-book assembler; the same
          // button opens the SLP paper-book dialog otherwise.
          if (courtType === "ExistingMatterFiling") {
            return (
              <FilingPdfGenerationDialog>
                <Button variant="ghost" size="sm" className={pdfBtnClass} title="Generate Filing Paperbook (PDF)" disabled={isPending}>
                  {pdfButtonInner}
                </Button>
              </FilingPdfGenerationDialog>
            );
          }
          if (courtType === "OriginalApplicationCAT") {
            return (
              <OaPdfGenerationDialog>
                <Button variant="ghost" size="sm" className={pdfBtnClass} title="Generate Original Application Paperbook (PDF)" disabled={isPending}>
                  {pdfButtonInner}
                </Button>
              </OaPdfGenerationDialog>
            );
          }
          return courtType === "WritPetitionDHC" || courtType === "CustomCourt" ? (
            <WpPdfGenerationDialog>
              <Button variant="ghost" size="sm" className={pdfBtnClass} title={courtType === "CustomCourt" ? "Generate Paperbook (PDF)" : "Generate Writ Petition Paperbook (PDF)"} disabled={isPending}>
                {pdfButtonInner}
              </Button>
            </WpPdfGenerationDialog>
          ) : (
            <PdfGenerationDialog>
              <Button variant="ghost" size="sm" className={pdfBtnClass} title="Export PDF Paperbook" disabled={isPending}>
                {pdfButtonInner}
              </Button>
            </PdfGenerationDialog>
          );
        })()}

        <Separator orientation="vertical" className="h-6" />

        <NotificationsPopover />

        <SettingsDialog>
          <Button variant="ghost" size="sm" className="relative focus-visible:ring-1 focus-visible:ring-ring" title="Settings (Ctrl+,)" aria-label="Settings">
            <Settings className="h-4 w-4" />
            {updateAvailable && (
              <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-orange-500" />
            )}
          </Button>
        </SettingsDialog>

        {/* Quick Load — the last few projects, one click to reopen. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="gap-1 px-2" title="Quick Load a recent project">
              <History className="h-4 w-4" />
              <ChevronDown className="h-3 w-3 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[240px]">
            <DropdownMenuLabel className="text-xs">Recent projects</DropdownMenuLabel>
            {recentProjects.length === 0 ? (
              <DropdownMenuItem disabled className="text-xs text-muted-foreground">No recent projects yet</DropdownMenuItem>
            ) : (
              recentProjects.slice(0, 3).map((rp) => (
                <DropdownMenuItem key={rp.path} onSelect={() => handleQuickLoad(rp)} className="text-xs" title={rp.path}>
                  <FolderOpen className="mr-2 h-3.5 w-3.5 shrink-0" />
                  <span className="truncate max-w-[210px]">{rp.name}</span>
                </DropdownMenuItem>
              ))
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-xs"
              onSelect={() => {
                if (window.electron?.listDraftoFiles) setShowLoadDialog(true);
                else fileInputRef.current?.click();
              }}
            >
              <FolderOpen className="mr-2 h-3.5 w-3.5" />Load another project…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" title="Account" aria-label="Account">
              <User className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>
              {user?.displayName || user?.email}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => signOut()}>
              <LogOut className="mr-2 h-4 w-4" />
              Sign Out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleLoad}
        accept=".drafto,.scappeal,.scwp,.scpil,.dhcwp,.catoa,.custom,.filing"
        className="hidden"
      />
      <LoadProjectDialog
        open={showLoadDialog}
        onOpenChange={setShowLoadDialog}
        onLoadFromPath={handleLoadFromPath}
      />
      <ConvertProjectDialog
        open={showConvertDialog}
        onOpenChange={setShowConvertDialog}
        currentCourtType={courtType}
        onConvert={handleConvertProject}
        onOpenFork={() => setShowForkDialog(true)}
      />
      <ForkProjectDialog
        open={showForkDialog}
        onOpenChange={setShowForkDialog}
        currentProject={form.getValues()}
        onFork={handleForkProject}
      />
      <ImportProjectDataDialog
        open={showImportDialog}
        onOpenChange={setShowImportDialog}
        currentTargetProject={form.getValues()}
        onImport={handleImportData}
      />
      <NewFilingDialog
        open={showNewFilingDialog}
        onOpenChange={setShowNewFilingDialog}
        sourceProject={form.getValues()}
        onCreateFiling={handleCreateFilingFromMatter}
      />
      <ModeSelectDialog
        open={modeDialog !== null}
        onSelect={applyDraftMode}
        dismissible={modeDialog === "new"}
        onClose={() => setModeDialog(null)}
      />
      <AlertDialog
        open={unsavedDialogOpen}
        onOpenChange={(open) => {
          if (!open && !savingBeforeContinue) {
            pendingUnsavedActionRef.current = null;
            setUnsavedDialogOpen(false);
          }
        }}
      >
        <AlertDialogContent className="sm:max-w-[420px]">
          <AlertDialogHeader>
            <AlertDialogTitle>Save changes before continuing?</AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              You have unsaved edits in <span className="font-medium text-foreground">{projectName}</span>.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={savingBeforeContinue}
              onClick={() => {
                pendingUnsavedActionRef.current = null;
                setUnsavedDialogOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={savingBeforeContinue}
              onClick={handleUnsavedDiscard}
            >
              Discard Changes
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={savingBeforeContinue}
              onClick={handleUnsavedSaveAndContinue}
            >
              {savingBeforeContinue && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save &amp; Continue
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* OneDrive / Shared-Drive File Conflict Guard */}
      <AlertDialog open={conflictDialogOpen} onOpenChange={setConflictDialogOpen}>
        <AlertDialogContent className="sm:max-w-[460px]">
          <AlertDialogHeader>
            <AlertDialogTitle>File changed on disk by another user</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              <span className="font-medium text-foreground">{currentFilePath?.split(/[\\/]/).pop()}</span> was modified on disk since you opened it (for example via OneDrive or a colleague&apos;s laptop). How would you like to proceed?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-2 flex-wrap">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                setConflictDialogOpen(false);
                const pending = pendingConflictSaveRef.current;
                pendingConflictSaveRef.current = null;
                if (!pending || !currentFilePath || !window.electron?.saveProjectToPath) return;
                const ext = projectExtensionFor(form.getValues());
                const dir = currentFilePath.replace(/[\\/][^\\/]+$/, "");
                const copyStem = `${projectName} (Copy ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }).replace(/[:\s]/g, "-")})`;
                const { path: copyPath } = await freeFilePath(dir, copyStem, ext);
                await window.electron.saveProjectToPath({ filePath: copyPath, content: pending.jsonString });
                setCurrentFilePath(copyPath);
                lastKnownMtimeRef.current = await window.electron.getFileMtime?.(copyPath).catch(() => Date.now()) ?? Date.now();
                savedRevRef.current = Math.max(savedRevRef.current, pending.targetRev);
                dirtySinceRef.current = null;
                setSaveStatusText(`Saved copy`);
                toast({ variant: "success", title: "Saved as Copy", description: copyPath });
              }}
            >
              Save as Copy
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={async () => {
                setConflictDialogOpen(false);
                pendingConflictSaveRef.current = null;
                if (currentFilePath) {
                  await handleLoadFromPath(currentFilePath, { skipConfirm: true });
                }
              }}
            >
              Reload Their Version
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={async () => {
                setConflictDialogOpen(false);
                const pending = pendingConflictSaveRef.current;
                pendingConflictSaveRef.current = null;
                if (!pending || !currentFilePath || !window.electron?.saveProjectToPath) return;
                await window.electron.saveProjectToPath({ filePath: currentFilePath, content: pending.jsonString });
                lastKnownMtimeRef.current = await window.electron.getFileMtime?.(currentFilePath).catch(() => Date.now()) ?? Date.now();
                savedRevRef.current = Math.max(savedRevRef.current, pending.targetRev);
                dirtySinceRef.current = null;
                const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
                setSaveStatusText(`Saved ${timeStr}`);
                toast({ variant: "success", title: "Overwritten Disk Copy" });
              }}
            >
              Overwrite Disk Copy
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </header>
  );
}

