
"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { useForm, FormProvider } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { draftoProjectSchema, type DraftoProject } from "@/lib/schema";
import { newBlankProject } from "@/lib/project-defaults";
import { Card } from "@/components/ui/card";
import { Header, type PendingOpenAction } from "@/components/header";
import { WelcomeHub } from "@/components/welcome-hub";
import { Workspace } from "@/components/workspace";
import { FindReplaceBar } from "@/components/custom/find-replace-bar";
import { CommandPalette } from "@/components/custom/command-palette";
import { MayurProvider } from "@/components/custom/mayur-button";
import { BriefingNotePrompt } from "@/components/dialogs/briefing-note-prompt";
import { FieldRevealProvider } from "@/components/custom/field-reveal-provider";
import { AnnexureNumberingProvider } from "@/lib/annexure-numbering-context";
import { EntitlementProvider, useEntitlement, useCanDraft } from "@/providers/entitlement-provider";
import type { CourtType } from "@/lib/entitlement/entitlement";
import { EarlyBirdOfferDialog } from "@/components/dialogs/early-bird-offer-dialog";
import { EntitlementBanner } from "@/components/custom/entitlement-banner";
import { AutoUpdateBanner } from "@/components/custom/auto-update-banner";
import { ErrorBoundary } from "@/components/error-boundary";
import { ReadOnlyLock } from "@/components/custom/read-only-lock";
import { getSettings } from "@/components/dialogs/settings-dialog";
import { getRecentProjects } from "@/lib/recent-projects";
import { useUndoRedo } from "@/hooks/useUndoRedo";
import { useToast } from "@/hooks/use-toast";
import { useMcpBridge } from "@/hooks/use-mcp-bridge";

export function DraftoClient() {
  return (
    <EntitlementProvider>
      <DraftoClientInner />
    </EntitlementProvider>
  );
}

