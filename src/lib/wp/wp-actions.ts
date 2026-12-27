// Delhi High Court writ-petition document generators. Each returns a base64
// .docx (mirroring the SLP generators in actions.ts). PDF assembly, pagination
// and bookmarking are handled separately at PDF-generation time (Phase 7).

import {
  Packer,
  Document,
  Header,
  Footer,
  Paragraph,
  PageBreak,
  AlignmentType,
  Table,
  TableRow,
  TableCell,
  WidthType,
  VerticalAlign,
  TextRun,
} from "docx";
import { format } from "date-fns";
import { getPartyHeader, smartTextRun, convertToSmartQuotes, isLodRowNonEmpty } from "@/lib/docx-helpers";
import { getPartyGrammar, adaptPartyText } from "@/lib/party-grammar";
import { parseHtml, setDocxExportContext, buildDocxExportContext } from "@/lib/html-to-docx";
import { groundsSequence, getGroundsHeadingStyle, groundsHeadingRuns, groundsHeadingHang } from "@/lib/grounds-headings";
import { cleanAnnexureTitle } from "@/lib/annexure-details";
import type { DraftoProject, Annexure } from "@/lib/schema";
import JSZip from "jszip";
import {
  createWpHeader,
  createWpPartiesHeader,
  createWpFiledBy,
  wpAdvocate,
  createSalutation,
  getWpStyles,
  getWpMargins,
  NO_BORDERS,
  partyPosition,
} from "./wp-helpers";
import { cascadeFor, enumLabel, type EnumStyle } from "./wp-numbering";
import { wpAnnexureOrder, annexLabel, cmAnnexureOrder, cmAnnexLabel, cmAnnexBodySentence, cmAnnexIndexText, type CmAnnexEntry } from "./wp-annexures";
import { resolveFactsHtml } from "./facts-mode";
import { factsAnnexureSentenceParts, factsAnnexureSentenceHtml, withAnnexureCustomText, inlineHtml } from "./wp-facts";
import { getWpNumbering, getWpOutputFormatting, getWpVakFormatting, getWpFiledBy, getWpTitleFormatting } from "./wp-settings";
import { vakalatnamaOpening, vakalatnamaAuthorities, vakalatnamaPartyLabel, VAKALATNAMA_FEES_LINE, vakalatnamaIndexTitle } from "@/lib/vakalatnama";
import { resolveCourtFormat } from "@/lib/custom-court/court-format";
import type { AnnexureSeriesConfig } from "@/lib/annex-prefix";

