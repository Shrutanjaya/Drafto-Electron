// ── Facts mode & engine (HC, CAT, SC WP, Statutory Appeal) ────────────────
//
// 1. Facts are always stored and edited as a row-by-row table (`factsRows`),
//    never as a giant monolithic BadhiyaBox.
// 2. The user can choose whether to mark annexures in the List of Dates or in
//    the Facts table (`annexureMode: "lod" | "facts"`).
// 3. "Populate from List of Dates" transposes LoD rows into Facts rows
//    ("On <date>, <event>" + lowercasing rule).
// 4. `resolveFactsHtml` resolves the Facts table into clean HTML `<ol><li>...</li></ol>`
//    with annexure sentences properly nested INSIDE the paragraph block so DOCX
//    and PDF exports preserve the full sentence with zero truncation.

import type { Annexure, DraftoProject } from "@/lib/schema";
import { factsAnnexureSentenceHtml } from "./wp-facts";
import { annexureNumbering } from "@/lib/annexure-numbering";
import { isAppeal, isScWpFamily } from "@/lib/court-family";
import { getFactsHeadingStyle, headingLabelFor } from "@/lib/grounds-headings";
import { annexSeriesForProject, formatAnnexureLabel, type AnnexureSeriesConfig } from "@/lib/annex-prefix";

type LodRow = DraftoProject["listOfDates"][number];

/** Where annexures are currently marked: "lod" (List of Dates) or "facts" (Facts table). */
export function annexureModeOf(project: DraftoProject): "lod" | "facts" {
  if (project?.courtType === "OriginalApplicationCAT") {
    return (project as any).oa?.annexureMode || "lod";
  }
  return (project as any).wp?.annexureMode || "lod";
}

/** Form field path for the annexure mode switch. */
export function annexureModePath(courtType: string | undefined): string {
  return courtType === "OriginalApplicationCAT" ? "oa.annexureMode" : "wp.annexureMode";
}

/** The Facts table rows for this project, whichever document type it is. */
export function factsRowsOf(project: DraftoProject): LodRow[] {
  const rows =
    project?.courtType === "OriginalApplicationCAT"
      ? (project as any).oa?.factsRows
      : (project as any).wp?.factsRows;
  return Array.isArray(rows) ? rows : [];
}

/** Where the Facts table lives in the form, for the table component. */
export function factsRowsPath(courtType: string | undefined): string {
  return courtType === "OriginalApplicationCAT" ? "oa.factsRows" : "wp.factsRows";
}

/** Where legacy monolithic facts live in the form. */
export function legacyFactsPath(courtType: string | undefined): string {
  return courtType === "OriginalApplicationCAT" ? "oa.facts" : "wp.facts";
}

/**
 * Kept for backward compatibility. In the new architecture, Facts is always a table.
 * Returns true if annexures are marked in Facts, or if factsRows has entries.
 */
export function separateFactsMode(project: DraftoProject): boolean {
  if (!project) return false;
  return annexureModeOf(project) === "facts" || factsRowsOf(project).length > 0;
}

/**
 * The rows that carry the authoritative annexures.
 * - ExistingMatterFiling: continuous concatenation of active annexure-bearing
 *   sections (bodyRows -> paraWiseRows -> listOfDates) so every section shares
 *   one unbroken annexure sequence (e.g. R-1, R-2, R-3...).
 * - If annexureMode is "facts", returns factsRows.
 * - Otherwise returns listOfDates.
 */
export function annexureRowsOf(project: Partial<DraftoProject>): LodRow[] {
  if (!project) return [];
  if (project.courtType === "ExistingMatterFiling") {
    const fl = (project as any).filing || {};
    const ft = fl.filingType || "counterAffidavit";
    const isReplyOrRejoinder = ft === "counterAffidavit" || ft === "rejoinder";
    const includeBody = isReplyOrRejoinder ? fl.includeStandardBody !== false : true;
    const includeParaWise = isReplyOrRejoinder ? Boolean(fl.includeParaWise) : false;
    const includeLod = (ft === "writtenSubmissions" || ft === "additionalAffidavit") ? Boolean(fl.includeListOfDates) : false;
    const out: LodRow[] = [];
    if (includeBody && Array.isArray(fl.bodyRows)) out.push(...fl.bodyRows);
    if (includeParaWise && Array.isArray(fl.paraWiseRows)) out.push(...fl.paraWiseRows);
    if (includeLod && Array.isArray(project.listOfDates)) out.push(...project.listOfDates);
    return out;
  }
  const mode = annexureModeOf(project as DraftoProject);
  if (mode === "facts") {
    const facts = factsRowsOf(project as DraftoProject);
    if (facts.length > 0) return facts;
  }
  return project.listOfDates || [];
}

/**
 * Safely inserts an annexure sentence inside the closing tag of the last block
 * (typically `</p>`). If no block tag is present, wraps the whole block in `<p>`.
 * This prevents Word DOCX and PDF engines from dropping trailing inline runs.
 */
