// Central Administrative Tribunal — Original Application document generators.
// Reuses the exported WP docx helpers (styles, margins, Filed-by, annexure
// sentences, numbering primitives) and adds the OA header, parties table, the
// fixed 12-paragraph body, MAs, Petition for Transfer, affidavits, vakalatnama,
// authority letters, per-applicant last pages, index — and a combined
// "everything" document.

import JSZip from "jszip";
import {
  Packer, Document, Header, Footer, Paragraph, PageBreak, AlignmentType,
  Table, TableRow, TableCell, WidthType, VerticalAlign,
} from "docx";
import { getPartyHeader, smartTextRun, isLodRowNonEmpty } from "@/lib/docx-helpers";
import { parseHtml, setDocxExportContext, buildDocxExportContext } from "@/lib/html-to-docx";
import { groundsSequence, getGroundsHeadingStyle, groundsHeadingRuns, groundsHeadingHang } from "@/lib/grounds-headings";
import type { DraftoProject } from "@/lib/schema";
import { createWpFiledBy, NO_BORDERS } from "@/lib/wp/wp-helpers";
import { cascadeFor, enumLabel, type EnumStyle } from "@/lib/wp/wp-numbering";
import { wpAnnexureOrder } from "@/lib/wp/wp-annexures";
import { resolveFactsHtml } from "@/lib/wp/facts-mode";
import { factsAnnexureSentenceHtml, withAnnexureCustomText, inlineHtml } from "@/lib/wp/wp-facts";
import { cleanAnnexureTitle } from "@/lib/annexure-details";
import { vakalatnamaOpening, vakalatnamaAuthorities, vakalatnamaPartyLabel, VAKALATNAMA_FEES_LINE, vakalatnamaIndexTitle } from "@/lib/vakalatnama";
import { oaBench } from "@/lib/oa/oa-benches";
import { getSettings } from "@/components/dialogs/settings-dialog";
import { getOaFiledBy, getOaFiledByLayout, getOaFiledByLeftPct, getOaSignature, getOaMarginsIn, getOaOutputFormatting, getOaVakFormatting, getOaForceLastPageBreak, getOaShowAdvocateOnLastPage } from "@/lib/oa/oa-settings";

type Child = Paragraph | Table;
type OaMa = DraftoProject["oa"]["mas"][number];

const RESIDUARY = "Pass such other/further orders as this Hon’ble Tribunal may deem fit and proper in the facts and circumstances of the case.";

// ── scaffolding ──────────────────────────────────────────────────────────────
// Page margins from Settings → Original Application (independent of WP).
function oaMargins() {
  const m = getOaMarginsIn();
  return {
    top: Math.round(m.top * 1440),
    right: Math.round(m.right * 1440),
    bottom: Math.round(m.bottom * 1440),
    left: Math.round(m.left * 1440),
  };
}

// Body styles from Settings → Original Application. `vak` switches to the
// vakalatnama's own (smaller, single-spaced) formatting so it fits one page.
function oaStyles(vak = false) {
  const f = getOaOutputFormatting();
  const v = getOaVakFormatting();
  const sizePt = vak ? v.sizePt : f.sizePt;
  const lineSpacing = vak ? v.lineSpacing : f.lineSpacing;
  const afterPt = vak ? v.afterPt : f.afterPt;
  const beforePt = vak ? 0 : f.beforePt;
  return {
    paragraphStyles: [{
      id: "Normal", name: "Normal", basedOn: "Normal", next: "Normal", quickFormat: true,
      run: { font: f.font, size: Math.round(sizePt * 2) },
      paragraph: {
        spacing: { line: Math.round(lineSpacing * 240), after: Math.round(afterPt * 20), before: Math.round(beforePt * 20) },
        alignment: AlignmentType.JUSTIFIED,
      },
    }],
  };
}

function oaDoc(children: Child[], numbering?: any[], opts?: { vak?: boolean }) {
  return new Document({
    styles: oaStyles(opts?.vak),
    ...(numbering && numbering.length ? { numbering: { config: numbering } } : {}),
    sections: [{ properties: { page: { margin: oaMargins() } }, headers: { default: new Header({ children: [] }) }, footers: { default: new Footer({ children: [] }) }, children }],
  });
}
async function pack(doc: Document, fileName: string) {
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
// Split a rich-text ordered list into its top-level <li> items (depth-aware, so
// nested lists inside an item stay with that item). Anything that isn't a list
// comes back as a single item, so hand-written Facts still generate.
function splitListItems(html: string): string[] {
  const src = html || "";
  const items: string[] = [];
  const re = /<\/?li\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  let depth = 0;
  let start = -1;
  while ((m = re.exec(src))) {
    const isOpen = !m[0].startsWith("</");
    if (isOpen) {
      if (depth === 0) start = m.index + m[0].length;
      depth++;
    } else {
      depth--;
      if (depth === 0 && start >= 0) {
        items.push(src.slice(start, m.index));
        start = -1;
      }
    }
  }
  if (!items.length) {
    const plain = src.trim();
    return plain ? [plain] : [];
  }
  return items.filter((i) => htmlHasText(i));
}

function htmlHasText(html?: string): boolean {
  return !!(html || "").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim();
}

// ── numbering ────────────────────────────────────────────────────────────────
type OaStyle = "decimal-sub" | EnumStyle;
let seq = 0;
const newRef = () => `oan-${seq++}`;
// Sub-list indents: the label sits at 600 twips (just past the parent's text at
// 480) and the text starts at 1200, leaving room for wide labels like "4.10".
const SUB_LEFT = 1200;
const SUB_HANG = 600;
// Quote indents inside OA lists follow the same geometry: level L text sits at
// (720 + L*480), i.e. SUB_LEFT at the first level.
// base/step place quotes; itemLeft/itemStep/itemHanging place the list items
// themselves at the same indent as the generator's own sub-paragraphs (5.1,
// 5.2 …), so the Facts and the Grounds line up.
const OA_LIST_GEOM = { base: 720, step: 480, itemLeft: SUB_LEFT, itemStep: 480, itemHanging: SUB_HANG };
function listDef(reference: string, style: OaStyle, parentNum?: number, start = 1) {
  if (style === "decimal-sub") {
    const deeper = cascadeFor("lower-alpha");
    return { reference, levels: [
      { level: 0, format: "decimal", text: `${parentNum ?? 1}.%1`, start, alignment: AlignmentType.START, style: { paragraph: { indent: { left: SUB_LEFT, hanging: SUB_HANG } } } },
      ...deeper.map((fmt, i) => ({ level: i + 1, format: fmt, text: `%${i + 2})`, alignment: AlignmentType.START, style: { paragraph: { indent: { left: SUB_LEFT + (i + 1) * 480, hanging: SUB_HANG } } } })),
    ] };
  }
  const cascade = cascadeFor(style);
  return { reference, levels: cascade.map((fmt, i) => ({ level: i, format: fmt, text: `%${i + 1})`, alignment: AlignmentType.START, ...(i === 0 ? { start } : {}), style: { paragraph: { indent: { left: SUB_LEFT + i * 480, hanging: SUB_HANG } } } })) };
}
// Rewrites the numbering parseHtml creates for an <ol> so it matches what
// listDef would have produced — same glyphs, same indents. Used for the Facts,
// which are authored as a list in the editor and must print as CAT sub-paras.
function applyOaListCascade(numbering: any[], style: OaStyle, parentNum?: number) {
  const model = listDef("model", style, parentNum) as any;
  for (const cfg of numbering) {
    if (typeof cfg?.reference !== "string" || !/^olx?-/.test(cfg.reference) || !Array.isArray(cfg.levels)) continue;
    cfg.levels.forEach((lvl: any, i: number) => {
      const from = model.levels[i] || model.levels[model.levels.length - 1];
      if (!from) return;
      lvl.format = from.format;
      // A list resumed part-way keeps its own start value.
      lvl.text = from.text;
      lvl.alignment = from.alignment;
      lvl.style = from.style;
    });
  }
}

function decimalDef(reference: string, start = 1) {
  return { reference, levels: [{ level: 0, format: "decimal", text: "%1.", start, alignment: AlignmentType.START, style: { paragraph: { indent: { left: 480, hanging: 480 } } } }] };
}

function esc(s: string): string {
  return (s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// One auto-numbered top-level OA paragraph: "N. Heading: <body>". Built as HTML
// and parsed so inline formatting (bold, highlights) in the body survives and
// everything stays inside a SINGLE Word-numbered paragraph.
function oaPara(mainRef: string, heading: string, bodyHtml: string, numbering: any[]): Paragraph[] {
  const html = `<p><b>${esc(heading)}:</b> ${bodyHtml}</p>`;
  const parsed = parseHtml(html, { before: 140 }, { reference: mainRef, level: 0 }, OA_LIST_GEOM);
  if (parsed.numbering.length) numbering.push(...parsed.numbering);
  return parsed.paragraphs;
}
function listItem(reference: string, text: string, before = 60): Paragraph {
  return new Paragraph({ numbering: { reference, level: 0 }, spacing: { before }, children: [smartTextRun(text)] });
}
function htmlListItems(reference: string, items: string[], collect: any[]): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  for (const html of items) {
    const parsed = parseHtml(html || "", undefined, { reference, level: 0 }, OA_LIST_GEOM);
    if (parsed.numbering.length) collect.push(...parsed.numbering);
    out.push(...parsed.paragraphs);
  }
  return out;
}

// The Grounds, with any headings the user has placed between them.
//
// A heading is an ordinary paragraph, and Word restarts a numbered list wherever
// a paragraph interrupts it. So after a heading the grounds resume in a FRESH
// list that states the number it must continue from: the count runs on across
// headings whether or not Word would have restarted. The heading itself carries
// its number as literal text (never a Word list), so it cannot collide with any
// other numbering in the document, and sits one notch left of the ground text.
function groundsBlocks(project: DraftoProject, style: OaStyle, numbering: any[]): (Paragraph | Table)[] {
  const headingStyle = getGroundsHeadingStyle(project);
  const entries = groundsSequence(project.grounds, headingStyle);
  // The number keeps the grounds' label column; the gap after it widens only if
  // a heading number needs the room.
  const anchor = SUB_LEFT - SUB_HANG;
  const hang = groundsHeadingHang(entries);
  const out: (Paragraph | Table)[] = [];
  const newGroundsRef = (start = 1) => {
    const r = newRef();
    numbering.push(listDef(r, style, 5, start));
    return r;
  };
  let reference = newGroundsRef();
  let restartPending = false;

  for (const entry of entries) {
    if (entry.kind === "heading") {
      // "Normal" carries the line and paragraph spacing configured for the
      // output, so the heading keeps the same rhythm as the grounds; only the
      // indent is its own — and it is the grounds' own geometry, so the number
      // sits in their label column and the title lines up with their text on
      // every line of a heading that wraps.
      out.push(new Paragraph({
        style: "Normal",
        alignment: AlignmentType.JUSTIFIED,
        indent: { left: anchor + hang, hanging: hang },
        children: groundsHeadingRuns(entry.label, entry.text, headingStyle),
      }));
      restartPending = true;
      continue;
    }
    if (restartPending) {
      reference = newGroundsRef(entry.ordinal + 1);
      restartPending = false;
    }
    out.push(...htmlListItems(reference, [entry.row.particulars || ""], numbering));
  }
  return out;
}

// ── plurals ──────────────────────────────────────────────────────────────────
function plurals(project: DraftoProject) {
  const names = (project.petitioners || []).map((p) => p.name?.trim()).filter(Boolean) as string[];
  const multi = names.length > 1;
  const resNames = (project.respondents || []).map((r) => r.name?.trim()).filter(Boolean) as string[];
  const multiRes = resNames.length ? resNames.length > 1 : (project.respondents?.length || 0) > 1;
  return { names, count: names.length, multi, multiRes, Appl: multi ? "Applicants" : "Applicant", OtherAppl: names.length > 2 ? "Applicants" : "Applicant", Res: multiRes ? "Respondents" : "Respondent", appl: multi ? "applicants" : "applicant", submits: multi ? "submit" : "submits", declares: multi ? "declare" : "declares", prays: multi ? "pray" : "prays", is: multi ? "are" : "is", have: multi ? "have" : "has", they: multi ? "they" : "he", them: multi ? "them" : "him" };
}

// ── header + parties ─────────────────────────────────────────────────────────
function centered(text: string, o?: { bold?: boolean; italics?: boolean; size?: number }): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { line: 240, after: o?.size ? 120 : 240 },
    children: [smartTextRun({ text, bold: o?.bold, italics: o?.italics, ...(o?.size ? { size: o.size } : {}) })],
  });
}

