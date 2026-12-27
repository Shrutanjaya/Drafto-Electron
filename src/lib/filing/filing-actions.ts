// ── Existing-Matter Filings — DOCX Document Generators ───────────────────────
// Generates court-ready .docx components for all 5 subsequent filing types:
//   - IA / CM / MA (+ separate supporting Affidavit)
//   - Counter-Affidavit / Reply (Standard + optional Para-wise Reply)
//   - Rejoinder Affidavit (Standard + optional Para-wise Rejoinder)
//   - Additional Affidavit (+ optional List of Dates)
//   - Written Submissions (+ optional List of Dates + Compilation of Authorities)
// Plus Index, auto-triggered Exemption from Official Translation IA + Affidavit,
// and Vakalatnama (for Respondent entering appearance or fresh counsel).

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
  ImageRun,
  HorizontalPositionRelativeFrom,
  VerticalPositionRelativeFrom,
  TextWrappingType,
} from "docx";
import { format } from "date-fns";
import JSZip from "jszip";
import type { DraftoProject, Annexure, LodTableItem } from "@/lib/schema";
import {
  getPartyHeader,
  smartTextRun,
  convertToSmartQuotes,
  isLodRowNonEmpty,
} from "@/lib/docx-helpers";
import { parseHtml, setDocxExportContext, buildDocxExportContext } from "@/lib/html-to-docx";
import { cleanAnnexureTitle } from "@/lib/annexure-details";
import { getFactsHeadingStyle, headingLabelFor } from "@/lib/grounds-headings";
import {
  getWpStyles,
  getWpMargins,
  NO_BORDERS,
  createWpFiledBy,
  wpAdvocate,
} from "@/lib/wp/wp-helpers";
import { getWpOutputFormatting, getWpVakFormatting } from "@/lib/wp/wp-settings";
import { factsAnnexureSentenceHtml, withAnnexureCustomText } from "@/lib/wp/wp-facts";
import { appendSentenceToHtml } from "@/lib/wp/facts-mode";
import { cascadeFor, type EnumStyle } from "@/lib/wp/wp-numbering";
import { getSettings } from "@/components/dialogs/settings-dialog";
import {
  vakalatnamaOpening,
  vakalatnamaAuthorities,
  vakalatnamaPartyLabel,
  VAKALATNAMA_FEES_LINE,
  vakalatnamaIndexTitle,
} from "@/lib/vakalatnama";
import { formatAnnexureLabel } from "@/lib/annex-prefix";
import {
  resolveFilingFormat,
  filingAnnexureOrder,
  filingTranslatedAnnexures,
  formatLabelList,
  sanitizeFilingFileName,
  effectiveIncludePrayers,
  effectiveIncludeCourtFee,
  type ResolvedFilingFormat,
} from "./filing-helpers";

const cellMargins = { top: 0, bottom: 0, left: 115, right: 115 };
const tableSpacing = { before: 120, after: 120 };

function htmlHasText(html?: string): boolean {
  return !!(html || "").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim();
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function centeredBold(text: string, spacing?: { before?: number; after?: number }): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing,
    children: [smartTextRun({ text, bold: true })],
  });
}

function centeredBoldCell(text: string): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [smartTextRun({ text, bold: true })],
    spacing: tableSpacing,
  });
}

function decimalDef(reference: string, start = 1) {
  return {
    reference,
    levels: [
      {
        level: 0,
        format: "decimal",
        text: "%1.",
        alignment: AlignmentType.START,
        ...(start !== 1 ? { start } : {}),
        style: { paragraph: { indent: { left: 480, hanging: 480 } } },
      },
    ],
  };
}

function styleDef(reference: string, style: EnumStyle, start = 1) {
  const cascade = cascadeFor(style);
  return {
    reference,
    levels: cascade.map((fmt, i) => ({
      level: i,
      format: fmt,
      text: `%${i + 1})`,
      alignment: AlignmentType.START,
      ...(i === 0 ? { start } : {}),
      style: { paragraph: { indent: { left: 720 + i * 360, hanging: 360 } } },
    })),
  };
}

function numberer() {
  const defs: any[] = [];
  let seq = 0;
  return {
    defs,
    decimal(start = 1) {
      const r = `fln-d-${seq++}`;
      defs.push(decimalDef(r, start));
      return r;
    },
    styled(style: EnumStyle, start = 1) {
      const r = `fln-s-${seq++}`;
      defs.push(styleDef(r, style, start));
      return r;
    },
  };
}

function listItem(reference: string, text: string, before = 60): Paragraph {
  return new Paragraph({
    numbering: { reference, level: 0 },
    spacing: { before },
    children: [smartTextRun(text)],
  });
}

function listItemRuns(reference: string, runs: (TextRun | string)[], before = 120): Paragraph {
  return new Paragraph({
    numbering: { reference, level: 0 },
    spacing: { before },
    children: runs.map((r) => (typeof r === "string" ? smartTextRun(r) : r)),
  });
}

function htmlListItems(reference: string, items: string[], collect: any[]): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  for (const html of items) {
    const parsed = parseHtml(html || "", undefined, { reference, level: 0 });
    if (parsed.numbering.length) collect.push(...parsed.numbering);
    out.push(...parsed.paragraphs);
  }
  return out;
}

function filingVakStyles() {
  const f = getWpOutputFormatting();
  const v = getWpVakFormatting();
  return {
    paragraphStyles: [
      {
        id: "Normal",
        name: "Normal",
        basedOn: "Normal",
        next: "Normal",
        quickFormat: true,
        run: { font: f.font, size: Math.round(v.sizePt * 2) },
        paragraph: {
          spacing: {
            line: Math.round(v.lineSpacing * 240),
            after: Math.round(v.afterPt * 20),
            before: 0,
          },
          alignment: AlignmentType.JUSTIFIED,
        },
      },
    ],
  };
}