function sanitizeDocxName(raw: string, fallback = "Petition"): string {
  const clean = (raw || "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return clean || fallback;
}

/** Replaces standard Delhi HC nouns inside editable template text when in Custom Court mode. */
function adaptCustomProse(text: string, project: DraftoProject): string {
  if (!text) return text;
  const g = getPartyGrammar(project);
  const adapted = adaptPartyText(text, g);
  if (project.courtType !== "CustomCourt") return adapted;
  const fmt = resolveCourtFormat(project);
  return adapted
    .replace(/\bHon['’]ble\s+Court\b/gi, fmt.courtPhrase)
    .replace(/\bWrit\s+Petition\b/g, fmt.documentType)
    .replace(/\bwrit\s+petition\b/g, fmt.documentType)
    .replace(/\bPetitioners\b/g, fmt.party1Plural)
    .replace(/\bPetitioner\b/g, fmt.party1)
    .replace(/\bRespondents\b/g, fmt.party2Plural)
    .replace(/\bRespondent\b/g, fmt.party2);
}

function partyTerms(project: DraftoProject) {
  const g = getPartyGrammar(project);
  const fmt = resolveCourtFormat(project);
  if (!fmt.isCustom) {
    return { fmt, g, Pet: g.Pet, Res: g.Res, docLabel: "Writ Petition", docLower: "writ petition" };
  }
  const petPlural = (project.petitioners || []).filter((p) => p?.name?.trim()).length > 1;
  const resPlural = (project.respondents || []).filter((r) => r?.name?.trim()).length > 1;
  return {
    fmt,
    g,
    Pet: petPlural ? fmt.party1Plural : fmt.party1,
    Res: resPlural ? fmt.party2Plural : fmt.party2,
    docLabel: fmt.documentType,
    docLower: fmt.documentType,
  };
}

const cellMargins = { top: 0, bottom: 0, left: 115, right: 115 };
const tableSpacing = { before: 120, after: 120 };

// ── Shared utilities ────────────────────────────────────────────────────────

function partyHeaders(project: DraftoProject) {
  const validPets = (project.petitioners || []).filter((p) => p?.name?.trim());
  const validResps = (project.respondents || []).filter((r) => r?.name?.trim());
  return {
    petHeader: getPartyHeader(validPets) || "",
    resHeader: getPartyHeader(validResps) || "",
  };
}

// The vakalatnama carries its own (smaller, single-spaced) formatting so it
// fits on a single page — Settings → Writ Petition → Vakalatnama.
function wpVakStyles() {
  const f = getWpOutputFormatting();
  const v = getWpVakFormatting();
  return {
    paragraphStyles: [{
      id: "Normal", name: "Normal", basedOn: "Normal", next: "Normal", quickFormat: true,
      run: { font: f.font, size: Math.round(v.sizePt * 2) },
      paragraph: {
        spacing: { line: Math.round(v.lineSpacing * 240), after: Math.round(v.afterPt * 20), before: 0 },
        alignment: AlignmentType.JUSTIFIED,
      },
    }],
  };
}

function wpDoc(children: (Paragraph | Table)[], numbering?: any[], opts?: { vak?: boolean }) {
  return new Document({
    styles: opts?.vak ? wpVakStyles() : getWpStyles(),
    ...(numbering && numbering.length ? { numbering: { config: numbering } } : {}),
    sections: [{
      properties: { page: { margin: getWpMargins() } },
      headers: { default: new Header({ children: [] }) },
      footers: { default: new Footer({ children: [] }) },
      children,
    }],
  });
}

async function pack(doc: Document, fileName: string) {
  setDocxExportContext(null);
  const b64 = await Packer.toBase64String(doc);
  let docx = b64;
  try {
    const zip = await JSZip.loadAsync(b64, { base64: true });
    const numFile = zip.file("word/numbering.xml");
    if (numFile) {
      const numXml = await numFile.async("text");
      const cleaned = numXml.replace(/<w:startOverride [^>]*\/>/g, "");
      zip.file("word/numbering.xml", cleaned);
      docx = await zip.generateAsync({ type: "base64" });
    }
  } catch {
    docx = b64;
  }
  return { success: true as const, docx, fileName };
}

// Index-style annexure sentence for DHC WP / Custom Court Index (which already has a dedicated
// Date column, so we omit trailing "dated ..." here to prevent duplicate dates).
function annexIndexRuns(pNumber: number, annex: Annexure, series?: AnnexureSeriesConfig | string): (TextRun | string)[] {
  const copy = annex.copyType || "true copy";
  const prefixPhrase = annex.isColly ? "True copies of " : `A ${copy} of `;
  const titleText = cleanAnnexureTitle(annex.title, annex.date, { stripCopyPrefix: true });
  const runs: (TextRun | string)[] = [
    smartTextRun({ text: `${annexLabel(pNumber, annex, series)}: `, bold: true }),
    convertToSmartQuotes(`${prefixPhrase}${titleText}`),
  ];
  // The user's own words for this annexure close the sentence (and carry the
  // full stop), as they do in the Supreme Court tool.
  const last = runs[runs.length - 1];
  if (typeof last === "string") {
    runs[runs.length - 1] = convertToSmartQuotes(withAnnexureCustomText(last, annex));
  }
  return runs;
}


// True if the rich-text HTML has any visible text.
function htmlHasText(html?: string): boolean {
  return !!(html || "").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim();
}

function htmlToPlainText(html?: string): string {
  return (html || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(?:p|div|li)>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Append plain-text sentences INSIDE the ground's final block element so they
// stay part of the same numbered paragraph (a trailing loose text node would
// become a separate, unnumbered paragraph).
function appendSentencesToHtml(html: string, sentences: string[]): string {
  if (!sentences.length) return html;
  const tail = " " + sentences.map(escapeHtmlText).join(" ");
  const m = (html || "").match(/^([\s\S]*)(<\/(?:p|li)>\s*)$/i);
  if (m) return `${m[1]}${tail}${m[2]}`;
  return ((html || "") + tail).trim();
}

// ── Native Word numbering ────────────────────────────────────────────────────
// Numbering is emitted as real Word auto-lists (not literal text), so numbers
// renumber on manual edits. Trade-off: native lists can't do glyph-doubling
// (aa, bb, cc) — beyond the first cycle they roll over per Word's own scheme.

// Top-level decimal list ("1.", "2.", …).
function decimalDef(reference: string, start = 1) {
  return { reference, levels: [{ level: 0, format: "decimal", text: "%1.", alignment: AlignmentType.START, ...(start !== 1 ? { start } : {}), style: { paragraph: { indent: { left: 480, hanging: 480 } } } }] };
}

// Sub-list whose first level uses the configured section style; deeper levels
// follow the cascade.
function styleDef(reference: string, style: EnumStyle, start = 1) {
  const cascade = cascadeFor(style);
  return { reference, levels: cascade.map((fmt, i) => ({ level: i, format: fmt, text: `%${i + 1})`, alignment: AlignmentType.START, ...(i === 0 ? { start } : {}), style: { paragraph: { indent: { left: 720 + i * 360, hanging: 360 } } } })) };
}

// Allocates fresh numbering references (so each list restarts at 1/a) and
// collects their definitions for the Document.
function numberer() {
  const defs: any[] = [];
  let seq = 0;
  return {
    defs,
    decimal(start = 1) { const r = `wpn-d-${seq++}`; defs.push(decimalDef(r, start)); return r; },
    styled(style: EnumStyle, start = 1) { const r = `wpn-s-${seq++}`; defs.push(styleDef(r, style, start)); return r; },
  };
}

// A plain-text auto-numbered list item.
function listItem(reference: string, text: string, opts?: { bold?: boolean; before?: number }): Paragraph {
  return new Paragraph({
    numbering: { reference, level: 0 },
    spacing: { before: opts?.before ?? 0 },
    children: [smartTextRun(opts?.bold ? { text, bold: true } : text)],
  });
}

// An auto-numbered list item with mixed runs (e.g. a bold "Prayers:" prefix).
function listItemRuns(reference: string, runs: (TextRun | string)[], before = 120): Paragraph {
  return new Paragraph({
    numbering: { reference, level: 0 },
    spacing: { before },
    children: runs.map(r => (typeof r === "string" ? smartTextRun(r) : r)),
  });
}

// Rich-text auto-numbered list items: each HTML item's paragraphs are bound to
// `reference` via parseHtml's defaultNumbering hook (so formatting survives and
// raw tags never leak). Nested numbering defs are collected into `collect`.
function htmlListItems(reference: string, items: string[], collect: any[]): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  for (const html of items) {
    const parsed = parseHtml(html || "", undefined, { reference, level: 0 });
    if (parsed.numbering.length) collect.push(...parsed.numbering);
    out.push(...parsed.paragraphs);
  }
  return out;
}

// Rewrite the level formats of the Facts <ol> numbering (produced by parseHtml)
// so its sub-paragraphs use the configured Facts style and cascade.
function applyFactsCascade(numbering: any[], style: EnumStyle) {
  const cascade = cascadeFor(style);
  for (const cfg of numbering) {
    if (typeof cfg?.reference === "string" && cfg.reference.startsWith("ol-") && Array.isArray(cfg.levels)) {
      cfg.levels.forEach((lvl: any, i: number) => { if (cascade[i]) lvl.format = cascade[i]; });
    }
  }
}

// The Grounds, with any headings the user has placed between them.
//
// A heading is an ordinary paragraph, and Word restarts a numbered list wherever
// a paragraph interrupts it. So after a heading the grounds resume in a FRESH
// list that states the number it must continue from: the count runs on across
// headings whether or not Word would have restarted. The heading itself carries
// its number as literal text (never a Word list), so it cannot collide with any
// other numbering in the document, and sits one notch left of the ground text.
function groundsBlocks(
  project: DraftoProject,
  style: EnumStyle,
  nb: { styled: (style: EnumStyle, start?: number) => string },
  numbering: any[],
): (Paragraph | Table)[] {
  const headingStyle = getGroundsHeadingStyle(project);
  const entries = groundsSequence(project.grounds, headingStyle);
  const hang = groundsHeadingHang(entries);
  const out: (Paragraph | Table)[] = [];
  let reference = nb.styled(style);
  let restartPending = false;

  for (const entry of entries) {
    if (entry.kind === "heading") {
      // "Normal" carries the line and paragraph spacing configured for the
      // output, so the heading keeps the same rhythm as the grounds; only the
      // indent is its own. Hanging, so the title starts at the same place as
      // the ground text (720) on every line of a heading that wraps, with the
      // number sitting out to its left.
      out.push(new Paragraph({
        style: "Normal",
        alignment: AlignmentType.JUSTIFIED,
        indent: { left: hang, hanging: hang },
        children: groundsHeadingRuns(entry.label, entry.text, headingStyle),
      }));
      restartPending = true;
      continue;
    }
    if (restartPending) {
      reference = nb.styled(style, entry.ordinal + 1);
      restartPending = false;
    }
    out.push(...htmlListItems(reference, [entry.row.particulars || ""], numbering));
  }
  return out;
}

function centeredBold(text: string, spacing?: { before?: number; after?: number }): Paragraph {
  return new Paragraph({ alignment: AlignmentType.CENTER, spacing, children: [smartTextRun({ text, bold: true })] });
}

// ── Notice of Motion ────────────────────────────────────────────────────────

export async function generateWpNoticeOfMotion(project: DraftoProject, includeSignature = false) {
  const { Pet, docLabel } = partyTerms(project);
  const { petHeader, resHeader } = partyHeaders(project);
  const listing = project.wp.listingDate ? format(new Date(project.wp.listingDate), "dd.MM.yyyy") : "________";
  const doc = wpDoc([
    ...createWpHeader(project.caseType, { project }),
    ...createWpPartiesHeader(petHeader, resHeader, { project }),
    centeredBold("NOTICE OF MOTION", { before: 360 }),
    new Paragraph({ children: [smartTextRun("Sir/Ma’am")] }),
    new Paragraph({ children: [
      smartTextRun(`The enclosed ${docLabel} is being filed on behalf of the ${Pet} and is likely to be listed on `),
      smartTextRun({ text: listing, bold: true }),
      smartTextRun(" or any date after that. Please take notice accordingly."),
    ]}),
    ...createWpFiledBy(project, { includeSignature }),
  ]);
  return pack(doc, "Notice of Motion.docx");
}

// ── Urgency Application ─────────────────────────────────────────────────────

export async function generateWpUrgencyApplication(project: DraftoProject, includeSignature = false) {
  const { fmt, docLower } = partyTerms(project);
  const { petHeader, resHeader } = partyHeaders(project);
  const registryCourt = fmt.isCustom ? (fmt.courtName || "The Registry") : "Delhi High Court.";
  const doc = wpDoc([
    ...createWpHeader(project.caseType, { project }),
    ...createWpPartiesHeader(petHeader, resHeader, { project }),
    centeredBold("URGENCY APPLICATION", { before: 360 }),
    ...createSalutation(["To", "The Registrar / Deputy Registrar,", registryCourt]),
    new Paragraph({ children: [smartTextRun("Sir,")] }),
    new Paragraph({ children: [smartTextRun(`For the reasons stated in the accompanying ${docLower}, the same may be listed before the ${fmt.courtPhrase} urgently as per the applicable rules.`)] }),
    ...createWpFiledBy(project, { includeSignature }),
  ]);
  return pack(doc, "Urgency Application.docx");
}

// ── Memo of Parties ─────────────────────────────────────────────────────────

export async function generateWpMemoOfParties(project: DraftoProject, includeSignature = false) {
  const { fmt } = partyTerms(project);
  const { petHeader, resHeader } = partyHeaders(project);

  const headerRow = new TableRow({ children: [
    new TableCell({ children: [centeredBoldCell("S. No.")], verticalAlign: VerticalAlign.CENTER, margins: cellMargins, width: { size: 10, type: WidthType.PERCENTAGE } }),
    new TableCell({ children: [centeredBoldCell("Particulars")], verticalAlign: VerticalAlign.CENTER, margins: cellMargins, width: { size: 65, type: WidthType.PERCENTAGE } }),
    new TableCell({ children: [centeredBoldCell("Position")], verticalAlign: VerticalAlign.CENTER, margins: cellMargins, width: { size: 25, type: WidthType.PERCENTAGE } }),
  ]});

  const partyRows = (parties: typeof project.petitioners, role: "Petitioner" | "Respondent") =>
    parties.map((p, i) => new TableRow({ children: [
      new TableCell({ children: [new Paragraph({ text: `${i + 1}.`, spacing: tableSpacing })], verticalAlign: VerticalAlign.TOP, margins: cellMargins }),
      new TableCell({ children: [
        new Paragraph({ children: [smartTextRun({ text: p.name || "", bold: true })], spacing: tableSpacing }),
        // Service designation, e.g. "Through its Standing Counsel".
        ...(p.through?.trim() ? [new Paragraph({ children: [smartTextRun({ text: p.through.trim(), italics: true })], spacing: tableSpacing })] : []),
        ...(p.address ? [new Paragraph({ text: p.address, spacing: tableSpacing })] : []),
      ], verticalAlign: VerticalAlign.TOP, margins: cellMargins }),
      new TableCell({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [smartTextRun(partyPosition(role, i, parties.length, p.isProforma, role === "Petitioner" ? fmt.party1 : fmt.party2))], spacing: tableSpacing })], verticalAlign: VerticalAlign.BOTTOM, margins: cellMargins }),
    ]}));

  const versusRow = new TableRow({ children: [
    new TableCell({ columnSpan: 3, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [smartTextRun("Versus")], spacing: tableSpacing })], margins: cellMargins }),
  ]});

  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: [1000, 6500, 2500],
    borders: NO_BORDERS,
    rows: [headerRow, ...partyRows(project.petitioners, "Petitioner"), versusRow, ...partyRows(project.respondents, "Respondent")],
  });

  const doc = wpDoc([
    ...createWpHeader(project.caseType, { project }),
    ...createWpPartiesHeader(petHeader, resHeader, { project }),
    centeredBold("MEMO OF PARTIES", { before: 240 }),
    table,
    ...createWpFiledBy(project, { includeSignature, showPetitionerBlock: true }),
  ]);
  return pack(doc, "Memo of Parties.docx");
}

