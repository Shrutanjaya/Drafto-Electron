// Shared building blocks for Delhi High Court writ-petition documents. These
// mirror the SLP helpers in docx-helpers.ts but use the High Court cause title
// and the "Filed by" advocate block (the High Court has no Advocate-on-Record).

import {
  AlignmentType,
  Paragraph,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  VerticalAlign,
  ImageRun,
  HorizontalPositionRelativeFrom,
  VerticalPositionRelativeFrom,
  TextWrappingType,
} from "docx";
import { format } from "date-fns";
import { smartTextRun } from "@/lib/docx-helpers";
import { isHeaderPlural } from "@/lib/party-grammar";
import type { DraftoProject } from "@/lib/schema";
import { resolveCourtFormat } from "@/lib/custom-court/court-format";
import { getWpFiledBySignature, getWpMarginsIn, getWpOutputFormatting, getWpFiledByLeftPct, getWpFiledByLayout, wpFiledByLines, getWpFiledBy, type WpFiledByLayoutItem } from "./wp-settings";

export const NO_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: "auto" },
  bottom: { style: BorderStyle.NONE, size: 0, color: "auto" },
  left: { style: BorderStyle.NONE, size: 0, color: "auto" },
  right: { style: BorderStyle.NONE, size: 0, color: "auto" },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "auto" },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: "auto" },
};

// Page margins — user-configurable (Settings → Writ Petition); historical
// defaults 1.5" top/left, 1" bottom/right. The top margin leaves room for the
// top-right page number stamped at PDF-generation time.
export function getWpMargins() {
  const m = getWpMarginsIn();
  return {
    top: Math.round(m.top * 1440),
    right: Math.round(m.right * 1440),
    bottom: Math.round(m.bottom * 1440),
    left: Math.round(m.left * 1440),
  };
}

// A4 width in twips; content width = page − left/right margins. Shared by the
// Filed-by signature anchor so it tracks the configured margins.
const A4_WIDTH_TWIPS = 11906;
export function wpContentWidthTwips(): number {
  const m = getWpMargins();
  return A4_WIDTH_TWIPS - m.left - m.right;
}

// Output paragraph styling — user-configurable (Settings → Writ Petition);
// historical defaults: Times New Roman, 14pt, 1.5 line, 0pt before / 12pt
// after, justified.
export function getWpStyles() {
  const f = getWpOutputFormatting();
  return {
    paragraphStyles: [
      {
        id: "Normal",
        name: "Normal",
        basedOn: "Normal",
        next: "Normal",
        quickFormat: true,
        run: { font: f.font, size: Math.round(f.sizePt * 2) }, // half-points
        paragraph: {
          spacing: {
            line: Math.round(f.lineSpacing * 240),  // multiplier of single (240)
            after: Math.round(f.afterPt * 20),      // twips (1pt = 20 twips)
            before: Math.round(f.beforePt * 20),
          },
          alignment: AlignmentType.JUSTIFIED,
        },
      },
    ],
  };
}

const PETITION_LABEL: Record<DraftoProject["caseType"], string> = {
  Civil: "Civil",
  Criminal: "Criminal",
};

// The repeated cause title at the top of every WP / Custom Court component.
//   IN THE HIGH COURT OF DELHI AT NEW DELHI  (or Custom Court name)
//   <Jurisdiction>                            (italic; OMITTED if blank!)
//   <Document Type> No. _____ of <year>       (bold)
export function createWpHeader(
  caseType: DraftoProject["caseType"],
  opts?: { cm?: boolean; size?: number; project?: Partial<DraftoProject> },
) {
  const year = new Date().getFullYear();
  const label = PETITION_LABEL[caseType];
  // Follows the configured body size, unless the caller overrides it (the
  // vakalatnama uses its own smaller size so it fits one page).
  const headerSize = opts?.size ?? Math.round(getWpOutputFormatting().sizePt * 2);
  const centerBold = (text: string, italics = false) => new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { line: 240, after: 240 },
    children: [smartTextRun({ text, bold: !italics, italics, size: headerSize })],
  });

  if (opts?.project?.courtType === "CustomCourt") {
    const fmt = resolveCourtFormat(opts.project);
    const lines: Paragraph[] = [];
    if (fmt.courtHeaderLine) {
      lines.push(centerBold(fmt.courtHeaderLine));
    }
    // Omitted completely when the user leaves Jurisdiction blank!
    if (fmt.jurisdiction) {
      lines.push(centerBold(fmt.jurisdiction, true));
    }
    if (opts?.cm) {
      lines.push(
        centerBold(`${fmt.appNoPrefix} No. _____ of ${year}`),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 240, after: 240 }, children: [smartTextRun({ text: "in", italics: true, size: headerSize })] }),
        centerBold(fmt.caseNumberLine),
      );
    } else {
      lines.push(centerBold(fmt.caseNumberLine));
    }
    return lines;
  }

  const lines: Paragraph[] = [
    centerBold("IN THE HIGH COURT OF DELHI AT NEW DELHI"),
    centerBold(`${label} Extraordinary Writ Jurisdiction`, true),
  ];
  if (opts?.cm) {
    // CM Appl. No. ____ of <year> / in / Writ Petition (…) No. ____ of <year>
    lines.push(
      centerBold(`CM Appl. No. _____ of ${year}`),
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 240, after: 240 }, children: [smartTextRun({ text: "in", italics: true, size: headerSize })] }),
      centerBold(`Writ Petition (${label}) No. _____ of ${year}`),
    );
  } else {
    lines.push(centerBold(`Writ Petition (${label}) No. _____ of ${year}`));
  }
  return lines;
}