function filingDoc(children: (Paragraph | Table)[], numbering?: any[], opts?: { vak?: boolean }) {
  return new Document({
    styles: opts?.vak ? filingVakStyles() : getWpStyles(),
    ...(numbering && numbering.length ? { numbering: { config: numbering } } : {}),
    sections: [
      {
        properties: { page: { margin: getWpMargins() } },
        headers: { default: new Header({ children: [] }) },
        footers: { default: new Footer({ children: [] }) },
        children,
      },
    ],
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

// ── Cause Title & Parties Header ────────────────────────────────────────────

function shortPartyName(
  parties: Array<{ name?: string }> | undefined,
  suffix?: "" | "& Anr." | "& Ors."
): string {
  const valid = (parties || []).filter((p) => p?.name?.trim());
  if (valid.length === 0) return "";
  if (valid.length > 1) return getPartyHeader(valid as any);
  const first = valid[0].name!.trim();
  return suffix ? `${first} ${suffix}` : first;
}

function createFilingHeader(
  project: DraftoProject,
  fmt: ResolvedFilingFormat,
  opts?: { asApplication?: boolean; size?: number }
): Paragraph[] {
  const year = new Date().getFullYear();
  const headerSize = opts?.size ?? Math.round(getWpOutputFormatting().sizePt * 2);
  const centerLine = (text: string, italics = false) =>
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { line: 240, after: 200 },
      children: [smartTextRun({ text, bold: !italics, italics, size: headerSize })],
    });

  const lines: Paragraph[] = [];
  if (fmt.courtHeaderLine) lines.push(centerLine(fmt.courtHeaderLine));
  if (fmt.jurisdiction) lines.push(centerLine(fmt.jurisdiction, true));

  if (opts?.asApplication) {
    lines.push(
      centerLine(`${fmt.appNoPrefix} NO. ______ OF ${year}`),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { line: 240, after: 200 },
        children: [smartTextRun({ text: "IN", bold: true, size: headerSize })],
      }),
      centerLine(fmt.mainCaseLine)
    );
  } else {
    lines.push(centerLine(fmt.mainCaseLine));
  }
  return lines;
}

function createFilingPartiesHeader(
  project: DraftoProject,
  fmt: ResolvedFilingFormat,
  opts?: { size?: number }
): (Paragraph | Table)[] {
  const sz = opts?.size ? { size: opts.size } : {};
  const fl = project.filing;
  const petHeader = shortPartyName(project.petitioners, fl?.shortCausePetitionerSuffix);
  const resHeader = shortPartyName(project.respondents, fl?.shortCauseRespondentSuffix);
  const petPlural =
    (project.petitioners || []).filter((p) => p?.name?.trim()).length > 1 ||
    Boolean(fl?.shortCausePetitionerSuffix);
  const resPlural =
    (project.respondents || []).filter((r) => r?.name?.trim()).length > 1 ||
    Boolean(fl?.shortCauseRespondentSuffix);

  return [
    new Paragraph({
      alignment: AlignmentType.JUSTIFIED,
      children: [smartTextRun({ text: "IN THE MATTER OF:", ...sz })],
    }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      columnWidths: [6300, 3700],
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              children: [new Paragraph({ children: [smartTextRun({ text: petHeader, ...sz })] })],
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.CENTER,
            }),
            new TableCell({
              children: [
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  children: [
                    smartTextRun({
                      text: petPlural ? `…${fmt.party1Plural}` : `…${fmt.party1}`,
                      ...sz,
                    }),
                  ],
                }),
              ],
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.CENTER,
            }),
          ],
        }),
        new TableRow({
          children: [
            new TableCell({
              columnSpan: 2,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [smartTextRun({ text: "Versus", ...sz })],
                }),
              ],
              borders: NO_BORDERS,
            }),
          ],
        }),
        new TableRow({
          children: [
            new TableCell({
              children: [new Paragraph({ children: [smartTextRun({ text: resHeader, ...sz })] })],
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.CENTER,
            }),
            new TableCell({
              children: [
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  children: [
                    smartTextRun({
                      text: resPlural ? `…${fmt.party2Plural}` : `…${fmt.party2}`,
                      ...sz,
                    }),
                  ],
                }),
              ],
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.CENTER,
            }),
          ],
        }),
      ],
    }),
  ];
}

// ── Filed-By Block (SC AoR vs HC/CAT/Custom Advocate) ───────────────────────

function getAorSignatureImage(): { data: Uint8Array; widthPx: number; heightPx: number } | null {
  try {
    const s = getSettings();
    // Respect the user's explicit opt-in/opt-out setting before affixing AoR signature!
    if (!s?.placeSignatureInPaperbook) return null;
    const raw = s.aorSignaturePng;
    if (!raw || typeof raw !== "string") return null;
    const base64 = raw.includes(",") ? raw.split(",").pop() || "" : raw;
    if (!base64) return null;
    const bin = atob(base64);
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    const w = Number(s.aorSignatureW || 120);
    const h = Number(s.aorSignatureH || 42);
    const widthPx = 110;
    const heightPx = w > 0 && h > 0 ? Math.max(16, Math.min(64, Math.round(widthPx * (h / w)))) : 38;
    return { data, widthPx, heightPx };
  } catch {
    return null;
  }
}