function centeredBoldCell(text: string): Paragraph {
  return new Paragraph({ alignment: AlignmentType.CENTER, children: [smartTextRun({ text, bold: true })], spacing: tableSpacing });
}

// ── Synopsis and List of Dates ──────────────────────────────────────────────
// WP places annexure sentences in the Facts section, NOT in the List of Dates,
// so the LoD here is date/event only.

export async function generateWpSynopsisAndLod(project: DraftoProject) {
  setDocxExportContext(buildDocxExportContext(project));
  const numbering: any[] = [];
  const synopsis = parseHtml(project.synopsis || "");
  numbering.push(...synopsis.numbering);

  const validLods = (project.listOfDates || []).filter(isLodRowNonEmpty);
  const effectiveLods = validLods.length > 0 ? validLods : (project.listOfDates?.length ? [project.listOfDates[0]] : []);

  const lodRows = effectiveLods.map(lod => {
    const ev = parseHtml(lod.event || "", tableSpacing);
    numbering.push(...ev.numbering);
    return new TableRow({ children: [
      new TableCell({ children: [new Paragraph({ text: lod.date || "", alignment: AlignmentType.CENTER, spacing: tableSpacing })], width: { size: 20, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.TOP, margins: cellMargins }),
      new TableCell({ children: ev.paragraphs.length ? ev.paragraphs : [new Paragraph("")], width: { size: 80, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.TOP, margins: cellMargins }),
    ]});
  });

  const lodTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: [2000, 8000],
    rows: [
      new TableRow({ children: [
        new TableCell({ children: [centeredBoldCell("Date")], width: { size: 20, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.CENTER, margins: cellMargins }),
        new TableCell({ children: [centeredBoldCell("Particulars")], width: { size: 80, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.CENTER, margins: cellMargins }),
      ]}),
      ...lodRows,
    ],
  });

  const uniqueNumbering = numbering.filter((v, i, a) => a.findIndex(t => t.reference === v.reference) === i);

  const children: (Paragraph | Table)[] = [
    centeredBold("SYNOPSIS"),
    ...synopsis.paragraphs,
  ];
  // Optionally start the List of Dates on a fresh page.
  if (project.wp.splitSynopsisAndLod) {
    children.push(new Paragraph({ children: [new PageBreak()] }));
  }
  children.push(centeredBold("LIST OF DATES"), lodTable);

  const doc = wpDoc(children, uniqueNumbering);
  return pack(doc, "Synopsis and List of Dates.docx");
}

// ── Reliefs ────────────────────────────────────────────────────────────────
// Single source of truth — all reliefs (including any quash relief in an IO
// writ, and the residuary prayer last) are user-authored, and the FULL list
// (residuary included) prints in all three places: the top reliefs block,
// Para 1, and the final Prayers block (para 8).

function reliefItems(project: DraftoProject): string[] {
  const raw = (project.wp.reliefs || []).map(r => r.particulars || "").filter(htmlHasText);
  if (project.courtType !== "CustomCourt") return raw;
  const fmt = resolveCourtFormat(project);
  return raw.map((h) => {
    const plain = htmlToPlainText(h);
    if (/^pass\s+(any\s+)?such\s+other\s+order/i.test(plain)) {
      return h.replace(/Hon['’]ble\s+Court/gi, fmt.courtPhrase);
    }
    return h;
  });
}

// ── Writ Petition (body + affidavit) ────────────────────────────────────────

export async function generateWpPetition(project: DraftoProject, opts?: { includeAffidavit?: boolean; includeSignature?: boolean }) {
  setDocxExportContext(buildDocxExportContext(project));
  const includeAffidavit = opts?.includeAffidavit ?? true;
  const includeSignature = opts?.includeSignature ?? false;
  const { fmt, g, Pet, Res, docLabel, docLower } = partyTerms(project);
  const { petHeader, resHeader } = partyHeaders(project);
  const article = project.wp.articleBasis;
  const reliefs = reliefItems(project);

  const num = getWpNumbering();
  const nb = numberer();
  const numbering = nb.defs;

  const para1Ref = nb.decimal(1);      // 1. Intro
  const factsRef = nb.decimal(2);      // 2. FACTS
  const groundsRef = nb.decimal(3);    // 3. GROUNDS
  const boilerplateRef = nb.decimal(4);// 4-7. Jurisdiction, Alternate Remedy, etc.
  const prayersParaRef = nb.decimal(8);// 8. PRAYERS
  const reliefsTopRef = nb.styled(num.prayers);
  const prayersRef = nb.styled(num.prayers);

  const ioAnnexureHtml = wpAnnexureOrder(project)
    .filter(e => e.annex.isImpugnedOrder)
    .map(e => factsAnnexureSentenceHtml(e.pNumber, e.annex, fmt.annexureSeries))
    .join(" ");

  const leadPhrase = fmt.isCustom
    ? `This ${docLabel} is filed praying that this ${fmt.courtPhrase} may be pleased to pass an appropriate order or direction and: `
    : `This Writ Petition is filed praying that this Hon’ble Court may be pleased to issue an appropriate writ, order or direction and: `;

  const para1Html = `<p>${leadPhrase}${reliefs
    .map((h, i) => `[${enumLabel(i, num.prayers)}] ${inlineHtml(h)}`)
    .join(" ")}${ioAnnexureHtml ? ` ${ioAnnexureHtml}` : ""}</p>`;
  const para1 = parseHtml(para1Html, { before: 120 }, { reference: para1Ref, level: 0 });
  numbering.push(...para1.numbering);

  const facts = parseHtml(resolveFactsHtml(project, fmt.annexureSeries) || "");
  applyFactsCascade(facts.numbering, (project as any).wp?.numbering?.facts || num.facts);
  numbering.push(...facts.numbering);

  const groundsParagraphs = groundsBlocks(project, num.grounds, nb, numbering);

  const headingTitleLine = fmt.isCustom
    ? [fmt.documentType, fmt.provisionSubtitle].filter(Boolean).join(" ")
    : `Writ Petition under Article ${article} of the Constitution of India`;

  const titleFmt = getWpTitleFormatting();
  const titleBlocks: (Paragraph | Table)[] =
    titleFmt.style === "inline"
      ? [
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            spacing: { before: 240 },
            children: [
              smartTextRun({
                text: `${headingTitleLine} praying that this ${fmt.courtPhrase} may be pleased to ${fmt.isCustom ? "pass an appropriate order or direction" : "issue an appropriate writ, order or direction"} and ${reliefs
                  .map((h, i) => `[${enumLabel(i, num.prayers)}] ${htmlToPlainText(h)}`)
                  .join(" ")}`.trim(),
                bold: true,
                ...(titleFmt.caps === "allCaps" ? { allCaps: true } : {}),
                ...(titleFmt.caps === "smallCaps" ? { smallCaps: true } : {}),
              }),
            ],
          }),
        ]
      : [
          centeredBold(headingTitleLine, { before: 240 }),
          new Paragraph({ alignment: AlignmentType.CENTER, children: [smartTextRun("PRAYING FOR THE FOLLOWING RELIEFS:")] }),
          ...htmlListItems(reliefsTopRef, reliefs, numbering),
        ];

  const salutationParagraphs: Paragraph[] = fmt.includeSalutationBlock
    ? createSalutation(fmt.salutationLines)
    : [];

  const altRemedyText = fmt.isCustom
    ? `The ${Pet} ${g.has} no other equally efficacious alternate remedy available to approach this ${fmt.courtPhrase}.`
    : (project.wp?.indexDisclosures?.alternativeRemedyDetails?.trim() || `The ${Pet} ${g.has} no other equally efficacious alternate remedy available to approach this Hon’ble Court.`);

  const children: (Paragraph | Table)[] = [
    ...createWpHeader(project.caseType, { project }),
    ...createWpPartiesHeader(petHeader, resHeader, { project }),
    ...titleBlocks,
    ...salutationParagraphs,
    new Paragraph({ children: [smartTextRun({ text: `The ${Pet} most respectfully ${g.submits} that:`, bold: true })] }),
    // 1. Intro
    ...para1.paragraphs,
    // 2. Facts
    listItemRuns(factsRef, [smartTextRun({ text: "FACTS", bold: true }), `: The facts and circumstances giving rise to this ${docLower} are as under:`]),
    ...facts.paragraphs,
    // 3. Grounds
    listItemRuns(groundsRef, [smartTextRun({ text: "GROUNDS", bold: true }), `: This ${docLower} is filed on the following grounds which are taken in addition and without prejudice to each other:`]),
    ...groundsParagraphs,
    // 4–7 boilerplate
    listItem(boilerplateRef, `This ${fmt.courtPhrase} has the necessary jurisdiction to entertain this ${docLabel} as the ${Res} ${g.resIs} situated within, and the cause of action has arisen within, the territorial jurisdiction of this ${fmt.courtPhrase}.`, { before: 120 }),
    listItem(boilerplateRef, altRemedyText, { before: 120 }),
    listItem(boilerplateRef, `The ${Pet} ${g.has} not filed any other ${docLabel} or proceeding before the Hon’ble Supreme Court or before this ${fmt.courtPhrase} or any other Court or Tribunal seeking the same or similar relief.`, { before: 120 }),
    listItem(boilerplateRef, `The ${Pet} ${g.craves} leave of this ${fmt.courtPhrase} to produce additional documents and/or affidavits and to add, alter or amend this ${docLabel} at a later stage of the proceedings, if required.`, { before: 120 }),
    // 8. Prayers
    listItemRuns(prayersParaRef, [smartTextRun({ text: "PRAYERS:", bold: true }), ` In view of the foregoing submissions, it is respectfully prayed that this ${fmt.courtPhrase} may be pleased to ${fmt.isCustom ? "pass an appropriate order or direction and:" : "issue an appropriate writ, order or direction and:"}`]),
    ...htmlListItems(prayersRef, reliefs, numbering),
    // The petition body's Filed-by block is the ONLY one that shows "Drawn on".
    ...createWpFiledBy(project, { includeSignature, showDrawnOn: true, showPetitionerBlock: true }),
    ...(includeAffidavit ? [
      new Paragraph({ children: [new PageBreak()] }),
      ...buildAffidavitChildren(project, "petition", petHeader, resHeader, numbering),
    ] : []),
  ];

  const uniqueNumbering = numbering.filter((v, i, a) => a.findIndex(t => t.reference === v.reference) === i);
  const outName = fmt.isCustom ? `${sanitizeDocxName(fmt.documentType, "Petition")}.docx` : "Writ Petition.docx";
  return pack(wpDoc(children, uniqueNumbering), outName);
}

// Standalone petition affidavit (used by the PDF path so an uploaded signed
// affidavit can replace it).
export async function generateWpAffidavit(project: DraftoProject) {
  const fmt = resolveCourtFormat(project);
  const { petHeader, resHeader } = partyHeaders(project);
  const nb = numberer();
  const children = buildAffidavitChildren(project, "petition", petHeader, resHeader, nb.defs);
  const outName = fmt.isCustom ? `Affidavit - ${sanitizeDocxName(fmt.documentType, "Petition")}.docx` : "Affidavit - Writ Petition.docx";
  return pack(wpDoc(children, nb.defs), outName);
}

// ── Affidavit (shared by the petition and CMs) ──────────────────────────────

// The deponent defaults to the sole/first petitioner's name when not set.
function deponentName(project: DraftoProject): string {
  return project.deponent?.name?.trim() || project.petitioners?.[0]?.name?.trim() || "";
}

// Opening affidavit paragraph, phrased for the deponent's capacity
function deponentCapacityPara(project: DraftoProject, kind: "petition" | "cm"): string {
  const fmt = resolveCourtFormat(project);
  const multi = (project.petitioners?.length || 0) > 1;
  const role = project.deponent?.role || "Petitioner";
  const applicant = kind === "cm" ? " and the Applicant in the present Application" : "";
  const conversant = "I am fully conversant with the facts of the case and hence competent to swear to this Affidavit.";
  const docLabel = fmt.isCustom ? fmt.documentType : "Writ Petition";
  if (role === "Petitioner" || role === "Petitioner No. 1") {
    const label = multi || role === "Petitioner No. 1" ? `${fmt.party1} No. 1` : fmt.party1;
    const behalf = multi ? ` I am duly authorised to swear to this Affidavit on behalf of all the ${fmt.party1Plural}.` : "";
    return `I am the ${label} in the captioned ${docLabel}${applicant}.${behalf} ${conversant}`;
  }
  return `I am the ${role} in the captioned ${docLabel}${applicant} and am duly authorised to swear to this Affidavit on behalf of the ${multi ? fmt.party1Plural : fmt.party1}. ${conversant}`;
}

function deponentPreamble(project: DraftoProject): string {
  const d = project.deponent;
  const rel = d.relationship || "son of";
  const father = d.fatherName ? ` ${rel} ${d.fatherName},` : "";
  const age = d.age ? ` aged about ${d.age} years,` : "";
  const addr = d.address ? ` R/o ${d.address},` : "";
  const presentlyAt = d.location?.trim() ? ` presently at ${d.location.trim()},` : "";
  return `I, ${deponentName(project)},${father}${age}${addr}${presentlyAt} do hereby solemnly affirm and declare as under:`;
}

// Right-aligned bold "DEPONENT" signature line.
function deponentLine(): Paragraph {
  return new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 360 }, children: [smartTextRun({ text: "DEPONENT", bold: true })] });
}