// Salutation block ("To / <addressee>…"). The opening "To" line is left as
// normal text; the addressee lines below it are indented 0.5" and italic. Zero
// after-spacing on every line except the last.
export function createSalutation(lines: string[]): Paragraph[] {
  return lines.map((text, i) => {
    const isFirst = i === 0;
    const isLast = i === lines.length - 1;
    return new Paragraph({
      ...(isFirst ? {} : { indent: { left: 720 } }),
      spacing: { after: isLast ? 240 : 0 },
      children: [smartTextRun({ text, italics: !isFirst })],
    });
  });
}

// "IN THE MATTER OF:" + petitioner / Versus / respondent block.
export function createWpPartiesHeader(
  petHeader: string,
  resHeader: string,
  o?: { size?: number; project?: Partial<DraftoProject>; party1?: string; party1Plural?: string; party2?: string; party2Plural?: string }
) {
  const sz = o?.size ? { size: o.size } : {};
  const fmt = o?.project?.courtType === "CustomCourt" ? resolveCourtFormat(o.project) : null;
  const p1Sing = o?.party1 || fmt?.party1 || "Petitioner";
  const p1Plur = o?.party1Plural || fmt?.party1Plural || "Petitioners";
  const p2Sing = o?.party2 || fmt?.party2 || "Respondent";
  const p2Plur = o?.party2Plural || fmt?.party2Plural || "Respondents";
  return [
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, children: [smartTextRun({ text: "IN THE MATTER OF:", ...sz })] }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      columnWidths: [6300, 3700],
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          children: [
            new TableCell({ children: [new Paragraph({ children: [smartTextRun({ text: petHeader, ...sz })] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER }),
            new TableCell({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [smartTextRun({ text: isHeaderPlural(petHeader) ? `…${p1Plur}` : `…${p1Sing}`, ...sz })] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER }),
          ],
        }),
        new TableRow({
          children: [
            new TableCell({ columnSpan: 2, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [smartTextRun({ text: "Versus", ...sz })] })], borders: NO_BORDERS }),
          ],
        }),
        new TableRow({
          children: [
            new TableCell({ children: [new Paragraph({ children: [smartTextRun({ text: resHeader, ...sz })] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER }),
            new TableCell({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [smartTextRun({ text: isHeaderPlural(resHeader) ? `…${p2Plur}` : `…${p2Sing}`, ...sz })] })], borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER }),
          ],
        }),
      ],
    }),
  ];
}

// The "Filed by" block at the foot of every WP component — a borderless
// two-column table: left = Filed on / Place, right = Filed by + advocate
// details. Left-aligned, single line spacing.
const filedByCellMargins = { top: 0, bottom: 0, left: 0, right: 115 };

export function wpAdvocate(project: DraftoProject): DraftoProject["wp"]["advocate"] {
  const fb = getWpFiledBy();
  const raw = project?.wp?.advocate;
  return {
    name: raw?.name?.trim() || fb.name || "",
    firm: raw?.firm?.trim() || fb.firm || "",
    address: raw?.address?.trim() || fb.address || "",
    enrolmentNo: raw?.enrolmentNo?.trim() || fb.enrolmentNo || "",
    email: raw?.email?.trim() || fb.email || "",
    phone: raw?.phone?.trim() || fb.phone || "",
  };
}

