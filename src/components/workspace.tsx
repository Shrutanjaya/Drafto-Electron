
"use client";

import { useState, useEffect, useCallback } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BasicTab } from "./tabs/basic-tab";
import { SlpTab } from "./tabs/slp-tab";
import { IasTab } from "./tabs/ias-tab";
import { ListingProformaTab } from "./tabs/listing-proforma-tab";
import { AdvocateChecklistTab } from "./tabs/advocate-checklist-tab";
import { WpWorkspace } from "./wp/wp-workspace";
import { OaWorkspace } from "./oa/oa-workspace";
import { ScWpWorkspace } from "./sc-wp/sc-wp-workspace";
import { ExistingFilingWorkspace } from "./filing/filing-workspace";
import { FIND_REVEAL_EVENT, getPendingReveal } from "@/lib/find-reveal";
import { ErrorBoundary } from "./error-boundary";
import type { DraftoProject } from "@/lib/schema";
import { isScWpFamily, isAppeal } from "@/lib/court-family";

export function Workspace() {
  const form = useFormContext<DraftoProject>();
  // Smart landing tab: brand-new blank drafts start on Preliminary; existing
  // drafts with parties/content open directly into the Petition workspace.
  const [tab, setTab] = useState<string>(() => {
    const vals = form?.getValues();
    const hasParties = Boolean(
      vals?.petitioners?.some((p) => p?.name?.trim()) ||
      vals?.respondents?.some((r) => r?.name?.trim()) ||
      vals?.synopsis?.trim()
    );
    return hasParties ? "slp" : "basic";
  });
  const [visited, setVisited] = useState<Set<string>>(() => new Set([tab]));
  const courtType = useWatch({ name: "courtType" }) as DraftoProject["courtType"] | undefined;

  const handleTabChange = useCallback((next: string) => {
    setTab(next);
    setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
  }, []);

  // Find & Replace navigation and Command Palette / Ctrl+1..5 shortcuts
  useEffect(() => {
    const onReveal = () => {
      const p = getPendingReveal();
      if (p?.tab) handleTabChange(p.tab);
    };
    const tabOrder = ["basic", "slp", "ias", "proforma", "checklist"];
    const onSwitchTab = (e: Event) => {
      const idx = (e as CustomEvent)?.detail?.index;
      if (typeof idx === "number" && tabOrder[idx]) {
        handleTabChange(tabOrder[idx]);
      }
    };
    const onProjectReset = () => {
      const vals = form?.getValues();
      const hasParties = Boolean(
        vals?.petitioners?.some((p) => p?.name?.trim()) ||
        vals?.respondents?.some((r) => r?.name?.trim()) ||
        vals?.synopsis?.trim()
      );
      const landing = hasParties ? "slp" : "basic";
      setTab(landing);
      setVisited(new Set([landing]));
    };
    window.addEventListener(FIND_REVEAL_EVENT, onReveal);
    window.addEventListener("drafto-switch-tab", onSwitchTab);
    window.addEventListener("drafto-reset-history", onProjectReset);
    return () => {
      window.removeEventListener(FIND_REVEAL_EVENT, onReveal);
      window.removeEventListener("drafto-switch-tab", onSwitchTab);
      window.removeEventListener("drafto-reset-history", onProjectReset);
    };
  }, [handleTabChange, form]);

  // Supreme Court writ-petition mode
  if (isScWpFamily(courtType)) {
    return (
      <ErrorBoundary fallbackTitle="Error loading Supreme Court Writ Petition workspace">
        <ScWpWorkspace />
      </ErrorBoundary>
    );
  }

  // Delhi HC writ-petition OR Custom Court mode loads WpWorkspace (which adapts cleanly for CustomCourt).
  if (courtType === "WritPetitionDHC" || courtType === "CustomCourt") {
    return (
      <ErrorBoundary fallbackTitle={courtType === "CustomCourt" ? "Error loading Custom Court workspace" : "Error loading Delhi High Court Writ Petition workspace"}>
        <WpWorkspace />
      </ErrorBoundary>
    );
  }

  // Subsequent Filing in an Existing Matter mode (IA, Counter-Affidavit, Rejoinder, Addl. Affidavit, Written Submissions).
  if (courtType === "ExistingMatterFiling") {
    return (
      <ErrorBoundary fallbackTitle="Error loading Existing-Matter Filing workspace">
        <ExistingFilingWorkspace />
      </ErrorBoundary>
    );
  }

  // CAT Original Application mode.
  if (courtType === "OriginalApplicationCAT") {
    return (
      <ErrorBoundary fallbackTitle="Error loading CAT Original Application workspace">
        <OaWorkspace />
      </ErrorBoundary>
    );
  }

  return (
    <Tabs value={tab} onValueChange={handleTabChange} className="p-1">
      <TabsList className="grid w-full grid-cols-5">
        <TabsTrigger value="basic">Preliminary</TabsTrigger>
        <TabsTrigger value="slp">{isAppeal(courtType) ? "Appeal" : "Petition"}</TabsTrigger>
        <TabsTrigger value="ias">Applications</TabsTrigger>
        <TabsTrigger value="proforma">Listing Proforma</TabsTrigger>
        <TabsTrigger value="checklist">Checklist</TabsTrigger>
      </TabsList>

      {/* Lazy-mount tabs on first visit, then keep them mounted via forceMount
          so switching tabs never destroys/recreates 40+ TipTap editors. */}
      <TabsContent value="basic" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("basic") && <BasicTab />}
      </TabsContent>
      <TabsContent value="slp" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("slp") && <SlpTab />}
      </TabsContent>
      <TabsContent value="ias" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("ias") && <IasTab />}
      </TabsContent>
      <TabsContent value="proforma" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("proforma") && <ListingProformaTab />}
      </TabsContent>
      <TabsContent value="checklist" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("checklist") && <AdvocateChecklistTab />}
      </TabsContent>
    </Tabs>
  );
}

    