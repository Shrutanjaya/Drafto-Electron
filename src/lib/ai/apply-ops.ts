// ── Drafto AI knowledge: applying approved operations to the form ────────────
// Runs ONLY after the user has reviewed and approved the suggestions. List rows
// are passed through their Zod item schema so each row gets a fresh id, the
// correct defaults (e.g. empty annexures array), and proper type coercion
// (e.g. impugnedOrders.date ISO string → Date).

import type { UseFormReturn, FieldValues } from "react-hook-form";
import {
  vaadiTableItemSchema,
  lodTableItemSchema,
  aamTableItemSchema,
  impugnedOrderSchema,
  commonOrderPartyGroupSchema,
  iaGroundItemSchema,
  customIaSchema,
  iaSchema,
  legalProvisionSchema,
  appendixItemSchema,
  oaMaSchema,
} from "@/lib/schema";
import type { SafeListOp, SafeOp } from "./form-patch";
import { cleanOpValues, stripHtml } from "./clean-html";
import { safeParseDate } from "@/lib/docx-helpers";

const SCALAR_DATE_PATHS = new Set([
  "advocate.filingDate",
  "advocate.drawnByDate",
  "advocate.settledByDate",
  "standardIas.exemptionCertifiedCopy.receiptDate",
  "wp.listingDate",
  "wp.drawnOnDate",
]);