function buildAffidavitChildren(
  project: DraftoProject,
  kind: "petition" | "cm",
  petHeader: string,
  resHeader: string,
  numbering: any[],
): (Paragraph | Table)[] {
  const fmt = resolveCourtFormat(project);
  const docLabel = fmt.isCustom ? fmt.documentType : "Writ Petition";
  const affRef = `wpn-aff-${Math.random().toString(36).slice(2, 8)}`;
  numbering.push(decimalDef(affRef));
  const paras: string[] = kind === "petition"
    ? [
        deponentCapacityPara(project, "petition"),
        `The accompanying ${docLabel} has been drafted under my instructions and the same has been read over to me and understood by me. I say that the averments made therein are true to the best of my knowledge and belief. Nothing material has been concealed therefrom and no part of it is false.`,
        `The submissions concerning the facts are correct to the best of my knowledge based on records, and the submissions made in the ${fmt.isCustom ? docLabel : "Petition"}, Grounds, Synopsis, List of Dates and other legal submissions are based on legal advice received by me, which I believe to be correct.`,
        "The accompanying annexures are true/typed copies of their respective originals or are downloaded from the internet.",
        `I have not preferred any similar or other ${fmt.isCustom ? docLabel : "petition"} in the aforementioned matter.`,
      ]
    : [
        deponentCapacityPara(project, "cm"),
        "The Application has been drafted under my instructions and the same has been read over to me and understood by me. I say that the averments made therein are true to the best of my knowledge and belief. Nothing material has been concealed therefrom and no part of it is false.",
        "The accompanying annexures, if any, are true copies of their respective originals.",
      ];

  const place = project.deponent?.location?.trim() || "_______";
  return [
    ...createWpHeader(project.caseType, { cm: kind === "cm", project }),
    ...createWpPartiesHeader(petHeader, resHeader, { project }),
    centeredBold("AFFIDAVIT", { before: 240 }),
    new Paragraph({ children: [smartTextRun(deponentPreamble(project))] }),
    ...paras.map(t => listItem(affRef, t, { before: 60 })),
    deponentLine(),
    new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 240 }, children: [smartTextRun({ text: "VERIFICATION", bold: true })] }),
    new Paragraph({ children: [smartTextRun(
      `I, ${deponentName(project)}, the deponent above named, hereby verify at ${place} on this ____ day of __________, ${new Date().getFullYear()}, that the contents of the above ${kind === "petition" ? (fmt.isCustom ? docLabel : "Petition") : "Application"} are true and correct to the best of my knowledge and belief and nothing material has been concealed therefrom.`,
    )]}),
    deponentLine(),
  ];
}