function DraftoClientInner() {
  const form = useForm<DraftoProject>({
    resolver: zodResolver(draftoProjectSchema),
    defaultValues: newBlankProject(),
    // mode: 'onChange' // This can be performance intensive
  });

  const { undo, redo, canUndo, canRedo } = useUndoRedo(form);
  const { toast } = useToast();
  const { entitlement } = useEntitlement();

  // Full-canvas Welcome Hub on startup so no blank Untitled project or TipTap
  // editors are mounted until the user picks a matter or starts a new draft.
  const [viewMode, setViewMode] = useState<"welcome" | "workspace">("welcome");
  const [pendingOpen, setPendingOpen] = useState<PendingOpenAction>(null);
  const osOpenedRef = useRef(false);

  // Two independent reasons the workspace can be locked:
  //   • the subscription has lapsed  → read-only, "renew" banner
  //   • the open matter's document type is not on their plan → read-only,
  //     "upgrade" banner (the account itself is in perfectly good standing)
  // A grandfathered Early-Bird customer opening a Writ Petition after their
  // one-year grant expires hits the second, not the first.
  const courtType = (form.watch("courtType") ?? "SLP") as CourtType;
  const covered = useCanDraft(courtType);
  const readOnly = entitlement.access === "readonly" || !covered;

  // Single authoritative OS file-open listener (double-click, macOS open-file,
  // second-instance): bypasses Welcome Hub immediately when a file is opened
  // from Explorer/Finder, and forwards to Header when already in workspace.
  useEffect(() => {
    const disposeOpen = window.electron?.onOpenFilePath?.((fp: string) => {
      if (!fp) return;
      osOpenedRef.current = true;
      setPendingOpen({ type: "path", filePath: fp });
      setViewMode("workspace");
    });
    window.electron?.signalRendererReady?.();
    return () => {
      if (typeof disposeOpen === "function") disposeOpen();
    };
  }, []);

  // Optional startup preference: automatically reopen the last active project
  // unless an OS double-click file-open already took precedence.
  useEffect(() => {
    let cancelled = false;
    const maybeAutoReopen = async () => {
      if (getSettings().startupBehavior !== "lastProject") return;
      // Give a tiny window for any queued cold-start OS open-file IPC to land first
      await new Promise((r) => setTimeout(r, 80));
      if (cancelled || osOpenedRef.current) return;

      let candidatePath: string | null = null;
      if (window.electron?.getRecentFiles) {
        const recents = await window.electron.getRecentFiles().catch(() => []);
        if (recents && recents.length > 0) candidatePath = recents[0].path;
      }
      if (!candidatePath) {
        const localRecents = getRecentProjects();
        if (localRecents.length > 0) {
          const fp = localRecents[0].path;
          const exists = window.electron?.pathExists
            ? await window.electron.pathExists(fp).catch(() => false)
            : false;
          if (exists) candidatePath = fp;
        }
      }
      if (!cancelled && !osOpenedRef.current && candidatePath) {
        setPendingOpen({ type: "path", filePath: candidatePath });
        setViewMode("workspace");
      }
    };
    void maybeAutoReopen();
    return () => {
      cancelled = true;
    };
  }, []);

  // Listen for background OCR dependency setup
  useEffect(() => {
    if (!window.electron) return;
    let toastShown = false;
    const offLog = window.electron.onPythonDepsLog((msg) => {
      if (!toastShown) {
        toastShown = true;
        toast({ title: "Setting up OCR engine…", description: msg, duration: 8000 });
      }
    });
    const offReady = window.electron.onPythonDepsReady((ready) => {
      if (ready) {
        toast({ title: "OCR engine ready", description: "All dependencies installed successfully.", duration: 4000 });
      }
    });
    return () => {
      offLog?.();
      offReady?.();
    };
  }, [toast]);

  const handleOpenPathFromHub = useCallback((filePath: string) => {
    setPendingOpen({ type: "path", filePath });
    setViewMode("workspace");
  }, []);

  const handleOpenPathFromMcp = useCallback((filePath: string) => {
    setPendingOpen({ type: "path", filePath, skipConfirm: true });
    setViewMode("workspace");
  }, []);

  const handleOpenFileFromHub = useCallback((file: File) => {
    setPendingOpen({ type: "file", file });
    setViewMode("workspace");
  }, []);

  const handleNewProjectFromHub = useCallback(
    (ct: DraftoProject["courtType"]) => {
      window.dispatchEvent(new CustomEvent("drafto-detach-file-path"));
      form.reset(newBlankProject(ct));
      window.dispatchEvent(new CustomEvent("drafto-reset-history"));
      setPendingOpen(null);
      setViewMode("workspace");
    },
    [form]
  );

  const handleReplaceProjectForMcp = useCallback(
    (nextProject: DraftoProject) => {
      window.dispatchEvent(new CustomEvent("drafto-detach-file-path"));
      form.reset(nextProject);
      window.dispatchEvent(new CustomEvent("drafto-reset-history"));
      setPendingOpen(null);
      setViewMode("workspace");
    },
    [form]
  );

  const handlePendingOpenConsumed = useCallback(() => {
    setPendingOpen(null);
  }, []);

  const handleReturnHome = useCallback(() => {
    setPendingOpen(null);
    setViewMode("welcome");
  }, []);

  // Expose the live open petition to Claude Desktop / Antigravity over Drafto's
  // authenticated local MCP bridge (no API keys required).
  useMcpBridge({
    form,
    viewMode,
    readOnly,
    undo,
    onOpenPath: handleOpenPathFromMcp,
    onNewProject: handleNewProjectFromHub,
    onReplaceProject: handleReplaceProjectForMcp,
  });

  if (viewMode === "welcome") {
    return (
      <FormProvider {...form}>
        <div className="min-h-screen bg-background">
          <AutoUpdateBanner />
          <EntitlementBanner />
          <EarlyBirdOfferDialog />
          <CommandPalette
            viewMode="welcome"
            courtType={courtType}
            onNewProject={handleNewProjectFromHub}
            onGoHome={handleReturnHome}
          />
          <WelcomeHub
            onOpenPath={handleOpenPathFromHub}
            onOpenFile={handleOpenFileFromHub}
            onNewProject={handleNewProjectFromHub}
          />
        </div>
      </FormProvider>
    );
  }

  return (
    <FormProvider {...form}>
      <AnnexureNumberingProvider>
      <FieldRevealProvider>
        <MayurProvider>
          <CommandPalette
            viewMode="workspace"
            courtType={courtType}
            onNewProject={handleNewProjectFromHub}
            onGoHome={handleReturnHome}
          />
          <Card className="border-2 shadow-xl">
            <AutoUpdateBanner />
            <EntitlementBanner uncoveredCourtType={covered ? null : courtType} />
            <EarlyBirdOfferDialog />
            <Header
              undo={undo}
              redo={redo}
              canUndo={canUndo}
              canRedo={canRedo}
              pendingOpen={pendingOpen}
              onPendingOpenConsumed={handlePendingOpenConsumed}
              onGoHome={handleReturnHome}
            />
            <div role="region" aria-label="Workspace">
              {/* Read-only lapse enforcement: lock editing across both the SC and
                  HC interfaces while still allowing reading, selecting, scrolling,
                  and tab/section navigation. Nothing is disabled or blurred. */}
              <ReadOnlyLock active={readOnly}>
                <ErrorBoundary fallbackTitle="Error in Workspace">
                  <Workspace />
                </ErrorBoundary>
              </ReadOnlyLock>
            </div>
          </Card>
          <FindReplaceBar readOnly={readOnly} />
          <BriefingNotePrompt />
        </MayurProvider>
      </FieldRevealProvider>
      </AnnexureNumberingProvider>
    </FormProvider>
  );
}