// Document titles (OA / MA / PT) are centred within a 0.5" left+right indent
// so multi-line headings (such as Petition for Transfer) read cleanly.
function docTitle(text: string): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    indent: { left: 720, right: 720 },
    spacing: { line: 240, before: 120, after: 240 },
    children: [smartTextRun({ text, bold: true })],
  });
}
export function createOaHeader(prefixOrOpts?: Paragraph[] | { size?: number }, maybeOpts?: { size?: number }): Paragraph[] {
  const prefix = Array.isArray(prefixOrOpts) ? prefixOrOpts : undefined;
  const size = (Array.isArray(prefixOrOpts) ? maybeOpts?.size : prefixOrOpts?.size);
  const year = new Date().getFullYear();
  const bench = oaBench(getSettings().oaBench);
  return [
    centered("BEFORE THE CENTRAL ADMINISTRATIVE TRIBUNAL", { bold: true, size }),
    centered(bench.header, { italics: true, size }),
    ...(prefix ?? []),
    centered(`Original Application No. _____ of ${year}`, { bold: true, size }),
  ];
}
function maHeaderPrefix(kind: OaMa["kind"]): Paragraph[] {
  const year = new Date().getFullYear();
  const label = kind === "pt" ? "Petition for Transfer" : "Miscellaneous Application";
  return [centered(`${label} No. _____ of ${year}`, { bold: true }), centered("in", { bold: true })];
}
function createOaPartiesHeader(project: DraftoProject, o?: { size?: number }): Child[] {
  const sz = o?.size ? { size: o.size } : {};
  const petHeader = getPartyHeader(project.petitioners) || "[Applicant]";
  const resHeader = getPartyHeader(project.respondents) || "[Respondents]";
  const applLabel = plurals(project).multi ? "…Applicants" : "…Applicant";
  const out: Child[] = [
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, children: [smartTextRun({ text: "IN THE MATTER OF:", smallCaps: true, ...sz })] }),
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: [6300, 3700], borders: NO_BORDERS, rows: [
      new TableRow({ children: [
        new TableCell({ children: [new Paragraph({ children: [smartTextRun({ text: petHeader, ...sz })] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER }),
        new TableCell({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [smartTextRun({ text: applLabel, ...sz })] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER }),
      ] }),
      new TableRow({ children: [new TableCell({ columnSpan: 2, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [smartTextRun({ text: "Versus", italics: true, ...sz })] })], borders: NO_BORDERS })] }),
      new TableRow({ children: [
        new TableCell({ children: [new Paragraph({ children: [smartTextRun({ text: resHeader, ...sz })] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER }),
        new TableCell({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [smartTextRun({ text: `…${plurals(project).Res}`, ...sz })] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER }),
      ] }),
    ] }),
  ];
  if (project.oa.legalAid) out.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120 }, children: [smartTextRun({ text: "[LEGAL AID CASE BY DELHI STATE LEGAL SERVICES AUTHORITY]", bold: true, allCaps: true })] }));
  return out;
}

// ── reliefs ──────────────────────────────────────────────────────────────────
function reliefStrings(project: DraftoProject): string[] {
  const items = (project.oa.reliefs || []).map((r) => r.particulars).filter(htmlHasText);
  const lastPlain = items.length > 0
    ? items[items.length - 1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    : "";
  const alreadyHasResiduary = /^pass\s+(?:any\s+)?such\s+other/i.test(lastPlain);
  return alreadyHasResiduary ? items : [...items, `<p>${RESIDUARY}</p>`];
}
function lowercaseLeadInHtml(html: string): string {
  // Lowercase the first visible word's initial capital when spliced mid-sentence
  // ("may be pleased to [i] quash..."), preserving acronyms (e.g. "OM", "CAT").
  return html.replace(/^((?:\s|<[^>]+>)*)([A-Z])(?=[a-z])/, (_, prefix, ch) => `${prefix}${ch.toLowerCase()}`);
}

function oaPrayersInline(project: DraftoProject): string {
  const style = (project.oa.numbering?.prayer || "lower-roman") as EnumStyle;
  return reliefStrings(project)
    .map((r, i) => `[${enumLabel(i, style)}] ${lowercaseLeadInHtml(inlineHtml(r))}`)
    .join(" ");
}

/** Plain-text mirror of `oaPrayersInline` for live preview in the CAT Applications tab. */
export function oaPrayersInlinePlain(project: DraftoProject): string {
  const style = (project.oa?.numbering?.prayer || "lower-roman") as EnumStyle;
  const joined = reliefStrings(project)
    .map((r, i) => {
      const plain = inlineHtml(r)
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/\s+/g, " ")
        .trim();
      const lowered = plain.replace(/^([A-Z])(?=[a-z])/, (ch) => ch.toLowerCase());
      return `[${enumLabel(i, style)}] ${lowered}`;
    })
    .join(" ")
    .trim();
  return /[.!?]$/.test(joined) ? joined : `${joined}.`;
}