// ── Vakalatnama (Delhi HC / Custom Court) ───────────────────────────────────

export async function generateWpVakalatnama(project: DraftoProject) {
  const fmt = resolveCourtFormat(project);
  const { petHeader, resHeader } = partyHeaders(project);
  const adv = wpAdvocate(project);

  const names = (project.petitioners || []).map(p => p.name?.trim()).filter(Boolean) as string[];
  const multi = names.length > 1;
  const executants = names.join("; ") || petHeader;

  const authority = vakalatnamaAuthorities(fmt.isCustom ? fmt.courtPhrase : "Court");

  const nb = numberer();
  const authRef = nb.styled("lower-alpha");

  const vf = getWpVakFormatting();
  const vSize = Math.round(vf.sizePt * 2);
  const vLine = Math.round(vf.lineSpacing * 240);
  const vAfter = Math.round(vf.afterPt * 20);
  const vSpacing = (before = 0) => ({ line: vLine, after: vAfter, before });
  const vRun = (t: string | { text: string; [k: string]: any }) =>
    smartTextRun(typeof t === "string" ? { text: t, size: vSize } : { ...t, size: vSize });
  const vPara = (opts: { children: any[]; before?: number; alignment?: any }) =>
    new Paragraph({ alignment: opts.alignment, spacing: vSpacing(opts.before ?? 0), children: opts.children });

  const doc = wpDoc([
    ...createWpHeader(project.caseType, { size: vSize, project }),
    ...createWpPartiesHeader(petHeader, resHeader, { size: vSize, project }),
    vPara({ alignment: AlignmentType.CENTER, children: [vRun({ text: "VAKALATNAMA", bold: true })], before: 120 }),
    vPara({ children: [vRun(vakalatnamaOpening({
      executants,
      partyLabel: multi ? fmt.party1Plural : vakalatnamaPartyLabel(fmt.party1),
      advocate: adv,
      multi,
    }))] }),
    ...authority.map(t => new Paragraph({ numbering: { reference: authRef, level: 0 }, spacing: vSpacing(), children: [vRun(t)] })),
    vPara({ children: [vRun(VAKALATNAMA_FEES_LINE)], before: 80 }),
    vPara({ children: [vRun("Dated: ____________")], before: 160 }),
    vPara({ children: [vRun("Signed, Accepted and Identified by:")] }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      columnWidths: [5000, 5000],
      borders: NO_BORDERS,
      rows: [new TableRow({ children: [
        new TableCell({ children: [
          vPara({ alignment: AlignmentType.LEFT, children: [vRun({ text: "ADVOCATE", bold: true })], before: 240 }),
        ], borders: NO_BORDERS, verticalAlign: VerticalAlign.TOP }),
        new TableCell({
          children: multi
            ? names.map((n, i) => vPara({
                alignment: AlignmentType.RIGHT,
                before: i === 0 ? 240 : 400,
                children: [vRun({ text: vakalatnamaPartyLabel(fmt.party1, i, names.length).toUpperCase(), bold: true })],
              }))
            : [vPara({ alignment: AlignmentType.RIGHT, before: 240, children: [vRun({ text: fmt.party1.toUpperCase(), bold: true })] })],
          borders: NO_BORDERS,
          verticalAlign: VerticalAlign.TOP,
        }),
      ]})],
    }),
  ], nb.defs, { vak: true });
  return pack(doc, "Vakalatnama.docx");
}

