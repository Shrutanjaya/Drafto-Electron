"use client";

import React, { useEffect, useRef } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import type { DraftoProject } from "@/lib/schema";
import { buildSystemPrompt } from "@/lib/ai/drafto-knowledge";
import { catalogByTab, draftModeFor, type CatalogEntry, type LeafField } from "@/lib/ai/field-catalog";
import { validateProposal, type RawOperation, type SafeListOp } from "@/lib/ai/form-patch";
import { applyOps, appendListOp, parseListItemsForPath } from "@/lib/ai/apply-ops";
import { cleanOpValues } from "@/lib/ai/clean-html";
import { annexureNumbering } from "@/lib/annexure-numbering";
import { annexurePrefix, forkProjectToCourt, type ProjectCourtType } from "@/lib/court-family";
import { annexSeriesForProject, formatAnnexureLabel } from "@/lib/annex-prefix";
import { resolveCourtFormat } from "@/lib/custom-court/court-format";
import {
  resolveFilingFormat,
  effectiveIncludePrayers,
  effectiveIncludeCourtFee,
} from "@/lib/filing/filing-helpers";
import { newFilingFromProject, type ExistingFilingType } from "@/lib/project-defaults";
import { annexureModeOf, annexureRowsOf, factsRowsOf, factsRowsFromLod } from "@/lib/wp/facts-mode";
import { transposeLodToFacts } from "@/lib/wp/wp-facts";
import { restoreFileFromPath } from "@/lib/utils/pick-file";
import { markFileAvailable } from "@/lib/file-availability";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";

interface UseMcpBridgeOptions {
  form: UseFormReturn<DraftoProject>;
  viewMode: "welcome" | "workspace";
  readOnly: boolean;
  undo: () => void;
  onOpenPath: (filePath: string) => void;
  onNewProject: (courtType: DraftoProject["courtType"]) => void;
  onReplaceProject?: (nextProject: DraftoProject) => void;
}

const VALID_COURT_TYPES = new Set<string>([
  "SLP",
  "Appeal",
  "WritPetitionSC",
  "WritPetitionPIL",
  "WritPetitionDHC",
  "OriginalApplicationCAT",
  "CustomCourt",
  "ExistingMatterFiling",
]);

const VALID_FILING_TYPES = new Set<string>([
  "ia",
  "counterAffidavit",
  "rejoinder",
  "additionalAffidavit",
  "writtenSubmissions",
]);

function stripHtmlForCount(html: unknown): string {
  if (typeof html !== "string") return "";
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function wordCount(html: unknown): number {
  const txt = stripHtmlForCount(html);
  return txt ? txt.split(/\s+/).length : 0;
}

/** Recursively removes File/Blob instances before serializing over MCP. */
function sanitizeForMcp(val: unknown): unknown {
  if (val == null) return val;
  if (typeof File !== "undefined" && val instanceof File) {
    return {
      fileName: val.name,
      filePath: (val as File & { path?: string }).path || null,
      sizeBytes: val.size,
    };
  }
  if (typeof Blob !== "undefined" && val instanceof Blob) {
    return { sizeBytes: val.size, type: val.type };
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString().slice(0, 10);
  }
  if (Array.isArray(val)) {
    return val.map(sanitizeForMcp);
  }
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if ((k === "file" || k === "typedOrTranslatedFile" || k === "userFile" || k === "receiptFile") && v && typeof v === "object") {
        const f = v as File & { path?: string };
        out[`${k}Meta`] = f.name ? { name: f.name, path: f.path || null } : null;
        continue;
      }
      out[k] = sanitizeForMcp(v);
    }
    return out;
  }
  return val;
}

type AnnexureSourcePath =
  | "listOfDates"
  | "wp.factsRows"
  | "oa.factsRows"
  | "filing.bodyRows"
  | "filing.paraWiseRows";

function activeFilingAnnexurePools(values: DraftoProject): Array<{ path: AnnexureSourcePath; rows: any[] }> {
  const fl = (values as any).filing || {};
  const ft = fl.filingType || "counterAffidavit";
  const isReplyOrRej = ft === "counterAffidavit" || ft === "rejoinder";
  const includeBody = isReplyOrRej ? fl.includeStandardBody !== false : true;
  const includeParaWise = isReplyOrRej ? Boolean(fl.includeParaWise) : false;
  const includeLod = (ft === "writtenSubmissions" || ft === "additionalAffidavit") ? Boolean(fl.includeListOfDates) : false;
  const pools: Array<{ path: AnnexureSourcePath; rows: any[] }> = [];
  if (includeBody) pools.push({ path: "filing.bodyRows", rows: Array.isArray(fl.bodyRows) ? fl.bodyRows : [] });
  if (includeParaWise) pools.push({ path: "filing.paraWiseRows", rows: Array.isArray(fl.paraWiseRows) ? fl.paraWiseRows : [] });
  if (includeLod) pools.push({ path: "listOfDates", rows: Array.isArray(values.listOfDates) ? values.listOfDates : [] });
  return pools;
}

function resolveAnnexureSourcePath(
  values: DraftoProject,
  requestedSource?: string
): AnnexureSourcePath {
  if (
    requestedSource === "listOfDates" ||
    requestedSource === "wp.factsRows" ||
    requestedSource === "oa.factsRows" ||
    requestedSource === "filing.bodyRows" ||
    requestedSource === "filing.paraWiseRows"
  ) {
    return requestedSource;
  }
  if (values.courtType === "ExistingMatterFiling") {
    const pools = activeFilingAnnexurePools(values);
    return pools[0]?.path || "filing.bodyRows";
  }
  const mode = annexureModeOf(values);
  if (mode === "facts") {
    return values.courtType === "OriginalApplicationCAT" ? "oa.factsRows" : "wp.factsRows";
  }
  return "listOfDates";
}

function buildAnnexureMap(values: DraftoProject) {
  const allRows = annexureRowsOf(values);
  const numMap = annexureNumbering(allRows, values.courtType);
  const series = annexSeriesForProject(values);

  const pools: Array<{ path: AnnexureSourcePath; rows: any[] }> =
    values.courtType === "ExistingMatterFiling"
      ? activeFilingAnnexurePools(values)
      : [{ path: resolveAnnexureSourcePath(values, "auto"), rows: allRows }];

  const items: Array<{
    id: string;
    label: string;
    number: number;
    source: string;
    rowIndex: number;
    annexureIndex: number;
    title: string;
    date: string;
    copyType: string;
    isAdditionalDocument: boolean;
    isImpugnedOrder: boolean;
    hasPdfAttached: boolean;
    filePath: string | null;
    hasTypedOrTranslatedPdf: boolean;
    typedOrTranslatedFilePath: string | null;
    isColly: boolean;
    collyDocuments?: Array<{ id: string; title: string; date: string; hasPdfAttached: boolean; filePath: string | null }>;
  }> = [];

  for (const pool of pools) {
    pool.rows.forEach((row, rowIndex) => {
      const annexures = Array.isArray(row?.annexures) ? row.annexures : [];
      annexures.forEach((a: any, annexureIndex: number) => {
        if (!a) return;
        const num = a.id ? numMap.get(a.id) : undefined;
        if (!num) return;
        const fileObj = a.file as (File & { path?: string }) | undefined;
        const fp = a.filePath || fileObj?.path || null;
        const ttObj = a.typedOrTranslatedFile as (File & { path?: string }) | undefined;
        const ttFp = a.typedOrTranslatedFilePath || ttObj?.path || null;
        const collyDocs = Array.isArray(a.collyDocuments)
          ? a.collyDocuments.map((cd: any) => {
              const cfp = cd?.filePath || cd?.file?.path || null;
              return {
                id: cd?.id || "",
                title: cd?.title || "",
                date: cd?.date || "",
                hasPdfAttached: Boolean(cd?.file || cfp),
                filePath: cfp,
              };
            })
          : undefined;

        items.push({
          id: a.id || "",
          label: formatAnnexureLabel(num, series, Boolean(a.isColly)),
          number: num,
          source: pool.path,
          rowIndex,
          annexureIndex,
          title: a.title || "",
          date: a.date || "",
          copyType: a.copyType || "true copy",
          isAdditionalDocument: Boolean(a.isAdditionalDocument),
          isImpugnedOrder: Boolean(a.isImpugnedOrder),
          hasPdfAttached: Boolean(fileObj || fp),
          filePath: fp,
          hasTypedOrTranslatedPdf: Boolean(ttObj || ttFp),
          typedOrTranslatedFilePath: ttFp,
          isColly: Boolean(a.isColly),
          ...(collyDocs && collyDocs.length > 0 ? { collyDocuments: collyDocs } : {}),
        });
      });
    });
  }

  items.sort((a, b) => a.number - b.number);
  return items;
}

