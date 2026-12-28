// Quick briefing note: a chronological roadmap table (Date | Particulars | Page Nos.),
// headed by the cause title.
// Supports single or multi-annexure chronological splitting, Impugned Orders,
// date of filing, and true copy vs. typed/translated copy page numbers (e.g. "145 [148]").

import {
  Document,
  Packer,
  Paragraph,
  Table,
  TableRow,
  TableCell,
  WidthType,
  VerticalAlign,
  AlignmentType,
  BorderStyle,
} from "docx";
import { format } from "date-fns";
import { getPartyHeader, smartTextRun, convertToSmartQuotes, isLodRowNonEmpty } from "@/lib/docx-helpers";
import { parseHtml } from "@/lib/html-to-docx";
import type { DraftoProject, Annexure } from "@/lib/schema";
import { parseLegalDate } from "@/lib/annexure-chronology";
import { isSlpFamily } from "@/lib/court-family";
import { annexSeriesForProject, formatAnnexureLabel } from "@/lib/annex-prefix";
import { annexureModeOf, annexureRowsOf, factsRowsOf } from "@/lib/wp/facts-mode";
import { cleanProjectName } from "@/lib/project-name";
import { annexureDetails } from "@/lib/annexure-details";
import { annexureNumbering } from "@/lib/annexure-numbering";
import { getOfficialCourtName } from "@/lib/court-names";
import { getEffectiveParties } from "@/lib/party-grammar";

// Arial 11, single line spacing, 3pt before/after each paragraph.
const BRIEFING_SPACING = { before: 60, after: 60, line: 240 };

function briefingStyles() {
  return {
    paragraphStyles: [
      {
        id: "Normal",
        name: "Normal",
        basedOn: "Normal",
        next: "Normal",
        quickFormat: true,
        run: { font: "Arial", size: 22 }, // 11pt
        paragraph: { spacing: BRIEFING_SPACING, alignment: AlignmentType.LEFT },
      },
    ],
  };
}

// Column widths: Date: 14%, Particulars: 74%, Page Nos.: 12%
// 12% comfortably accommodates "145 [148]" at Arial 11 without line wrapping.
const DATE_PCT = 14;
const PARTICULARS_PCT = 74;
const PAGE_PCT = 12;

const cellMargins = { top: 40, bottom: 40, left: 115, right: 115 };
const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: "000000" };
const allBorders = { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder, insideHorizontal: cellBorder, insideVertical: cellBorder };

const CACHE_KEY_PREFIX = "paperbook_cached_pages_";

/**
 * Caches page numbers from the latest paperbook compilation so the Briefing Note
 * can be exported standalone at any time.
 */
export function cachePaperbookPages(projectId: string | undefined, pages: Record<string, string | number>): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(`${CACHE_KEY_PREFIX}${projectId || "default"}`, JSON.stringify(pages));
    }
  } catch { /* silent */ }
}

/**
 * Retrieves the cached page numbers for a project.
 */
export function getCachedPaperbookPages(projectId: string | undefined): Record<string, string | number> {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(`${CACHE_KEY_PREFIX}${projectId || "default"}`);
      if (raw) return JSON.parse(raw);
    }
  } catch { /* silent */ }
  return {};
}

// Formats the cause title dynamically based on the court type
export function briefingCauseTitle(project: DraftoProject): string {
  const { petitioners: effPet, respondents: effRes } = getEffectiveParties(project);
  const pet = getPartyHeader(effPet as any) || (project.courtType === "OriginalApplicationCAT" ? "[Applicant]" : "[Petitioner]");
  const res = getPartyHeader(effRes as any) || "[Respondent]";
  const year = new Date().getFullYear();
  const isCrl = project.caseType === "Criminal";
  const bracket = isCrl ? "Crl." : "C";

  let caseNumberStr = "";
  if (project.courtType === "Appeal") {
    caseNumberStr = `${isCrl ? "Criminal" : "Civil"} Appeal No. ___/${year}`;
  } else if (project.courtType === "WritPetitionPIL") {
    caseNumberStr = `W.P.(C) [PIL] No. ___/${year}`;
  } else if (project.courtType === "WritPetitionSC" || project.courtType === "WritPetitionDHC") {
    caseNumberStr = `W.P.(${bracket}) No. ___/${year}`;
  } else if (project.courtType === "OriginalApplicationCAT") {
    caseNumberStr = `O.A. No. ___/${year}`;
  } else if (project.courtType === "CustomCourt") {
    const docType = (project as any).customCourt?.documentType?.trim() || "Petition";
    caseNumberStr = `${docType} No. ___/${year}`;
  } else if (project.courtType === "ExistingMatterFiling") {
    const mainNo = (project as any).filing?.mainCaseNumber?.trim();
    caseNumberStr = mainNo || `Filing (${year})`;
  } else {
    // Default SLP
    caseNumberStr = `SLP(${bracket}) No. ___/${year}`;
  }

  return `${pet} v. ${res}, ${caseNumberStr}`;
}