function createFilingFiledBy(
  project: DraftoProject,
  fmt: ResolvedFilingFormat,
  includeSignature = false
): (Paragraph | Table)[] {
  if (!fmt.isSc) {
    return createWpFiledBy(project, { includeSignature });
  }

  const adv = project.advocate || ({} as any);
  const filingDate = adv.filingDate
    ? format(new Date(adv.filingDate), "dd.MM.yyyy")
    : "__.__.____";
  const place = adv.filingPlace?.trim() || "New Delhi";
  const aorName = (adv.aorName || "").trim();
  const aorCode = (adv.aorCode || "").trim();
  const single = { line: 240, before: 0, after: 0 };

  const sig = includeSignature ? getAorSignatureImage() : null;
  const EMU_PER_PX = 9525;
  const EMU_PER_PT = 12700;
  const sigRuns = sig
    ? [
        new ImageRun({
          data: sig.data,
          transformation: { width: sig.widthPx, height: sig.heightPx },
          floating: {
            horizontalPosition: { relative: HorizontalPositionRelativeFrom.COLUMN, offset: 0 },
            verticalPosition: {
              relative: VerticalPositionRelativeFrom.PARAGRAPH,
              offset: -(sig.heightPx * EMU_PER_PX - 6 * EMU_PER_PT),
            },
            behindDocument: true,
            allowOverlap: true,
            wrap: { type: TextWrappingType.NONE },
          },
        }),
      ]
    : [];

  const gapAfter = sig ? Math.max(240, Math.ceil(sig.heightPx * 15 - 120) + 80) : 240;

  const leftCell: Paragraph[] = [
    new Paragraph({ spacing: single, alignment: AlignmentType.LEFT, children: [smartTextRun(`Place: ${place}`)] }),
    new Paragraph({ spacing: single, alignment: AlignmentType.LEFT, children: [smartTextRun(`Filed on: ${filingDate}`)] }),
  ];

  const rightCell: Paragraph[] = [
    new Paragraph({
      spacing: { line: 240, before: 0, after: aorName ? gapAfter : 0 },
      alignment: AlignmentType.LEFT,
      children: [smartTextRun("Filed by:")],
    }),
  ];

  if (aorName) {
    rightCell.push(
      new Paragraph({
        spacing: single,
        alignment: AlignmentType.LEFT,
        children: [...sigRuns, smartTextRun({ text: `[${aorName}]`, bold: true })],
      })
    );
  } else if (sigRuns.length) {
    rightCell[0] = new Paragraph({
      spacing: single,
      alignment: AlignmentType.LEFT,
      children: [...sigRuns, smartTextRun("Filed by:")],
    });
  }
  rightCell.push(
    new Paragraph({
      spacing: single,
      alignment: AlignmentType.LEFT,
      children: [smartTextRun(`Advocate for the ${fmt.filingPartyLabel}`)],
    })
  );
  if (aorCode) {
    rightCell.push(
      new Paragraph({
        spacing: single,
        alignment: AlignmentType.LEFT,
        children: [smartTextRun(`Advocate-on-Record Code: ${aorCode}`)],
      })
    );
  }

  return [
    new Paragraph({ spacing: { before: 240 }, children: [] }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      columnWidths: [4800, 5200],
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              children: leftCell,
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.TOP,
              margins: { top: 0, bottom: 0, left: 0, right: 115 },
            }),
            new TableCell({
              children: rightCell,
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.TOP,
              margins: { top: 0, bottom: 0, left: 0, right: 0 },
            }),
          ],
        }),
      ],
    }),
  ];
}

// ── Deponent Preamble & Verification ────────────────────────────────────────

function filingDeponentName(project: DraftoProject, fmt: ResolvedFilingFormat): string {
  const explicit = project.deponent?.name?.trim();
  if (explicit) return explicit;
  const sideArr = fmt.filingSide === "petitioner" ? project.petitioners : project.respondents;
  const idx =
    project.filing?.filingPartyMode === "specific"
      ? Math.max(0, (project.filing?.filingPartyNumber || 1) - 1)
      : 0;
  return sideArr?.[idx]?.name?.trim() || sideArr?.[0]?.name?.trim() || "";
}

function filingDeponentPreamble(project: DraftoProject, fmt: ResolvedFilingFormat): string {
  const d = project.deponent || ({} as any);
  const rel = d.relationship || "son of";
  const father = d.fatherName ? ` ${rel} ${d.fatherName},` : "";
  const age = d.age ? ` aged about ${d.age} years,` : "";
  const addr = d.address ? ` R/o ${d.address},` : "";
  const presentlyAt = d.location?.trim() ? ` presently at ${d.location.trim()},` : "";
  return `I, ${filingDeponentName(project, fmt)},${father}${age}${addr}${presentlyAt} do hereby solemnly affirm and declare as under:`;
}

function filingDeponentCapacityPara(
  project: DraftoProject,
  fmt: ResolvedFilingFormat,
  forApplication = false
): string {
  const role = (project.deponent?.role || "").trim();
  const defaultRole = fmt.filingPartyLabel;
  const conversant =
    "I am fully conversant with the facts and circumstances of the present case from the records available and am competent and duly authorised to swear and affirm the present Affidavit.";

  if (!role || role === "Petitioner" || role === "Petitioner No. 1" || role === defaultRole) {
    const capacity = forApplication
      ? `${fmt.filingPartyLabel} / Applicant`
      : fmt.filingPartyLabel;
    return `That I am the ${capacity} in the captioned matter${fmt.filingPartyIsPlural ? " and am duly authorised to depose on behalf of the answering parties" : ""}. ${conversant}`;
  }
  return `That I am the ${role} of the ${fmt.filingPartyLabel} in the captioned matter and am duly authorised to swear to this Affidavit on behalf of the ${fmt.filingPartyLabel}. ${conversant}`;
}

function deponentSigLine(): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.RIGHT,
    spacing: { before: 360 },
    children: [smartTextRun({ text: "DEPONENT", bold: true })],
  });
}

function buildVerificationBlock(
  project: DraftoProject,
  fmt: ResolvedFilingFormat,
  docKindWord: string
): Paragraph[] {
  const place = project.deponent?.location?.trim() || "_______";
  return [
    deponentSigLine(),
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { before: 240 },
      children: [smartTextRun({ text: "VERIFICATION", bold: true })],
    }),
    new Paragraph({
      children: [
        smartTextRun(
          `I, ${filingDeponentName(project, fmt)}, the deponent above named, do hereby verify at ${place} on this ____ day of __________, ${new Date().getFullYear()}, that the contents of the above ${docKindWord} are true and correct to the best of my knowledge and belief, based on records and legal advice believed to be true, and nothing material has been concealed therefrom.`
        ),
      ],
    }),
    deponentSigLine(),
  ];
}

// ── Row-Table -> Numbered Word Paragraphs (with Headings & Inline Annexures) ─