// ── CM / IA Applications ────────────────────────────────────────────────────

export const WP_CM_PRAYER_LEAD =
  "In view of the foregoing averments, it is most respectfully prayed that this Hon’ble Court may be pleased to:";

export function wpCmPrayerLead(project: DraftoProject): string {
  const fmt = resolveCourtFormat(project);
  if (!fmt.isCustom) return WP_CM_PRAYER_LEAD;
  return `In view of the foregoing averments, it is most respectfully prayed that this ${fmt.courtPhrase} may be pleased to:`;
}

export function wpCmGoodFaithClosing(project: DraftoProject): string {
  const { Res } = partyTerms(project);
  return `This application is filed in good faith and in the interest of justice. No prejudice would be caused to the ${Res} if this application were allowed.`;
}

/** Splices the Petition's reliefs inline into Application Para 1 (HTML for DOCX). */
export function wpCmPara1Html(project: DraftoProject): string {
  const { fmt, docLower } = partyTerms(project);
  const reliefs = reliefItems(project);
  if (reliefs.length === 0) {
    return `<p>The accompanying ${docLower} has been filed praying that this ${fmt.courtPhrase} be pleased to grant the reliefs set out therein. The contents of the ${docLower} are not being repeated here for the sake of brevity and may kindly be treated as part and parcel of this application.</p>`;
  }
  const num = getWpNumbering();
  const joined = reliefs
    .map((h, i) => `[${enumLabel(i, num.prayers)}] ${inlineHtml(h)}`)
    .join(" ")
    .trim();
  const end = /[.!?]$/.test(joined.replace(/<[^>]+>/g, "").trim()) ? joined : `${joined}.`;
  const actionPhrase = fmt.isCustom
    ? "pass an appropriate order or direction"
    : "issue an appropriate writ, order or direction";
  return `<p>The accompanying ${docLower} has been filed praying that this ${fmt.courtPhrase} may be pleased to ${actionPhrase} and: ${end} The contents of the ${docLower} are not being repeated here for the sake of brevity and may kindly be treated as part and parcel of this application.</p>`;
}

/** Plain-text mirror of `wpCmPara1Html` for live preview in the Applications tab. */
export function wpCmPara1Plain(project: DraftoProject): string {
  const { fmt, docLower } = partyTerms(project);
  const reliefs = reliefItems(project);
  if (reliefs.length === 0) {
    return `The accompanying ${docLower} has been filed praying that this ${fmt.courtPhrase} be pleased to grant the reliefs set out therein. The contents of the ${docLower} are not being repeated here for the sake of brevity and may kindly be treated as part and parcel of this application.`;
  }
  const num = getWpNumbering();
  const joined = reliefs
    .map((h, i) => `[${enumLabel(i, num.prayers)}] ${htmlToPlainText(h)}`)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const end = /[.!?]$/.test(joined) ? joined : `${joined}.`;
  const actionPhrase = fmt.isCustom
    ? "pass an appropriate order or direction"
    : "issue an appropriate writ, order or direction";
  return `The accompanying ${docLower} has been filed praying that this ${fmt.courtPhrase} may be pleased to ${actionPhrase} and: ${end} The contents of the ${docLower} are not being repeated here for the sake of brevity and may kindly be treated as part and parcel of this application.`;
}

export function wpStdCmPara2(
  key: "stay" | "lengthySynopsis" | "exemptionCopies",
  project: DraftoProject
): string {
  const { fmt, Pet, docLower } = partyTerms(project);
  if (key === "stay") {
    return `This application is being filed praying that this ${fmt.courtPhrase} be pleased to stay the operation of the Impugned Order during the pendency of the ${docLower}.`;
  }
  if (key === "lengthySynopsis") {
    return `This application is being filed praying that this ${fmt.courtPhrase} be pleased to permit the ${Pet} to file a lengthy Synopsis and List of Dates.`;
  }
  return `This application is being filed praying that this ${fmt.courtPhrase} be pleased to exempt the ${Pet} from filing legible/clear copies, certified copies or true typed copies of the annexures to the ${docLower}.`;
}

// Standard titles for the three built-in CMs/IAs.
export const WP_STD_CM_TITLES = {
  stay: "Application under Section 151 of the Code of Civil Procedure, 1908 seeking stay of the operation of the Impugned Order",
  lengthySynopsis: "Application under Section 151 of the Code of Civil Procedure, 1908 seeking permission to file a lengthy Synopsis and List of Dates",
  exemptionCopies: "Application under Section 151 of the Code of Civil Procedure, 1908 for exemption from filing legible/clear copies, certified copies or true typed copies of the annexures to the writ petition",
} as const;

export function wpStdCmDefaultTitle(
  key: "stay" | "lengthySynopsis" | "exemptionCopies",
  project: DraftoProject
): string {
  const fmt = resolveCourtFormat(project);
  if (!fmt.isCustom) return WP_STD_CM_TITLES[key];
  if (key === "exemptionCopies") {
    return `Application seeking exemption from filing legible/clear copies, certified copies or true typed copies of the annexures to the ${fmt.documentType}`;
  }
  if (key === "lengthySynopsis") {
    return "Application seeking permission to file a lengthy Synopsis and List of Dates";
  }
  return "Application seeking stay of the operation of the Impugned Order";
}

interface CmSpec {
  key: string;
  title: string;
  para2: string;
  middle: string[];
  prayers: string[];
  annexures: CmAnnexEntry[];
}

function activeCms(project: DraftoProject): CmSpec[] {
  const cms: CmSpec[] = [];
  const c = project.wp.cms;
  const mid = (arr: Array<{ particulars?: string }> | undefined) => (arr || []).map(b => adaptCustomProse(b.particulars || "", project)).filter(htmlHasText);

  if (c.stay.active) {
    cms.push({
      key: "stay",
      title: c.stay.title?.trim() || wpStdCmDefaultTitle("stay", project),
      para2: wpStdCmPara2("stay", project),
      middle: mid(c.stay.body),
      prayers: mid(c.stay.prayers),
      annexures: [],
    });
  }
  if (c.lengthySynopsis.active) {
    cms.push({
      key: "lengthySynopsis",
      title: c.lengthySynopsis.title?.trim() || wpStdCmDefaultTitle("lengthySynopsis", project),
      para2: wpStdCmPara2("lengthySynopsis", project),
      middle: mid(c.lengthySynopsis.body),
      prayers: mid(c.lengthySynopsis.prayers),
      annexures: [],
    });
  }
  if (c.exemptionCopies.active) {
    cms.push({
      key: "exemptionCopies",
      title: c.exemptionCopies.title?.trim() || wpStdCmDefaultTitle("exemptionCopies", project),
      para2: wpStdCmPara2("exemptionCopies", project),
      middle: mid(c.exemptionCopies.body),
      prayers: mid(c.exemptionCopies.prayers),
      annexures: [],
    });
  }
  // Custom CMs (SLP custom-IA shape): para2 + grounds (middle) + prayers are all
  // user-editable. Ground annexures become the CM's A-series: a prose sentence
  // is appended to the owning ground para, and the files follow the CM in the
  // Index/PDF.
  (project.wp.customCms || []).forEach(cm => {
    const annexures = cmAnnexureOrder(cm);
    const middle: string[] = [];
    for (const g of cm.grounds || []) {
      const sentences = annexures.filter(e => e.groundId === g.id).map(e => cmAnnexBodySentence(e.aNumber, e.annex));
      if (!htmlHasText(g.particulars) && sentences.length === 0) continue;
      middle.push(appendSentencesToHtml(g.particulars || "", sentences));
    }
    cms.push({
      key: `custom:${cm.id}`,
      title: cm.title || "Application",
      para2: cm.para2 || "",
      middle,
      prayers: (cm.prayers || []).map(p => p.particulars).filter(htmlHasText),
      annexures,
    });
  });
  return cms;
}