// ── deponent / verification ──────────────────────────────────────────────────
// Each Applicant signs their own last page / vakalatnama / affidavit, so each
// carries their OWN particulars (from the Parties table), falling back to the
// shared Deponent record when a field hasn't been filled in for them.
function deponentFor(project: DraftoProject, applicantIdx?: number) {
  const d = project.deponent || ({} as any);
  // Single-applicant OAs pass applicantIdx = undefined/null, or primary co-applicant passes 0;
  // fall back to Applicant No. 1 or shared Deponent record.
  // Secondary co-applicants (applicantIdx > 0) MUST only use their own particulars so Applicant No. 1's
  // father's name / age / address never leak onto another applicant's Authority Letter or Last Page.
  const isPrimary = applicantIdx == null || applicantIdx === 0;
  const a: any = project.petitioners?.[applicantIdx ?? 0] || null;
  const pick = (own: string | undefined, shared: string | undefined, blank: string) =>
    own?.trim() || (isPrimary ? shared?.trim() : "") || blank;
  const name = applicantIdx != null
    ? (a?.name?.trim() || `[Applicant No. ${applicantIdx + 1}]`)
    : (d.name?.trim() || a?.name?.trim() || "[Deponent]");
  return {
    name,
    rel: (a?.relationship?.trim() || (isPrimary ? d.relationship : "") || "son of"),
    father: pick(a?.fatherName, d.fatherName, "____"),
    age: pick(a?.age, d.age, "__"),
    address: pick(a?.address, d.address, "____"),
    place: d.location?.trim() || project.advocate?.filingPlace?.trim() || "New Delhi",
  };
}

// Applicants with a name, and the signing flags (only meaningful when several).
export function oaSigning(project: DraftoProject) {
  const applicants = (project.petitioners || []).filter((p) => p.name?.trim());
  const multi = applicants.length > 1;
  return {
    applicants,
    count: applicants.length,
    multi,
    authorityLetters: multi && project.oa.authorityLetters !== false,
    separateLastPages: !multi || project.oa.separateLastPages !== false,
    separateVakalatnamas: multi && project.oa.separateVakalatnamas !== false,
  };
}
// The shared deponent dropdown is worded for the Supreme Court ("Petitioner…").
// Before a tribunal the same person is the Applicant.
function oaDeponentRole(project: DraftoProject): string {
  const role = project.deponent?.role?.trim() || "Applicant";
  return role.replace(/Petitioners/g, "Applicants").replace(/Petitioner/g, "Applicant");
}

function deponentLine(applicantIdx?: number): Paragraph {
  return new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 360 }, children: [smartTextRun({ text: `DEPONENT${applicantIdx != null ? ` (Applicant No. ${applicantIdx + 1})` : ""}`, bold: true })] });
}

// ── the OA body ──────────────────────────────────────────────────────────────
// Advocate details for the Filed-by block: the per-case values, falling back to
// the CAT defaults in Settings when the case hasn't overridden them.
// The OA "Filed by" block — same renderer as the WP one, but driven by the CAT
// layout / column split / signature settings.
function oaFiledBy(project: DraftoProject, opts?: { includeSignature?: boolean }): Child[] {
  return createWpFiledBy(project, {
    advocate: oaAdvocate(project),
    layout: getOaFiledByLayout(),
    leftPct: getOaFiledByLeftPct(),
    signature: getOaSignature(),
    includeSignature: opts?.includeSignature,
  });
}

function oaAdvocate(project: DraftoProject) {
  const a = project.oa.advocate;
  if (a?.name?.trim() || a?.firm?.trim() || a?.address?.trim()) return a;
  return { ...a, ...getOaFiledBy() };
}

// Paras 1–9 (no last page). `mainRef` carries the automatic 1…12 numbering.
function buildOaBody(project: DraftoProject, numbering: any[], mainRef: string): Child[] {
  const p = plurals(project);
  const num = project.oa.numbering;
  const reliefs = reliefStrings(project);

  // Impugned-order annexure sentences, appended INSIDE Para 1.
  const ioHtml = wpAnnexureOrder(project)
    .filter((e) => e.annex.isImpugnedOrder)
    .map((e) => factsAnnexureSentenceHtml(e.pNumber, e.annex, "A"))
    .join(" ");

  // Facts use the SAME mechanism as Grounds — each item parsed on its own and
  // bound to one numbering reference — so both lists indent identically.
  // Facts are parsed whole (not split into items) so that a List-of-Dates entry
  // carrying more than one paragraph, a nested list, a quote or a table arrives
  // intact — splitting them apart renumbered every block as a fact of its own,
  // which is why they used to be flattened to a single line. The <ol> numbering
  // parseHtml invents is then rewritten to the CAT Facts style and indents.
  const factsParsed = parseHtml(resolveFactsHtml(project, "A") || "", { before: 60 }, undefined, OA_LIST_GEOM);
  applyOaListCascade(factsParsed.numbering, (num?.facts || "decimal-sub") as OaStyle, 4);
  numbering.push(...factsParsed.numbering);

  const groundsParagraphs = groundsBlocks(project, (num?.grounds || "decimal-sub") as OaStyle, numbering);
  const prayerRef = newRef(); numbering.push(listDef(prayerRef, (num?.prayer || "lower-roman") as OaStyle));
  const interimRef = newRef(); numbering.push(listDef(interimRef, (num?.interim || "lower-roman") as OaStyle));
  const interimStrings = [...(project.oa.interimReliefs || []).map((r) => r.particulars).filter(htmlHasText), `<p>${RESIDUARY}</p>`];

  // Para 2 — one flowing paragraph (each ticked declaration is a sentence).
  const note = (n: string) => (n?.trim() ? " " + esc(n.trim()) : "");
  const jurSentences: string[] = [];
  if (project.oa.jurisdictionPosted) jurSentences.push(`The ${p.Appl} ${p.declares} that the ${p.Appl} ${p.is} posted for the time being within the jurisdiction of this Hon’ble Tribunal.${note(project.oa.jurisdictionPostedNote)}`);
  if (project.oa.jurisdictionCause) jurSentences.push(`The ${p.Appl} ${p.declares} that the cause of action of the present OA arose within the jurisdiction of this Hon’ble Tribunal.${note(project.oa.jurisdictionCauseNote)}`);
  if (!jurSentences.length) jurSentences.push(`This OA is accompanied by an application under Section 25 of the Administrative Tribunals Act, 1985 read with Rule 6 of the CAT (Procedure) Rules, 1987 seeking leave of the Hon’ble Chairman to file this OA before the Registrar, ${esc(oaBench(getSettings().oaBench).name)}.`);
  const jurHtml = jurSentences.join(" ");

  const NO_DELAY = `The ${p.Appl} ${p.declares} that there is no delay in filing of the present OA and the same is within limitation.`;
  let limitation: string;
  if (project.oa.limitation === "delay") {
    const d = project.oa.delayDays?.trim() || "__";
    limitation = `The ${p.Appl} ${p.declares} that there is a delay of ${d} days in filing of this OA and an application for condonation of delay of the said period is being filed along with this OA.`;
  } else if (project.oa.limitation === "abundantCaution") {
    limitation = `${NO_DELAY} However, by way of abundant caution and without prejudice to the ${p.Appl}${p.multi ? "’" : "’s"} aforesaid stance, an application for condonation of delay is being filed along with this OA.`;
  } else if (project.oa.limitation === "custom") {
    limitation = project.oa.limitationCustom?.trim() || "[Limitation]";
  } else {
    limitation = NO_DELAY;
  }
  if (project.oa.limitationNote?.trim()) limitation += " " + project.oa.limitationNote.trim();

  return [
    ...createOaHeader(),
    ...createOaPartiesHeader(project),
    docTitle("ORIGINAL APPLICATION UNDER SECTION 19 OF THE ADMINISTRATIVE TRIBUNALS ACT, 1985"),
    new Paragraph({ spacing: { before: 120 }, children: [smartTextRun({ text: `The ${p.Appl} most respectfully ${p.submits} that:`, bold: true })] }),
    // 1 — prayers inline, then the impugned-order annexure sentences, all in one para.
    ...oaPara(mainRef, "Particulars of the Order(s) against which this OA has been filed",
      `By this Original Application, the ${p.Appl} ${p.prays} that this Hon’ble Tribunal may be pleased to ${oaPrayersInline(project)}${ioHtml ? " " + ioHtml : ""}`, numbering),
    ...oaPara(mainRef, "Jurisdiction", jurHtml, numbering),
    ...oaPara(mainRef, "Limitation", esc(limitation), numbering),
    ...oaPara(mainRef, "Facts", "The facts of the case which are necessary for the adjudication of the present Original Application are as under:", numbering),
    ...(factsParsed.paragraphs.length ? factsParsed.paragraphs : [new Paragraph({ children: [smartTextRun("[Facts — generate from the List of Dates.]")] })]),
    ...oaPara(mainRef, "Grounds", "This Original Application is being filed on the following grounds which are taken without prejudice to each other:", numbering),
    ...groundsParagraphs,
    ...oaPara(mainRef, "Details of remedies exhausted", esc(`The ${p.Appl} ${p.declares} that ${p.they} ${p.have} availed of all the remedies available to ${p.them} under the relevant provisions before approaching this Tribunal, and that no remedies are available to ${p.them} now other than filing this Original Application before this Hon’ble Tribunal.`), numbering),
    ...oaPara(mainRef, "Matters not previously filed / pending with any other court", esc(`The ${p.Appl} ${p.declares} that ${p.they} ${p.have} not previously filed any Application, Petition, or Suit, regarding the matter in respect of which the present OA has been filed, before any Court or other authority or any other Bench of the Tribunal, nor any such Application, Writ Petition or Suit is pending before any court or tribunal, except those, if any, stated in Para 4 above.`), numbering),
    ...oaPara(mainRef, "Prayers", "In view of the foregoing submissions, it is most respectfully prayed that this Hon’ble Tribunal may be pleased to:", numbering),
    ...htmlListItems(prayerRef, reliefs, numbering),
    ...oaPara(mainRef, "Interim Relief", project.oa.interimNil ? "NIL" : "In view of the foregoing submissions, it is most respectfully prayed that, pending final adjudication of this Original Application, this Hon’ble Tribunal may be pleased to:", numbering),
    ...(project.oa.interimNil ? [] : htmlListItems(interimRef, interimStrings, numbering)),
  ];
}