function renderLodRowsAsNumberedParagraphs(
  project: DraftoProject,
  fmt: ResolvedFilingFormat,
  rows: LodTableItem[],
  nb: ReturnType<typeof numberer>,
  numbering: any[],
  startNumber: number,
  opts?: { paraWiseLead?: "Reply" | "Rejoinder" }
): { blocks: (Paragraph | Table)[]; nextNumber: number } {
  const annexEntries = filingAnnexureOrder(project);
  const numById = new Map(annexEntries.map((e) => [e.annex.id, e.ordinal]));
  const headingStyle = getFactsHeadingStyle(project);

  const blocks: (Paragraph | Table)[] = [];
  let runningNum = startNumber;
  let curRef = nb.decimal(runningNum);
  let needFreshList = false;

  const escRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  for (let i = 0; i < (rows || []).length; i++) {
    const row = rows[i];
    if (!row) continue;

    if (row.isHeading) {
      const hText = (row.heading || "").trim();
      if (!hText) continue;
      const label = headingLabelFor(rows as any, i, headingStyle);
      blocks.push(
        new Paragraph({
          spacing: { before: 180, after: 80 },
          alignment: AlignmentType.JUSTIFIED,
          children: [
            smartTextRun({
              text: `${label} ${hText}`.trim(),
              bold: true,
              underline: headingStyle.underline ? {} : undefined,
              italics: headingStyle.italics || undefined,
              allCaps: headingStyle.allCaps || undefined,
            }),
          ],
        })
      );
      needFreshList = true;
      continue;
    }

    let html = (row.event || "").trim();
    const rowAnnexes = (row.annexures || []).filter((a) => a?.id);
    if (!htmlHasText(html) && rowAnnexes.length === 0) continue;

    // For Para-wise Reply / Rejoinder, prepend bold Para Reference lead-in
    if (opts?.paraWiseLead) {
      const refRaw = (row.date || "").trim();
      if (refRaw) {
        const alreadyPrefixed = /^(?:reply|rejoinder|response)\s+to\b/i.test(refRaw);
        const leadLabel = alreadyPrefixed
          ? `${refRaw.replace(/:$/, "")}:`
          : `${opts.paraWiseLead} to ${refRaw.replace(/:$/, "")}:`;
        const leadHtml = `<b>${escapeXml(leadLabel)}</b> `;
        if (/^\s*<p(?:\s[^>]*)?>/i.test(html)) {
          html = html.replace(/^(\s*<p(?:\s[^>]*)?>)/i, `$1${leadHtml}`);
        } else {
          html = `<p>${leadHtml}${html}</p>`;
        }
      }
    }

    const plainForDup = html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ");
    for (const annex of rowAnnexes) {
      const ord = numById.get(annex.id);
      if (!ord) continue;
      const exactLabel = formatAnnexureLabel(ord, fmt.annexureSeries, false);
      const dupRe = new RegExp(
        `${escRx(exactLabel)}(?!\\d)[^.]*\\b(?:is|are)\\s+(?:a\\s+)?(?:true|typed|translated)`,
        "i"
      );
      if (dupRe.test(plainForDup)) continue;
      const sentence = factsAnnexureSentenceHtml(ord, annex, fmt.annexureSeries);
      html = appendSentenceToHtml(html, sentence);
    }

    if (needFreshList) {
      curRef = nb.decimal(runningNum);
      needFreshList = false;
    }

    const parsed = parseHtml(html, undefined, { reference: curRef, level: 0 });
    if (parsed.numbering.length) numbering.push(...parsed.numbering);
    blocks.push(...parsed.paragraphs);
    runningNum++;
  }

  return { blocks, nextNumber: runningNum };
}

function buildOptionalLodTable(
  project: DraftoProject,
  fmt: ResolvedFilingFormat,
  numbering: any[]
): (Paragraph | Table)[] {
  const validLods = (project.listOfDates || []).filter(isLodRowNonEmpty);
  if (validLods.length === 0) return [];
  const annexEntries = filingAnnexureOrder(project);
  const numById = new Map(annexEntries.map((e) => [e.annex.id, e.ordinal]));

  const lodRows = validLods.map((lod) => {
    let evHtml = lod.event || "";
    for (const annex of lod.annexures || []) {
      const ord = annex?.id ? numById.get(annex.id) : undefined;
      if (ord) {
        evHtml = appendSentenceToHtml(
          evHtml,
          factsAnnexureSentenceHtml(ord, annex, fmt.annexureSeries)
        );
      }
    }
    const ev = parseHtml(evHtml, tableSpacing);
    numbering.push(...ev.numbering);
    return new TableRow({
      children: [
        new TableCell({
          children: [
            new Paragraph({
              text: lod.date || "",
              alignment: AlignmentType.CENTER,
              spacing: tableSpacing,
            }),
          ],
          width: { size: 20, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.TOP,
          margins: cellMargins,
        }),
        new TableCell({
          children: ev.paragraphs.length ? ev.paragraphs : [new Paragraph("")],
          width: { size: 80, type: WidthType.PERCENTAGE },
          verticalAlign: VerticalAlign.TOP,
          margins: cellMargins,
        }),
      ],
    });
  });

  return [
    centeredBold("LIST OF DATES AND EVENTS", { before: 240, after: 120 }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      columnWidths: [2000, 8000],
      rows: [
        new TableRow({
          tableHeader: true,
          children: [
            new TableCell({
              children: [centeredBoldCell("Date")],
              width: { size: 20, type: WidthType.PERCENTAGE },
              verticalAlign: VerticalAlign.CENTER,
              margins: cellMargins,
            }),
            new TableCell({
              children: [centeredBoldCell("Events / Particulars")],
              width: { size: 80, type: WidthType.PERCENTAGE },
              verticalAlign: VerticalAlign.CENTER,
              margins: cellMargins,
            }),
          ],
        }),
        ...lodRows,
      ],
    }),
  ];
}

// ── 1. Main Filing Document Generator ───────────────────────────────────────