export function appendSentenceToHtml(html: string, sentence: string): string {
  if (!sentence) return html;
  const h = (html || "").trim();
  if (!h) return `<p>${sentence}</p>`;
  const m = h.match(/^([\s\S]*)(<\/(?:p|div|h[1-6])>\s*)$/i);
  if (m) return `${m[1]} ${sentence}${m[2]}`;
  if (/<\/(?:table|ol|ul|blockquote)>\s*$/i.test(h)) return `${h}<p>${sentence}</p>`;
  return `<p>${h} ${sentence}</p>`;
}

/**
 * Deterministically maps each Facts table row index to the Annexures that belong
 * to it, whether annexures are stored directly on `factsRows` or linked from
 * `listOfDates` (when `annexureMode === "lod"`).
 *
 * Matching order when `annexureMode === "lod"`:
 *   1. Exact `row.id` match against `listOfDates`, or live `annex.id`s on `factsRows`
 *      (stale/dead annexure IDs from regenerated rows are ignored rather than
 *      blocking fallback matching).
 *   2. Stale local annexure title-signature match (heals copied `factsRows` whose
 *      row & annexure IDs were regenerated by external/MCP edits).
 *   3. Date-string match in the Facts paragraph text (preferring unoccupied rows
 *      and paragraphs that open with the LoD date).
 *   4. Same non-heading ordinal position fallback.
 */