// Last page (Para 10 → Verification). `applicantIdx` marks it for a specific
// applicant (multi-applicant signing); null = the sole/default deponent.
// `pageBreak` defaults to the Settings choice; standalone components pass false
// because they already begin their own document.
function buildLastPage(project: DraftoProject, applicantIdx: number | null, numbering: any[], opts?: { pageBreak?: boolean; includeSignature?: boolean }): Child[] {
  const wantBreak = opts?.pageBreak ?? getOaForceLastPageBreak();
  const year = new Date().getFullYear();
  // Its own numbering reference starting at 10, so every applicant's last page
  // restarts the count at 10 rather than continuing past 12.
  const lastRef = newRef();
  numbering.push(decimalDef(lastRef, 10));
  return [
    ...(wantBreak ? [new Paragraph({ children: [new PageBreak()] })] : []),
    ...oaPara(lastRef, "Application through Registered Post", "N.A.", numbering),
    ...oaPara(lastRef, "Particulars of postal orders in respect of the Application Fee", esc(project.oa.postalOrders?.trim() || ""), numbering),
    ...oaPara(lastRef, "List of Enclosures", "As mentioned in the Index.", numbering),
    ...(getOaShowAdvocateOnLastPage() ? oaFiledBy(project, { includeSignature: opts?.includeSignature }) : []),
    // The DEPONENT / VERIFICATION / DEPONENT block. On a SHARED last page it
    // repeats once per Applicant (the Filed-by block above it does not).
    ...verificationBlocks(project, applicantIdx, year),
  ];
}

// One signing block per Applicant on a shared last page; a single block when the
// page belongs to one Applicant (or there is only one).
function verificationBlocks(project: DraftoProject, applicantIdx: number | null, year: number): Child[] {
  const sg = oaSigning(project);
  const idxs: (number | null)[] = (applicantIdx == null && sg.multi && !sg.separateLastPages)
    ? sg.applicants.map((_, i) => i)
    : [applicantIdx];
  return idxs.flatMap((idx) => {
    const d = deponentFor(project, idx ?? undefined);
    return [
      deponentLine(idx ?? undefined),
      new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 240 }, children: [smartTextRun({ text: "VERIFICATION", bold: true })] }),
      new Paragraph({ alignment: AlignmentType.JUSTIFIED, children: [smartTextRun(`I, ${d.name}, ${d.rel} ${d.father}, aged ${d.age} years, resident of ${d.address}, hereby verify at ${d.place} on this ____ day of ________, ${year} that the contents of the above OA are true and correct to the best of my knowledge and belief and nothing material has been concealed therefrom.`)] }),
      deponentLine(idx ?? undefined),
    ];
  });
}

// ── MA / PT ──────────────────────────────────────────────────────────────────
function delayText(project: DraftoProject): string { return project.oa.delayDays?.trim() || "__"; }

export function maProvision(project: DraftoProject, ma: OaMa): string {
  // A user-typed provision always wins, whatever the kind.
  if (ma.provision?.trim()) return ma.provision.trim();
  switch (ma.kind) {
    case "delay": return "Section 21(3) of the Administrative Tribunals Act, 1985 read with Rule 8(4) of the CAT (Procedure) Rules, 1987";
    case "joinder": return "Rule 4(5)(a) of the CAT (Procedure) Rules, 1987";
    case "exemptCopies": return "Rule 24 of the CAT (Procedure) Rules, 1987";
    case "exemptTranslation": return "Rule 3(1) proviso read with Rule 24 of the CAT (Procedure) Rules, 1987";
    case "pt": return "Section 25 of the Administrative Tribunals Act, 1985 read with Rule 6 of the CAT (Procedure) Rules, 1987";
    default: return "[provision]";
  }
}
export function maFirstPrayer(project: DraftoProject, ma: OaMa): string {
  // A user-typed first prayer always wins, whatever the kind.
  if (ma.firstPrayer?.trim()) return ma.firstPrayer.trim();
  const p = plurals(project);
  const bench = oaBench(getSettings().oaBench).name;
  switch (ma.kind) {
    case "delay": return ma.delayWithoutPrejudice ? "Condone the delay, if any, in filing the accompanying OA; and" : `Condone the delay of ${delayText(project)} days in filing the accompanying OA; and`;
    case "joinder": return "Allow the Applicants to join together and file a single Original Application; and";
    case "exemptCopies": return `Exempt the ${p.Appl} from filing certified/clear/legible copies of Annexures ${ma.annexureList?.trim() || "[list]"}; and`;
    case "exemptTranslation": return `Exempt the ${p.Appl} from filing English translations of Annexures ${ma.annexureList?.trim() || "[list]"}; and`;
    case "pt": return `Grant leave to the ${p.Appl} to file the accompanying Original Application before the Registrar, ${bench}; and`;
    default: return "[first prayer]";
  }
}
// The MA prayer substance for the heading and Para 2 ("may be pleased to …").
function maPraySubstance(project: DraftoProject, ma: OaMa): string {
  const fp = maFirstPrayer(project, ma).replace(/;\s*and\s*$/i, "").trim();
  return fp.charAt(0).toLowerCase() + fp.slice(1);
}