function buildStatusSummary(values: DraftoProject, viewMode: "welcome" | "workspace", readOnly: boolean) {
  const projectPath =
    (typeof window !== "undefined" &&
      (window as unknown as { __draftoProjectPath?: string | null }).__draftoProjectPath) ||
    null;
  const projectName = projectPath ? projectPath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") || null : null;

  if (viewMode === "welcome") {
    return {
      viewMode: "welcome",
      petitionOpen: false,
      projectPath: null,
      projectName: null,
      hint: "Drafto is currently on the Welcome Hub. Use `drafto_list_projects` + `drafto_open_project` to open an existing petition, or `drafto_new_petition` to start a new one (including CustomCourt or ExistingMatterFiling).",
    };
  }

  const lodRows = Array.isArray(values.listOfDates) ? values.listOfDates : [];
  const activeAnnexRows = annexureRowsOf(values);
  const annexureCount = activeAnnexRows.reduce((acc, r) => acc + (Array.isArray(r?.annexures) ? r.annexures.length : 0), 0);
  const wp = (values as any).wp || {};
  const oa = (values as any).oa || {};
  const fl = (values as any).filing || {};
  const ct = values.courtType || "SLP";

  const customCourtSummary =
    ct === "CustomCourt"
      ? (() => {
          const fmt = resolveCourtFormat(values);
          return {
            courtName: fmt.courtName,
            jurisdiction: fmt.jurisdiction,
            documentType: fmt.documentType,
            provisionSubtitle: fmt.provisionSubtitle,
            courtPhrase: fmt.courtPhrase,
            party1: fmt.party1,
            party2: fmt.party2,
            annexureSeries: fmt.annexureSeries,
            applicationTerm: fmt.appShort,
          };
        })()
      : undefined;

  const filingSummary =
    ct === "ExistingMatterFiling"
      ? (() => {
          const fmt = resolveFilingFormat(values);
          return {
            filingType: fmt.filingType,
            filingLabel: fmt.meta.label,
            forumPreset: fmt.forumPreset,
            courtName: fmt.courtName,
            mainCaseNumber: fl.mainCaseNumber || "",
            filingPartyLabel: fmt.filingPartyLabel,
            annexureSeries: fmt.annexureSeries,
            includeStandardBody: fl.includeStandardBody !== false,
            includeParaWise: Boolean(fl.includeParaWise),
            includePrayers: effectiveIncludePrayers(values),
            includeListOfDates: Boolean(fl.includeListOfDates),
            includeAuthorities: Boolean(fl.includeAuthorities),
            includeVakalatnama: Boolean(fl.includeVakalatnama),
            includeCourtFee: effectiveIncludeCourtFee(values),
          };
        })()
      : undefined;

  return {
    viewMode: "workspace",
    petitionOpen: true,
    projectName: projectName || "(Unsaved Draft)",
    projectPath,
    courtType: ct,
    caseType: values.caseType || "Civil",
    annexureMode: annexureModeOf(values),
    readOnly,
    ...(customCourtSummary ? { customCourt: customCourtSummary } : {}),
    ...(filingSummary ? { filing: filingSummary } : {}),
    counts: {
      petitioners: Array.isArray(values.petitioners) ? values.petitioners.length : 0,
      respondents: Array.isArray(values.respondents) ? values.respondents.length : 0,
      impugnedOrders: Array.isArray(values.impugnedOrders) ? values.impugnedOrders.length : 0,
      listOfDatesRows: lodRows.length,
      annexures: annexureCount,
      appendixItems: Array.isArray(values.appendixItems) ? values.appendixItems.length : 0,
      synopsisWords: wordCount(values.synopsis),
      questionsOfLaw: Array.isArray(values.questionsOfLaw) ? values.questionsOfLaw.length : 0,
      grounds: Array.isArray(values.grounds) ? values.grounds.length : 0,
      interimReliefGrounds: Array.isArray(values.interimReliefGrounds) ? values.interimReliefGrounds.length : 0,
      interimReliefPrayers: Array.isArray(values.interimReliefPrayers) ? values.interimReliefPrayers.length : 0,
      appealPrayers: Array.isArray((values as any).appeal?.prayers) ? (values as any).appeal.prayers.length : 0,
      wpReliefs: Array.isArray(wp.reliefs) ? wp.reliefs.length : 0,
      wpFactsRows: Array.isArray(wp.factsRows) ? wp.factsRows.length : 0,
      wpCustomCms: Array.isArray(wp.customCms) ? wp.customCms.length : 0,
      oaReliefs: Array.isArray(oa.reliefs) ? oa.reliefs.length : 0,
      oaFactsRows: Array.isArray(oa.factsRows) ? oa.factsRows.length : 0,
      oaMas: Array.isArray(oa.mas) ? oa.mas.length : 0,
      customIas: Array.isArray(values.customIas) ? values.customIas.length : 0,
      filingBodyRows: Array.isArray(fl.bodyRows) ? fl.bodyRows.length : 0,
      filingParaWiseRows: Array.isArray(fl.paraWiseRows) ? fl.paraWiseRows.length : 0,
      filingPrayers: Array.isArray(fl.prayers) ? fl.prayers.length : 0,
      filingAuthorities: Array.isArray(fl.authorities) ? fl.authorities.length : 0,
    },
  };
}

function matchesSectionFilter(entry: CatalogEntry, filter: string): boolean {
  const f = filter.toLowerCase().trim();
  if (!f || f === "all") return true;
  const tab = entry.tab.toLowerCase();
  const p = entry.path.toLowerCase();
  const label = entry.label.toLowerCase();
  if (f === "lod") return p === "listofdates" || label.includes("list of dates");
  if (f === "qol") return p === "questionsoflaw" || label.includes("question");
  if (f === "parties") return p === "petitioners" || p === "respondents" || p === "commonorderparties";
  if (f === "impugned") return p.includes("impugned");
  if (f === "applications") return tab.includes("application") || p.includes("ia") || p.includes("cm") || p.includes("oa.ma");
  return tab.includes(f) || p.includes(f) || label.includes(f);
}

function describeFieldCompact(f: LeafField, indent = "    "): string {
  const enumPart = f.enumValues ? ` [${f.enumValues.join(" | ")}]` : "";
  if (f.itemFields) {
    return `${indent}- ${f.key} (nested LIST): ${f.label}\n` + f.itemFields.map((c) => describeFieldCompact(c, indent + "  ")).join("\n");
  }
  return `${indent}- ${f.key} (${f.kind})${enumPart}: ${f.label}`;
}

function renderFilteredCatalog(courtType: string | undefined, sectionFilter: string): string {
  const mode = draftModeFor(courtType);
  const groups = catalogByTab(mode);
  const lines: string[] = [];
  for (const { tab, entries } of groups) {
    const matched = entries.filter((e) => matchesSectionFilter(e, sectionFilter));
    if (matched.length === 0) continue;
    lines.push(`### ${tab}`);
    for (const e of matched) {
      if (e.isList) {
        lines.push(`- path "${e.path}" (LIST) — ${e.label}. ${e.description}`);
        for (const col of e.itemFields ?? []) {
          lines.push(describeFieldCompact(col, "    "));
        }
      } else {
        const enumPart = e.enumValues ? ` [${e.enumValues.join(" | ")}]` : "";
        lines.push(`- path "${e.path}" (${e.kind})${enumPart} — ${e.label}. ${e.description}`);
      }
    }
    lines.push("");
  }
  return lines.join("\n").trim() || "No matching fields found for that section filter.";
}