export async function generateFilingMainDoc(
  project: DraftoProject,
  opts?: { includeAffidavit?: boolean; includeSignature?: boolean }
) {
  setDocxExportContext(buildDocxExportContext(project));
  const fmt = resolveFilingFormat(project);
  const fl = project.filing;
  const includeAffidavit = opts?.includeAffidavit ?? true;
  const includeSignature = opts?.includeSignature ?? false;

  const nb = numberer();
  const numbering = nb.defs;
  const children: (Paragraph | Table)[] = [];

  // ── A. IA / CM / MA ──
  if (fmt.filingType === "ia") {
    children.push(
      ...createFilingHeader(project, fmt, { asApplication: true }),
      ...createFilingPartiesHeader(project, fmt),
      new Paragraph({
        spacing: { before: 240, after: 160 },
        alignment: AlignmentType.JUSTIFIED,
        indent: { left: 720, right: 720 },
        children: [smartTextRun({ text: fmt.mainTitle.toUpperCase(), bold: true })],
      }),
      new Paragraph({
        children: [
          smartTextRun({
            text: `The ${fmt.filingPartyLabel} / Applicant most respectfully submits that:`,
            bold: true,
          }),
        ],
      })
    );

    const introRef = nb.decimal(1);
    const para1 =
      (fl.iaPara1Custom || "").trim() ||
      `The captioned ${fmt.mainDocumentType} (${fmt.mainCaseLine}) is pending adjudication before this ${fmt.courtPhrase}. The facts and pleadings already on record are not being repeated herein for the sake of brevity.`;
    children.push(listItem(introRef, para1, 60));

    let nextPara = 2;
    if ((fl.iaPara2 || "").trim()) {
      children.push(listItem(introRef, fl.iaPara2.trim(), 60));
      nextPara = 3;
    }

    const bodyRendered = renderLodRowsAsNumberedParagraphs(
      project,
      fmt,
      fl.bodyRows || [],
      nb,
      numbering,
      nextPara
    );
    children.push(...bodyRendered.blocks);
    nextPara = bodyRendered.nextNumber;

    const closingRef = nb.decimal(nextPara);
    children.push(
      listItem(
        closingRef,
        `The present Application is made bona fide and in the interest of justice. No prejudice shall be caused to the ${fmt.opposingPartyLabel} if the reliefs prayed for herein are granted.`,
        60
      ),
      listItemRuns(closingRef, [
        smartTextRun({ text: "PRAYER:", bold: true }),
        ` In view of the foregoing submissions, it is most respectfully prayed that this ${fmt.courtPhrase} may graciously be pleased to:`,
      ])
    );

    const prayers = (fl.prayers || []).map((p) => p.particulars || "").filter(htmlHasText);
    if (prayers.length > 0) {
      children.push(...htmlListItems(nb.styled("lower-alpha"), prayers, numbering));
    }

    children.push(...createFilingFiledBy(project, fmt, includeSignature));

    if (includeAffidavit) {
      children.push(
        new Paragraph({ children: [new PageBreak()] }),
        ...buildIaAffidavitChildren(project, fmt, nb, numbering, false)
      );
    }
  }

  // ── B. Counter-Affidavit / Rejoinder / Additional Affidavit ──
  else if (
    fmt.filingType === "counterAffidavit" ||
    fmt.filingType === "rejoinder" ||
    fmt.filingType === "additionalAffidavit"
  ) {
    children.push(
      ...createFilingHeader(project, fmt),
      ...createFilingPartiesHeader(project, fmt),
      centeredBold(fmt.mainTitle.toUpperCase(), { before: 240, after: 160 }),
      new Paragraph({ children: [smartTextRun(filingDeponentPreamble(project, fmt))] })
    );

    const capRef = nb.decimal(1);
    children.push(listItem(capRef, filingDeponentCapacityPara(project, fmt, false), 60));
    let nextNum = 2;

    const isReplyOrRejoinder =
      fmt.filingType === "counterAffidavit" || fmt.filingType === "rejoinder";
    const includeStd = isReplyOrRejoinder ? fl.includeStandardBody !== false : true;
    const includePW = isReplyOrRejoinder && Boolean(fl.includeParaWise);

    if (includeStd) {
      if (isReplyOrRejoinder && includePW) {
        children.push(
          centeredBold(
            fmt.filingType === "counterAffidavit"
              ? "PRELIMINARY SUBMISSIONS / OBJECTIONS"
              : "PRELIMINARY SUBMISSIONS",
            { before: 200, after: 100 }
          )
        );
      }
      const stdRes = renderLodRowsAsNumberedParagraphs(
        project,
        fmt,
        fl.bodyRows || [],
        nb,
        numbering,
        nextNum
      );
      children.push(...stdRes.blocks);
      nextNum = stdRes.nextNumber;
    }

    if (includePW) {
      children.push(
        centeredBold(
          fmt.filingType === "rejoinder" ? "PARA-WISE REJOINDER" : "PARA-WISE REPLY",
          { before: 220, after: 100 }
        )
      );
      const pwRes = renderLodRowsAsNumberedParagraphs(
        project,
        fmt,
        fl.paraWiseRows || [],
        nb,
        numbering,
        nextNum,
        { paraWiseLead: fmt.filingType === "rejoinder" ? "Rejoinder" : "Reply" }
      );
      children.push(...pwRes.blocks);
      nextNum = pwRes.nextNumber;
    }

    if (fmt.filingType === "additionalAffidavit" && fl.includeListOfDates) {
      children.push(...buildOptionalLodTable(project, fmt, numbering));
    }

    // Standard annexure truth averment if any annexures are attached
    if (filingAnnexureOrder(project).length > 0) {
      const annRef = nb.decimal(nextNum++);
      children.push(
        listItem(
          annRef,
          "That the annexures filed along with the present Affidavit are true/typed/translated copies of their respective originals.",
          60
        )
      );
    }

    // Optional Prayer block for Counter-Affidavit / Rejoinder / Additional Affidavit (only when user enables Prayers)
    const prayers = (fl.prayers || []).map((p) => p.particulars || "").filter(htmlHasText);
    if (effectiveIncludePrayers(project) && prayers.length > 0) {
      const prayerLeadRef = nb.decimal(nextNum++);
      children.push(
        listItemRuns(prayerLeadRef, [
          smartTextRun({ text: "PRAYER:", bold: true }),
          ` In view of the facts and circumstances stated hereinabove, it is most respectfully prayed that this ${fmt.courtPhrase} may graciously be pleased to:`,
        ]),
        ...htmlListItems(nb.styled("lower-alpha"), prayers, numbering)
      );
    }

    const docWord =
      fmt.filingType === "counterAffidavit"
        ? "Counter-Affidavit"
        : fmt.filingType === "rejoinder"
          ? "Rejoinder Affidavit"
          : "Additional Affidavit";
    children.push(
      ...buildVerificationBlock(project, fmt, docWord),
      ...createFilingFiledBy(project, fmt, includeSignature)
    );
  }

  // ── C. Written Submissions (No Affidavit!) ──
  else {
    children.push(
      ...createFilingHeader(project, fmt),
      ...createFilingPartiesHeader(project, fmt),
      centeredBold(fmt.mainTitle.toUpperCase(), { before: 240, after: 160 })
    );

    if (fl.includeListOfDates) {
      children.push(...buildOptionalLodTable(project, fmt, numbering));
    }

    let wsNextNum = 1;
    if ((fl.bodyRows || []).some((r) => r?.isHeading || htmlHasText(r?.event) || (r?.annexures?.length ?? 0) > 0)) {
      if (fl.includeListOfDates) {
        children.push(centeredBold("SUBMISSIONS", { before: 220, after: 100 }));
      }
      const wsRes = renderLodRowsAsNumberedParagraphs(
        project,
        fmt,
        fl.bodyRows || [],
        nb,
        numbering,
        1
      );
      children.push(...wsRes.blocks);
      wsNextNum = wsRes.nextNumber;
    }

    // Optional Prayer block for Written Submissions (only when user enables Prayers)
    const wsPrayers = (fl.prayers || []).map((p) => p.particulars || "").filter(htmlHasText);
    if (effectiveIncludePrayers(project) && wsPrayers.length > 0) {
      const wsPrayerRef = nb.decimal(wsNextNum);
      children.push(
        listItemRuns(wsPrayerRef, [
          smartTextRun({ text: "PRAYER:", bold: true }),
          ` In view of the foregoing submissions, it is respectfully prayed that this ${fmt.courtPhrase} may graciously be pleased to:`,
        ]),
        ...htmlListItems(nb.styled("lower-alpha"), wsPrayers, numbering)
      );
    }

    const validAuths = (fl.authorities || []).filter(
      (a) => a?.citation?.trim() || a?.proposition?.trim()
    );
    if (fl.includeAuthorities && validAuths.length > 0) {
      children.push(
        centeredBold("COMPILATION OF AUTHORITIES RELIED UPON", { before: 240, after: 120 }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          columnWidths: [900, 4500, 4600],
          rows: [
            new TableRow({
              tableHeader: true,
              children: [
                new TableCell({
                  children: [centeredBoldCell("S. No.")],
                  width: { size: 9, type: WidthType.PERCENTAGE },
                  verticalAlign: VerticalAlign.CENTER,
                  margins: cellMargins,
                }),
                new TableCell({
                  children: [centeredBoldCell("Citation / Judgment")],
                  width: { size: 45, type: WidthType.PERCENTAGE },
                  verticalAlign: VerticalAlign.CENTER,
                  margins: cellMargins,
                }),
                new TableCell({
                  children: [centeredBoldCell("Proposition / Relevant Paras")],
                  width: { size: 46, type: WidthType.PERCENTAGE },
                  verticalAlign: VerticalAlign.CENTER,
                  margins: cellMargins,
                }),
              ],
            }),
            ...validAuths.map(
              (a, i) =>
                new TableRow({
                  cantSplit: true,
                  children: [
                    new TableCell({
                      children: [
                        new Paragraph({
                          text: `${i + 1}.`,
                          alignment: AlignmentType.CENTER,
                          spacing: tableSpacing,
                        }),
                      ],
                      verticalAlign: VerticalAlign.TOP,
                      margins: cellMargins,
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [smartTextRun({ text: a.citation || "", bold: true })],
                          spacing: tableSpacing,
                        }),
                      ],
                      verticalAlign: VerticalAlign.TOP,
                      margins: cellMargins,
                    }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [smartTextRun(a.proposition || "")],
                          spacing: tableSpacing,
                        }),
                      ],
                      verticalAlign: VerticalAlign.TOP,
                      margins: cellMargins,
                    }),
                  ],
                })
            ),
          ],
        })
      );
    }

    children.push(...createFilingFiledBy(project, fmt, includeSignature));
  }

  const uniqueNumbering = numbering.filter(
    (v, i, a) => a.findIndex((t) => t.reference === v.reference) === i
  );
  return pack(filingDoc(children, uniqueNumbering), fmt.mainDocxFileName);
}