export function oaMaAnnexLetter(ordinal: number): string {
  let n = Math.max(1, ordinal);
  let out = "";
  while (n > 0) {
    n--;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}

export function oaMaAnnexLabel(ordinal: number): string {
  return `Annexure-${oaMaAnnexLetter(ordinal)}`;
}

export interface OaMaAnnexureEntry {
  annex: { id: string; title: string; date?: string; file?: any; filePath?: string };
  ordinal: number;
  letter: string;
  label: string;
  rowIdx: number;
  annexIdx: number;
}

/** All annexures attached to a single CAT OA application (PT or MA), numbered
 *  freshly as Annexure-A, Annexure-B, … for each application. */
export function oaMaAnnexureOrder(ma: OaMa | any): OaMaAnnexureEntry[] {
  const out: OaMaAnnexureEntry[] = [];
  let ordinal = 1;
  (ma?.body || []).forEach((row: any, rowIdx: number) => {
    (row?.annexures || []).forEach((annex: any, annexIdx: number) => {
      if (!annex) return;
      const letter = oaMaAnnexLetter(ordinal);
      out.push({
        annex,
        ordinal,
        letter,
        label: `Annexure-${letter}`,
        rowIdx,
        annexIdx,
      });
      ordinal++;
    });
  });
  return out;
}

function buildMaChildren(project: DraftoProject, ma: OaMa, numbering: any[], opts?: { includeAffidavit?: boolean; annexPageRanges?: Record<string, string>; includeSignature?: boolean }): Child[] {
  const p = plurals(project);
  const isPt = ma.kind === "pt";
  const shortLabel = isPt ? "Petition for Transfer" : "MA";
  const provision = maProvision(project, ma);
  const prayerRef = newRef(); numbering.push(listDef(prayerRef, (ma.numbering || "lower-roman") as OaStyle));

  const prayers = [maFirstPrayer(project, ma), RESIDUARY];

  // Every MA paragraph is one item of a single auto-numbered decimal list, built
  // as HTML so inline formatting (bold / italics / highlight) survives.
  const bodyRef = newRef(); numbering.push(decimalDef(bodyRef));
  const maPara = (innerHtml: string): (Paragraph | Table)[] => {
    const parsed = parseHtml(`<p>${innerHtml}</p>`, { before: 120 }, { reference: bodyRef, level: 0 }, OA_LIST_GEOM);
    if (parsed.numbering.length) numbering.push(...parsed.numbering);
    return parsed.paragraphs;
  };

  // Number annexures freshly (Annexure-A, Annexure-B, …) for this application.
  const annexLabelById = new Map<string, string>();
  oaMaAnnexureOrder(ma).forEach((e) => annexLabelById.set(e.annex.id, e.label));

  const customBodyChildren: Child[] = [];
  for (const row of (ma.body || []) as any[]) {
    const hasText = htmlHasText(row?.particulars);
    const rowAnnexes: any[] = row?.annexures || [];
    if (!hasText && rowAnnexes.length === 0) continue;

    const annexSentences = rowAnnexes.map((annex: any) => {
      const label = annexLabelById.get(annex.id) || "Annexure-A";
      const desc = esc(cleanAnnexureTitle(annex.title, annex.date, { stripCopyPrefix: true }) || "[description]");
      const dated = annex.date?.trim() ? ` dated ${esc(annex.date.trim())}` : "";
      const pgRange = opts?.annexPageRanges?.[annex.id];
      const pgPart = pgRange ? (pgRange.includes("-") ? ` (pp.${esc(pgRange)})` : ` (p.${esc(pgRange)})`) : "";
      return `A true copy of ${desc}${dated} is annexed hereto and marked as <b>${label}</b>${pgPart}.`;
    });

    if (hasText) {
      const bodyHtml = inlineHtml(row.particulars);
      const combined = annexSentences.length > 0 ? `${bodyHtml} ${annexSentences.join(" ")}` : bodyHtml;
      customBodyChildren.push(...maPara(combined));
    } else if (annexSentences.length > 0) {
      customBodyChildren.push(...maPara(annexSentences.join(" ")));
    }
  }

  const maSubstance = maPraySubstance(project, ma).replace(/\.+$/, "");
  const oaPrayersText = oaPrayersInline(project).replace(/\s+$/, "");
  const oaPrayersEnd = /[.!?]$/.test(oaPrayersText) ? oaPrayersText : `${oaPrayersText}.`;

  return [
    ...createOaHeader(maHeaderPrefix(ma.kind)),
    ...createOaPartiesHeader(project),
    docTitle(`${isPt ? "PETITION FOR TRANSFER" : "MISCELLANEOUS APPLICATION"} UNDER ${provision.toUpperCase()} PRAYING THAT THIS HON’BLE TRIBUNAL MAY BE PLEASED TO ${maSubstance.toUpperCase()}.`),
    new Paragraph({ spacing: { before: 120 }, children: [smartTextRun({ text: `The ${p.Appl} most respectfully ${p.submits} that:`, bold: true })] }),
    ...maPara(`The accompanying OA has been filed praying that this Hon’ble Tribunal may be pleased to ${oaPrayersEnd} The contents of the OA are not being repeated herein for the sake of brevity and may kindly be read as part and parcel of this ${shortLabel}.`),
    ...maPara(`By this ${shortLabel}, the ${p.Appl} ${p.prays} that this Hon’ble Tribunal may be pleased to ${esc(maSubstance)}.`),
    ...(ma.kind === "joinder" ? maPara("The Applicants submit that they have a common interest in the matter having regard to the cause of action and nature of relief prayed for.") : []),
    ...customBodyChildren,
    ...maPara(`This ${shortLabel} is filed in good faith and in the interests of justice.`),
    ...maPara(`<b>PRAYERS:</b> In view of the foregoing submissions, it is most respectfully prayed that this Hon’ble Tribunal may be pleased to:`),
    ...prayers.map((t) => listItem(prayerRef, t)),
    new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 160 }, children: [smartTextRun({ text: `And for which act of kindness, the humble ${p.Appl} shall ever pray.`, italics: true })] }),
    ...oaFiledBy(project, { includeSignature: opts?.includeSignature }),
    // Affidavit (omitted on the PDF path, which appends the generated or
    // uploaded signed affidavit as its own component).
    ...((opts?.includeAffidavit ?? true)
      ? [new Paragraph({ children: [new PageBreak()] }), ...buildMaAffidavit(project, ma, numbering)]
      : []),
  ];
}

function buildMaAffidavit(project: DraftoProject, ma: OaMa, numbering: any[], applicantIdx?: number): Child[] {
  const sg = oaSigning(project);
  const d = deponentFor(project, applicantIdx);
  const affRef = newRef(); numbering.push(decimalDef(affRef));
  const year = new Date().getFullYear();
  const preamble = `I, ${d.name}, ${d.rel} ${d.father}, aged about ${d.age} years, R/o ${d.address}, do hereby solemnly affirm and declare as under:`;
  const paras = [
    `I am the ${applicantIdx != null ? `Applicant No. ${applicantIdx + 1}` : oaDeponentRole(project)} in the accompanying Original Application and am duly authorised to swear this Affidavit. I am fully conversant with the facts of the case and competent to swear to this Affidavit.`
      // Authority letters run in favour of Applicant No. 1, who therefore swears
      // for everyone; the authority is recited inline in the opening paragraph.
      + (sg.authorityLetters && (applicantIdx == null || applicantIdx === 0)
          ? ` I am authorized to swear this affidavit on behalf of the other ${plurals(project).OtherAppl} also.`
          : ""),
    `The accompanying ${ma.kind === "pt" ? "Petition for Transfer" : "Miscellaneous Application"} has been drafted under my instructions and the same has been read over to me and understood by me. I say that the averments made therein are true to the best of my knowledge and belief. Nothing material has been concealed therefrom and no part of it is false.`,
    "The accompanying annexures, if any, are true copies of their respective originals.",
  ];
  return [
    ...createOaHeader(maHeaderPrefix(ma.kind)),
    ...createOaPartiesHeader(project),
    centered("AFFIDAVIT", { bold: true }),
    new Paragraph({ children: [smartTextRun(preamble)] }),
    ...paras.map((t) => listItem(affRef, t)),
    new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 360 }, children: [smartTextRun({ text: "DEPONENT", bold: true })] }),
    new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 240 }, children: [smartTextRun({ text: "VERIFICATION", bold: true })] }),
    new Paragraph({ children: [smartTextRun(`I, ${d.name}, the deponent above named, hereby verify at ${d.place} on this ____ day of __________, ${year} that the contents of the above Affidavit are true and correct to the best of my knowledge and belief and nothing material has been concealed therefrom.`)] }),
    new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 360 }, children: [smartTextRun({ text: "DEPONENT", bold: true })] }),
  ];
}