// The active CM specifications (standard + custom). Exported so the PDF
// assembler can bookmark each CM separately with its full title and interleave
// its A-series annexure files immediately after it.
export function wpActiveCms(project: DraftoProject): { title: string; annexures: CmAnnexEntry[]; key: string }[] {
  return activeCms(project).map(c => ({ title: c.title, annexures: c.annexures, key: c.key }));
}

// The signed affidavit uploaded for a CM, if any. The three standard ones keep
// it under their own key; a custom one keeps it on its own record.
export function wpCmSignedAffidavit(project: DraftoProject, key: string): { file?: unknown; filePath?: string } | undefined {
  if (!key.startsWith("custom:")) return (project.wp.cms as any)?.[key]?.signedAffidavit;
  const id = key.slice("custom:".length);
  return (project.wp.customCms || []).find((c: any) => c.id === id)?.signedAffidavit;
}

// Bookmark/index title for a CM/IA: "CM Appl. No. ____ of <yr>: <full title>" or "I.A. No. ____ of <yr>: <full title>".
export function wpCmTitle(cm: { title: string }, project?: Partial<DraftoProject>): string {
  const prefix = project?.courtType === "CustomCourt" ? resolveCourtFormat(project).appNoPrefix : "CM Appl.";
  return `${prefix} No. ____ of ${new Date().getFullYear()}: ${cm.title}`;
}

// Render one CM/IA in the SLP-IA pattern.
function renderCmChildren(project: DraftoProject, cm: CmSpec, petHeader: string, resHeader: string, nb: ReturnType<typeof numberer>, numbering: any[], includeSignature = false, omitAffidavit = false): (Paragraph | Table)[] {
  const { Pet, g } = partyTerms(project);
  const num = getWpNumbering();
  const mainRef = nb.decimal();
  return [
    ...createWpHeader(project.caseType, { cm: true, project }),
    ...createWpPartiesHeader(petHeader, resHeader, { project }),
    new Paragraph({ spacing: { before: 240 }, alignment: AlignmentType.JUSTIFIED, indent: { left: 720, right: 720 }, children: [smartTextRun({ text: (cm.title || "").toUpperCase(), bold: true })] }),
    new Paragraph({ children: [smartTextRun(`The ${Pet} most respectfully ${g.submits} that:`)] }),
    // 1. opening (petition reference with spliced reliefs inline)
    ...htmlListItems(mainRef, [wpCmPara1Html(project)], numbering),
    // 2. "This application is being filed praying that…"
    ...htmlListItems(mainRef, [adaptCustomProse(cm.para2, project)].filter(htmlHasText), numbering),
    // 3..n editable middle paras
    ...htmlListItems(mainRef, cm.middle, numbering),
    // frozen good-faith / no-prejudice closing
    listItem(mainRef, wpCmGoodFaithClosing(project), { before: 60 }),
    // PRAYERS lead-in + editable lettered prayers
    listItemRuns(mainRef, [smartTextRun({ text: "PRAYERS:", bold: true }), ` ${wpCmPrayerLead(project)}`]),
    ...htmlListItems(nb.styled(num.prayers), cm.prayers, numbering),
    ...createWpFiledBy(project, { includeSignature }),
    ...(omitAffidavit ? [] : [
      new Paragraph({ children: [new PageBreak()] }),
      ...buildAffidavitChildren(project, "cm", petHeader, resHeader, numbering),
    ]),
  ];
}

export async function generateWpCms(project: DraftoProject) {
  setDocxExportContext(buildDocxExportContext(project));
  const fmt = resolveCourtFormat(project);
  const outName = `Applications (${fmt.appPluralLabel}).docx`;
  const { petHeader, resHeader } = partyHeaders(project);
  const cms = activeCms(project);
  if (cms.length === 0) return pack(wpDoc([new Paragraph("")]), outName);

  const nb = numberer();
  const numbering = nb.defs;
  const children: (Paragraph | Table)[] = [];
  cms.forEach((cm, idx) => {
    if (idx > 0) children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(...renderCmChildren(project, cm, petHeader, resHeader, nb, numbering));
  });
  return pack(wpDoc(children, numbering), outName);
}

// A single CM/IA as its own docx (used by the PDF assembler for per-application bookmarks).
export async function generateWpSingleCm(project: DraftoProject, cmIndex: number, includeSignature = false, omitAffidavit = false) {
  setDocxExportContext(buildDocxExportContext(project));
  const fmt = resolveCourtFormat(project);
  const { petHeader, resHeader } = partyHeaders(project);
  const cm = activeCms(project)[cmIndex];
  const fileTag = fmt.isCustom ? `${sanitizeDocxName(fmt.appShort, "IA")}-${cmIndex + 1}.docx` : `WP-CM-${cmIndex + 1}.docx`;
  if (!cm) return pack(wpDoc([new Paragraph("")]), fileTag);
  const nb = numberer();
  const children = renderCmChildren(project, cm, petHeader, resHeader, nb, nb.defs, includeSignature, omitAffidavit);
  return pack(wpDoc(children, nb.defs), fileTag);
}

// ── Index ───────────────────────────────────────────────────────────────────
export function wpFrontMatterOrder(project: DraftoProject): ("notice" | "urgency" | "memo")[] {
  const fmt = resolveCourtFormat(project);
  const allowed: ("notice" | "urgency" | "memo")[] = [];
  if (fmt.includeNoticeOfMotion) allowed.push("notice");
  if (fmt.includeUrgencyApplication) allowed.push("urgency");
  allowed.push("memo");
  const chosen = (project?.wp?.frontMatterOrder || []).filter((k, i, a) => allowed.includes(k) && a.indexOf(k) === i);
  return [...chosen, ...allowed.filter(k => !chosen.includes(k))];
}