export function resolveFactsRowAnnexuresMap(project: DraftoProject): Map<number, Annexure[]> {
  const result = new Map<number, Annexure[]>();
  const rows = factsRowsOf(project);
  if (rows.length === 0) return result;

  const mode = annexureModeOf(project);

  // In "facts" mode, annexures stored directly on factsRows are authoritative.
  if (mode !== "lod") {
    rows.forEach((row, idx) => {
      if (row.isHeading) return;
      if (row.annexures && row.annexures.length > 0) {
        result.set(idx, row.annexures);
      }
    });
    return result;
  }

  const lods = project.listOfDates || [];
  const lodById = new Map<string, LodRow>();
  const liveAnnById = new Map<string, Annexure>();
  const lodOwnerByAnnId = new Map<string, string>();
  for (const l of lods) {
    if (l?.id) lodById.set(l.id, l);
    for (const a of l?.annexures || []) {
      if (a?.id) {
        liveAnnById.set(a.id, a);
        if (l?.id) lodOwnerByAnnId.set(a.id, l.id);
      }
    }
  }

  const usedLodIds = new Set<string>();

  // Pass 1: exact row.id match against LoD, or live annex.id match (never stale IDs)
  rows.forEach((row, idx) => {
    if (row.isHeading) return;
    if (row.id && lodById.has(row.id)) {
      const lod = lodById.get(row.id)!;
      if ((lod.annexures || []).length > 0) {
        result.set(idx, lod.annexures!);
      }
      usedLodIds.add(lod.id);
      return;
    }
    if (row.annexures && row.annexures.length > 0) {
      const liveAnns = row.annexures
        .map((a) => (a?.id ? liveAnnById.get(a.id) : undefined))
        .filter((a): a is Annexure => Boolean(a));
      if (liveAnns.length > 0) {
        result.set(idx, liveAnns);
        for (const a of liveAnns) {
          const ownerId = lodOwnerByAnnId.get(a.id);
          if (ownerId) usedLodIds.add(ownerId);
        }
      }
    }
  });

  // Build plain-text cache & non-heading ordinal maps for fallback matching
  const plainByFactIdx = new Map<number, string>();
  const nonHeadingFactIndices: number[] = [];
  rows.forEach((row, idx) => {
    if (row.isHeading) return;
    nonHeadingFactIndices.push(idx);
    plainByFactIdx.set(
      idx,
      String(row.event || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()
    );
  });

  const nonHeadingLods = lods.filter(
    (l) => !l?.isHeading && (String(l?.date || "").trim() || String(l?.event || "").trim() || (l?.annexures || []).length > 0)
  );

  let unlinkedLods: Array<{ lod: LodRow; ordinal: number }> = [];
  nonHeadingLods.forEach((lod, ordinal) => {
    if (!lod?.annexures || lod.annexures.length === 0) return;
    if (lod.id && usedLodIds.has(lod.id)) return;
    unlinkedLods.push({ lod, ordinal });
  });

  if (unlinkedLods.length === 0) return result;

  // Pass 1.5: match by stale local annexure title signature on unoccupied Facts rows
  const annSignature = (anns?: Annexure[]) =>
    (anns || [])
      .map((a) => String(a?.title || "").replace(/\s+/g, " ").trim().toLowerCase())
      .filter(Boolean)
      .join("||");

  const sigRemaining: Array<{ lod: LodRow; ordinal: number }> = [];
  for (const entry of unlinkedLods) {
    const lodSig = annSignature(entry.lod.annexures);
    let matchedFactIdx = -1;
    if (lodSig) {
      const candidates: Array<{ idx: number; dist: number }> = [];
      nonHeadingFactIndices.forEach((factIdx, factOrd) => {
        if (result.has(factIdx)) return;
        const factRow = rows[factIdx];
        if (annSignature(factRow?.annexures) === lodSig) {
          candidates.push({ idx: factIdx, dist: Math.abs(factOrd - entry.ordinal) });
        }
      });
      if (candidates.length > 0) {
        candidates.sort((a, b) => a.dist - b.dist);
        matchedFactIdx = candidates[0].idx;
      }
    }
    if (matchedFactIdx >= 0) {
      result.set(matchedFactIdx, entry.lod.annexures!);
      if (entry.lod.id) usedLodIds.add(entry.lod.id);
    } else {
      sigRemaining.push(entry);
    }
  }
  unlinkedLods = sigRemaining;

  if (unlinkedLods.length === 0) return result;

  // Pass 2: For any annexure-bearing LoD row still unlinked, match by date mention in Facts text
  const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const stillUnlinked: Array<{ lod: LodRow; ordinal: number }> = [];
  for (const entry of unlinkedLods) {
    const d = String(entry.lod.date || "").trim();
    let matchedFactIdx = -1;

    if (d && d.length >= 4) {
      const escapedD = escapeRegex(d);
      const dateRe = new RegExp(`(?<![\\dA-Za-z])${escapedD}(?![\\dA-Za-z])`, "i");
      const leadingDateRe = new RegExp(
        `^(?:(?:on|in|during|between|from|around|circa|since|till|until|after|before|vide|by)\\s+)?${escapedD}(?![\\dA-Za-z])`,
        "i"
      );
      // Prefer unoccupied rows, then paragraphs opening with the LoD date, then closest ordinal
      const candidates: Array<{ idx: number; dist: number; hasExisting: boolean; isLeading: boolean }> = [];
      nonHeadingFactIndices.forEach((factIdx, factOrd) => {
        const plain = plainByFactIdx.get(factIdx) || "";
        if (dateRe.test(plain)) {
          candidates.push({
            idx: factIdx,
            dist: Math.abs(factOrd - entry.ordinal),
            hasExisting: result.has(factIdx),
            isLeading: leadingDateRe.test(plain),
          });
        }
      });
      if (candidates.length > 0) {
        candidates.sort(
          (a, b) =>
            Number(a.hasExisting) - Number(b.hasExisting) ||
            Number(!a.isLeading) - Number(!b.isLeading) ||
            a.dist - b.dist
        );
        matchedFactIdx = candidates[0].idx;
      }
    }

    if (matchedFactIdx >= 0) {
      const prev = result.get(matchedFactIdx) || [];
      const seen = new Set(prev.map((a) => a.id));
      const merged = [...prev, ...entry.lod.annexures!.filter((a) => !seen.has(a.id))];
      result.set(matchedFactIdx, merged);
      if (entry.lod.id) usedLodIds.add(entry.lod.id);
    } else {
      stillUnlinked.push(entry);
    }
  }

  // Pass 3: Ordinal fallback for any remaining unlinked annexure-bearing LoD rows
  for (const entry of stillUnlinked) {
    const factIdx = nonHeadingFactIndices[entry.ordinal];
    if (factIdx === undefined) continue;
    const prev = result.get(factIdx) || [];
    const seen = new Set(prev.map((a) => a.id));
    const merged = [...prev, ...entry.lod.annexures!.filter((a) => !seen.has(a.id))];
    result.set(factIdx, merged);
    if (entry.lod.id) usedLodIds.add(entry.lod.id);
  }

  return result;
}

/**
 * The Facts section as HTML — the shape document generators consume.
 * Each table row becomes one <li>, with its annexure sentences appended
 * inside the paragraph block. The impugned order's sentence is left out
 * (it belongs in Para 1 / Impugned Order section).
 */
export function resolveFactsHtml(project: DraftoProject, prefixOrSeries?: AnnexureSeriesConfig | string): string {
  const stored =
    project?.courtType === "OriginalApplicationCAT"
      ? (project as any).oa?.facts || ""
      : (project as any).wp?.facts || "";

  const rows = factsRowsOf(project);
  if (rows.length === 0) return stored;

  const series: AnnexureSeriesConfig | string = prefixOrSeries ?? annexSeriesForProject(project);
  const numMap = annexureNumbering(annexureRowsOf(project), project.courtType);
  const rowAnnexMap = resolveFactsRowAnnexuresMap(project);

  const factsHeadingStyle = getFactsHeadingStyle(project);
  const blocks: string[] = [];
  const items: string[] = [];
  let currentListStart = 1;
  let runningFactCount = 0;

  const regimeAttr = isScWpFamily(project.courtType) ? ' data-regime="lower-alpha"' : '';

  const flushItems = () => {
    if (items.length === 0) return;
    const startAttr = currentListStart > 1 ? ` start="${currentListStart}"` : '';
    blocks.push(`<ol${regimeAttr}${startAttr}>${items.map((i) => `<li>${i}</li>`).join("")}</ol>`);
    items.length = 0;
  };

  const escapeXml = (str: string) =>
    str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];

    if (row.isHeading) {
      const headingText = (row.heading || "").trim();
      if (!headingText) continue;
      flushItems();
      const label = headingLabelFor(rows as any, rowIndex, factsHeadingStyle);
      blocks.push(`<h2>${label} ${escapeXml(headingText)}</h2>`);
      currentListStart = runningFactCount + 1;
      continue;
    }

    const rowAnnexes = rowAnnexMap.get(rowIndex) || [];

    const annexes = isAppeal(project.courtType)
      ? rowAnnexes
      : rowAnnexes.filter((a: Annexure) => !a.isImpugnedOrder);
    let html = (row.event || "").trim();
    if (!html && annexes.length === 0) continue;

    const plainForDupCheck = html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ");
    const pageRangeText = (isScWpFamily(project.courtType) || isAppeal(project.courtType)) ? "(pp.___ to ___)" : undefined;
    const escRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const annex of annexes) {
      const pNumber = numMap.get(annex.id);
      if (!pNumber) continue;
      // Avoid duplicating if the paragraph already manually states "Annexure A-N ... is a true/typed/translated copy"
      const exactLabel = formatAnnexureLabel(pNumber, series, false);
      const dupRe = new RegExp(`${escRx(exactLabel)}(?!\\d)[^.]*\\b(?:is|are)\\s+(?:a\\s+)?(?:true|typed|translated)`, "i");
      if (dupRe.test(plainForDupCheck)) continue;
      const sentence = factsAnnexureSentenceHtml(pNumber, annex, series, pageRangeText);
      html = appendSentenceToHtml(html, sentence);
    }

    if (html) {
      if (!/^\s*<(?:p|div|h[1-6]|table|blockquote|ol|ul)\b/i.test(html)) {
        html = `<p>${html}</p>`;
      }
      items.push(html);
      runningFactCount++;
    }
  }

  flushItems();

  if (blocks.length === 0) return stored;
  return blocks.join("\n");
}