export function createWpFiledBy(
  project: DraftoProject,
  opts?: {
    includeSignature?: boolean;
    showDrawnOn?: boolean;
    showPetitionerBlock?: boolean;
    advocate?: DraftoProject["wp"]["advocate"];
    // Other document types (the CAT OA) supply their own layout / column split /
    // signature so their Filed-by block is configured independently of the WP one.
    layout?: WpFiledByLayoutItem[];
    leftPct?: number;
    signature?: { data: Uint8Array; widthPx: number; heightPx: number } | null;
  },
): (Paragraph | Table)[] {
  // Advocate data defaults to the WP block (merged with Settings defaults);
  // other document types (e.g. the CAT OA) pass their own advocate.
  const adv = opts?.advocate ?? wpAdvocate(project);
  const filingDate = project.advocate.filingDate ? format(new Date(project.advocate.filingDate), "dd.MM.yyyy") : "__.__.____";
  const place = project.advocate.filingPlace || "New Delhi";
  const single = { line: 240, before: 0, after: 0 };
  const L = (text: string, bold = false) =>
    new Paragraph({ spacing: single, alignment: AlignmentType.LEFT, children: [smartTextRun(bold ? { text, bold: true } : text)] });

  // The advocate's signature (Settings → Writ Petition) floats above the name,
  // drawn behind the text so nothing is displaced — mirroring the SLP AoR
  // signature. Embedded only when the caller opts in (the PDF path); plain
  // .docx exports never carry it.
  const signature = opts?.includeSignature ? (opts?.signature !== undefined ? opts.signature : getWpFiledBySignature()) : null;
  const EMU_PER_PX = 9525;   // 914400 EMU/in ÷ 96 px/in
  const EMU_PER_PT = 12700;  // 914400 EMU/in ÷ 72 pt/in
  const SIGNATURE_OVERLAP_PT = 6; // signature dips this many pt into the name line
  // In docx tables, horizontalPosition relativeFrom COLUMN measures offset from the
  // left boundary of the table cell containing the anchor paragraph. Therefore, an offset
  // of 0 places the signature flush with the left boundary of the right cell, directly above
  // the advocate's name.
  const leftPct = opts?.leftPct ?? getWpFiledByLeftPct();
  const signatureRuns = signature
    ? [
        new ImageRun({
          data: signature.data,
          transformation: { width: signature.widthPx, height: signature.heightPx },
          floating: {
            horizontalPosition: { relative: HorizontalPositionRelativeFrom.COLUMN, offset: 0 },
            verticalPosition: { relative: VerticalPositionRelativeFrom.PARAGRAPH, offset: -(signature.heightPx * EMU_PER_PX - SIGNATURE_OVERLAP_PT * EMU_PER_PT) },
            behindDocument: true,
            allowOverlap: true,
            wrap: { type: TextWrappingType.NONE },
          },
        }),
      ]
    : [];

  const leftCell: Paragraph[] = [];
  // "Drawn on" appears only where the caller asks for it (the petition body's
  // Filed-by block) and only when the user has set the date.
  if (opts?.showDrawnOn && project.wp.drawnOnDate) {
    leftCell.push(L(`Drawn on: ${format(new Date(project.wp.drawnOnDate), "dd.MM.yyyy")}`));
  }
  leftCell.push(L(`Filed on: ${filingDate}`), L(`Place: ${place}`));

  const nameGapTwips = signature
    ? Math.max(240, Math.ceil(signature.heightPx * 15 - SIGNATURE_OVERLAP_PT * 20) + 80)
    : 240;
  // Put the vertical gap as `after` on "Filed by:" (not `before` on the name paragraph),
  // because OOXML `relativeFrom="paragraph"` anchors at the top of the paragraph box
  // *including* `spacing.before` — putting the gap in `before` pushed the signature up
  // onto "Filed by:" instead of keeping it between "Filed by:" and the advocate's name.
  const rightCell: Paragraph[] = [
    new Paragraph({ spacing: { line: 240, before: 0, after: adv.name ? nameGapTwips : 0 }, alignment: AlignmentType.LEFT, children: [smartTextRun("Filed by:")] }),
  ];
  if (adv.name) {
    rightCell.push(new Paragraph({ spacing: { line: 240, before: 0, after: 0 }, alignment: AlignmentType.LEFT, children: [...signatureRuns, smartTextRun({ text: adv.name, bold: true })] }));
  } else if (signatureRuns.length) {
    // No name entered — anchor the signature to the "Filed by:" line instead.
    rightCell[0] = new Paragraph({ spacing: single, alignment: AlignmentType.LEFT, children: [...signatureRuns, smartTextRun("Filed by:")] });
  }
  // Advocate-details lines follow the user-designed layout (order, " | " joins,
  // per-item bold/italics/underline/caps) from Settings → Writ Petition.
  const fbValues = {
    firm: adv.firm || "",
    address: adv.address || "",
    enrolmentNo: adv.enrolmentNo ? `Enrl. No.: ${adv.enrolmentNo}` : "",
    email: adv.email || "",
    phone: adv.phone || "",
  };
  for (const line of wpFiledByLines(opts?.layout ?? getWpFiledByLayout(), fbValues)) {
    const runs = line.flatMap((part, i) => [
      ...(i > 0 ? [smartTextRun(" | ")] : []),
      smartTextRun({
        text: part.text,
        ...(part.item.bold ? { bold: true } : {}),
        ...(part.item.italics ? { italics: true } : {}),
        ...(part.item.underline ? { underline: {} } : {}),
        ...(part.item.caps === "allCaps" ? { allCaps: true } : {}),
        ...(part.item.caps === "smallCaps" ? { smallCaps: true } : {}),
      }),
    ]);
    rightCell.push(new Paragraph({ spacing: single, alignment: AlignmentType.LEFT, children: runs }));
  }

  const petCount = (project.petitioners || []).filter((p) => p?.name?.trim()).length;
  const fmt = project?.courtType === "CustomCourt" ? resolveCourtFormat(project) : null;
  const petSignLabel = fmt
    ? (petCount > 1 ? fmt.party1Plural : fmt.party1).toUpperCase()
    : (petCount > 1 ? "PETITIONERS" : "PETITIONER");

  // Petitioner signature (uploaded per-project in Preliminary → Deponent) sits
  // directly above "PETITIONER / THROUGH" on Index, Memo of Parties, and Writ Petition.
  const petSig = (() => {
    if (!opts?.showPetitionerBlock || !opts?.includeSignature) return null;
    const raw = (project.wp as any)?.petitionerSignaturePng;
    if (!raw || typeof raw !== "string") return null;
    try {
      const base64 = raw.includes(",") ? raw.split(",").pop() || "" : raw;
      if (!base64) return null;
      const bin = atob(base64);
      const data = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
      let w = Number((project.wp as any)?.petitionerSignatureW || 0);
      let h = Number((project.wp as any)?.petitionerSignatureH || 0);
      // Fallback: parse PNG IHDR dimensions if width/height not explicitly stored
      if ((!w || !h) && data.length >= 24 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
        w = (data[16] << 24) | (data[17] << 16) | (data[18] << 8) | data[19];
        h = (data[20] << 24) | (data[21] << 16) | (data[22] << 8) | data[23];
      }
      const widthPx = 120;
      const heightPx = w > 0 && h > 0 ? Math.max(16, Math.min(72, Math.round(widthPx * (h / w)))) : 42;
      return { data, widthPx, heightPx };
    } catch {
      return null;
    }
  })();

  const petitionerBlock: Paragraph[] = opts?.showPetitionerBlock
    ? [
        ...(petSig
          ? [
              new Paragraph({
                spacing: { before: 180, after: 20, line: 240 },
                alignment: AlignmentType.RIGHT,
                keepNext: true,
                children: [
                  new ImageRun({
                    data: petSig.data,
                    transformation: { width: petSig.widthPx, height: petSig.heightPx },
                  }),
                ],
              }),
            ]
          : []),
        new Paragraph({
          spacing: { before: petSig ? 0 : 360, after: 120, line: 240 },
          alignment: AlignmentType.RIGHT,
          keepNext: true,
          children: [smartTextRun({ text: petSignLabel, bold: true })],
        }),
        new Paragraph({
          spacing: { before: 0, after: 120, line: 240 },
          alignment: AlignmentType.RIGHT,
          children: [smartTextRun({ text: "THROUGH", bold: true })],
        }),
      ]
    : [new Paragraph({ spacing: { before: 240 }, children: [] })];

  return [
    ...petitionerBlock,
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      columnWidths: [Math.round(leftPct * 100), Math.round((100 - leftPct) * 100)],
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              children: leftCell,
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.TOP,
              margins: filedByCellMargins,
              width: { size: leftPct, type: WidthType.PERCENTAGE },
            }),
            new TableCell({
              children: rightCell,
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.TOP,
              margins: filedByCellMargins,
              width: { size: 100 - leftPct, type: WidthType.PERCENTAGE },
            }),
          ],
        }),
      ],
    }),
  ];
}

// Position label for a party in the Memo of Parties.
export function partyPosition(
  role: "Petitioner" | "Respondent",
  index: number,
  total: number,
  isProforma?: boolean,
  customLabel?: string
): string {
  const base = customLabel?.trim() || role;
  const label = role === "Respondent" && isProforma ? `Proforma ${base}` : base;
  if (total <= 1) return `…${label}`;
  return `…${label} No. ${index + 1}`;
}