// ── 2. Standalone Affidavit for IA (and OT IA) ──────────────────────────────

function buildIaAffidavitChildren(
  project: DraftoProject,
  fmt: ResolvedFilingFormat,
  nb: ReturnType<typeof numberer>,
  numbering: any[],
  isOt = false
): (Paragraph | Table)[] {
  const affRef = nb.decimal(1);
  const paras = [
    filingDeponentCapacityPara(project, fmt, true),
    `That the accompanying ${isOt ? "Application for Exemption from Filing Official Translation" : fmt.appTitleWord} has been drafted under my instructions and the same has been read over and explained to me. I say that the averments made therein are true and correct to the best of my knowledge and belief, and nothing material has been concealed therefrom.`,
    "That the accompanying annexures, if any, are true copies of their respective originals.",
  ];
  return [
    ...createFilingHeader(project, fmt, { asApplication: true }),
    ...createFilingPartiesHeader(project, fmt),
    centeredBold("AFFIDAVIT", { before: 240 }),
    new Paragraph({ children: [smartTextRun(filingDeponentPreamble(project, fmt))] }),
    ...paras.map((t) => listItem(affRef, t, 60)),
    ...buildVerificationBlock(project, fmt, "Application"),
  ];
}

export async function generateFilingIaAffidavit(project: DraftoProject) {
  const fmt = resolveFilingFormat(project);
  const nb = numberer();
  const children = buildIaAffidavitChildren(project, fmt, nb, nb.defs, false);
  return pack(
    filingDoc(children, nb.defs),
    `Affidavit - ${sanitizeFilingFileName(fmt.appShort, "IA")}.docx`
  );
}

// ── 3. Auto-Triggered Exemption from Official Translation IA + Affidavit ────

export function isFilingOtActive(project: DraftoProject): boolean {
  return Boolean(project?.filing?.exemptOtActive) || filingTranslatedAnnexures(project).length > 0;
}