// ── Memo of Parties ──────────────────────────────────────────────────────────
const cellMargins = { top: 0, bottom: 0, left: 115, right: 115 };
const tableSpacing = { before: 120, after: 120 };
function centeredBoldCell(text: string): Paragraph { return new Paragraph({ alignment: AlignmentType.CENTER, children: [smartTextRun({ text, bold: true })], spacing: tableSpacing }); }
function buildOaMemo(project: DraftoProject, includeSignature = false): Child[] {
  const rows = (parties: typeof project.petitioners, role: string) => parties.map((pt, i) => new TableRow({ children: [
    new TableCell({ children: [new Paragraph({ text: `${i + 1}.`, spacing: tableSpacing })], verticalAlign: VerticalAlign.TOP, margins: cellMargins }),
    new TableCell({ children: [new Paragraph({ children: [smartTextRun({ text: pt.name || "[Name]", bold: true })], spacing: tableSpacing }), ...(pt.through?.trim() ? [new Paragraph({ children: [smartTextRun({ text: pt.through.trim(), italics: true })], spacing: tableSpacing })] : []), ...(pt.address ? [new Paragraph({ text: pt.address, spacing: tableSpacing })] : [])], verticalAlign: VerticalAlign.TOP, margins: cellMargins }),
    new TableCell({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [smartTextRun((() => { const effectiveRole = role === "Respondent" && pt.isProforma ? "Proforma Respondent" : role; return parties.length <= 1 ? `…${effectiveRole}` : `…${effectiveRole} No. ${i + 1}`; })())], spacing: tableSpacing })], verticalAlign: VerticalAlign.BOTTOM, margins: cellMargins }),
  ] }));
  const table = new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: [1000, 6500, 2500], borders: NO_BORDERS, rows: [
    new TableRow({ children: [new TableCell({ children: [centeredBoldCell("S. No.")], margins: cellMargins }), new TableCell({ children: [centeredBoldCell("Particulars")], margins: cellMargins }), new TableCell({ children: [centeredBoldCell("Position")], margins: cellMargins })] }),
    ...rows(project.petitioners, "Applicant"),
    new TableRow({ children: [new TableCell({ columnSpan: 3, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [smartTextRun("Versus")], spacing: tableSpacing })], margins: cellMargins })] }),
    ...rows(project.respondents, "Respondent"),
  ] });
  return [...createOaHeader(), ...createOaPartiesHeader(project), centered("MEMO OF PARTIES", { bold: true }), table, ...oaFiledBy(project, { includeSignature })];
}

// ── Synopsis & List of Dates ─────────────────────────────────────────────────
function buildOaSynopsisAndLod(project: DraftoProject, numbering: any[]): Child[] {
  const synopsis = parseHtml(project.synopsis || ""); numbering.push(...synopsis.numbering);
  const validLods = (project.listOfDates || []).filter(isLodRowNonEmpty);
  const effectiveLods = validLods.length > 0 ? validLods : (project.listOfDates?.length ? [project.listOfDates[0]] : []);
  const lodRows = effectiveLods.map((lod) => { const ev = parseHtml(lod.event || "", tableSpacing); numbering.push(...ev.numbering); return new TableRow({ children: [
    new TableCell({ children: [new Paragraph({ text: lod.date || "", alignment: AlignmentType.CENTER, spacing: tableSpacing })], width: { size: 20, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.TOP, margins: cellMargins }),
    new TableCell({ children: ev.paragraphs.length ? ev.paragraphs : [new Paragraph("")], width: { size: 80, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.TOP, margins: cellMargins }),
  ] }); });
  const lodTable = new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: [2000, 8000], rows: [
    new TableRow({ children: [new TableCell({ children: [centeredBoldCell("Date")], width: { size: 20, type: WidthType.PERCENTAGE }, margins: cellMargins }), new TableCell({ children: [centeredBoldCell("Event")], width: { size: 80, type: WidthType.PERCENTAGE }, margins: cellMargins })] }),
    ...lodRows,
  ] });
  // No OA header on this component — it opens with the SYNOPSIS title itself.
  const splitLod = project.oa?.splitSynopsisAndLod !== false;
  return [centered("SYNOPSIS", { bold: true }), ...(synopsis.paragraphs.length ? synopsis.paragraphs : [new Paragraph("")]), ...(splitLod ? [new Paragraph({ children: [new PageBreak()] })] : []), centered("LIST OF DATES", { bold: true }), lodTable];
}

// ── Vakalatnama ──────────────────────────────────────────────────────────────
function buildOaVakalatnama(project: DraftoProject, numbering: any[], applicantIdx?: number): Child[] {
  const p = plurals(project);
  const solo = applicantIdx != null;
  // The vakalatnama carries its own (smaller, single-spaced) formatting so it
  // fits one page. It is applied to the PARAGRAPHS and RUNS, not via the
  // document style: a Word document has one "Normal" style, so a document-level
  // switch cannot work when the vakalatnama is emitted inside a combined
  // document (Complete Document / Signing Pages).
  const vf = getOaVakFormatting();
  const vSize = Math.round(vf.sizePt * 2);                       // half-points
  const vLine = Math.round(vf.lineSpacing * 240);                // multiple of single
  const vAfter = Math.round(vf.afterPt * 20);                    // twips
  const vSpacing = (before = 0) => ({ line: vLine, after: vAfter, before });
  const vRun = (t: string | { text: string; [k: string]: any }) =>
    smartTextRun(typeof t === "string" ? { text: t, size: vSize } : { ...t, size: vSize });
  const vPara = (opts: { children: any[]; before?: number; alignment?: any }) =>
    new Paragraph({ alignment: opts.alignment, spacing: vSpacing(opts.before ?? 0), children: opts.children });
  // Fall back to the CAT defaults in Settings when the case hasn't overridden
  // them, so the vakalatnama is never left with a blank advocate.
  const adv = oaAdvocate(project);
  const advName = [adv.name, adv.firm].filter(Boolean).join(", ") || "[Advocate]";
  const soloName = solo ? (project.petitioners?.[applicantIdx!]?.name?.trim() || `[Applicant No. ${applicantIdx! + 1}]`) : "";
  const executants = solo ? soloName : (p.names.join("; ") || getPartyHeader(project.petitioners));
  const multiHere = solo ? false : p.multi;
  const we = multiHere ? "We" : "I", my = multiHere ? "our" : "my";
  const authRef = newRef(); numbering.push(listDef(authRef, "lower-alpha"));
  const authority = vakalatnamaAuthorities("Tribunal");
  return [
    ...createOaHeader({ size: vSize }), ...createOaPartiesHeader(project, { size: vSize }),
    vPara({ alignment: AlignmentType.CENTER, children: [vRun({ text: "VAKALATNAMA", bold: true })], before: 120 }),
    vPara({ children: [vRun(vakalatnamaOpening({
      executants,
      partyLabel: solo ? vakalatnamaPartyLabel("Applicant", applicantIdx!, 2) : p.Appl,
      advocate: adv,
      multi: multiHere,
    }))] }),
    ...authority.map((t) => new Paragraph({ numbering: { reference: authRef, level: 0 }, spacing: vSpacing(), children: [vRun(t)] })),
    vPara({ children: [vRun(VAKALATNAMA_FEES_LINE)], before: 80 }),
    vPara({ children: [vRun("Dated: ____________")], before: 160 }),
    vPara({ children: [vRun("Signed, Accepted and Identified by:")] }),
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: [5000, 5000], borders: NO_BORDERS, rows: [new TableRow({ children: [
      new TableCell({ children: [
        vPara({ children: [vRun({ text: "ADVOCATE", bold: true })], before: 240 }),
        // The advocate's particulars are in the opening paragraph; the
        // signature block needs nothing but the word.
      ], borders: NO_BORDERS, verticalAlign: VerticalAlign.TOP }),
      new TableCell({
        children: solo
          ? [vPara({ alignment: AlignmentType.RIGHT, before: 240, children: [vRun({ text: `APPLICANT NO. ${applicantIdx! + 1}`, bold: true })] })]
          : p.multi
            ? p.names.map((n, i) => vPara({ alignment: AlignmentType.RIGHT, before: i === 0 ? 240 : 400, children: [vRun({ text: `APPLICANT NO. ${i + 1}`, bold: true })] }))
            : [vPara({ alignment: AlignmentType.RIGHT, before: 240, children: [vRun({ text: "APPLICANT", bold: true })] })],
        borders: NO_BORDERS, verticalAlign: VerticalAlign.TOP,
      }),
    ] })] }),
  ];
}