export function wpIndexItems(project: DraftoProject): { key: string; runs: (TextRun | string)[]; date?: string }[] {
  const fmt = resolveCourtFormat(project);
  const year = new Date().getFullYear();
  const frontLabels: Record<"notice" | "urgency" | "memo", string> = {
    notice: "Notice of Motion",
    urgency: "Urgency Application",
    memo: "Memo of Parties",
  };
  const petitionIndexLabel = fmt.isCustom
    ? `${[fmt.documentType, fmt.provisionSubtitle].filter(Boolean).join(" ")}, with affidavit.`
    : `Writ Petition under Article ${project?.wp?.articleBasis || "226"} of the Constitution of India, with affidavit.`;
  const items: { key: string; runs: (TextRun | string)[]; date?: string }[] = [
    ...wpFrontMatterOrder(project).map(k => ({ key: k, runs: [smartTextRun(frontLabels[k])], date: "-" })),
    { key: "slod", runs: [smartTextRun("Synopsis and List of Dates")], date: "-" },
    { key: "petition", runs: [smartTextRun(petitionIndexLabel)], date: "-" },
  ];
  wpAnnexureOrder(project).forEach(({ annex, pNumber }) =>
    items.push({
      key: `annex:${annex.id}`,
      runs: annexIndexRuns(pNumber, annex, fmt.annexureSeries),
      date: (annex.date && String(annex.date).trim()) || "-",
    })
  );
  const appIndexPrefix = fmt.isCustom ? `${fmt.appNoPrefix} No. ____ of ${year}: ` : `C.M. No. ____ of ${year}: `;
  activeCms(project).forEach((cm, i) => {
    items.push({
      key: `cm:${i}`,
      runs: [smartTextRun({ text: appIndexPrefix, bold: true }), convertToSmartQuotes(cm.title + ", with affidavit.")],
      date: "-",
    });
    cm.annexures.forEach(({ annex, aNumber }) => items.push({
      key: `cmannex:${annex.id}`,
      runs: [smartTextRun({ text: `${cmAnnexLabel(aNumber)}: `, bold: true }), convertToSmartQuotes(cmAnnexIndexText(annex, { includeDate: false }))],
      date: (annex.date && String(annex.date).trim()) || "-",
    }));
  });
  items.push({ key: "vakalatnama", runs: [smartTextRun(vakalatnamaIndexTitle("Vakalatnama", project.vakalatnamaWithBoardResolution, project.vakalatnamaWithAuthorityLetter))], date: "-" });
  items.push({ key: "courtfee", runs: [smartTextRun("Court Fee")], date: "-" });
  items.push({ key: "proofofservice", runs: [smartTextRun("Proof of Service")], date: "-" });
  return items;
}

export async function generateWpIndex(project: DraftoProject, pageRanges?: Record<string, string>, includeSignature = false) {
  const fmt = resolveCourtFormat(project);
  const { petHeader, resHeader } = partyHeaders(project);
  const items = wpIndexItems(project);

  const pageCellMargins = { top: 100, bottom: 100, left: 60, right: 60 };
  const headerRow = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: [
      new TableCell({ children: [centeredBoldCell("Serial No.")], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 8, type: WidthType.PERCENTAGE } }),
      new TableCell({ children: [centeredBoldCell("Particulars of document")], verticalAlign: VerticalAlign.CENTER, margins: cellMargins, width: { size: 56, type: WidthType.PERCENTAGE } }),
      new TableCell({ children: [centeredBoldCell("Date")], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 17, type: WidthType.PERCENTAGE } }),
      new TableCell({ children: [centeredBoldCell("Page")], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 19, type: WidthType.PERCENTAGE } }),
    ],
  });

  const rows = items.map((it, i) => new TableRow({
    cantSplit: true,
    children: [
      new TableCell({ children: [new Paragraph({ text: `${i + 1}`, alignment: AlignmentType.CENTER, spacing: tableSpacing })], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 8, type: WidthType.PERCENTAGE } }),
      new TableCell({ children: [new Paragraph({ children: it.runs.map(r => (typeof r === "string" ? smartTextRun(r) : r)), alignment: AlignmentType.LEFT, spacing: tableSpacing })], verticalAlign: VerticalAlign.CENTER, margins: cellMargins, width: { size: 56, type: WidthType.PERCENTAGE } }),
      new TableCell({ children: [new Paragraph({ text: it.date || "-", alignment: AlignmentType.CENTER, spacing: tableSpacing })], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 17, type: WidthType.PERCENTAGE } }),
      new TableCell({ children: [new Paragraph({ text: pageRanges?.[it.key] ?? "", alignment: AlignmentType.CENTER, spacing: tableSpacing })], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 19, type: WidthType.PERCENTAGE } }),
    ],
  }));

  const table = new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: [800, 5600, 1700, 1900], rows: [headerRow, ...rows] });

  const d = project.wp?.indexDisclosures || ({} as any);

  const noteItems = [
    {
      num: "(i)",
      label: "Main law point involved mentioning the page and paragraph of the petition:",
      text: [
        d.mainLawPoint?.trim() || "",
        d.lawPointPageAndPara?.trim() ? `(Page No. / Paragraph: ${d.lawPointPageAndPara.trim()})` : "",
      ].filter(Boolean).join(" "),
    },
    {
      num: "(ii)",
      label: "Relevant Statute and Rules:",
      text: d.relevantStatutes?.trim() || "Constitution of India, Article 226",
    },
    {
      num: "(iii)",
      label: "Any previous case involving the same point/challenging the same order of which the petitioner/appellant is aware, with brief statements showing how the case is similar:",
      text: d.previousCaseDetails?.trim() || "None",
    },
    {
      num: "(iv)",
      label: "That no notice of caveat has been received by the petitioners as required U/S 148-A of CPC:",
      text: d.caveatReceived ? (d.caveatDetails?.trim() || "Notice of Caveat received.") : "No notice of caveat has been received by the Petitioner(s) as required U/S 148-A of CPC.",
    },
    {
      num: "(v)",
      label: "Whether there is any alternative remedy, if yes, whether the petitioner has availed the same:",
      text: d.hasAlternativeRemedy ? (d.alternativeRemedyDetails?.trim() || "Alternative remedy available/availed.") : (d.alternativeRemedyDetails?.trim() || "The Petitioner has no efficacious alternative statutory remedy available under law."),
    },
    {
      num: "(vi)",
      label: "Whether constitution validity of Act/Rule/Notification has been challenged?",
      text: d.constitutionalValidityChallenged ? `Yes. ${d.constitutionalValidityDetails || ""}`.trim() : "No.",
    },
    {
      num: "(vii)",
      label: "A copy has been supplied to the official respondents:",
      text: d.copySuppliedToOfficialRespondents ? (d.copySuppliedDetails?.trim() || "Yes, advance copy served upon the official respondents.") : "No.",
    },
    {
      num: "(viii)",
      label: "Whether any sitting/former MP/MLA is involved in the case or not?",
      text: d.mpMlaInvolved ? `Yes. ${d.mpMlaDetails || ""}`.trim() : "No sitting or former MP / MLA is involved in the present case.",
    },
    {
      num: "(ix)",
      label: "The hard copy and soft copy are the same:",
      text: d.hardAndSoftCopySame ? "Certified that the hard copy and soft copy are the same." : "",
    },
  ];

  // Delhi HC Index Disclosures Notes (i)-(ix) are omitted completely for Custom Court!
  const noteParagraphs: Paragraph[] = fmt.includeIndexDisclosures
    ? [
        new Paragraph({
          spacing: { before: 240, after: 120, line: 240 },
          children: [smartTextRun({ text: "Note-", bold: true })],
        }),
        ...noteItems.map(
          (n) =>
            new Paragraph({
              spacing: { before: 60, after: 60, line: 240 },
              indent: { left: 540, hanging: 540 },
              children: [
                smartTextRun({ text: `${n.num} `, bold: true }),
                smartTextRun({ text: `${n.label} ` }),
                smartTextRun(n.text),
              ],
            })
        ),
        new Paragraph({
          spacing: { before: 120, after: 120, line: 240 },
          children: [
            smartTextRun({ text: "Note: ", bold: true }),
            smartTextRun("The Petition has been duly bookmarked and an OCR version of the same has been served upon all the parties."),
          ],
        }),
      ]
    : [];

  const doc = wpDoc([
    ...createWpHeader(project.caseType, { project }),
    ...createWpPartiesHeader(petHeader, resHeader, { project }),
    centeredBold("INDEX", { before: 240 }),
    table,
    ...noteParagraphs,
    ...createWpFiledBy(project, { includeSignature, showPetitionerBlock: true }),
  ]);
  return pack(doc, "Index.docx");
}