/**
 * Build Facts rows from the List of Dates — "On <date>, <event>", one row each.
 * If annexureMode is "lod", copies annexures from LoD so sentences preview.
 * If annexureMode is "facts", preserves existing annexures on the Facts rows
 * (matching by row id first, then date mention, then ordinal fallback so live
 * Annexure badges are never orphaned by a repopulate).
 */
export function factsRowsFromLod(project: DraftoProject, existingFactsRows: LodRow[] = []): LodRow[] {
  const mode = annexureModeOf(project);
  const existingMap = new Map(existingFactsRows.map((r) => [r.id, r]));
  const usedExistingIds = new Set<string>();
  const out: LodRow[] = [];

  for (const lod of project.listOfDates || []) {
    const text = (lod.event || "").trim();
    const hasAnnex = (lod.annexures || []).length > 0;
    if (!text && !hasAnnex) continue;

    const existingRow = existingMap.get(lod.id);
    if (existingRow?.id) usedExistingIds.add(existingRow.id);
    const annexures = mode === "lod"
      ? (lod.annexures ? lod.annexures.map((a) => ({ ...a })) : [])
      : (existingRow?.annexures ? existingRow.annexures.map((a) => ({ ...a })) : []);

    out.push({
      id: lod.id || `lod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: "",
      event: transposeToSentence(lod.date || "", text),
      annexures,
    } as LodRow);
  }

  // In "facts" mode, also carry forward any annexures that lived on manually
  // created Facts rows whose id didn't match an LoD row id.
  if (mode === "facts" && out.length > 0) {
    const existingNonHeading = existingFactsRows.filter((r) => !r?.isHeading);
    existingNonHeading.forEach((er, ordIdx) => {
      if (!er || usedExistingIds.has(er.id) || !(er.annexures || []).length) return;
      const targetIdx = Math.min(ordIdx, out.length - 1);
      const cur = out[targetIdx].annexures || [];
      const seen = new Set(cur.map((a) => a.id));
      const extras = (er.annexures || []).filter((a) => !seen.has(a.id)).map((a) => ({ ...a }));
      if (extras.length > 0) {
        out[targetIdx] = { ...out[targetIdx], annexures: [...cur, ...extras] };
      }
    });
  }

  return out;
}

/**
 * Append-only transposition: adds rows for List-of-Dates entries that are not
 * yet present in `existingRows` (by id), without modifying existing rows.
 */
export function appendNewLodRowsToFactsRows(project: DraftoProject, existingRows: LodRow[] = []): LodRow[] {
  const mode = annexureModeOf(project);
  const existingIds = new Set(existingRows.map((r) => r.id));
  const toAppend: LodRow[] = [];

  for (const lod of project.listOfDates || []) {
    const text = (lod.event || "").trim();
    const hasAnnex = (lod.annexures || []).length > 0;
    if ((!text && !hasAnnex) || existingIds.has(lod.id)) continue;

    toAppend.push({
      id: lod.id || `lod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: "",
      event: transposeToSentence(lod.date || "", text),
      annexures: mode === "lod" ? (lod.annexures ? [...lod.annexures] : []) : [],
    } as LodRow);
  }

  return [...existingRows, ...toAppend];
}

/**
 * Converts legacy monolithic facts HTML (from BadhiyaBox <ol><li>...</li></ol>)
 * into row items for backward compatibility when opening older projects.
 */