function headerCell(text: string, widthPct: number): TableCell {
  return new TableCell({
    width: { size: widthPct, type: WidthType.PERCENTAGE },
    verticalAlign: VerticalAlign.CENTER,
    margins: cellMargins,
    children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: BRIEFING_SPACING, children: [smartTextRun({ text, bold: true })] })],
  });
}

function formatPageValue(val: string | number | undefined): string {
  if (val === undefined || val === null || val === "") return "";
  return String(val);
}

function toDisplayDate(val: any): string {
  if (!val) return "";
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? "" : format(val, "dd.MM.yyyy");
  }
  const str = String(val).trim();
  if (!str) return "";
  if (str.includes("T") || /^\d{4}-\d{2}-\d{2}/.test(str)) {
    const d = new Date(str);
    if (!isNaN(d.getTime())) {
      return format(d, "dd.MM.yyyy");
    }
  }
  return str;
}

interface TimelineEntry {
  date: string;
  particulars: (Paragraph | Table)[];
  pageText: string;
  sortTimestamp: number;
  originalIndex: number;
}

/**
 * Builds the chronological timeline rows for the Briefing Note.
 * Expands multiple annexures into their own rows, orders them chronologically,
 * incorporates Impugned Orders, and appends the filing entry.
 */
function buildBriefingTimeline(
  project: DraftoProject,
  pageByAnnexId: Record<string, string | number>,
  numberingConfigs: any[]
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  let itemIdx = 0;

  // 1. Build Annexure Numbering Map using the single source of truth
  const activeLodRows = annexureRowsOf(project);
  // SLPs and Existing-Matter Filings never use Facts-mode lookup (guards against
  // stale wp.annexureMode === "facts" carried over from a converted Appeal/WP).
  const mode =
    project.courtType === "SLP" || project.courtType === "ExistingMatterFiling"
      ? "lod"
      : annexureModeOf(project);
  const series = annexSeriesForProject(project);
  const annexureNumberingMap = annexureNumbering(activeLodRows, project.courtType);

  const formatAnnexParagraph = (annex: Annexure): Paragraph => {
    const pNum = annexureNumberingMap.get(annex.id);
    const baseLabel = pNum ? formatAnnexureLabel(pNum, series) : "Annexure";
    const label = `${baseLabel}${annex.isColly ? " (Colly)" : ""}`;
    const details = annexureDetails(annex);
    return new Paragraph({
      spacing: BRIEFING_SPACING,
      children: [
        smartTextRun({ text: `${label}: `, bold: true }),
        smartTextRun(convertToSmartQuotes(details)),
      ],
    });
  };

  // 2. Process List of Dates rows (incorporating Facts-mode annexures if active)
  const validLods = (project.listOfDates || []).filter(isLodRowNonEmpty);
  const factsRows = factsRowsOf(project).filter((r) => !r?.isHeading);
  const factsById = new Map(factsRows.map((r) => [r.id, r]));
  const consumedFactIds = new Set<string>();
  const consumedFactsAnnexIds = new Set<string>();

  // In Facts mode, also build a safe date-based fallback map for Facts rows whose
  // ids do not match listOfDates ids (e.g. authored independently, forked, or AI-edited).
  const dateKeyOf = (rawDate: any): string | null => {
    const disp = toDisplayDate(rawDate).trim();
    if (!disp) return null;
    const ts = parseLegalDate(disp);
    return ts !== null ? `ts:${ts}` : `str:${disp.toLowerCase()}`;
  };

  const lodDateCounts = new Map<string, number>();
  for (const lod of validLods) {
    const dk = dateKeyOf(lod.date);
    if (dk) lodDateCounts.set(dk, (lodDateCounts.get(dk) ?? 0) + 1);
  }

  // First pass: record which Facts rows match directly by lod.id
  if (mode === "facts") {
    for (const lod of validLods) {
      if (factsById.has(lod.id)) consumedFactIds.add(lod.id);
    }
  }

  // Group annexures from unmatched Facts rows by annexure date for unambiguous
  // 1-to-1 date matching against LoD rows that had no exact lod.id match.
  const unmatchedFactsAnnexByDate = new Map<string, Annexure[]>();
  if (mode === "facts") {
    for (const fRow of factsRows) {
      if (consumedFactIds.has(fRow.id)) continue;
      for (const annex of fRow.annexures || []) {
        const dk = dateKeyOf(annex.date);
        if (!dk) continue;
        const list = unmatchedFactsAnnexByDate.get(dk) || [];
        list.push(annex);
        unmatchedFactsAnnexByDate.set(dk, list);
      }
    }
  }

  // Sentinel timestamps for undated rows (MAX_SAFE_INTEGER range so undated
  // entries sort AFTER modern 2020s timestamps ~1.7e12, never back in 2001).
  const UNDATED_EARLY = Number.MIN_SAFE_INTEGER;
  const UNDATED_FACTS_ANNEX = Number.MAX_SAFE_INTEGER - 300;
  const UNDATED_IO = Number.MAX_SAFE_INTEGER - 200;
  const UNDATED_FILING = Number.MAX_SAFE_INTEGER - 100;

  for (const lod of validLods) {
    const rowDate = toDisplayDate(lod.date);
    const rowEvent = (lod.event || "").trim();
    let annexes: Annexure[];
    if (mode === "facts") {
      if (factsById.has(lod.id)) {
        annexes = factsById.get(lod.id)?.annexures || [];
      } else {
        const dk = dateKeyOf(lod.date);
        const byDate = dk && lodDateCounts.get(dk) === 1 ? unmatchedFactsAnnexByDate.get(dk) : undefined;
        if (byDate && byDate.length > 0) {
          annexes = byDate;
          byDate.forEach((a) => consumedFactsAnnexIds.add(a.id));
        } else {
          annexes = [];
        }
      }
    } else {
      annexes = lod.annexures || [];
    }
    const rowTs = parseLegalDate(rowDate) ?? UNDATED_EARLY;

    const parsedEvent = parseHtml(rowEvent, BRIEFING_SPACING);
    if (parsedEvent.numbering.length) numberingConfigs.push(...parsedEvent.numbering);
    const eventParagraphs = parsedEvent.paragraphs.length
      ? parsedEvent.paragraphs
      : [new Paragraph({ spacing: BRIEFING_SPACING, children: [] })];

    if (annexes.length === 0) {
      entries.push({
        date: rowDate,
        particulars: eventParagraphs,
        pageText: "",
        sortTimestamp: rowTs,
        originalIndex: itemIdx++,
      });
    } else if (annexes.length === 1) {
      const annex = annexes[0];
      const annexDate = toDisplayDate(annex.date);
      const annexTs = parseLegalDate(annexDate);
      const pageText = formatPageValue(pageByAnnexId[annex.id]);

      // If annexure has a distinctly different valid date from the row date, split into two chronological rows
      if (annexDate && rowDate && annexDate !== rowDate && annexTs !== null && annexTs !== rowTs) {
        if (rowEvent) {
          entries.push({
            date: rowDate,
            particulars: eventParagraphs,
            pageText: "",
            sortTimestamp: rowTs,
            originalIndex: itemIdx++,
          });
        }
        entries.push({
          date: annexDate,
          particulars: [formatAnnexParagraph(annex)],
          pageText,
          sortTimestamp: annexTs,
          originalIndex: itemIdx++,
        });
      } else {
        // v2.0.20 behaviour: single row with event particulars only (no redundant
        // "Annexure P-X: True copy of ..." repeated underneath) and the page no. in Col. 3.
        entries.push({
          date: rowDate || annexDate,
          particulars: rowEvent ? eventParagraphs : [formatAnnexParagraph(annex)],
          pageText,
          sortTimestamp: rowTs !== UNDATED_EARLY ? rowTs : (annexTs ?? UNDATED_EARLY),
          originalIndex: itemIdx++,
        });
      }
    } else {
      // Multiple annexures on the same row: create distinct chronological rows for each
      if (rowEvent) {
        entries.push({
          date: rowDate,
          particulars: eventParagraphs,
          pageText: "",
          sortTimestamp: rowTs,
          originalIndex: itemIdx++,
        });
      }

      for (const annex of annexes) {
        const annexDate = toDisplayDate(annex.date) || rowDate;
        const annexTs = parseLegalDate(annexDate) ?? rowTs;
        const pageText = formatPageValue(pageByAnnexId[annex.id]);

        entries.push({
          date: annexDate,
          particulars: [formatAnnexParagraph(annex)],
          pageText,
          sortTimestamp: annexTs,
          originalIndex: itemIdx++,
        });
      }
    }
  }

  // Emit any annexures attached solely to Facts-mode rows that were not matched by LoD row id or date
  if (mode === "facts") {
    for (const fRow of factsRows) {
      if (consumedFactIds.has(fRow.id)) continue;
      for (const annex of fRow.annexures || []) {
        if (consumedFactsAnnexIds.has(annex.id)) continue;
        const annexDate = toDisplayDate(annex.date);
        const annexTs = parseLegalDate(annexDate) ?? UNDATED_FACTS_ANNEX;
        const pageText = formatPageValue(pageByAnnexId[annex.id]);
        entries.push({
          date: annexDate,
          particulars: [formatAnnexParagraph(annex)],
          pageText,
          sortTimestamp: annexTs,
          originalIndex: itemIdx++,
        });
      }
    }
  }

  // 3. Process Impugned Orders (SLP and Statutory Appeal only; skip empty/default placeholders)
  if (isSlpFamily(project.courtType) && project.impugnedOrders && project.impugnedOrders.length > 0) {
    for (const order of project.impugnedOrders) {
      const hasOrderContent = Boolean(order.court?.trim() || order.customCourt?.trim() || order.caseNumber?.trim());
      if (!hasOrderContent) continue;
      const rawDate = toDisplayDate(order.date);
      const courtName = getOfficialCourtName(order.court, order.customCourt);
      const orderType = order.type || "Order";
      const desc = `True copy of the Impugned ${orderType}${rawDate ? ` dated ${rawDate}` : ""} passed by the ${courtName || "[Court]"}${order.caseNumber ? ` in ${order.caseNumber}` : ""}.`;

      const orderPage =
        pageByAnnexId[`impugnedOrder_${order.id}`] ??
        pageByAnnexId["impugnedOrder"] ??
        "";

      entries.push({
        date: rawDate,
        particulars: [
          new Paragraph({
            spacing: BRIEFING_SPACING,
            children: [
              smartTextRun({ text: `Impugned ${orderType}: `, bold: true }),
              smartTextRun(convertToSmartQuotes(desc)),
            ],
          }),
        ],
        pageText: formatPageValue(orderPage),
        sortTimestamp: parseLegalDate(rawDate) ?? UNDATED_IO,
        originalIndex: itemIdx++,
      });
    }
  }

  // 4. Append Date of Filing of the present case — ONLY when an explicit
  //    advocate.filingDate is set (never fall back to today's date) AND no
  //    existing timeline entry already carries that calendar date.
  const isCrl = project.caseType === "Criminal";
  let caseDocName = "Special Leave Petition";
  if (project.courtType === "Appeal") caseDocName = isCrl ? "Criminal Appeal" : "Civil Appeal";
  else if (project.courtType === "WritPetitionSC" || project.courtType === "WritPetitionDHC") caseDocName = "Writ Petition";
  else if (project.courtType === "WritPetitionPIL") caseDocName = "Writ Petition (PIL)";
  else if (project.courtType === "OriginalApplicationCAT") caseDocName = "Original Application";
  else if (project.courtType === "CustomCourt") caseDocName = (project as any).customCourt?.documentType?.trim() || "Petition";
  else if (project.courtType === "ExistingMatterFiling") caseDocName = (project as any).filing?.iaTitle?.trim() || "Filing";

  const filingDate = toDisplayDate(project.advocate?.filingDate);
  const petitionPage = formatPageValue(pageByAnnexId["petition"] ?? pageByAnnexId["slp"] ?? pageByAnnexId["oa"] ?? "");

  if (filingDate) {
    const filingKey = dateKeyOf(filingDate);
    const existingFilingEntry = entries.find((e) => {
      const ek = dateKeyOf(e.date);
      return ek !== null && ek === filingKey;
    });

    if (existingFilingEntry) {
      // Do not duplicate the filing date row; attach petition page no. if Col. 3 is blank.
      if (!existingFilingEntry.pageText && petitionPage) {
        existingFilingEntry.pageText = petitionPage;
      }
    } else {
      entries.push({
        date: filingDate,
        particulars: [
          new Paragraph({
            spacing: BRIEFING_SPACING,
            children: [
              smartTextRun({ text: "Filing: ", bold: true }),
              smartTextRun(convertToSmartQuotes(`Filing of the accompanying ${caseDocName}.`)),
            ],
          }),
        ],
        pageText: petitionPage,
        sortTimestamp: parseLegalDate(filingDate) ?? UNDATED_FILING,
        originalIndex: itemIdx++,
      });
    }
  }

  // 5. Strict Chronological Sort with stable index tiebreaker
  entries.sort((a, b) => {
    if (a.sortTimestamp !== b.sortTimestamp) {
      return a.sortTimestamp - b.sortTimestamp;
    }
    return a.originalIndex - b.originalIndex;
  });

  return entries;
}

