"use client";

import { useState, useEffect, useCallback } from "react";
import { useFormContext } from "react-hook-form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScWpBasicTab } from "./sc-wp-basic-tab";
import { ScWpPetitionTab } from "./sc-wp-petition-tab";
import { ScWpIasTab } from "./sc-wp-ias-tab";
import { ListingProformaTab } from "@/components/tabs/listing-proforma-tab";
import { AdvocateChecklistTab } from "@/components/tabs/advocate-checklist-tab";
import { FIND_REVEAL_EVENT, getPendingReveal } from "@/lib/find-reveal";
import type { DraftoProject } from "@/lib/schema";

export function ScWpWorkspace() {
  const form = useFormContext<DraftoProject>();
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

  const handleTabChange = useCallback((next: string) => {
    setTab(next);
    setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)));
  }, []);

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

  return (
    <Tabs value={tab} onValueChange={handleTabChange} className="p-1">
      <TabsList className="grid w-full grid-cols-5">
        <TabsTrigger value="basic">Preliminary</TabsTrigger>
        <TabsTrigger value="slp">Petition</TabsTrigger>
        <TabsTrigger value="ias">Applications</TabsTrigger>
        <TabsTrigger value="proforma">Listing Proforma</TabsTrigger>
        <TabsTrigger value="checklist">Checklist</TabsTrigger>
      </TabsList>

      <TabsContent value="basic" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("basic") && <ScWpBasicTab />}
      </TabsContent>
      <TabsContent value="slp" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("slp") && <ScWpPetitionTab />}
      </TabsContent>
      <TabsContent value="ias" forceMount className="mt-1 data-[state=inactive]:hidden">
        {visited.has("ias") && <ScWpIasTab />}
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