function normKey(s: unknown): string {
  return stripHtml(s).toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Preserves existing row IDs, annexure IDs (so inline data-annexure-id badges
 * across Synopsis/Grounds/IAs never break), and attached PDF file/filePath/
 * typedOrTranslatedFilePath/collyDocuments when replacing a list table.
 */
function preserveExistingListMetadata(
  path: string,
  incomingItems: any[],
  existingItems: any[]
): any[] {
  if (!Array.isArray(existingItems) || existingItems.length === 0) return incomingItems;

  if (
    path === "listOfDates" ||
    path === "wp.factsRows" ||
    path === "oa.factsRows" ||
    path === "filing.bodyRows" ||
    path === "filing.paraWiseRows"
  ) {
    // Pool of all existing annexures across the whole table so even reordered rows keep their IDs & PDFs
    const existingAnnexures: any[] = [];
    for (const row of existingItems) {
      if (Array.isArray(row?.annexures)) {
        for (const a of row.annexures) {
          if (a && typeof a === "object") existingAnnexures.push(a);
        }
      }
    }
    const usedAnnexIds = new Set<string>();
    const matchExistingAnnex = (inc: any, matchedRow: any, idxInRow: number): any | null => {
      if (inc?.id) {
        const byId = existingAnnexures.find((a) => a.id === inc.id && !usedAnnexIds.has(a.id));
        if (byId) { usedAnnexIds.add(byId.id); return byId; }
      }
      const incTitle = normKey(inc?.title);
      const incDate = normKey(inc?.date);
      if (incTitle) {
        // Exact title + date match first
        const exact = existingAnnexures.find(
          (a) => !usedAnnexIds.has(a.id) && normKey(a.title) === incTitle && (!incDate || normKey(a.date) === incDate)
        );
        if (exact) { usedAnnexIds.add(exact.id); return exact; }
        // Title-only match second
        const byTitle = existingAnnexures.find(
          (a) => !usedAnnexIds.has(a.id) && normKey(a.title) === incTitle
        );
        if (byTitle) { usedAnnexIds.add(byTitle.id); return byTitle; }
      }
      // Fallback: same slot on matched row
      const rowAnnex = matchedRow?.annexures?.[idxInRow];
      if (rowAnnex && rowAnnex.id && !usedAnnexIds.has(rowAnnex.id)) {
        usedAnnexIds.add(rowAnnex.id);
        return rowAnnex;
      }
      return null;
    };

    const isFactsRowsPath =
      path === "wp.factsRows" ||
      path === "oa.factsRows" ||
      path === "filing.bodyRows";
    const extractDateToken = (text: string): string => {
      const m = text.match(/\b(\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\b(?:19|20)\d{2})\b/);
      return m ? m[1] : "";
    };

    const usedRowIds = new Set<string>();
    return incomingItems.map((incRow, rowIdx) => {
      let matchedRow: any = null;
      if (incRow?.id) {
        matchedRow = existingItems.find((r) => r?.id === incRow.id && !usedRowIds.has(r.id)) || null;
      }
      if (!matchedRow) {
        const incDate = normKey(incRow?.date);
        const incEvent = normKey(incRow?.event).slice(0, 80);
        const incHeading = normKey(incRow?.heading);
        matchedRow =
          existingItems.find((r) => {
            if (!r?.id || usedRowIds.has(r.id)) return false;
            if (incRow?.isHeading) return Boolean(r.isHeading) && normKey(r.heading) === incHeading;
            if (isFactsRowsPath) {
              const exEvent = normKey(r.event).slice(0, 80);
              if (incEvent && exEvent && incEvent.slice(0, 45) === exEvent.slice(0, 45)) return true;
              const incTok = extractDateToken(incEvent);
              const exTok = extractDateToken(exEvent);
              return Boolean(incTok && exTok && incTok === exTok);
            }
            return Boolean(incDate && normKey(r.date) === incDate && incEvent && normKey(r.event).slice(0, 80) === incEvent);
          }) ||
          (existingItems[rowIdx] &&
          !usedRowIds.has(existingItems[rowIdx].id) &&
          (isFactsRowsPath || normKey(existingItems[rowIdx].date) === incDate)
            ? existingItems[rowIdx]
            : null);
      }
      if (matchedRow?.id) usedRowIds.add(matchedRow.id);

      const mergedRow = {
        ...incRow,
        ...(matchedRow?.id ? { id: matchedRow.id } : {}),
      };

      // If incoming factsRows didn't pass annexures, carry forward existing row annexures
      if (
        isFactsRowsPath &&
        (!Array.isArray(mergedRow.annexures) || mergedRow.annexures.length === 0) &&
        Array.isArray(matchedRow?.annexures) &&
        matchedRow.annexures.length > 0
      ) {
        mergedRow.annexures = matchedRow.annexures;
      } else if (Array.isArray(mergedRow.annexures)) {
        mergedRow.annexures = mergedRow.annexures.map((incAnnex: any, aIdx: number) => {
          const prev = matchExistingAnnex(incAnnex, matchedRow, aIdx);
          if (!prev) return incAnnex;
          return {
            ...incAnnex,
            id: prev.id,
            file: incAnnex.file !== undefined ? incAnnex.file : prev.file,
            filePath: incAnnex.filePath !== undefined ? incAnnex.filePath : prev.filePath,
            typedOrTranslatedFile:
              incAnnex.typedOrTranslatedFile !== undefined ? incAnnex.typedOrTranslatedFile : prev.typedOrTranslatedFile,
            typedOrTranslatedFilePath:
              incAnnex.typedOrTranslatedFilePath !== undefined
                ? incAnnex.typedOrTranslatedFilePath
                : prev.typedOrTranslatedFilePath,
            isColly: incAnnex.isColly !== undefined ? incAnnex.isColly : prev.isColly,
            collyDocuments:
              Array.isArray(incAnnex.collyDocuments) && incAnnex.collyDocuments.length > 0
                ? incAnnex.collyDocuments
                : prev.collyDocuments,
          };
        });
      }
      return mergedRow;
    });
  }

  if (path === "appendixItems") {
    const usedIds = new Set<string>();
    return incomingItems.map((inc, idx) => {
      let prev: any = null;
      if (inc?.id) prev = existingItems.find((e) => e?.id === inc.id && !usedIds.has(e.id)) || null;
      if (!prev && normKey(inc?.description)) {
        prev = existingItems.find((e) => !usedIds.has(e?.id) && normKey(e?.description) === normKey(inc.description)) || null;
      }
      if (!prev && existingItems[idx] && !usedIds.has(existingItems[idx]?.id) && existingItems[idx]?.kind === inc?.kind) {
        prev = existingItems[idx];
      }
      if (!prev) return inc;
      if (prev.id) usedIds.add(prev.id);
      return {
        ...inc,
        id: prev.id,
        file: inc.file !== undefined ? inc.file : prev.file,
        filePath: inc.filePath !== undefined ? inc.filePath : prev.filePath,
        indexTextOverride:
          inc.indexTextOverride !== undefined && inc.indexTextOverride !== ""
            ? inc.indexTextOverride
            : prev.indexTextOverride,
      };
    });
  }

  if (path === "customIas" || path === "wp.customCms") {
    const usedIds = new Set<string>();
    return incomingItems.map((inc, idx) => {
      let prev: any = null;
      if (inc?.id) prev = existingItems.find((e) => e?.id === inc.id && !usedIds.has(e.id)) || null;
      if (!prev && normKey(inc?.title)) {
        prev = existingItems.find((e) => !usedIds.has(e?.id) && normKey(e?.title) === normKey(inc.title)) || null;
      }
      if (!prev && existingItems[idx] && !usedIds.has(existingItems[idx]?.id)) {
        prev = existingItems[idx];
      }
      if (!prev) return inc;
      if (prev.id) usedIds.add(prev.id);
      return {
        ...inc,
        id: prev.id,
        signedAffidavit:
          inc.signedAffidavit?.filePath || inc.signedAffidavit?.file
            ? inc.signedAffidavit
            : prev.signedAffidavit,
      };
    });
  }

  if (path === "filing.authorities") {
    const usedIds = new Set<string>();
    return incomingItems.map((inc, idx) => {
      let prev: any = null;
      if (inc?.id) prev = existingItems.find((e) => e?.id === inc.id && !usedIds.has(e.id)) || null;
      if (!prev && normKey(inc?.citation)) {
        prev = existingItems.find((e) => !usedIds.has(e?.id) && normKey(e?.citation) === normKey(inc.citation)) || null;
      }
      if (!prev && existingItems[idx] && !usedIds.has(existingItems[idx]?.id)) {
        prev = existingItems[idx];
      }
      if (!prev) return inc;
      if (prev.id) usedIds.add(prev.id);
      return {
        ...inc,
        id: prev.id,
        file: inc.file !== undefined ? inc.file : prev.file,
        filePath: inc.filePath !== undefined ? inc.filePath : prev.filePath,
      };
    });
  }

  return incomingItems;
}

function normalizeAamRow(r: Record<string, unknown>): Record<string, unknown> {
  const row = { ...r };
  if (row.isHeading || row.heading) {
    row.heading = stripHtml(row.heading);
    row.particulars = "";
  }
  return row;
}

function normalizeVaadiRow(r: Record<string, unknown>): Record<string, unknown> {
  const row = { ...r };
  if (typeof row.name === "string") row.name = stripHtml(row.name);
  if (typeof row.address === "string") row.address = stripHtml(row.address);
  if (typeof row.positionInEarlierCourt === "string") row.positionInEarlierCourt = stripHtml(row.positionInEarlierCourt);
  if (typeof row.through === "string") row.through = stripHtml(row.through);
  if (typeof row.relationship === "string") row.relationship = stripHtml(row.relationship);
  if (typeof row.fatherName === "string") row.fatherName = stripHtml(row.fatherName);
  if (typeof row.age === "string") row.age = stripHtml(row.age);
  if (typeof row.phone === "string") row.phone = stripHtml(row.phone);
  if (typeof row.email === "string") row.email = stripHtml(row.email);
  if (typeof row.cin === "string") row.cin = stripHtml(row.cin);
  if (typeof row.occupation === "string") row.occupation = stripHtml(row.occupation);
  return row;
}

function normalizeImpugnedOrderRow(r: Record<string, unknown>): Record<string, unknown> {
  const row = { ...r };
  if (typeof row.caseNumber === "string") row.caseNumber = stripHtml(row.caseNumber);
  if (typeof row.court === "string") row.court = stripHtml(row.court);
  if (typeof row.customCourt === "string") row.customCourt = stripHtml(row.customCourt);
  if (typeof row.effect === "string") row.effect = stripHtml(row.effect);
  return row;
}

function normalizeCommonOrderPartyGroup(r: Record<string, unknown>): Record<string, unknown> {
  const group = { ...r };
  if (typeof group.caseNumber === "string") group.caseNumber = stripHtml(group.caseNumber);
  if (Array.isArray(group.petitioners)) {
    group.petitioners = group.petitioners.map((p) => (p && typeof p === "object" ? normalizeVaadiRow(p as Record<string, unknown>) : p));
  }
  if (Array.isArray(group.respondents)) {
    group.respondents = group.respondents.map((p) => (p && typeof p === "object" ? normalizeVaadiRow(p as Record<string, unknown>) : p));
  }
  return group;
}

function normalizeLodRow(r: Record<string, unknown>): Record<string, unknown> {
  const row = { ...r };
  if (row.isHeading || row.heading) {
    row.heading = stripHtml(row.heading);
    row.event = "";
    row.date = "";
  } else if (!row.event && typeof row.particulars === "string") {
    row.event = row.particulars;
  }
  if (typeof row.date === "string") {
    row.date = stripHtml(row.date);
  }
  if (Array.isArray(row.annexures)) {
    row.annexures = row.annexures.map((a: any) => {
      if (!a || typeof a !== "object") return a;
      const annex = { ...a };
      if (typeof annex.title === "string") {
        annex.title = stripHtml(annex.title);
      }
      if (typeof annex.date === "string") {
        annex.date = stripHtml(annex.date);
      }
      const rawCopy =
        typeof annex.copyType === "string"
          ? stripHtml(annex.copyType).toLowerCase()
          : "";
      if (rawCopy.includes("translated") && rawCopy.includes("true")) {
        annex.copyType = "true and translated copy";
      } else if (rawCopy.includes("typed") && rawCopy.includes("true")) {
        annex.copyType = "true and typed copy";
      } else if (rawCopy.includes("translated")) {
        annex.copyType = "translated copy";
      } else if (rawCopy.includes("typed")) {
        annex.copyType = "typed copy";
      } else {
        annex.copyType = "true copy";
      }
      if (typeof annex.isAdditionalDocument !== "boolean") {
        annex.isAdditionalDocument = Boolean(annex.isAdditionalDocument);
      }
      return annex;
    });
  }
  return row;
}

const LIST_ITEM_PARSERS: Record<string, (raw: Record<string, unknown>) => unknown> = {
  petitioners: (r) => vaadiTableItemSchema.parse(normalizeVaadiRow(r)),
  respondents: (r) => vaadiTableItemSchema.parse(normalizeVaadiRow(r)),
  listOfDates: (r) => lodTableItemSchema.parse(normalizeLodRow(r)),
  questionsOfLaw: (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  grounds: (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  interimReliefGrounds: (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  interimReliefPrayers: (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "appeal.prayers": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  impugnedOrders: (r) => impugnedOrderSchema.parse(normalizeImpugnedOrderRow(r)),
  // Nested-list rows: the parent schema parses their inner arrays recursively.
  commonOrderParties: (r) => commonOrderPartyGroupSchema.parse(normalizeCommonOrderPartyGroup(r)),
  customIas: (r) => customIaSchema.parse(r),
  ias: (r) => iaSchema.parse(r),
  // IA grounds / additional-document grounds (flat particulars rows).
  "standardIas.condonationOfDelay.grounds": (r) => iaGroundItemSchema.parse(r),
  "standardIas.condonationOfDelayInRefiling.grounds": (r) => iaGroundItemSchema.parse(r),
  "standardIas.exemptionFromSurrendering.grounds": (r) => iaGroundItemSchema.parse(r),
  "standardIas.suspensionOfSentence.grounds": (r) => iaGroundItemSchema.parse(r),
  "standardIas.additionalDocumentsGrounds": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "listingProforma.legalProvisions": (r) => legalProvisionSchema.parse(r),
  appendixItems: (r) => appendixItemSchema.parse(r),
  // Writ Petition (Delhi HC & SC WP) list fields.
  "wp.reliefs": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "wp.factsRows": (r) => lodTableItemSchema.parse(normalizeLodRow(r)),
  "wp.cms.stay.body": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "wp.cms.stay.prayers": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "wp.cms.lengthySynopsis.body": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "wp.cms.lengthySynopsis.prayers": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "wp.cms.exemptionCopies.body": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "wp.cms.exemptionCopies.prayers": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "wp.customCms": (r) => customIaSchema.parse(r),
  // Original Application (CAT) list fields.
  "oa.reliefs": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "oa.factsRows": (r) => lodTableItemSchema.parse(normalizeLodRow(r)),
  "oa.interimReliefs": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "oa.mas": (r) => oaMaSchema.parse(r),
  // Existing-Matter Filing list fields.
  "filing.bodyRows": (r) => lodTableItemSchema.parse(normalizeLodRow(r)),
  "filing.paraWiseRows": (r) => lodTableItemSchema.parse(normalizeLodRow(r)),
  "filing.prayers": (r) => aamTableItemSchema.parse(normalizeAamRow(r)),
  "filing.authorities": (r) => ({
    id:
      typeof r.id === "string" && r.id.trim()
        ? r.id.trim()
        : `auth_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    citation: typeof r.citation === "string" ? stripHtml(r.citation) : "",
    proposition: typeof r.proposition === "string" ? stripHtml(r.proposition) : "",
    ...(r.file !== undefined ? { file: r.file } : {}),
    ...(typeof r.filePath === "string" ? { filePath: r.filePath } : {}),
  }),
};

export function parseListItemsForPath(path: string, rawItems: Record<string, unknown>[]): any[] {
  const parser = LIST_ITEM_PARSERS[path];
  const cleanedItems = rawItems.map((it) => cleanOpValues(it));
  return parser
    ? cleanedItems.map((it, idx) => {
        try {
          return parser(it as Record<string, unknown>);
        } catch (err) {
          console.warn(`[applyOps] Parse fallback on ${path}[${idx}]:`, err, it);
          const fb = typeof it === "object" && it !== null ? { ...(it as any) } : {};
          if (!fb.id) fb.id = `item_${Date.now()}_${idx}`;
          return fb;
        }
      })
    : cleanedItems;
}

// Apply a set of approved ops. Returns the list of paths actually written.
export function applyOps(form: UseFormReturn<FieldValues>, ops: SafeOp[]): string[] {
  const applied: string[] = [];
  for (const op of ops) {
    try {
      if (op.kind === "scalar") {
        let val: unknown = cleanOpValues(op.value, op.path);
        if (SCALAR_DATE_PATHS.has(op.path)) {
          const parsed = safeParseDate(val);
          if (parsed) val = parsed;
        }
        form.setValue(op.path, val, { shouldDirty: true, shouldTouch: true });
      } else {
        const existing = form.getValues(op.path);
        const parsed = parseListItemsForPath(op.path, op.items as Record<string, unknown>[]);
        const items = preserveExistingListMetadata(
          op.path,
          parsed,
          Array.isArray(existing) ? existing : []
        );
        form.setValue(op.path, items, { shouldDirty: true, shouldTouch: true });
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: op.path } }));
        }
      }
      applied.push(op.path);
    } catch (err) {
      console.error(`[applyOps] Failed to apply op to ${op.path}:`, err);
      // Skip any op that fails to parse rather than aborting the whole batch.
    }
  }
  return applied;
}

/**
 * Append validated rows to an existing list field without replacing current rows.
 * Returns the number of rows appended.
 */
export function appendListOp(form: UseFormReturn<FieldValues>, op: SafeListOp): number {
  const parsedItems = parseListItemsForPath(op.path, op.items as Record<string, unknown>[]);
  const existing = form.getValues(op.path);
  const currentArr = Array.isArray(existing) ? existing : [];
  form.setValue(op.path, [...currentArr, ...parsedItems], { shouldDirty: true, shouldTouch: true });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("drafto-table-reload", { detail: { path: op.path } }));
  }
  return parsedItems.length;
}