export function convertFactsHtmlToRows(html: string): LodRow[] {
  if (!html || !html.trim()) return [];

  const liMatches = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)];
  if (liMatches.length > 0) {
    return liMatches.map((m) => {
      let inner = m[1].trim();
      if (!/^\s*<p\b/i.test(inner)) inner = `<p>${inner}</p>`;
      return {
        id: `fact_${Math.random().toString(36).slice(2, 10)}`,
        date: "",
        event: inner,
        annexures: [],
      };
    });
  }

  const pMatches = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
  if (pMatches.length > 0) {
    return pMatches.map((m) => ({
      id: `fact_${Math.random().toString(36).slice(2, 10)}`,
      date: "",
      event: `<p>${m[1].trim()}</p>`,
      annexures: [],
    }));
  }

  return [{
    id: `fact_${Math.random().toString(36).slice(2, 10)}`,
    date: "",
    event: `<p>${html.trim()}</p>`,
    annexures: [],
  }];
}

const PROTECTED_LEGAL_NOUNS = new Set([
  "petitioner",
  "petitioners",
  "respondent",
  "respondents",
  "applicant",
  "applicants",
  "appellant",
  "appellants",
  "plaintiff",
  "plaintiffs",
  "defendant",
  "defendants",
  "court",
  "tribunal",
  "bench",
  "registry",
  "union",
  "state",
  "government",
  "govt",
  "ministry",
  "department",
  "commissioner",
  "collector",
  "magistrate",
  "director",
  "chairman",
  "secretary",
  "president",
  "governor",
  "officer",
  "authority",
  "board",
  "corporation",
]);

/** 
 * Lowercase the first real letter, stepping over any leading tags,
 * UNLESS the first word is a protected legal proper noun (e.g. Petitioner, High Court).
 */
