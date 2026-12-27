"use client";

import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import type { DraftoProject } from "@/lib/schema";
import { annexureRowsOf } from "@/lib/wp/facts-mode";
import {
  annexPrefixFor,
  annexSeriesForProject,
  formatAnnexureLabel,
  formatAnnexureShortTag,
  type AnnexureSeriesConfig,
} from "@/lib/annex-prefix";
import { annexureNumbering } from "@/lib/annexure-numbering";

export interface AnnexurePickerItem {
  id: string;
  num: number;
  label: string;
  details: string;
  title: string;
  date: string;
}

export interface AnnexureBadgeInfo {
  label: string;
  details: string;
  exists: boolean;
}

export interface AnnexureNumberingSnapshot {
  courtType: string;
  prefix: string;
  series: AnnexureSeriesConfig;
  formatLabel: (num: number, isColly?: boolean) => string;
  formatShort: (num: number) => string;
  numberMap: Map<string, number>;
  items: AnnexurePickerItem[];
  byId: Map<string, AnnexureBadgeInfo>;
}

const DEFAULT_SERIES: AnnexureSeriesConfig = { style: "P", startNumber: 1 };

const EMPTY_SNAPSHOT: AnnexureNumberingSnapshot = {
  courtType: "SLP",
  prefix: "P",
  series: DEFAULT_SERIES,
  formatLabel: (num, isColly) => formatAnnexureLabel(num, DEFAULT_SERIES, isColly),
  formatShort: (num) => formatAnnexureShortTag(num, DEFAULT_SERIES),
  numberMap: new Map(),
  items: [],
  byId: new Map(),
};

const AnnexureNumberingContext = createContext<AnnexureNumberingSnapshot | null>(null);

function computeSnapshot(proj: Partial<DraftoProject>): {
  fingerprint: string;
  snapshot: AnnexureNumberingSnapshot;
} {
  const courtType = proj.courtType || "SLP";
  const prefix = annexPrefixFor(courtType);
  const series = annexSeriesForProject(proj);
  const activeRows = annexureRowsOf(proj);

  // Build a compact structural fingerprint covering ONLY annexure metadata
  // (series config, row order, ids, titles, dates, copyTypes, AD/IO flags) — never prose text.
  const fpParts: string[] = [
    courtType,
    prefix,
    series.style,
    series.customPrefix || "",
    String(series.respondentNo || 1),
    String(series.startNumber || 1),
  ];
  for (let r = 0; r < activeRows.length; r++) {
    const ann = activeRows[r]?.annexures;
    if (!ann || ann.length === 0) continue;
    fpParts.push(`@${r}`);
    for (let j = 0; j < ann.length; j++) {
      const a: any = ann[j];
      fpParts.push(
        `${a?.id ?? ""}|${a?.title ?? a?.particulars ?? ""}|${a?.date ?? ""}|${a?.isAdditionalDocument ? 1 : 0}|${a?.isImpugnedOrder ? 1 : 0}|${a?.isColly ? 1 : 0}`
      );
    }
  }
  const fingerprint = fpParts.join(";");

  const numberMap = annexureNumbering(activeRows, courtType);
  const items: AnnexurePickerItem[] = [];
  const byId = new Map<string, AnnexureBadgeInfo>();

  for (const row of activeRows) {
    for (const a of (row?.annexures || []) as any[]) {
      if (!a?.id) continue;
      const num = numberMap.get(a.id);
      const label = num !== undefined ? formatAnnexureLabel(num, series, false) : `Annexure ${prefix}-?`;
      const rawTitle = (a.title || a.particulars || "").trim();
      const rawDate = (a.date || "").trim();
      const parts: string[] = [];
      if (rawTitle) parts.push(rawTitle);
      if (rawDate) parts.push(`dated ${rawDate}`);
      const details = parts.join(" ") || "No title";

      byId.set(a.id, { label, details, exists: true });
      if (num !== undefined) {
        items.push({ id: a.id, num, label, details, title: rawTitle, date: rawDate });
      }
    }
  }

  return {
    fingerprint,
    snapshot: {
      courtType,
      prefix,
      series,
      formatLabel: (num, isColly) => formatAnnexureLabel(num, series, isColly),
      formatShort: (num) => formatAnnexureShortTag(num, series),
      numberMap,
      items,
      byId,
    },
  };
}

/**
 * Returns true if a react-hook-form `watch` change path could possibly affect
 * annexure numbering, labels, or metadata — skipping prose edits (`.event`,
 * `.date`, `.heading`, `.particulars`, `synopsis`, `grounds`, etc.).
 */
function couldAffectAnnexures(name?: string): boolean {
  if (!name) return true; // full form.reset()
  if (
    name === "courtType" ||
    name === "listOfDates" ||
    name === "wp" ||
    name === "wp.factsRows" ||
    name === "wp.annexureMode" ||
    name === "oa" ||
    name === "oa.factsRows" ||
    name === "oa.annexureMode" ||
    name === "customCourt" ||
    name === "customCourt.annexureSeries" ||
    name === "customCourt.annexureCustomPrefix" ||
    name === "filing" ||
    name === "filing.filingType" ||
    name === "filing.annexureSeries" ||
    name === "filing.annexureCustomPrefix" ||
    name === "filing.annexureRespondentNo" ||
    name === "filing.annexureStartNumber" ||
    name === "filing.includeStandardBody" ||
    name === "filing.includeParaWise" ||
    name === "filing.includeListOfDates" ||
    name === "filing.bodyRows" ||
    name === "filing.paraWiseRows"
  ) {
    return true;
  }
  if (name.includes(".annexures")) return true;
  return false;
}

export function AnnexureNumberingProvider({ children }: { children: React.ReactNode }) {
  const form = useFormContext<DraftoProject>();
  const formRef = useRef(form);
  formRef.current = form;
  const control = form.control;
  const [state, setState] = useState<{
    fingerprint: string;
    snapshot: AnnexureNumberingSnapshot;
  }>(() => computeSnapshot(form.getValues()));

  useEffect(() => {
    const syncIfChanged = () => {
      const next = computeSnapshot(formRef.current.getValues());
      setState((prev) => (prev.fingerprint === next.fingerprint ? prev : next));
    };

    const sub = formRef.current.watch((_values, info) => {
      if (!couldAffectAnnexures(info?.name)) return;
      syncIfChanged();
    });

    syncIfChanged();

    // Also resync after bulk table reload / project load events
    window.addEventListener("drafto-table-reload", syncIfChanged);
    window.addEventListener("drafto-reset-history", syncIfChanged);

    return () => {
      sub.unsubscribe();
      window.removeEventListener("drafto-table-reload", syncIfChanged);
      window.removeEventListener("drafto-reset-history", syncIfChanged);
    };
  }, [control]);

  return (
    <AnnexureNumberingContext.Provider value={state.snapshot}>
      {children}
    </AnnexureNumberingContext.Provider>
  );
}

export function useAnnexureNumbering(): AnnexureNumberingSnapshot {
  return useContext(AnnexureNumberingContext) ?? EMPTY_SNAPSHOT;
}