/**
 * Generates the Briefing Note .docx (base64 string).
 */
export async function generateBriefingNoteDocx(
  project: DraftoProject,
  pageByAnnexId: Record<string, string | number> = {},
): Promise<{ success: boolean; docx?: string; fileName: string }> {
  const numberingConfigs: any[] = [];

  const headerRow = new TableRow({
    tableHeader: true,
    children: [
      headerCell("Date", DATE_PCT),
      headerCell("Particulars", PARTICULARS_PCT),
      headerCell("Page Nos.", PAGE_PCT),
    ],
  });

  const timeline = buildBriefingTimeline(project, pageByAnnexId, numberingConfigs);

  const bodyRows = timeline.map((item) => {
    return new TableRow({
      children: [
        new TableCell({
          width: { size: DATE_PCT, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.TOP,
          margins: cellMargins,
          children: [new Paragraph({ spacing: BRIEFING_SPACING, children: [smartTextRun(convertToSmartQuotes(item.date || ""))] })],
        }),
        new TableCell({
          width: { size: PARTICULARS_PCT, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.TOP,
          margins: cellMargins,
          children: item.particulars.length ? item.particulars : [new Paragraph({ spacing: BRIEFING_SPACING, children: [] })],
        }),
        new TableCell({
          width: { size: PAGE_PCT, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.TOP,
          margins: cellMargins,
          children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: BRIEFING_SPACING, children: [smartTextRun(item.pageText)] })],
        }),
      ],
    });
  });

  const uniqueNumbering = numberingConfigs.filter((v, i, a) => a.findIndex((t) => t.reference === v.reference) === i);

  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: [DATE_PCT * 100, PARTICULARS_PCT * 100, PAGE_PCT * 100],
    borders: allBorders,
    rows: [headerRow, ...bodyRows],
  });

  const doc = new Document({
    styles: briefingStyles(),
    ...(uniqueNumbering.length ? { numbering: { config: uniqueNumbering } } : {}),
    sections: [
      {
        properties: { page: { margin: { top: 1440, right: 1080, bottom: 1440, left: 1080 } } },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 140, line: 240 },
            children: [smartTextRun({ text: briefingCauseTitle(project), bold: true })],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 180, line: 240 },
            children: [smartTextRun({ text: "SKELETAL BRIEFING NOTE", bold: true })],
          }),
          table,
        ],
      },
    ],
  });

  const docx = await Packer.toBase64String(doc);
  const firstWords = (s: string, n: number) => s.trim().split(/\s+/).slice(0, n).join(" ");
  const rawPet = project?.petitioners?.[0]?.name?.trim();
  const rawRes = project?.respondents?.[0]?.name?.trim();
  const pet = rawPet ? cleanProjectName(firstWords(rawPet, 3)) : null;
  const res = rawRes ? cleanProjectName(firstWords(rawRes, 3)) : null;
  const caseName = pet && res ? `${pet} v. ${res}` : pet || res || "";
  const fileName = caseName ? `${caseName} – Skeletal Briefing Note.docx` : "Skeletal Briefing Note.docx";
  return { success: true, docx, fileName };
}