function lowerFirstLetter(html: string): string {
  const match = html.match(/^(\s*(?:<[^>]+>\s*)*)([A-Za-z]+)/);
  if (match) {
    const firstWord = match[2].toLowerCase();
    if (PROTECTED_LEGAL_NOUNS.has(firstWord) || /^hon(?:'|\u2019)?ble/i.test(match[2])) {
      return html; // Preserve uppercase for proper legal nouns
    }
  }
  return html.replace(/^(\s*(?:<[^>]+>\s*)*)([A-Z])/, (_m, tags, ch) => `${tags}${ch.toLowerCase()}`);
}

/** True when the markup holds no actual text. */
function isBlankHtml(html: string): boolean {
  return !(html || "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
}

/**
 * "12.03.2021" + "<p>The order was passed.</p>" → "<p>On 12.03.2021, the order
 * was passed.</p>"
 * Uses context-aware prepositions for years ("In 2020,"), year ranges ("During 2018-2020,"),
 * month-year ("In May 2021,"), and avoids double prepositions when the event already starts with the date.
 */
export function transposeToSentence(date: string, html: string): string {
  const d = (date || "").trim();
  const t = (html || "").trim();
  if (!d || isBlankHtml(t)) return t;

  const plainText = t.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();

  // If the event text already starts with this exact date (with or without a preposition)
  const escapedDate = d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const alreadyStartsWithDate = new RegExp(`^(?:(?:on|in|during|between|around|vide|by|from|since|till|until|after|before)\\s+)?${escapedDate}\\b`, "i").test(plainText);
  if (alreadyStartsWithDate) {
    return t;
  }

  let prefix: string;
  if (/^(?:in|on|during|between|from|around|circa|prior to|after|before|since|till|until|as\s+on|as\s+of|w\.?\s*e\.?\s*f\.?)\b/i.test(d)) {
    prefix = `${d.charAt(0).toUpperCase()}${d.slice(1)}, `;
  } else if (/^\d{4}\s*[-–—/]\s*\d{2,4}$/.test(d)) {
    prefix = `During ${d}, `;
  } else if (/^\d{4}$/.test(d) || /^[A-Za-z]+\.?\s+\d{4}$/.test(d)) {
    prefix = `In ${d}, `;
  } else {
    prefix = `On ${d}, `;
  }

  const open = t.match(/^<p(?:\s[^>]*)?>/i);
  if (open) {
    const rest = t.slice(open[0].length);
    return `${open[0]}${prefix}${lowerFirstLetter(rest)}`;
  }
  return `<p>${prefix}${lowerFirstLetter(t)}</p>`;
}

// ── Bidirectional Annexure Mode Switch (List of Dates <-> Facts) ─────────────

export interface AnnexureModeSwitchResult {
  /** True when the destination table has no non-heading rows to receive source annexures */
  needsPopulateFirst: boolean;
  /** Form path of the destination rows array ("listOfDates" | "wp.factsRows" | "oa.factsRows") */
  targetRowsPath: string;
  /** Destination rows with all source annexures carried/reconciled and IDs preserved */
  updatedTargetRows: LodRow[];
  /** Number of annexures kept in sync */
  syncedCount: number;
  /** True when updatedTargetRows should be written back (synced annexures or pruned stale leftovers) */
  hasChanges: boolean;
  /** Any old target annexure IDs that were unified into canonical source IDs (for HTML badge remap) */
  idRemap: Map<string, string>;
}

const normAnnexMatchKey = (a: any): string => {
  const title = String(a?.title || a?.particulars || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const date = String(a?.date || "").trim().toLowerCase();
  if (!title && !date) return "";
  return `${title}|${date}`;
};

const stripHtmlPlain = (html: unknown): string =>
  String(html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Merges authoritative annexure data from `src` into `tgt`, preserving `src.id`
 * so every live `data-annexure-id` badge across Synopsis/Grounds/Facts/LoD stays
 * linked and blue, while never dropping an attached PDF from either side.
 */
function mergeAuthoritativeAnnexure(src: any, tgt: any): any {
  return {
    ...tgt,
    ...src,
    id: src.id,
    file: src.file instanceof File ? src.file : (tgt.file instanceof File ? tgt.file : undefined),
    filePath: src.filePath || tgt.filePath || undefined,
    typedOrTranslatedFile:
      src.typedOrTranslatedFile instanceof File
        ? src.typedOrTranslatedFile
        : (tgt.typedOrTranslatedFile instanceof File ? tgt.typedOrTranslatedFile : undefined),
    typedOrTranslatedFilePath: src.typedOrTranslatedFilePath || tgt.typedOrTranslatedFilePath || undefined,
  };
}

/**
 * Rewrites `data-annexure-id="oldId"` attributes inside rich-text HTML when
 * reconciling duplicate annexure IDs across List of Dates and Facts.
 */
export function remapAnnexureIdsInHtml(html: string, idRemap: Map<string, string>): string {
  if (!html || idRemap.size === 0 || !html.includes("data-annexure-id")) return html;
  return html.replace(/data-annexure-id="([^"]+)"/g, (full, id: string) => {
    const mapped = idRemap.get(id);
    return mapped ? `data-annexure-id="${mapped}"` : full;
  });
}

/**
 * Reconciles annexures and preserves live badge IDs when switching
 * "Mark Annexures in" between List of Dates ("lod") and Facts ("facts").
 *
 * Works identically in both directions:
 *   1. Exact annexure `id` match -> merges authoritative files/metadata in place.
 *   2. Regenerated-ID match (same title + date, e.g. from AI/MCP/older edits) ->
 *      unifies the destination annexure's `id` to the source's authoritative `id`
 *      and records `oldTargetId -> srcId` in `idRemap` so badges pointing to EITHER
 *      id remain live and never turn red.
 *   3. Uncarried source annexures -> placed onto the best matching destination row
 *      (exact row.id -> date match -> non-heading ordinal -> last row fallback)
 *      with their original `id` and attached PDFs intact.
 */
export function prepareAnnexureModeSwitch(
  project: DraftoProject,
  targetMode: "lod" | "facts"
): AnnexureModeSwitchResult {
  const sourceMode: "lod" | "facts" = targetMode === "facts" ? "lod" : "facts";
  const sourceRows: LodRow[] =
    sourceMode === "lod" ? (project.listOfDates || []) : factsRowsOf(project);
  const targetRows: LodRow[] =
    targetMode === "lod" ? (project.listOfDates || []) : factsRowsOf(project);
  const targetRowsPath =
    targetMode === "lod" ? "listOfDates" : factsRowsPath(project.courtType);

  const sourceAnnexEntries: Array<{ rowIdx: number; rowOrdinal: number; row: LodRow; annex: Annexure }> = [];
  let srcOrd = 0;
  sourceRows.forEach((row, rowIdx) => {
    if (row?.isHeading) return;
    const ord = srcOrd++;
    for (const annex of row?.annexures || []) {
      if (annex?.id) {
        sourceAnnexEntries.push({ rowIdx, rowOrdinal: ord, row, annex });
      }
    }
  });

  const idRemap = new Map<string, string>();
  if (sourceAnnexEntries.length === 0) {
    const hasStaleTargetAnnexes = targetRows.some((r) => (r?.annexures || []).length > 0);
    return {
      needsPopulateFirst: false,
      targetRowsPath,
      updatedTargetRows: hasStaleTargetAnnexes
        ? targetRows.map((r) => ({ ...r, annexures: [] }))
        : targetRows,
      syncedCount: 0,
      hasChanges: hasStaleTargetAnnexes,
      idRemap,
    };
  }

  const nonHeadingTargetIndices: number[] = [];
  targetRows.forEach((r, i) => {
    if (!r?.isHeading) nonHeadingTargetIndices.push(i);
  });

  const hasSubstantiveTargetRow = nonHeadingTargetIndices.some((idx) => {
    const r = targetRows[idx];
    return (
      stripHtmlPlain(r?.event).length > 0 ||
      String(r?.date || "").trim().length > 0 ||
      (r?.annexures || []).length > 0
    );
  });

  if (nonHeadingTargetIndices.length === 0 || !hasSubstantiveTargetRow) {
    return {
      needsPopulateFirst: true,
      targetRowsPath,
      updatedTargetRows: targetRows,
      syncedCount: 0,
      hasChanges: false,
      idRemap,
    };
  }

  // Clone destination rows so we never mutate form values in place
  const updatedTargetRows: LodRow[] = targetRows.map((r) => ({
    ...r,
    annexures: Array.isArray(r?.annexures) ? r.annexures.map((a) => ({ ...a })) : [],
  }));

  // Index existing destination annexures for reconciliation
  interface TargetSlot {
    rowIdx: number;
    rowOrdinal: number;
    annexIdx: number;
    rowId: string;
    key: string;
    claimed: boolean;
  }
  const targetSlots: TargetSlot[] = [];
  const targetRowOrdByIdx = new Map<number, number>();
  nonHeadingTargetIndices.forEach((rowIdx, ord) => targetRowOrdByIdx.set(rowIdx, ord));

  updatedTargetRows.forEach((row, rowIdx) => {
    if (row?.isHeading) return;
    const ord = targetRowOrdByIdx.get(rowIdx) ?? 0;
    (row.annexures || []).forEach((a, annexIdx) => {
      targetSlots.push({
        rowIdx,
        rowOrdinal: ord,
        annexIdx,
        rowId: row.id || "",
        key: normAnnexMatchKey(a),
        claimed: false,
      });
    });
  });

  const handledSourceIds = new Set<string>();
  let syncedCount = 0;

  // Pass 1: Exact annexure `id` match in destination
  for (const entry of sourceAnnexEntries) {
    const slot = targetSlots.find(
      (s) => !s.claimed && updatedTargetRows[s.rowIdx].annexures[s.annexIdx]?.id === entry.annex.id
    );
    if (slot) {
      const existing = updatedTargetRows[slot.rowIdx].annexures[slot.annexIdx];
      updatedTargetRows[slot.rowIdx].annexures[slot.annexIdx] = mergeAuthoritativeAnnexure(
        entry.annex,
        existing
      );
      slot.claimed = true;
      handledSourceIds.add(entry.annex.id);
      syncedCount++;
    }
  }

  // Pass 2: Regenerated-ID match (same normalized title + date) — preserve source ID
  // and record oldTargetId -> sourceId so badges pointing to either ID stay blue!
  for (const entry of sourceAnnexEntries) {
    if (handledSourceIds.has(entry.annex.id)) continue;
    const srcKey = normAnnexMatchKey(entry.annex);
    if (!srcKey) continue;
    const candidates = targetSlots.filter((s) => !s.claimed && s.key === srcKey);
    if (candidates.length === 0) continue;
    candidates.sort((a, b) => {
      const sameRowA = a.rowId && a.rowId === entry.row.id ? 0 : 1;
      const sameRowB = b.rowId && b.rowId === entry.row.id ? 0 : 1;
      if (sameRowA !== sameRowB) return sameRowA - sameRowB;
      return Math.abs(a.rowOrdinal - entry.rowOrdinal) - Math.abs(b.rowOrdinal - entry.rowOrdinal);
    });
    const best = candidates[0];
    const existing = updatedTargetRows[best.rowIdx].annexures[best.annexIdx];
    if (existing?.id && existing.id !== entry.annex.id) {
      idRemap.set(existing.id, entry.annex.id);
    }
    updatedTargetRows[best.rowIdx].annexures[best.annexIdx] = mergeAuthoritativeAnnexure(
      entry.annex,
      existing
    );
    best.claimed = true;
    handledSourceIds.add(entry.annex.id);
    syncedCount++;
  }

  // Pass 2.5: Same row.id fallback (handles slightly edited titles on the same row
  // while rescuing any PDF attached on the target side and remapping its old ID).
  for (const entry of sourceAnnexEntries) {
    if (handledSourceIds.has(entry.annex.id) || !entry.row.id) continue;
    const sameRowSlots = targetSlots.filter((s) => !s.claimed && s.rowId === entry.row.id);
    if (sameRowSlots.length === 0) continue;
    const srcDate = String(entry.annex.date || "").trim().toLowerCase();
    const dateMatched = srcDate
      ? sameRowSlots.find(
          (s) =>
            String(updatedTargetRows[s.rowIdx].annexures[s.annexIdx]?.date || "")
              .trim()
              .toLowerCase() === srcDate
        )
      : undefined;
    const chosen = dateMatched || (sameRowSlots.length === 1 ? sameRowSlots[0] : undefined);
    if (!chosen) continue;
    const existing = updatedTargetRows[chosen.rowIdx].annexures[chosen.annexIdx];
    if (existing?.id && existing.id !== entry.annex.id) {
      idRemap.set(existing.id, entry.annex.id);
    }
    updatedTargetRows[chosen.rowIdx].annexures[chosen.annexIdx] = mergeAuthoritativeAnnexure(
      entry.annex,
      existing
    );
    chosen.claimed = true;
    handledSourceIds.add(entry.annex.id);
    syncedCount++;
  }

  // Prune any unclaimed stale annexures from the non-authoritative destination so
  // switching never resurrects deleted annexures or creates duplicates.
  const claimedByRow = new Map<number, Set<number>>();
  for (const s of targetSlots) {
    if (!s.claimed) continue;
    let set = claimedByRow.get(s.rowIdx);
    if (!set) {
      set = new Set<number>();
      claimedByRow.set(s.rowIdx, set);
    }
    set.add(s.annexIdx);
  }
  updatedTargetRows.forEach((row, rowIdx) => {
    if (row?.isHeading || !(row.annexures || []).length) return;
    const keep = claimedByRow.get(rowIdx);
    row.annexures = keep
      ? row.annexures.filter((_a, idx) => keep.has(idx))
      : [];
  });

  // Pass 3: Place any remaining uncarried source annexures onto their best matching destination row
  const remaining = sourceAnnexEntries.filter((e) => !handledSourceIds.has(e.annex.id));
  if (remaining.length > 0) {
    // When going LoD -> Facts, reuse resolveFactsRowAnnexuresMap's battle-tested row matcher
    const lodToFactRowIdx = new Map<string, number>();
    if (targetMode === "facts") {
      const tempProj: DraftoProject = {
        ...project,
        ...(project.courtType === "OriginalApplicationCAT"
          ? { oa: { ...(project as any).oa, annexureMode: "lod" } }
          : { wp: { ...(project as any).wp, annexureMode: "lod" } }),
      };
      const resolvedMap = resolveFactsRowAnnexuresMap(tempProj);
      resolvedMap.forEach((annList, factIdx) => {
        for (const a of annList) {
          if (a?.id && !lodToFactRowIdx.has(a.id)) lodToFactRowIdx.set(a.id, factIdx);
        }
      });
    }

    const targetIdxByRowId = new Map<string, number>();
    const targetPlainByIdx = new Map<number, string>();
    const targetDateByIdx = new Map<number, string>();
    for (const idx of nonHeadingTargetIndices) {
      const r = updatedTargetRows[idx];
      if (r?.id) targetIdxByRowId.set(r.id, idx);
      targetPlainByIdx.set(idx, stripHtmlPlain(r?.event));
      targetDateByIdx.set(idx, String(r?.date || "").trim());
    }

    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    for (const entry of remaining) {
      let destIdx: number | undefined;

      // 1. Direct mapping from resolveFactsRowAnnexuresMap (LoD -> Facts)
      if (targetMode === "facts" && lodToFactRowIdx.has(entry.annex.id)) {
        destIdx = lodToFactRowIdx.get(entry.annex.id);
      }

      // 2. Exact row.id match
      if (destIdx === undefined && entry.row.id && targetIdxByRowId.has(entry.row.id)) {
        destIdx = targetIdxByRowId.get(entry.row.id);
      }

      // 3. Date match (Facts -> LoD: check whether Facts text mentions an LoD row's date)
      if (destIdx === undefined && targetMode === "lod") {
        const srcPlain = stripHtmlPlain(entry.row.event);
        const annDate = String(entry.annex.date || "").trim();
        let bestDateMatch: { idx: number; dist: number } | null = null;
        for (const idx of nonHeadingTargetIndices) {
          const lodDate = targetDateByIdx.get(idx) || "";
          if (!lodDate || lodDate.length < 4) continue;
          const re = new RegExp(`(?<![\\dA-Za-z])${escapeRegex(lodDate)}(?![\\dA-Za-z])`, "i");
          if (re.test(srcPlain) || (annDate && annDate.toLowerCase() === lodDate.toLowerCase())) {
            const ord = targetRowOrdByIdx.get(idx) ?? 0;
            const dist = Math.abs(ord - entry.rowOrdinal);
            if (!bestDateMatch || dist < bestDateMatch.dist) {
              bestDateMatch = { idx, dist };
            }
          }
        }
        if (bestDateMatch) destIdx = bestDateMatch.idx;
      }

      // 4. Same non-heading ordinal fallback, clamped to the last non-heading row
      if (destIdx === undefined) {
        const clampedOrd = Math.min(entry.rowOrdinal, nonHeadingTargetIndices.length - 1);
        destIdx = nonHeadingTargetIndices[clampedOrd];
      }

      if (destIdx !== undefined) {
        updatedTargetRows[destIdx].annexures.push({ ...entry.annex });
        handledSourceIds.add(entry.annex.id);
        syncedCount++;
      }
    }
  }

  return {
    needsPopulateFirst: false,
    targetRowsPath,
    updatedTargetRows,
    syncedCount,
    hasChanges: true,
    idRemap,
  };
}

/**
 * Builds List-of-Dates rows from existing Facts rows (used only when switching
 * Facts -> List of Dates while List of Dates is completely empty).
 */
export function lodRowsFromFacts(project: DraftoProject): LodRow[] {
  const rows = factsRowsOf(project);
  return rows
    .filter((r) => !r?.isHeading)
    .map((r) => ({
      id: r.id || `lod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: String(r.date || "").trim(),
      event: r.event || "",
      annexures: (r.annexures || []).map((a) => ({ ...a })),
    })) as LodRow[];
}