export async function generateFilingOtIa(
  project: DraftoProject,
  opts?: { includeAffidavit?: boolean; includeSignature?: boolean }
) {
  const fmt = resolveFilingFormat(project);
  const translated = filingTranslatedAnnexures(project);
  const annexListStr =
    formatLabelList(translated.map((t) => t.label)) || "the translated annexures";
  const reason =
    (project.filing?.exemptOtUserReason || "").trim() ||
    "The Applicant/Deponent has obtained a true and faithful English translation of the vernacular document(s) through counsel, and obtaining an official translation from the Registry would cause avoidable delay in filing the accompanying pleading within time.";

  const nb = numberer();
  const numbering = nb.defs;
  const mainRef = nb.decimal(1);
  const prayRef = nb.styled("lower-alpha");

  const children: (Paragraph | Table)[] = [
    ...createFilingHeader(project, fmt, { asApplication: true }),
    ...createFilingPartiesHeader(project, fmt),
    new Paragraph({
      spacing: { before: 240, after: 160 },
      alignment: AlignmentType.JUSTIFIED,
      indent: { left: 720, right: 720 },
      children: [
        smartTextRun({
          text: `APPLICATION FOR EXEMPTION FROM FILING OFFICIAL TRANSLATION OF ${annexListStr.toUpperCase()}`,
          bold: true,
        }),
      ],
    }),
    new Paragraph({
      children: [
        smartTextRun({
          text: `The ${fmt.filingPartyLabel} / Applicant most respectfully submits that:`,
          bold: true,
        }),
      ],
    }),
    listItem(
      mainRef,
      `The Applicant is filing the accompanying ${fmt.meta.shortLabel} in the captioned matter (${fmt.mainCaseLine}) before this ${fmt.courtPhrase}.`,
      60
    ),
    listItem(
      mainRef,
      `Certain annexures relied upon in the accompanying filing, namely ${annexListStr}, are originally in a vernacular language, and true English translations thereof have been prepared and filed along with the pleading.`,
      60
    ),
    listItem(mainRef, reason, 60),
    listItem(
      mainRef,
      `This Application is made bona fide and in the interest of justice. No prejudice shall be caused to the ${fmt.opposingPartyLabel} if this Application is allowed.`,
      60
    ),
    listItemRuns(mainRef, [
      smartTextRun({ text: "PRAYER:", bold: true }),
      ` It is therefore most respectfully prayed that this ${fmt.courtPhrase} may graciously be pleased to:`,
    ]),
    listItem(
      prayRef,
      `Exempt the Applicant from filing the official translation of ${annexListStr}; and`,
      60
    ),
    listItem(
      prayRef,
      `Pass any such other or further order(s) as this ${fmt.courtPhrase} may deem fit and proper in the facts and circumstances of the case.`,
      60
    ),
    ...createFilingFiledBy(project, fmt, opts?.includeSignature ?? false),
    ...(opts?.includeAffidavit !== false
      ? [
          new Paragraph({ children: [new PageBreak()] }),
          ...buildIaAffidavitChildren(project, fmt, nb, numbering, true),
        ]
      : []),
  ];

  return pack(
    filingDoc(children, numbering),
    `${sanitizeFilingFileName(fmt.appShort, "IA")} - Exemption from Official Translation.docx`
  );
}

export async function generateFilingOtAffidavit(project: DraftoProject) {
  const fmt = resolveFilingFormat(project);
  const nb = numberer();
  const children = buildIaAffidavitChildren(project, fmt, nb, nb.defs, true);
  return pack(
    filingDoc(children, nb.defs),
    `Affidavit - ${sanitizeFilingFileName(fmt.appShort, "IA")} (Exemption from Official Translation).docx`
  );
}

// ── 4. Vakalatnama (for Respondent entering appearance or fresh counsel) ────

export async function generateFilingVakalatnama(project: DraftoProject) {
  const fmt = resolveFilingFormat(project);
  const sideArr = fmt.filingSide === "petitioner" ? project.petitioners : project.respondents;
  const fl = project.filing;

  let executantNames: string[] = [];
  if (fl.filingPartyMode === "specific") {
    const chosen = sideArr?.[Math.max(0, (fl.filingPartyNumber || 1) - 1)]?.name?.trim();
    if (chosen) executantNames = [chosen];
  } else {
    executantNames = (sideArr || []).map((p) => p?.name?.trim()).filter(Boolean) as string[];
  }
  const multi = executantNames.length > 1;
  const executants = executantNames.join("; ") || fmt.filingPartyLabel;

  const adv = fmt.isSc
    ? {
        name: project.advocate?.aorName || wpAdvocate(project).name,
        firm: wpAdvocate(project).firm,
        address: wpAdvocate(project).address,
        phone: wpAdvocate(project).phone,
        email: wpAdvocate(project).email,
      }
    : wpAdvocate(project);

  const authority = vakalatnamaAuthorities(fmt.courtPhrase);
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
    new Paragraph({
      alignment: opts.alignment,
      spacing: vSpacing(opts.before ?? 0),
      children: opts.children,
    });

  const signNoun = fmt.filingSide === "petitioner" ? fmt.party1 : fmt.party2;
  const sigSlots = multi
    ? executantNames.map((_, i) =>
        vPara({
          alignment: AlignmentType.RIGHT,
          before: i === 0 ? 240 : 400,
          children: [
            vRun({
              text: vakalatnamaPartyLabel(signNoun, i, executantNames.length).toUpperCase(),
              bold: true,
            }),
          ],
        })
      )
    : [
        vPara({
          alignment: AlignmentType.RIGHT,
          before: 240,
          children: [vRun({ text: fmt.filingPartyLabel.toUpperCase(), bold: true })],
        }),
      ];

  const doc = filingDoc(
    [
      ...createFilingHeader(project, fmt, { size: vSize }),
      ...createFilingPartiesHeader(project, fmt, { size: vSize }),
      vPara({
        alignment: AlignmentType.CENTER,
        children: [vRun({ text: "VAKALATNAMA", bold: true })],
        before: 120,
      }),
      vPara({
        children: [
          vRun(
            vakalatnamaOpening({
              executants,
              partyLabel: fmt.filingPartyLabel,
              advocate: adv,
              multi,
            })
          ),
        ],
      }),
      ...authority.map(
        (t) =>
          new Paragraph({
            numbering: { reference: authRef, level: 0 },
            spacing: vSpacing(),
            children: [vRun(t)],
          })
      ),
      vPara({ children: [vRun(VAKALATNAMA_FEES_LINE)], before: 80 }),
      vPara({ children: [vRun("Dated: ____________")], before: 160 }),
      vPara({ children: [vRun("Signed, Accepted and Identified by:")] }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        columnWidths: [5000, 5000],
        borders: NO_BORDERS,
        rows: [
          new TableRow({
            children: [
              new TableCell({
                children: [
                  vPara({
                    alignment: AlignmentType.LEFT,
                    children: [vRun({ text: "ADVOCATE", bold: true })],
                    before: 240,
                  }),
                ],
                borders: NO_BORDERS,
                verticalAlign: VerticalAlign.TOP,
              }),
              new TableCell({
                children: sigSlots,
                borders: NO_BORDERS,
                verticalAlign: VerticalAlign.TOP,
              }),
            ],
          }),
        ],
      }),
    ],
    nb.defs,
    { vak: true }
  );

  return pack(doc, "Vakalatnama.docx");
}