// ── Authority Letter (per non-authorised applicant) ──────────────────────────
function buildAuthorityLetter(project: DraftoProject, applicantIdx: number): Child[] {
  // Authority always runs in favour of Applicant No. 1.
  const authIdx = 0;
  const me = project.petitioners?.[applicantIdx];
  const auth = project.petitioners?.[authIdx];
  const dep = deponentFor(project, applicantIdx);
  return [
    ...createOaHeader(), ...createOaPartiesHeader(project), centered("AUTHORITY LETTER", { bold: true }),
    new Paragraph({ children: [smartTextRun(`I, ${dep.name}, ${dep.rel} ${dep.father}, aged ${dep.age} years, resident of ${dep.address}, Applicant No. ${applicantIdx + 1} in the present OA, hereby authorize ${auth?.name?.trim() || `[Applicant No. ${authIdx + 1}]`}, Applicant No. ${authIdx + 1} in this OA, to sign and execute all pleadings, applications and affidavits on my behalf in connection with this OA.`)] }),
    new Paragraph({ spacing: { before: 360 }, children: [] }),
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: [5000, 5000], borders: NO_BORDERS, rows: [new TableRow({ children: [
      new TableCell({ children: [new Paragraph({ children: [smartTextRun("Date: ____________")] }), new Paragraph({ children: [smartTextRun("Place: ____________")] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.TOP }),
      new TableCell({ children: [new Paragraph({ children: [smartTextRun(`Name: ${me?.name?.trim() || ""}`)] }), new Paragraph({ children: [smartTextRun(`Applicant No. ${applicantIdx + 1}`)] }), new Paragraph({ spacing: { before: 240 }, children: [smartTextRun("Signature: ____________")] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.TOP }),
    ] })] }),
  ];
}

// ── Index ────────────────────────────────────────────────────────────────────
function buildOaIndex(project: DraftoProject, pageRanges?: Record<string, string>, includeSignature = false): Child[] {
  const items: { key: string; text: string }[] = [
    { key: "memo", text: "Memo of Parties" },
    { key: "synopsis", text: "Synopsis and List of Dates" },
  ];
  for (const m of project.oa.mas || []) {
    const key = `ma:${m.id}`;
    const docName = m.kind === "pt" ? "Petition for Transfer" : "Miscellaneous Application";
    items.push({ key, text: `${docName} under ${maProvision(project, m)}, with Affidavit` });
    for (const e of oaMaAnnexureOrder(m)) {
      const dated = e.annex.date?.trim() ? ` dated ${e.annex.date.trim()}` : "";
      items.push({
        key: `${key}:annex:${e.annex.id}`,
        text: `${e.label}: A true copy of ${cleanAnnexureTitle(e.annex.title, e.annex.date, { stripCopyPrefix: true }) || "[description]"}${dated}`,
      });
    }
  }
  items.push({ key: "oa", text: "Original Application under Section 19 of the Administrative Tribunals Act, 1985" });
  // The Last Page(s) are part of the Original Application, not a separate Index
  // entry — their pages simply extend the OA's page range.
  const applicantsN = (project.petitioners || []).filter((p) => p.name?.trim()).length;
  // Each annexure listed individually, in A-order, from the List of Dates.
  for (const e of wpAnnexureOrder(project)) {
    const label = oaAnnexLabel(e.pNumber, e.annex);
    const copy = e.annex.isColly ? "True copies of" : `A ${e.annex.copyType || "true copy"} of`;
    const dated = e.annex.date ? ` dated ${e.annex.date}` : "";
    items.push({
      key: `annex:${e.annex.id}`,
      text: withAnnexureCustomText(`${label}: ${copy} ${cleanAnnexureTitle(e.annex.title, e.annex.date, { stripCopyPrefix: true }) || "[description]"}${dated}`, e.annex),
    });
  }
  const sgIdx = oaSigning(project);
  items.push({
    key: "vakalatnama",
    text: vakalatnamaIndexTitle(sgIdx.separateVakalatnamas ? "Vakalatnama(s)" : "Vakalatnama", project.vakalatnamaWithBoardResolution, sgIdx.authorityLetters || project.vakalatnamaWithAuthorityLetter),
  });
  items.push({ key: "courtFee", text: "Court Fee" });
  items.push({ key: "proofOfService", text: "Proof of Service" });
  const pageCellMargins = { top: 100, bottom: 100, left: 60, right: 60 };
  const rows = items.map((t, i) => new TableRow({
    cantSplit: true,
    children: [
      new TableCell({ children: [new Paragraph({ text: `${i + 1}.`, alignment: AlignmentType.CENTER, spacing: tableSpacing })], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 8, type: WidthType.PERCENTAGE } }),
      new TableCell({ children: [new Paragraph({ children: [smartTextRun(t.text)], alignment: AlignmentType.LEFT, spacing: tableSpacing })], verticalAlign: VerticalAlign.CENTER, margins: cellMargins, width: { size: 72, type: WidthType.PERCENTAGE } }),
      new TableCell({ children: [new Paragraph({ text: pageRanges?.[t.key] ?? "", alignment: AlignmentType.CENTER, spacing: tableSpacing })], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 20, type: WidthType.PERCENTAGE } }),
    ],
  }));
  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: [800, 7200, 2000],
    rows: [
      new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: [
          new TableCell({ children: [centeredBoldCell("S. No.")], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 8, type: WidthType.PERCENTAGE } }),
          new TableCell({ children: [centeredBoldCell("Particulars")], verticalAlign: VerticalAlign.CENTER, margins: cellMargins, width: { size: 72, type: WidthType.PERCENTAGE } }),
          new TableCell({ children: [centeredBoldCell("Pages")], verticalAlign: VerticalAlign.CENTER, margins: pageCellMargins, width: { size: 20, type: WidthType.PERCENTAGE } }),
        ],
      }),
      ...rows,
    ],
  });
  return [...createOaHeader(), ...createOaPartiesHeader(project), centered("INDEX", { bold: true }), table, ...oaFiledBy(project, { includeSignature })];
}

// ── public generators ────────────────────────────────────────────────────────
function initOaExportContext(project: DraftoProject) {
  const f = getOaOutputFormatting();
  const ctx = buildDocxExportContext(project);
  ctx.outputFontSizePt = f.sizePt;
  ctx.outputLineSpacing = f.lineSpacing;
  ctx.outputParaAfterPt = f.afterPt;
  setDocxExportContext(ctx);
}

export async function generateOaBody(project: DraftoProject) {
  initOaExportContext(project);
  const numbering: any[] = [];
  const mainRef = newRef();
  numbering.push(decimalDef(mainRef));
  const children = [...buildOaBody(project, numbering, mainRef), ...buildLastPage(project, null, numbering)];
  return pack(oaDoc(children, numbering), "Original Application.docx");
}

// Everything the OA needs, as one document (each component on a fresh page):
// Index → Memo → Synopsis+LoD → PT(s)+affidavit → MA(s)+affidavit → OA (Paras
// 1–9) → per-applicant Last Page(s) → Vakalatnama → Authority Letter(s).
export async function generateOaAll(project: DraftoProject) {
  initOaExportContext(project);
  const numbering: any[] = [];
  const pageBreak = () => new Paragraph({ children: [new PageBreak()] });
  const children: Child[] = [];
  const add = (block: Child[]) => { if (children.length) children.push(pageBreak()); children.push(...block); };

  add(buildOaIndex(project));
  add(buildOaMemo(project));
  add(buildOaSynopsisAndLod(project, numbering));
  for (const ma of project.oa.mas || []) add(buildMaChildren(project, ma, numbering));
  const mainRef = newRef();
  numbering.push(decimalDef(mainRef));
  add(buildOaBody(project, numbering, mainRef)); // Paras 1–9 (Last Pages follow)

  const p = plurals(project);
  // The first last page honours the Settings choice; any further per-applicant
  // copies always start fresh, since each is a separate sheet to be signed.
  const sg = oaSigning(project);
  if (sg.multi && sg.separateLastPages) {
    for (let i = 0; i < sg.count; i++) {
      children.push(...buildLastPage(project, i, numbering, i === 0 ? undefined : { pageBreak: true }));
    }
  } else {
    children.push(...buildLastPage(project, null, numbering));
  }

  // Vakalatnama(s), each followed by that Applicant's Authority Letter.
  if (sg.separateVakalatnamas) {
    for (let i = 0; i < sg.count; i++) {
      add(buildOaVakalatnama(project, numbering, i));
      if (sg.authorityLetters && i > 0) add(buildAuthorityLetter(project, i));
    }
  } else {
    add(buildOaVakalatnama(project, numbering));
    // No per-person vakalatnama to attach to — the letters follow the combined one.
    if (sg.authorityLetters) for (let i = 1; i < sg.count; i++) add(buildAuthorityLetter(project, i));
  }
  return pack(oaDoc(children, numbering), "Original Application (Complete).docx");
}

// ── per-component generators (used by the PDF paper-book assembler) ──────────
export function oaAnnexLabel(pNumber: number, annex: { isColly?: boolean }): string {
  return `Annexure A-${pNumber}${annex.isColly ? " (Colly)" : ""}`;
}