async function attachPdfToAnnexureTable(
  activeForm: UseFormReturn<DraftoProject>,
  file: File,
  filePath: string,
  opts: {
    slot: "main" | "typedOrTranslated";
    source?: string;
    annexureId?: string;
    rowIndex?: number;
    annexureIndex?: number;
    title?: string;
    date?: string;
    copyType?: string;
    createIfMissing?: boolean;
  }
): Promise<{ ok: true; data: unknown; message: string } | { ok: false; error: string }> {
  const values = activeForm.getValues();
  let sourcePath = resolveAnnexureSourcePath(values, opts.source);
  const idQuery = (opts.annexureId || "").trim();
  const titleQuery = (opts.title || "").trim().toLowerCase();

  // For ExistingMatterFiling with source="auto", search across all active pools
  // (bodyRows -> paraWiseRows -> listOfDates) when matching by annexureId or title.
  if (
    values.courtType === "ExistingMatterFiling" &&
    (!opts.source || opts.source === "auto") &&
    (idQuery || (titleQuery && typeof opts.rowIndex !== "number"))
  ) {
    const pools = activeFilingAnnexurePools(values);
    outer: for (const pool of pools) {
      for (const r of pool.rows) {
        const anxs = Array.isArray(r?.annexures) ? r.annexures : [];
        if (idQuery && anxs.some((a: any) => a?.id === idQuery)) {
          sourcePath = pool.path;
          break outer;
        }
        if (!idQuery && titleQuery && anxs.some((a: any) => String(a?.title || "").toLowerCase().includes(titleQuery))) {
          sourcePath = pool.path;
          break outer;
        }
      }
    }
  }

  const rows = [...((activeForm.getValues(sourcePath as any) as any[]) || [])];
  if (rows.length === 0) {
    return { ok: false, error: `${sourcePath} is empty. Add rows before attaching annexure PDFs.` };
  }

  let targetRowIdx = typeof opts.rowIndex === "number" ? opts.rowIndex : -1;
  let targetAnnexIdx = typeof opts.annexureIndex === "number" ? opts.annexureIndex : -1;

  if (idQuery) {
    for (let r = 0; r < rows.length; r++) {
      const anxs = rows[r]?.annexures || [];
      const found = anxs.findIndex((a: any) => a?.id === idQuery);
      if (found >= 0) {
        targetRowIdx = r;
        targetAnnexIdx = found;
        break;
      }
    }
    if (targetRowIdx < 0) {
      return { ok: false, error: `No annexure with id "${idQuery}" found in ${sourcePath}.` };
    }
  } else if (targetRowIdx < 0 && titleQuery) {
    for (let r = 0; r < rows.length; r++) {
      const anxs = rows[r]?.annexures || [];
      const found = anxs.findIndex((a: any) => String(a?.title || "").toLowerCase().includes(titleQuery));
      if (found >= 0) {
        targetRowIdx = r;
        targetAnnexIdx = found;
        break;
      }
    }
  }

  if (targetRowIdx < 0 || targetRowIdx >= rows.length) {
    return {
      ok: false,
      error: titleQuery
        ? `No annexure matching "${opts.title}" was found in ${sourcePath}. Pass a valid annexureId or rowIndex (0..${rows.length - 1}).`
        : `Invalid rowIndex. ${sourcePath} has ${rows.length} rows (0..${rows.length - 1}).`,
    };
  }

  const row = { ...rows[targetRowIdx] };
  const anxs = [...(row.annexures || [])];

  if (targetAnnexIdx < 0) {
    if (anxs.length > 0 && !opts.createIfMissing) {
      targetAnnexIdx = 0;
    } else if (opts.createIfMissing) {
      anxs.push({
        id: `annex_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: (opts.title || "").trim() || file.name.replace(/\.pdf$/i, ""),
        date: opts.date ?? row.date ?? "",
        copyType: (opts.copyType || (opts.slot === "typedOrTranslated" ? "true and typed copy" : "true copy")) as any,
        isAdditionalDocument: false,
        isImpugnedOrder: false,
      });
      targetAnnexIdx = anxs.length - 1;
    } else {
      return {
        ok: false,
        error: `Row ${targetRowIdx} in ${sourcePath} has no annexures yet. Pass createIfMissing: true to create one.`,
      };
    }
  }

  if (targetAnnexIdx >= anxs.length) {
    return { ok: false, error: `annexureIndex ${targetAnnexIdx} out of bounds for row ${targetRowIdx}.` };
  }

  window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
  if (opts.slot === "typedOrTranslated") {
    anxs[targetAnnexIdx] = {
      ...anxs[targetAnnexIdx],
      typedOrTranslatedFile: file,
      typedOrTranslatedFilePath: filePath,
    };
  } else {
    anxs[targetAnnexIdx] = {
      ...anxs[targetAnnexIdx],
      file,
      filePath,
    };
  }
  row.annexures = anxs;
  rows[targetRowIdx] = row;

  activeForm.setValue(sourcePath as any, rows, { shouldDirty: true, shouldTouch: true });
  window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: sourcePath } }));
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
  }, 60);

  const updatedMap = buildAnnexureMap(activeForm.getValues());
  const matchedEntry = updatedMap.find(
    (m) => m.source === sourcePath && m.rowIndex === targetRowIdx && m.annexureIndex === targetAnnexIdx
  );
  const slotLabel = opts.slot === "typedOrTranslated" ? " (typed/translated copy)" : "";
  const message = `Attached ${file.name}${slotLabel} to ${matchedEntry?.label || `${sourcePath}[${targetRowIdx}]`}`;

  return {
    ok: true,
    data: {
      slot: opts.slot,
      source: sourcePath,
      attachedTo: matchedEntry || { rowIndex: targetRowIdx, annexureIndex: targetAnnexIdx },
      fileName: file.name,
      filePath,
    },
    message,
  };
}

export function useMcpBridge({
  form,
  viewMode,
  readOnly,
  undo,
  onOpenPath,
  onNewProject,
  onReplaceProject,
}: UseMcpBridgeOptions) {
  const { toast } = useToast();

  // Keep latest reactive values accessible inside the single IPC listener
  const stateRef = useRef({ form, viewMode, readOnly, undo, onOpenPath, onNewProject, onReplaceProject, toast });
  stateRef.current = { form, viewMode, readOnly, undo, onOpenPath, onNewProject, onReplaceProject, toast };

  useEffect(() => {
    const api = window.electron;
    if (!api?.onMcpToolRequest || !api?.mcpSendToolResponse) return;

    const handleRequest = async (req: { requestId: string; tool: string; args: Record<string, unknown> }) => {
      const { requestId, tool, args = {} } = req;
      const send = (result: McpToolBridgeResult) => {
        api.mcpSendToolResponse?.({ requestId, result });
      };

      const {
        form: activeForm,
        viewMode: currentViewMode,
        readOnly: isReadOnly,
        undo: triggerUndo,
        onOpenPath: openPath,
        onNewProject: newProject,
        onReplaceProject: replaceProject,
        toast: showToast,
      } = stateRef.current;

      const requireWritableWorkspace = (): boolean => {
        if (currentViewMode !== "workspace") {
          send({ ok: false, error: "No petition is currently open in Drafto. Open or create a petition first." });
          return false;
        }
        if (isReadOnly) {
          send({ ok: false, error: "The open Drafto petition is locked in read-only mode (subscription/entitlement restriction)." });
          return false;
        }
        return true;
      };

      try {
        switch (tool) {
          case "drafto_get_status": {
            const summary = buildStatusSummary(activeForm.getValues(), currentViewMode, isReadOnly);
            send({
              ok: true,
              data: summary,
              activitySummary: summary.petitionOpen
                ? `Checked status (${summary.projectName} · ${summary.courtType})`
                : "Checked status (Welcome Hub)",
            });
            return;
          }

          case "drafto_get_schema_and_instructions": {
            const values = activeForm.getValues();
            const courtType = values.courtType || "SLP";
            const section = typeof args.section === "string" ? args.section : "all";
            const includeRules = args.includeDraftingRules !== false;

            const mcpNote =
              "\n\n### Live MCP Tips\n" +
              "- Use `drafto_patch_list_row` to edit/insert/delete a single row without rewriting an entire table.\n" +
              "- When calling `drafto_update_fields` on `listOfDates`/`appendixItems`, existing row & annexure `id`s and PDF attachments are automatically preserved when titles/IDs match.\n" +
              "- Use `drafto_attach_file` to attach ANY PDF (annexure main PDF, `annexureTypedOrTranslated` copy, `collyDocument`, `appendix`, `iaAnnexure`, `certifiedCopyReceipt`, `signedAffidavit`, `wpUpload`, `oaUpload`, or `pdfMergeItem`).\n" +
              "- Inline auto-renumbering annexure badges inside rich text use `<span data-annexure-id=\"<id from annexureMap>\">Annexure P-1</span>`.\n";

            let text = "";
            if (includeRules && (!section || section.toLowerCase() === "all")) {
              const base = buildSystemPrompt({ courtType: draftModeFor(courtType) });
              text =
                base.replace(
                  "You are the user's own Claude model, connected through the Claude Code CLI, and you know Drafto's structure inside out.",
                  "You are connected live to the running Drafto desktop app via MCP. Apply edits directly via `drafto_update_fields`, `drafto_append_list_rows`, or `drafto_patch_list_row` using the exact `path`, `value`, and `items` shapes documented below."
                ) + mcpNote;
            } else if (includeRules) {
              const filtered = renderFilteredCatalog(courtType, section);
              const base = buildSystemPrompt({ courtType: draftModeFor(courtType) });
              const rulesMarker = "## How Drafto is organised";
              const idx = base.indexOf(rulesMarker);
              const rulesIntro = idx > 0 ? base.slice(0, idx).trim() : "";
              text = `${rulesIntro}\n\n## Filtered Field Schema (${courtType} — ${section})\n\n${filtered}${mcpNote}`;
            } else {
              text = `## Drafto Field Schema (${courtType}${section && section !== "all" ? ` — ${section}` : ""})\n\n${renderFilteredCatalog(courtType, section)}${mcpNote}`;
            }

            send({
              ok: true,
              text,
              activitySummary: `Loaded schema (${courtType}${section && section !== "all" ? ` · ${section}` : ""})`,
            });
            return;
          }

          case "drafto_read_petition": {
            if (currentViewMode !== "workspace") {
              send({
                ok: false,
                error:
                  "No petition is currently open in Drafto (it is on the Welcome Hub). Call `drafto_list_projects` and `drafto_open_project`, or `drafto_new_petition` first.",
              });
              return;
            }
            const values = activeForm.getValues();
            const requested =
              Array.isArray(args.sections) && args.sections.length > 0
                ? args.sections.map((s) => String(s).toLowerCase())
                : values.courtType === "ExistingMatterFiling"
                  ? ["meta", "parties", "filing", "annexures"]
                  : ["meta", "parties", "impugned", "annexures", "lod", "synopsis"];
            const wantAll = requested.includes("all");
            const want = (k: string) => wantAll || requested.includes(k);

            const payload: Record<string, unknown> = {};
            if (want("meta")) {
              payload.meta = {
                courtType: values.courtType || "SLP",
                caseType: values.caseType || "Civil",
                annexureMode: annexureModeOf(values),
                splitSynopsisAndLod: values.splitSynopsisAndLod,
                vakalatnamaWithBoardResolution: (values as any).vakalatnamaWithBoardResolution,
                vakalatnamaWithAuthorityLetter: (values as any).vakalatnamaWithAuthorityLetter,
                ...(values.courtType === "CustomCourt"
                  ? { customCourt: sanitizeForMcp((values as any).customCourt) }
                  : {}),
                ...(values.courtType === "ExistingMatterFiling"
                  ? {
                      filingMeta: {
                        ...resolveFilingFormat(values),
                        includeStandardBody: values.filing?.includeStandardBody !== false,
                        includeParaWise: Boolean(values.filing?.includeParaWise),
                        includePrayers: effectiveIncludePrayers(values),
                        includeListOfDates: Boolean(values.filing?.includeListOfDates),
                        includeAuthorities: Boolean(values.filing?.includeAuthorities),
                        includeVakalatnama: Boolean(values.filing?.includeVakalatnama),
                        includeCourtFee: effectiveIncludeCourtFee(values),
                      },
                    }
                  : {}),
                appeal: (values as any).appeal
                  ? {
                      provision: (values as any).appeal.provision,
                      provisionCustom: (values as any).appeal.provisionCustom,
                    }
                  : undefined,
                advocate: sanitizeForMcp(values.advocate),
                deponent: sanitizeForMcp(values.deponent),
                wp: (values as any).wp
                  ? {
                      articleBasis: (values as any).wp.articleBasis,
                      listingDate: sanitizeForMcp((values as any).wp.listingDate),
                      drawnOnDate: sanitizeForMcp((values as any).wp.drawnOnDate),
                      annexureMode: (values as any).wp.annexureMode,
                      splitSynopsisAndLod: (values as any).wp.splitSynopsisAndLod,
                      indexDisclosures: sanitizeForMcp((values as any).wp.indexDisclosures),
                    }
                  : undefined,
                oa: (values as any).oa
                  ? {
                      legalAid: (values as any).oa.legalAid,
                      annexureMode: (values as any).oa.annexureMode,
                      jurisdictionCause: (values as any).oa.jurisdictionCause,
                      jurisdictionCauseNote: (values as any).oa.jurisdictionCauseNote,
                      jurisdictionPosted: (values as any).oa.jurisdictionPosted,
                      jurisdictionPostedNote: (values as any).oa.jurisdictionPostedNote,
                      limitation: (values as any).oa.limitation,
                      delayDays: (values as any).oa.delayDays,
                      limitationNote: (values as any).oa.limitationNote,
                      postalOrders: (values as any).oa.postalOrders,
                      authorityLetters: (values as any).oa.authorityLetters,
                      separateLastPages: (values as any).oa.separateLastPages,
                      separateVakalatnamas: (values as any).oa.separateVakalatnamas,
                    }
                  : undefined,
              };
            }
            if (want("parties")) {
              payload.petitioners = sanitizeForMcp(values.petitioners || []);
              payload.respondents = sanitizeForMcp(values.respondents || []);
              if ((values as any).commonOrderParties?.length) {
                payload.commonOrderParties = sanitizeForMcp((values as any).commonOrderParties);
              }
            }
            if (want("impugned")) {
              payload.impugnedOrders = sanitizeForMcp(values.impugnedOrders || []);
              payload.intraCourtAppealStatus = values.intraCourtAppealStatus;
              payload.intraCourtAppealReason = values.intraCourtAppealReason;
              payload.para1BContent = values.para1BContent;
            }
            if (want("annexures")) {
              payload.annexureMap = buildAnnexureMap(values);
            }
            if (want("lod")) {
              payload.listOfDates = sanitizeForMcp(values.listOfDates || []);
            }
            if (want("synopsis")) {
              payload.synopsis = values.synopsis || "";
            }
            if (want("facts")) {
              payload.wpAnnexureMode = (values as any).wp?.annexureMode;
              payload.wpFacts = (values as any).wp?.facts || "";
              payload.wpFactsRows = sanitizeForMcp((values as any).wp?.factsRows || []);
              payload.oaAnnexureMode = (values as any).oa?.annexureMode;
              payload.oaFacts = (values as any).oa?.facts || "";
              payload.oaFactsRows = sanitizeForMcp((values as any).oa?.factsRows || []);
            }
            if (want("qol")) {
              payload.questionsOfLaw = sanitizeForMcp(values.questionsOfLaw || []);
            }
            if (want("grounds")) {
              payload.grounds = sanitizeForMcp(values.grounds || []);
            }
            if (want("customcourt")) {
              payload.customCourt = sanitizeForMcp((values as any).customCourt);
            }
            if (want("filing")) {
              payload.filing = sanitizeForMcp((values as any).filing);
              payload.effectiveIncludePrayers = effectiveIncludePrayers(values);
              payload.effectiveIncludeCourtFee = effectiveIncludeCourtFee(values);
              if (values.filing?.includeListOfDates) {
                payload.listOfDates = sanitizeForMcp(values.listOfDates || []);
              }
            }
            if (want("reliefs")) {
              payload.appealPrayers = sanitizeForMcp((values as any).appeal?.prayers || []);
              payload.wpReliefs = sanitizeForMcp((values as any).wp?.reliefs || []);
              payload.oaReliefs = sanitizeForMcp((values as any).oa?.reliefs || []);
              if (values.courtType === "ExistingMatterFiling") {
                payload.filingIncludePrayers = effectiveIncludePrayers(values);
                payload.filingPrayers = sanitizeForMcp((values as any).filing?.prayers || []);
              }
            }
            if (want("interim")) {
              payload.wantsInterimRelief = values.wantsInterimRelief;
              payload.interimReliefGrounds = sanitizeForMcp(values.interimReliefGrounds || []);
              payload.interimReliefPrayers = sanitizeForMcp(values.interimReliefPrayers || []);
              payload.oaInterimNil = (values as any).oa?.interimNil;
              payload.oaInterimReliefs = sanitizeForMcp((values as any).oa?.interimReliefs || []);
            }
            if (want("applications")) {
              payload.standardIas = sanitizeForMcp(values.standardIas);
              payload.customIas = sanitizeForMcp(values.customIas || []);
              payload.ias = sanitizeForMcp(values.ias || []);
              payload.wpCms = sanitizeForMcp((values as any).wp?.cms);
              payload.wpCustomCms = sanitizeForMcp((values as any).wp?.customCms || []);
              payload.oaMas = sanitizeForMcp((values as any).oa?.mas || []);
            }
            if (want("appendix")) {
              payload.wantsAppendix = values.wantsAppendix;
              payload.appendixItems = sanitizeForMcp(values.appendixItems || []);
            }
            if (want("uploads")) {
              payload.wpUploads = sanitizeForMcp((values as any).wp?.uploads);
              payload.oaUploads = sanitizeForMcp((values as any).oa?.uploads);
              payload.filingUploads = sanitizeForMcp((values as any).filing?.uploads);
              payload.pdfMergeItems = sanitizeForMcp((values as any).pdfMergeItems || []);
            }
            if (want("proforma")) {
              payload.listingProforma = sanitizeForMcp(values.listingProforma);
            }
            if (want("checklist")) {
              payload.checklist = sanitizeForMcp((values as any).checklist);
            }

            send({
              ok: true,
              data: payload,
              activitySummary: `Read petition (${requested.join(", ")})`,
            });
            return;
          }

          case "drafto_update_fields": {
            if (!requireWritableWorkspace()) return;

            const rawOps = Array.isArray(args.operations) ? (args.operations as RawOperation[]) : [];
            if (rawOps.length === 0) {
              send({ ok: false, error: "operations array is empty." });
              return;
            }

            const summary = typeof args.summary === "string" ? args.summary.trim() : "";
            const validation = validateProposal({ operations: rawOps, message: summary });
            if (validation.valid.length === 0) {
              send({
                ok: false,
                error:
                  "All operations were rejected by Drafto's validator: " +
                  validation.rejected.map((r) => `${r.path} (${r.reason})`).join("; "),
                data: { applied: [], rejected: validation.rejected },
              });
              return;
            }

            window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
            const applied = applyOps(activeForm as unknown as UseFormReturn<FieldValues>, validation.valid);
            window.setTimeout(() => {
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
            }, 60);

            const friendlyLabels = validation.valid
              .filter((op) => applied.includes(op.path))
              .map((op) => op.label);
            const description =
              summary ||
              `Updated ${friendlyLabels.slice(0, 4).join(", ")}${friendlyLabels.length > 4 ? ` +${friendlyLabels.length - 4} more` : ""}`;

            showToast({
              title: `Drafto MCP updated ${applied.length} section${applied.length === 1 ? "" : "s"}`,
              description,
              duration: 9000,
              action: (
                <ToastAction altText="Undo AI update" onClick={() => triggerUndo()}>
                  Undo
                </ToastAction>
              ),
            });

            send({
              ok: true,
              data: {
                applied,
                rejected: validation.rejected,
                annexureMap:
                  applied.includes("listOfDates") ||
                  applied.includes("wp.factsRows") ||
                  applied.includes("oa.factsRows") ||
                  applied.includes("filing.bodyRows") ||
                  applied.includes("filing.paraWiseRows")
                    ? buildAnnexureMap(activeForm.getValues())
                    : undefined,
              },
              activitySummary: description,
            });
            return;
          }

          case "drafto_append_list_rows": {
            if (!requireWritableWorkspace()) return;

            const targetPath = typeof args.path === "string" ? args.path.trim() : "";
            const rawItems = Array.isArray(args.items) ? (args.items as Record<string, unknown>[]) : [];
            if (!targetPath || rawItems.length === 0) {
              send({ ok: false, error: "Provide a valid list `path` and a non-empty `items` array." });
              return;
            }

            const validation = validateProposal({
              operations: [{ path: targetPath, items: rawItems }],
            });
            const listOp = validation.valid.find((op): op is SafeListOp => op.kind === "list" && op.path === targetPath);
            if (!listOp) {
              send({
                ok: false,
                error:
                  validation.rejected.map((r) => `${r.path}: ${r.reason}`).join("; ") ||
                  `"${targetPath}" is not a valid list field path.`,
              });
              return;
            }

            window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
            const addedCount = appendListOp(activeForm as unknown as UseFormReturn<FieldValues>, listOp);
            window.setTimeout(() => {
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
            }, 60);

            const summary =
              (typeof args.summary === "string" && args.summary.trim()) ||
              `Appended ${addedCount} row${addedCount === 1 ? "" : "s"} to ${listOp.label}`;

            showToast({
              title: `Drafto MCP appended ${addedCount} row${addedCount === 1 ? "" : "s"}`,
              description: summary,
              duration: 9000,
              action: (
                <ToastAction altText="Undo AI append" onClick={() => triggerUndo()}>
                  Undo
                </ToastAction>
              ),
            });

            send({
              ok: true,
              data: {
                path: targetPath,
                appendedCount: addedCount,
                rejected: validation.rejected,
                annexureMap:
                  targetPath === "listOfDates" ||
                  targetPath === "wp.factsRows" ||
                  targetPath === "oa.factsRows" ||
                  targetPath === "filing.bodyRows" ||
                  targetPath === "filing.paraWiseRows"
                    ? buildAnnexureMap(activeForm.getValues())
                    : undefined,
              },
              activitySummary: summary,
            });
            return;
          }

          case "drafto_patch_list_row": {
            if (!requireWritableWorkspace()) return;

            const targetPath = typeof args.path === "string" ? args.path.trim() : "";
            const action = typeof args.action === "string" ? args.action : "";
            if (!targetPath || !["update", "insert", "delete"].includes(action)) {
              send({ ok: false, error: "Provide a valid list `path` and `action` ('update' | 'insert' | 'delete')." });
              return;
            }

            const existing = activeForm.getValues(targetPath as any);
            const arr = Array.isArray(existing) ? [...existing] : [];
            const rowId = typeof args.rowId === "string" ? args.rowId.trim() : "";
            let idx = typeof args.index === "number" ? args.index : -1;
            if (rowId) {
              idx = arr.findIndex((r: any) => r?.id === rowId);
            }

            if (action === "delete") {
              if (idx < 0 || idx >= arr.length) {
                send({ ok: false, error: `Row not found in ${targetPath} (index=${idx}, rowId=${rowId || "none"}).` });
                return;
              }
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              const removed = arr.splice(idx, 1)[0];
              activeForm.setValue(targetPath as any, arr, { shouldDirty: true, shouldTouch: true });
              window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: targetPath } }));
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);

              const summary = (typeof args.summary === "string" && args.summary.trim()) || `Deleted row ${idx + 1} from ${targetPath}`;
              showToast({
                title: "Drafto MCP deleted row",
                description: summary,
                duration: 7000,
                action: <ToastAction altText="Undo row delete" onClick={() => triggerUndo()}>Undo</ToastAction>,
              });
              send({ ok: true, data: { path: targetPath, action, deletedIndex: idx, deletedId: removed?.id || null, remainingCount: arr.length }, activitySummary: summary });
              return;
            }

            const dataObj = args.data && typeof args.data === "object" && !Array.isArray(args.data)
              ? (args.data as Record<string, unknown>)
              : null;
            if (!dataObj) {
              send({ ok: false, error: "`data` object is required for update and insert." });
              return;
            }

            if (action === "insert") {
              const validation = validateProposal({ operations: [{ path: targetPath, items: [dataObj] }] });
              const listOp = validation.valid.find((op): op is SafeListOp => op.kind === "list" && op.path === targetPath);
              if (!listOp || listOp.items.length === 0) {
                send({ ok: false, error: validation.rejected.map((r) => `${r.path}: ${r.reason}`).join("; ") || "Invalid row data." });
                return;
              }
              const parsedRow = parseListItemsForPath(targetPath, listOp.items as Record<string, unknown>[])[0];
              const insertAt = idx >= 0 && idx <= arr.length ? idx : arr.length;
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              arr.splice(insertAt, 0, parsedRow);
              activeForm.setValue(targetPath as any, arr, { shouldDirty: true, shouldTouch: true });
              window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: targetPath } }));
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);

              const summary = (typeof args.summary === "string" && args.summary.trim()) || `Inserted row at #${insertAt + 1} in ${targetPath}`;
              showToast({
                title: "Drafto MCP inserted row",
                description: summary,
                duration: 7000,
                action: <ToastAction altText="Undo row insert" onClick={() => triggerUndo()}>Undo</ToastAction>,
              });
              send({ ok: true, data: { path: targetPath, action, insertedIndex: insertAt, rowId: parsedRow?.id || null, totalCount: arr.length }, activitySummary: summary });
              return;
            }

            // action === "update"
            if (idx < 0 || idx >= arr.length) {
              send({ ok: false, error: `Row not found in ${targetPath} (index=${idx}, rowId=${rowId || "none"}).` });
              return;
            }
            const validation = validateProposal({ operations: [{ path: targetPath, items: [dataObj] }] });
            const listOp = validation.valid.find((op): op is SafeListOp => op.kind === "list" && op.path === targetPath);
            if (!listOp || listOp.items.length === 0) {
              send({ ok: false, error: validation.rejected.map((r) => `${r.path}: ${r.reason}`).join("; ") || "Invalid update data." });
              return;
            }
            const cleanedPatch = cleanOpValues(listOp.items[0] as Record<string, unknown>);
            const existingRow = arr[idx] && typeof arr[idx] === "object" ? { ...arr[idx] } : {};
            const merged = { ...existingRow, ...cleanedPatch, id: existingRow.id || (cleanedPatch as any).id };

            window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
            arr[idx] = merged;
            activeForm.setValue(targetPath as any, arr, { shouldDirty: true, shouldTouch: true });
            window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: targetPath } }));
            window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);

            const summary = (typeof args.summary === "string" && args.summary.trim()) || `Updated row #${idx + 1} in ${targetPath}`;
            showToast({
              title: "Drafto MCP updated row",
              description: summary,
              duration: 7000,
              action: <ToastAction altText="Undo row update" onClick={() => triggerUndo()}>Undo</ToastAction>,
            });
            send({ ok: true, data: { path: targetPath, action, updatedIndex: idx, rowId: merged.id || null }, activitySummary: summary });
            return;
          }

          case "drafto_attach_annexure_pdf": {
            if (!requireWritableWorkspace()) return;
            const filePath = typeof args.filePath === "string" ? args.filePath.trim() : "";
            const file = await restoreFileFromPath(filePath);
            if (!file) {
              send({ ok: false, error: `Could not read PDF file from disk: ${filePath}` });
              return;
            }
            markFileAvailable(filePath);

            const slot = args.slot === "typedOrTranslated" ? "typedOrTranslated" : "main";
            const res = await attachPdfToAnnexureTable(activeForm, file, filePath, {
              slot,
              source: typeof args.source === "string" ? args.source : "auto",
              annexureId: typeof args.annexureId === "string" ? args.annexureId : undefined,
              rowIndex: typeof args.rowIndex === "number" ? args.rowIndex : undefined,
              annexureIndex: typeof args.annexureIndex === "number" ? args.annexureIndex : undefined,
              title: typeof args.annexureTitle === "string" ? args.annexureTitle : undefined,
              date: typeof args.annexureDate === "string" ? args.annexureDate : undefined,
              copyType: typeof args.copyType === "string" ? args.copyType : undefined,
              createIfMissing: Boolean(args.createIfMissing),
            });
            if (!res.ok) {
              send({ ok: false, error: res.error });
              return;
            }
            showToast({ title: "Drafto MCP attached PDF", description: res.message, duration: 5000 });
            send({ ok: true, data: res.data, activitySummary: res.message });
            return;
          }

          case "drafto_attach_file": {
            if (!requireWritableWorkspace()) return;
            const target = typeof args.target === "string" ? args.target : "";
            const filePath = typeof args.filePath === "string" ? args.filePath.trim() : "";
            const file = await restoreFileFromPath(filePath);
            if (!file) {
              send({ ok: false, error: `Could not read PDF file from disk: ${filePath}` });
              return;
            }
            markFileAvailable(filePath);

            if (target === "annexure" || target === "annexureTypedOrTranslated") {
              const res = await attachPdfToAnnexureTable(activeForm, file, filePath, {
                slot: target === "annexureTypedOrTranslated" ? "typedOrTranslated" : "main",
                source: typeof args.source === "string" ? args.source : "auto",
                annexureId: typeof args.annexureId === "string" ? args.annexureId : undefined,
                rowIndex: typeof args.rowIndex === "number" ? args.rowIndex : undefined,
                annexureIndex: typeof args.annexureIndex === "number" ? args.annexureIndex : undefined,
                title: typeof args.title === "string" ? args.title : undefined,
                date: typeof args.date === "string" ? args.date : undefined,
                copyType: typeof args.copyType === "string" ? args.copyType : undefined,
                createIfMissing: Boolean(args.createIfMissing),
              });
              if (!res.ok) { send({ ok: false, error: res.error }); return; }
              showToast({ title: "Drafto MCP attached PDF", description: res.message, duration: 5000 });
              send({ ok: true, data: res.data, activitySummary: res.message });
              return;
            }

            if (target === "collyDocument") {
              const values = activeForm.getValues();
              const sourcePath = resolveAnnexureSourcePath(values, typeof args.source === "string" ? args.source : "auto");
              const rows = [...((activeForm.getValues(sourcePath as any) as any[]) || [])];
              let rIdx = typeof args.rowIndex === "number" ? args.rowIndex : -1;
              let aIdx = -1;
              const idQuery = typeof args.annexureId === "string" ? args.annexureId.trim() : "";
              if (idQuery) {
                for (let r = 0; r < rows.length; r++) {
                  const found = (rows[r]?.annexures || []).findIndex((a: any) => a?.id === idQuery);
                  if (found >= 0) { rIdx = r; aIdx = found; break; }
                }
              } else if (rIdx >= 0 && rIdx < rows.length) {
                aIdx = 0;
              }
              if (rIdx < 0 || aIdx < 0 || !rows[rIdx]?.annexures?.[aIdx]) {
                send({ ok: false, error: "Pass a valid `annexureId` (or `rowIndex`) pointing to an existing Colly annexure." });
                return;
              }
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              const row = { ...rows[rIdx] };
              const anxs = [...row.annexures];
              const anx = { ...anxs[aIdx], isColly: true };
              const collys = [...(anx.collyDocuments || [])];
              const cIdx = typeof args.annexureIndex === "number" ? args.annexureIndex : -1;
              if (cIdx >= 0 && cIdx < collys.length) {
                collys[cIdx] = { ...collys[cIdx], file, filePath };
              } else if (args.createIfMissing || collys.length === 0) {
                collys.push({
                  id: `colly_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  title: (typeof args.title === "string" && args.title.trim()) || file.name.replace(/\.pdf$/i, ""),
                  date: typeof args.date === "string" ? args.date : "",
                  file,
                  filePath,
                });
              } else {
                collys[0] = { ...collys[0], file, filePath };
              }
              anx.collyDocuments = collys;
              anxs[aIdx] = anx;
              row.annexures = anxs;
              rows[rIdx] = row;
              activeForm.setValue(sourcePath as any, rows, { shouldDirty: true, shouldTouch: true });
              window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: sourcePath } }));
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);
              const msg = `Attached ${file.name} to Colly annexure "${anx.title || anx.id}"`;
              showToast({ title: "Drafto MCP attached PDF", description: msg, duration: 5000 });
              send({ ok: true, data: { target, fileName: file.name, filePath, collyCount: collys.length }, activitySummary: msg });
              return;
            }

            if (target === "appendix") {
              const items = [...(activeForm.getValues("appendixItems") || [])];
              let idx = typeof args.rowIndex === "number" ? args.rowIndex : -1;
              const titleQ = typeof args.title === "string" ? args.title.trim().toLowerCase() : "";
              if (idx < 0 && titleQ) {
                idx = items.findIndex((it: any) => String(it?.description || "").toLowerCase().includes(titleQ));
              }
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              if (idx >= 0 && idx < items.length) {
                items[idx] = { ...items[idx], useManual: false, file, filePath };
              } else if (args.createIfMissing || items.length === 0) {
                items.push({
                  id: `apx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                  kind: (typeof args.appendixKind === "string" ? args.appendixKind : "custom") as any,
                  description: (typeof args.title === "string" && args.title.trim()) || file.name.replace(/\.pdf$/i, ""),
                  useManual: false,
                  manualEntry: "",
                  file,
                  filePath,
                  indexTextOverride: "",
                });
                idx = items.length - 1;
              } else {
                send({ ok: false, error: `Appendix item not found. Pass rowIndex (0..${items.length - 1}), title, or createIfMissing: true.` });
                return;
              }
              activeForm.setValue("wantsAppendix", true, { shouldDirty: true });
              activeForm.setValue("appendixItems", items, { shouldDirty: true, shouldTouch: true });
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);
              const msg = `Attached ${file.name} to Appendix #${idx + 1} (${items[idx].description})`;
              showToast({ title: "Drafto MCP attached Appendix PDF", description: msg, duration: 5000 });
              send({ ok: true, data: { target, index: idx, id: items[idx].id, fileName: file.name, filePath }, activitySummary: msg });
              return;
            }

            if (target === "certifiedCopyReceipt") {
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              activeForm.setValue("standardIas.exemptionCertifiedCopy.active", true, { shouldDirty: true });
              activeForm.setValue("standardIas.exemptionCertifiedCopy.hasApplied", "yes", { shouldDirty: true });
              activeForm.setValue("standardIas.exemptionCertifiedCopy.receiptFile", file, { shouldDirty: true });
              activeForm.setValue("standardIas.exemptionCertifiedCopy.receiptFilePath", filePath, { shouldDirty: true });
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);
              const msg = `Attached certified copy receipt: ${file.name}`;
              showToast({ title: "Drafto MCP attached Receipt PDF", description: msg, duration: 5000 });
              send({ ok: true, data: { target, fileName: file.name, filePath }, activitySummary: msg });
              return;
            }

            if (target === "iaAnnexure") {
              const scope = typeof args.iaScope === "string" ? args.iaScope : "";
              const gIdx = typeof args.rowIndex === "number" ? args.rowIndex : 0;
              let groundsPath = "";
              if (
                scope === "condonationOfDelay" ||
                scope === "condonationOfDelayInRefiling" ||
                scope === "exemptionFromSurrendering" ||
                scope === "suspensionOfSentence"
              ) {
                groundsPath = `standardIas.${scope}.grounds`;
              } else if (scope === "customIa" && typeof args.iaIndex === "number") {
                groundsPath = `customIas.${args.iaIndex}.grounds`;
              } else if (scope === "wpCustomCm" && typeof args.iaIndex === "number") {
                groundsPath = `wp.customCms.${args.iaIndex}.grounds`;
              } else if (scope === "oaMa" && typeof args.iaIndex === "number") {
                groundsPath = `oa.mas.${args.iaIndex}.body`;
              } else {
                send({ ok: false, error: "Provide valid `iaScope` (and `iaIndex` for customIa/wpCustomCm/oaMa)." });
                return;
              }
              const grounds = [...((activeForm.getValues(groundsPath as any) as any[]) || [])];
              if (gIdx < 0 || gIdx >= grounds.length) {
                send({ ok: false, error: `Ground rowIndex ${gIdx} out of bounds for ${groundsPath} (length ${grounds.length}).` });
                return;
              }
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              const gRow = { ...grounds[gIdx] };
              const anxs = [...(gRow.annexures || [])];
              const aIdx = typeof args.annexureIndex === "number" ? args.annexureIndex : -1;
              if (aIdx >= 0 && aIdx < anxs.length) {
                anxs[aIdx] = { ...anxs[aIdx], file, filePath };
              } else if (args.createIfMissing || anxs.length === 0) {
                anxs.push({
                  id: `ia_annex_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  title: (typeof args.title === "string" && args.title.trim()) || file.name.replace(/\.pdf$/i, ""),
                  date: typeof args.date === "string" ? args.date : "",
                  file,
                  filePath,
                });
              } else {
                anxs[0] = { ...anxs[0], file, filePath };
              }
              gRow.annexures = anxs;
              grounds[gIdx] = gRow;
              activeForm.setValue(groundsPath as any, grounds, { shouldDirty: true, shouldTouch: true });
              window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: groundsPath } }));
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);
              const msg = `Attached ${file.name} to ${groundsPath}[${gIdx}]`;
              showToast({ title: "Drafto MCP attached IA Annexure", description: msg, duration: 5000 });
              send({ ok: true, data: { target, groundsPath, rowIndex: gIdx, fileName: file.name, filePath }, activitySummary: msg });
              return;
            }

            if (target === "signedAffidavit") {
              const scope = typeof args.iaScope === "string" ? args.iaScope : "";
              let slotPath = "";
              if (scope === "wpStay") slotPath = "wp.cms.stay.signedAffidavit";
              else if (scope === "wpLengthySynopsis") slotPath = "wp.cms.lengthySynopsis.signedAffidavit";
              else if (scope === "wpExemptionCopies") slotPath = "wp.cms.exemptionCopies.signedAffidavit";
              else if (scope === "wpCustomCm" && typeof args.iaIndex === "number") slotPath = `wp.customCms.${args.iaIndex}.signedAffidavit`;
              else if (scope === "oaMa" && typeof args.iaIndex === "number") slotPath = `oa.mas.${args.iaIndex}.signedAffidavit`;
              else {
                send({ ok: false, error: "Provide valid `iaScope` ('wpStay'|'wpLengthySynopsis'|'wpExemptionCopies'|'wpCustomCm'|'oaMa') and `iaIndex` when needed." });
                return;
              }
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              activeForm.setValue(slotPath as any, { file, filePath }, { shouldDirty: true, shouldTouch: true });
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);
              const msg = `Attached signed affidavit ${file.name} to ${slotPath}`;
              showToast({ title: "Drafto MCP attached Affidavit", description: msg, duration: 5000 });
              send({ ok: true, data: { target, slotPath, fileName: file.name, filePath }, activitySummary: msg });
              return;
            }

            if (target === "wpUpload" || target === "oaUpload") {
              const key = typeof args.uploadKey === "string" ? args.uploadKey : "";
              const validKeys =
                target === "wpUpload"
                  ? ["courtFee", "proofOfService", "signedAffidavit", "signedVakalatnama"]
                  : ["courtFee", "proofOfService", "signedLastPage", "signedVakalatnama"];
              if (!validKeys.includes(key)) {
                send({ ok: false, error: `Invalid uploadKey "${key}" for ${target}. Valid keys: ${validKeys.join(", ")}.` });
                return;
              }
              const prefix = target === "wpUpload" ? "wp.uploads" : "oa.uploads";
              const slotPath = `${prefix}.${key}`;
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              activeForm.setValue(slotPath as any, { file, filePath }, { shouldDirty: true, shouldTouch: true });
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);
              const msg = `Attached ${file.name} to ${slotPath}`;
              showToast({ title: "Drafto MCP attached PDF", description: msg, duration: 5000 });
              send({ ok: true, data: { target, slotPath, fileName: file.name, filePath }, activitySummary: msg });
              return;
            }

            if (target === "pdfMergeItem") {
              const mergeId = typeof args.mergeItemId === "string" ? args.mergeItemId.trim() : "";
              if (!mergeId) {
                send({ ok: false, error: "`mergeItemId` is required for target='pdfMergeItem' (e.g. 'slpAffidavit', 'vakalatnama', 'impugnedOrder_<id>')." });
                return;
              }
              const items = [...((activeForm.getValues("pdfMergeItems") as any[]) || [])];
              const existingIdx = items.findIndex((it) => it?.id === mergeId);
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              if (existingIdx >= 0) {
                items[existingIdx] = { ...items[existingIdx], useSystem: false, userFile: file, userFilePath: filePath };
              } else {
                items.push({
                  id: mergeId,
                  label: (typeof args.mergeItemLabel === "string" && args.mergeItemLabel.trim()) || mergeId,
                  useSystem: false,
                  userFile: file,
                  userFilePath: filePath,
                });
              }
              activeForm.setValue("pdfMergeItems", items, { shouldDirty: true, shouldTouch: true });
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);
              const msg = `Attached ${file.name} to Paperbook slot "${mergeId}"`;
              showToast({ title: "Drafto MCP attached Paperbook PDF", description: msg, duration: 5000 });
              send({ ok: true, data: { target, mergeItemId: mergeId, fileName: file.name, filePath }, activitySummary: msg });
              return;
            }

            if (target === "filingUpload") {
              const key = typeof args.uploadKey === "string" ? args.uploadKey : "";
              const validKeys = [
                "signedMain",
                "signedAffidavit",
                "otSignedAffidavit",
                "proofOfService",
                "courtFee",
                "signedVakalatnama",
              ];
              if (!validKeys.includes(key)) {
                send({ ok: false, error: `Invalid uploadKey "${key}" for filingUpload. Valid keys: ${validKeys.join(", ")}.` });
                return;
              }
              const slotPath = `filing.uploads.${key}`;
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              activeForm.setValue(slotPath as any, { file, filePath }, { shouldDirty: true, shouldTouch: true });
              if (key === "courtFee") {
                activeForm.setValue("filing.includeCourtFee" as any, true, { shouldDirty: true });
              } else if (key === "signedVakalatnama") {
                activeForm.setValue("filing.includeVakalatnama" as any, true, { shouldDirty: true });
              }
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);
              const msg = `Attached ${file.name} to ${slotPath}`;
              showToast({ title: "Drafto MCP attached PDF", description: msg, duration: 5000 });
              send({ ok: true, data: { target, slotPath, fileName: file.name, filePath }, activitySummary: msg });
              return;
            }

            if (target === "filingAuthority") {
              const auths = [...((activeForm.getValues("filing.authorities" as any) as any[]) || [])];
              let idx = typeof args.rowIndex === "number" ? args.rowIndex : -1;
              const titleQ = typeof args.title === "string" ? args.title.trim().toLowerCase() : "";
              if (idx < 0 && titleQ) {
                idx = auths.findIndex((a: any) => String(a?.citation || "").toLowerCase().includes(titleQ));
              }
              window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
              if (idx >= 0 && idx < auths.length) {
                auths[idx] = { ...auths[idx], file, filePath };
              } else if (args.createIfMissing || auths.length === 0) {
                auths.push({
                  id: `auth_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                  citation: (typeof args.title === "string" && args.title.trim()) || file.name.replace(/\.pdf$/i, ""),
                  proposition: "",
                  file,
                  filePath,
                });
                idx = auths.length - 1;
              } else {
                send({ ok: false, error: `Authority not found. Pass rowIndex (0..${auths.length - 1}), title, or createIfMissing: true.` });
                return;
              }
              activeForm.setValue("filing.includeAuthorities" as any, true, { shouldDirty: true });
              activeForm.setValue("filing.authorities" as any, auths, { shouldDirty: true, shouldTouch: true });
              window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);
              const msg = `Attached ${file.name} to Authority #${idx + 1} (${auths[idx].citation})`;
              showToast({ title: "Drafto MCP attached Authority PDF", description: msg, duration: 5000 });
              send({ ok: true, data: { target, index: idx, id: auths[idx].id, fileName: file.name, filePath }, activitySummary: msg });
              return;
            }

            send({ ok: false, error: `Unsupported target "${target}" for drafto_attach_file.` });
            return;
          }

          case "drafto_sync_facts_from_lod": {
            if (!requireWritableWorkspace()) return;
            const values = activeForm.getValues();
            const ct = values.courtType || "SLP";
            if (ct === "SLP" || ct === "ExistingMatterFiling") {
              send({ ok: false, error: `${ct} does not have a separate Facts section transposed from List of Dates.` });
              return;
            }
            const prefix = annexSeriesForProject(values);
            const nextRows = factsRowsFromLod(values, factsRowsOf(values));
            const html = transposeLodToFacts(values, prefix);
            const rowsField = ct === "OriginalApplicationCAT" ? "oa.factsRows" : "wp.factsRows";
            const htmlField = ct === "OriginalApplicationCAT" ? "oa.facts" : "wp.facts";
            const editedField = ct === "OriginalApplicationCAT" ? "oa.factsEdited" : "wp.factsEdited";

            window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot"));
            activeForm.setValue(rowsField as any, nextRows, { shouldDirty: true, shouldTouch: true });
            activeForm.setValue(htmlField as any, html, { shouldDirty: true, shouldTouch: true });
            activeForm.setValue(editedField as any, false, { shouldDirty: true });
            window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: rowsField } }));
            window.setTimeout(() => window.dispatchEvent(new CustomEvent("drafto-commit-undo-snapshot")), 60);

            const msg = `Synced ${nextRows.length} Facts row${nextRows.length === 1 ? "" : "s"} from List of Dates`;
            showToast({
              title: "Drafto MCP synced Facts",
              description: msg,
              duration: 6000,
              action: <ToastAction altText="Undo sync" onClick={() => triggerUndo()}>Undo</ToastAction>,
            });
            send({ ok: true, data: { rowsField, rowCount: nextRows.length, htmlField, wordCount: wordCount(html) }, activitySummary: msg });
            return;
          }

          case "drafto_save_project": {
            if (currentViewMode !== "workspace") {
              send({ ok: false, error: "No petition is open in Drafto to save." });
              return;
            }
            const saved = await new Promise<boolean>((resolve) => {
              let settled = false;
              const finish = (ok: boolean) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(ok);
              };
              const timer = setTimeout(() => finish(false), 8000);
              const detail: { handled?: boolean; force?: boolean; callback?: (ok: boolean) => void } = {
                handled: false,
                force: true,
                callback: (ok: boolean) => finish(ok),
              };
              window.dispatchEvent(new CustomEvent("drafto-request-save", { detail }));
              if (!detail.handled) {
                finish(false);
              }
            });
            const projectPath =
              (window as unknown as { __draftoProjectPath?: string | null }).__draftoProjectPath || null;
            send({
              ok: saved,
              data: { saved, projectPath },
              ...(saved ? {} : { error: "Could not save project (ensure the project has a file path or save once in Drafto)." }),
              activitySummary: saved ? "Saved project to disk" : "Save failed",
            });
            return;
          }

          case "drafto_open_project": {
            const fp = typeof args.filePath === "string" ? args.filePath.trim() : "";
            if (!fp) {
              send({ ok: false, error: "filePath is required." });
              return;
            }
            const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
            const targetNorm = norm(fp);
            const currentPath = (window as unknown as { __draftoProjectPath?: string | null }).__draftoProjectPath;
            const alreadyLoaded =
              stateRef.current.viewMode === "workspace" &&
              typeof currentPath === "string" &&
              norm(currentPath) === targetNorm;

            if (!alreadyLoaded) {
              const loadDone = new Promise<void>((resolve) => {
                let finished = false;
                const done = () => {
                  if (finished) return;
                  finished = true;
                  window.removeEventListener("drafto-project-loaded", onLoaded);
                  clearTimeout(timer);
                  // Yield one frame so React/form state settles after form.reset()
                  setTimeout(resolve, 60);
                };
                const onLoaded = (ev: Event) => {
                  const detail = (ev as CustomEvent<{ filePath?: string }>).detail;
                  if (!detail?.filePath || norm(detail.filePath) === targetNorm) {
                    done();
                  }
                };
                window.addEventListener("drafto-project-loaded", onLoaded);
                const timer = setTimeout(done, 25000);
              });
              openPath(fp);
              await loadDone;
            }

            const status = buildStatusSummary(stateRef.current.form.getValues(), "workspace", stateRef.current.readOnly);
            send({
              ok: true,
              data: status,
              activitySummary: `Opened ${fp.split(/[\\/]/).pop()}`,
            });
            return;
          }

          case "drafto_new_petition": {
            if (stateRef.current.readOnly) {
              send({ ok: false, error: "Drafto is currently in read-only mode (subscription required to create new petitions)." });
              return;
            }
            const rawCt = typeof args.courtType === "string" ? args.courtType : "";
            if (!VALID_COURT_TYPES.has(rawCt)) {
              send({
                ok: false,
                error: `Invalid courtType "${String(args.courtType)}". Must be one of: ${Array.from(VALID_COURT_TYPES).join(", ")}`,
              });
              return;
            }
            const ct = rawCt as DraftoProject["courtType"];
            newProject(ct);
            await new Promise((r) => setTimeout(r, 150));
            const status = buildStatusSummary(stateRef.current.form.getValues(), "workspace", stateRef.current.readOnly);
            send({
              ok: true,
              data: status,
              activitySummary: `Started new ${ct} petition`,
            });
            return;
          }

          case "drafto_new_filing": {
            if (stateRef.current.readOnly) {
              send({ ok: false, error: "Drafto is currently in read-only mode (subscription required to create new filings)." });
              return;
            }
            if (currentViewMode !== "workspace") {
              send({
                ok: false,
                error: "Open a source petition first (`drafto_open_project`), or call `drafto_new_petition` with courtType='ExistingMatterFiling' for a blank filing.",
              });
              return;
            }
            const ftRaw = typeof args.filingType === "string" ? args.filingType : "counterAffidavit";
            if (!VALID_FILING_TYPES.has(ftRaw)) {
              send({
                ok: false,
                error: `Invalid filingType "${ftRaw}". Must be one of: ${Array.from(VALID_FILING_TYPES).join(", ")}`,
              });
              return;
            }
            const filingType = ftRaw as ExistingFilingType;
            const source = activeForm.getValues();
            const petCount = (source.petitioners || []).filter((p) => p?.name?.trim()).length;
            const resCount = (source.respondents || []).filter((r) => r?.name?.trim()).length;
            const defaultSide = filingType === "counterAffidavit" ? "respondent" : "petitioner";
            const filingSide =
              args.filingSide === "petitioner" || args.filingSide === "respondent"
                ? args.filingSide
                : defaultSide;
            const defaultMode =
              filingSide === "respondent"
                ? (resCount > 1 ? "specific" : "sole")
                : (petCount > 1 ? "all" : "sole");
            const filingPartyMode =
              args.filingPartyMode === "sole" ||
              args.filingPartyMode === "all" ||
              args.filingPartyMode === "specific" ||
              args.filingPartyMode === "custom"
                ? args.filingPartyMode
                : defaultMode;
            const filingPartyNumber = typeof args.filingPartyNumber === "number" ? Math.max(1, Math.floor(args.filingPartyNumber)) : 1;
            const cloned = newFilingFromProject(source, {
              filingType,
              filingSide,
              filingPartyMode,
              filingPartyNumber,
              filingPartyCustomLabel: typeof args.filingPartyCustomLabel === "string" ? args.filingPartyCustomLabel : undefined,
              mainCaseNumber: typeof args.mainCaseNumber === "string" ? args.mainCaseNumber : undefined,
              continueAnnexures: Boolean(args.continueAnnexures),
            });
            if (replaceProject) replaceProject(cloned);
            else {
              window.dispatchEvent(new CustomEvent("drafto-detach-file-path"));
              activeForm.reset(cloned);
              window.dispatchEvent(new CustomEvent("drafto-reset-history"));
            }
            await new Promise((r) => setTimeout(r, 150));
            const status = buildStatusSummary(stateRef.current.form.getValues(), "workspace", stateRef.current.readOnly);
            const fmt = resolveFilingFormat(stateRef.current.form.getValues());
            showToast({
              title: `Drafto MCP created ${fmt.meta.shortLabel}`,
              description: "Cloned court, parties & advocate details into a new unsaved filing.",
              duration: 6000,
            });
            send({
              ok: true,
              data: status,
              activitySummary: `Created ${fmt.meta.shortLabel} from open matter`,
            });
            return;
          }

          case "drafto_fork_project": {
            if (stateRef.current.readOnly) {
              send({ ok: false, error: "Drafto is currently in read-only mode (subscription required to fork projects)." });
              return;
            }
            if (currentViewMode !== "workspace") {
              send({ ok: false, error: "Open a source petition first (`drafto_open_project`) before forking to another court." });
              return;
            }
            const rawTarget = typeof args.targetCourtType === "string" ? args.targetCourtType : "";
            if (!VALID_COURT_TYPES.has(rawTarget) || rawTarget === "ExistingMatterFiling") {
              send({
                ok: false,
                error: `Invalid targetCourtType "${rawTarget}". Valid targets: SLP, Appeal, WritPetitionSC, WritPetitionPIL, WritPetitionDHC, OriginalApplicationCAT, CustomCourt.`,
              });
              return;
            }
            const forked = forkProjectToCourt(activeForm.getValues(), rawTarget as ProjectCourtType);
            if (replaceProject) replaceProject(forked);
            else {
              window.dispatchEvent(new CustomEvent("drafto-detach-file-path"));
              activeForm.reset(forked);
              window.dispatchEvent(new CustomEvent("drafto-reset-history"));
            }
            await new Promise((r) => setTimeout(r, 150));
            const status = buildStatusSummary(stateRef.current.form.getValues(), "workspace", stateRef.current.readOnly);
            showToast({
              title: `Drafto MCP forked draft to ${rawTarget}`,
              description: "Original file on disk was untouched. Save with Ctrl+S to save this new draft.",
              duration: 6000,
            });
            send({
              ok: true,
              data: status,
              activitySummary: `Forked open matter to ${rawTarget}`,
            });
            return;
          }

          default: {
            send({ ok: false, error: `Unsupported MCP tool in renderer: ${tool}` });
            return;
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        send({ ok: false, error: `Renderer error executing ${tool}: ${message}` });
      }
    };

    const dispose = api.onMcpToolRequest(handleRequest);
    return () => {
      if (typeof dispose === "function") dispose();
    };
  }, []);
}