// ── 5. Index Generator ──────────────────────────────────────────────────────

export function filingIndexItems(
  project: DraftoProject
): { key: string; runs: (TextRun | string)[]; date?: string }[] {
  const fmt = resolveFilingFormat(project);
  const year = new Date().getFullYear();
  const items: { key: string; runs: (TextRun | string)[]; date?: string }[] = [];

  const mainIndexText =
    fmt.filingType === "ia"
      ? `${fmt.appNoPrefix} No. ______ of ${year}: ${fmt.mainTitle}, along with supporting Affidavit.`
      : `${fmt.mainTitle}.`;
  items.push({ key: "main", runs: [smartTextRun(mainIndexText)], date: "-" });

  for (const entry of filingAnnexureOrder(project)) {
    const a = entry.annex;
    const copy = a.copyType || "true copy";
    const prefixPhrase = a.isColly ? "True copies of " : `A ${copy} of `;
    const titleText = cleanAnnexureTitle(a.title, a.date, { stripCopyPrefix: true });
    const desc = convertToSmartQuotes(withAnnexureCustomText(`${prefixPhrase}${titleText}`, a));
    items.push({
      key: `annex:${a.id}`,
      runs: [smartTextRun({ text: `${entry.label}: `, bold: true }), desc],
      date: (a.date && String(a.date).trim()) || "-",
    });
  }

  if (fmt.filingType === "writtenSubmissions" && project.filing?.includeAuthorities) {
    (project.filing.authorities || []).forEach((auth, idx) => {
      if (!auth?.citation?.trim() && !auth?.file && !auth?.filePath) return;
      items.push({
        key: `auth:${auth.id}`,
        runs: [
          smartTextRun({ text: `Authority ${idx + 1}: `, bold: true }),
          convertToSmartQuotes(auth.citation?.trim() || "Judgment / Authority"),
        ],
        date: "-",
      });
    });
  }

  if (isFilingOtActive(project)) {
    items.push({
      key: "otia",
      runs: [
        smartTextRun({ text: `${fmt.appNoPrefix} No. ______ of ${year}: `, bold: true }),
        "Application for Exemption from Filing Official Translation, along with supporting Affidavit.",
      ],
      date: "-",
    });
  }

  items.push({ key: "proofofservice", runs: [smartTextRun("Proof of Service")], date: "-" });

  const hasSignedVak = Boolean(
    project.filing?.uploads?.signedVakalatnama?.file ||
      project.filing?.uploads?.signedVakalatnama?.filePath
  );
  if (project.filing?.includeVakalatnama || hasSignedVak) {
    items.push({
      key: "vakalatnama",
      runs: [
        smartTextRun(
          vakalatnamaIndexTitle(
            "Vakalatnama",
            project.vakalatnamaWithBoardResolution,
            project.vakalatnamaWithAuthorityLetter
          )
        ),
      ],
      date: "-",
    });
  }

  if (effectiveIncludeCourtFee(project)) {
    items.push({ key: "courtfee", runs: [smartTextRun("Court Fee")], date: "-" });
  }

  return items;
}

export async function generateFilingIndex(
  project: DraftoProject,
  pageRanges?: Record<string, string>,
  includeSignature = false
) {
  const fmt = resolveFilingFormat(project);
  const items = filingIndexItems(project);
  const pageCellMargins = { top: 100, bottom: 100, left: 60, right: 60 };

  const headerRow = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: [
      new TableCell({
        children: [centeredBoldCell("S. No.")],
        verticalAlign: VerticalAlign.CENTER,
        margins: pageCellMargins,
        width: { size: 8, type: WidthType.PERCENTAGE },
      }),
      new TableCell({
        children: [centeredBoldCell("Particulars")],
        verticalAlign: VerticalAlign.CENTER,
        margins: cellMargins,
        width: { size: 58, type: WidthType.PERCENTAGE },
      }),
      new TableCell({
        children: [centeredBoldCell("Date")],
        verticalAlign: VerticalAlign.CENTER,
        margins: pageCellMargins,
        width: { size: 16, type: WidthType.PERCENTAGE },
      }),
      new TableCell({
        children: [centeredBoldCell("Page")],
        verticalAlign: VerticalAlign.CENTER,
        margins: pageCellMargins,
        width: { size: 18, type: WidthType.PERCENTAGE },
      }),
    ],
  });

  const rows = items.map(
    (it, i) =>
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            children: [
              new Paragraph({
                text: `${i + 1}`,
                alignment: AlignmentType.CENTER,
                spacing: tableSpacing,
              }),
            ],
            verticalAlign: VerticalAlign.CENTER,
            margins: pageCellMargins,
          }),
          new TableCell({
            children: [
              new Paragraph({
                children: it.runs.map((r) => (typeof r === "string" ? smartTextRun(r) : r)),
                alignment: AlignmentType.LEFT,
                spacing: tableSpacing,
              }),
            ],
            verticalAlign: VerticalAlign.CENTER,
            margins: cellMargins,
          }),
          new TableCell({
            children: [
              new Paragraph({
                text: it.date || "-",
                alignment: AlignmentType.CENTER,
                spacing: tableSpacing,
              }),
            ],
            verticalAlign: VerticalAlign.CENTER,
            margins: pageCellMargins,
          }),
          new TableCell({
            children: [
              new Paragraph({
                text: pageRanges?.[it.key] ?? "",
                alignment: AlignmentType.CENTER,
                spacing: tableSpacing,
              }),
            ],
            verticalAlign: VerticalAlign.CENTER,
            margins: pageCellMargins,
          }),
        ],
      })
  );

  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: [800, 5800, 1600, 1800],
    rows: [headerRow, ...rows],
  });

  const doc = filingDoc([
    ...createFilingHeader(project, fmt, { asApplication: fmt.filingType === "ia" }),
    ...createFilingPartiesHeader(project, fmt),
    centeredBold("INDEX", { before: 240 }),
    table,
    ...createFilingFiledBy(project, fmt, includeSignature),
  ]);

  return pack(doc, "Index.docx");
}