export async function generateOaIndexDoc(project: DraftoProject, pageRanges?: Record<string, string>, includeSignature = false) {
  return pack(oaDoc(buildOaIndex(project, pageRanges, includeSignature)), "Index.docx");
}
export async function generateOaMemoDoc(project: DraftoProject, includeSignature = false) {
  return pack(oaDoc(buildOaMemo(project, includeSignature)), "Memo of Parties.docx");
}
export async function generateOaSynopsisDoc(project: DraftoProject) {
  initOaExportContext(project);
  const numbering: any[] = [];
  const children = buildOaSynopsisAndLod(project, numbering);
  return pack(oaDoc(children, numbering), "Synopsis and List of Dates.docx");
}
/** Paras 1–9 only (the Last Page is a separate component in the paper-book). */
export async function generateOaBodyOnly(project: DraftoProject) {
  initOaExportContext(project);
  const numbering: any[] = [];
  const mainRef = newRef(); numbering.push(decimalDef(mainRef));
  return pack(oaDoc(buildOaBody(project, numbering, mainRef), numbering), "OA-Body.docx");
}
export async function generateOaLastPageDoc(project: DraftoProject, applicantIdx: number | null, includeSignature = false) {
  const numbering: any[] = [];
  // Drop the leading page break — as a standalone component it starts the page.
  const children = buildLastPage(project, applicantIdx, numbering, { pageBreak: false, includeSignature });
  return pack(oaDoc(children, numbering), "OA-LastPage.docx");
}
/** All per-applicant Last Pages combined into a single DOCX (one page per applicant). */
export async function generateOaLastPagesBundleDoc(project: DraftoProject, includeSignature = false) {
  const applicants = (project.petitioners || []).filter((p) => p.name?.trim());
  const sg = oaSigning(project);
  const numbering: any[] = [];
  const children: Child[] = [];
  if (applicants.length > 1 && sg.separateLastPages) {
    for (let i = 0; i < applicants.length; i++) {
      children.push(...buildLastPage(project, i, numbering, { pageBreak: i > 0, includeSignature }));
    }
  } else {
    children.push(...buildLastPage(project, null, numbering, { pageBreak: false, includeSignature }));
  }
  return pack(oaDoc(children, numbering), "OA-LastPages.docx");
}
export async function generateOaMaDoc(project: DraftoProject, ma: OaMa, opts?: { includeAffidavit?: boolean; annexPageRanges?: Record<string, string>; includeSignature?: boolean }) {
  initOaExportContext(project);
  const numbering: any[] = [];
  return pack(oaDoc(buildMaChildren(project, ma, numbering, opts), numbering), "OA-MA.docx");
}
export async function generateOaMaAffidavitDoc(project: DraftoProject, ma: OaMa) {
  const numbering: any[] = [];
  return pack(oaDoc(buildMaAffidavit(project, ma, numbering), numbering), "OA-MA-Affidavit.docx");
}
/** All affidavits for a single MA combined into one DOCX (one per swearing applicant). */
export async function generateOaMaAffidavitsBundleDoc(project: DraftoProject, ma: OaMa, swearers: (number | undefined)[]) {
  const numbering: any[] = [];
  const children: Child[] = [];
  const list = swearers.length ? swearers : [undefined];
  for (let i = 0; i < list.length; i++) {
    if (i > 0) children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(...buildMaAffidavit(project, ma, numbering, list[i]));
  }
  return pack(oaDoc(children, numbering), "OA-MA-Affidavits.docx");
}
export async function generateOaVakalatnamaDoc(project: DraftoProject) {
  const numbering: any[] = [];
  return pack(oaDoc(buildOaVakalatnama(project, numbering), numbering, { vak: true }), "OA-Vakalatnama.docx");
}
export async function generateOaAuthorityLetterDoc(project: DraftoProject, applicantIdx: number) {
  return pack(oaDoc(buildAuthorityLetter(project, applicantIdx)), "OA-AuthorityLetter.docx");
}
/** Combined Vakalatnama(s) and Authority Letter(s) in filing order as a single DOCX. */
export async function generateOaVakalatnamaBundleDoc(project: DraftoProject) {
  const sg = oaSigning(project);
  const numbering: any[] = [];
  const children: Child[] = [];
  const addBlock = (block: Child[]) => {
    if (children.length) children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(...block);
  };
  if (sg.separateVakalatnamas) {
    for (let i = 0; i < sg.count; i++) {
      addBlock(buildOaVakalatnama(project, numbering, i));
      if (sg.authorityLetters && i > 0) addBlock(buildAuthorityLetter(project, i));
    }
  } else {
    addBlock(buildOaVakalatnama(project, numbering));
    if (sg.authorityLetters) {
      for (let i = 1; i < sg.count; i++) addBlock(buildAuthorityLetter(project, i));
    }
  }
  // Use compact vakalatnama document style when only vakalatnamas are present;
  // when authority letters are included, use normal OA style (vakalatnamas already
  // carry their own compact paragraph/run formatting inline, matching generateOaAll).
  return pack(oaDoc(children, numbering, { vak: !sg.authorityLetters }), "OA-Vakalatnama-Bundle.docx");
}

/** All Miscellaneous Applications and the Petition for Transfer, each with its
 *  affidavit, in filing order (PT first). */
export async function generateOaApplicationsDoc(project: DraftoProject) {
  initOaExportContext(project);
  const numbering: any[] = [];
  const children: Child[] = [];
  const ordered = project.oa.mas || [];
  for (const ma of ordered) {
    if (children.length) children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(...buildMaChildren(project, ma, numbering));
  }
  if (!children.length) children.push(new Paragraph({ children: [smartTextRun("No applications — none are triggered and none have been added.")] }));
  return pack(oaDoc(children, numbering), "Applications (MAs).docx");
}

/** Signing Pages: the Last Page(s), the Vakalatnama and every application's
 *  Affidavit — i.e. everything the Applicant(s) physically sign. */
export async function generateOaSigningPagesDoc(project: DraftoProject) {
  initOaExportContext(project);
  const numbering: any[] = [];
  const children: Child[] = [];
  const brk = () => { if (children.length) children.push(new Paragraph({ children: [new PageBreak()] })); };
  const sg = oaSigning(project);
  const ordered = project.oa.mas || [];

  // Grouped by Applicant, so each person's sheets can be handed over together.
  const bundleFor = (idx: number | null) => {
    // Last page — shared pages carry every Applicant's block, so only once.
    if (idx == null || sg.separateLastPages) {
      brk();
      children.push(...buildLastPage(project, idx, numbering, { pageBreak: false }));
    }
    // Vakalatnama — one each, or the combined one (emitted once, for idx 0/null).
    if (sg.separateVakalatnamas) {
      brk();
      children.push(...buildOaVakalatnama(project, numbering, idx ?? undefined));
    } else if (idx == null || idx === 0) {
      brk();
      children.push(...buildOaVakalatnama(project, numbering));
    }
    // Authority letter (Applicants 2+) OR the affidavits this Applicant swears.
    if (sg.authorityLetters && idx != null && idx > 0) {
      brk();
      children.push(...buildAuthorityLetter(project, idx));
    } else if (!sg.authorityLetters || idx == null || idx === 0) {
      for (const ma of ordered) {
        brk();
        children.push(...buildMaAffidavit(project, ma, numbering, idx ?? undefined));
      }
    }
  };

  if (sg.multi) {
    // A shared last page belongs to nobody in particular — emit it first.
    if (!sg.separateLastPages) {
      brk();
      children.push(...buildLastPage(project, null, numbering, { pageBreak: false }));
    }
    for (let i = 0; i < sg.count; i++) bundleFor(i);
  } else {
    bundleFor(null);
  }
  return pack(oaDoc(children, numbering), "Signing Pages.docx");
}

/** A single Applicant's vakalatnama (used when each signs their own). */
export async function generateOaVakalatnamaForDoc(project: DraftoProject, applicantIdx: number) {
  const numbering: any[] = [];
  return pack(oaDoc(buildOaVakalatnama(project, numbering, applicantIdx), numbering, { vak: true }), "OA-Vakalatnama.docx");
}
/** One application's affidavit, sworn by a specific Applicant. */
export async function generateOaMaAffidavitForDoc(project: DraftoProject, ma: OaMa, applicantIdx?: number) {
  const numbering: any[] = [];
  return pack(oaDoc(buildMaAffidavit(project, ma, numbering, applicantIdx), numbering), "OA-MA-Affidavit.docx");
}
