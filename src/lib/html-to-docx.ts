
import { AlignmentType, Indent, Paragraph, TextRun, UnderlineType, Table, TableRow, TableCell, WidthType, BorderStyle, ShadingType, LineRuleType, TableLayoutType, TabStopType, LevelFormat } from "docx";
import { convertToSmartQuotes } from "./docx-helpers";
import { listRegime } from "./list-regimes";
import { normaliseEmphasisLabel } from "./quote-emphasis";

// Smart (curly) quotation marks used to wrap a quoted block on export.
const SMART_OPEN_QUOTE = '“';  // "
const SMART_CLOSE_QUOTE = '”'; // "

// Set once per export in parseHtml from drafto-settings. When true, quoted
// (blockquote) blocks are forced to single line spacing; the space after the
// last paragraph of each block is then set so the visual gap to the following
// normal text equals the gap between two normal paragraphs (see
// computeQuoteAfterTwips). Otherwise quotes inherit the document's default spacing.
let exportQuoteSingleSpacing = false;
// Whether quoted blocks are italicised in the generated documents (Settings →
// Quotes). The editor always shows quotes the same way; this is export only.
let exportQuoteItalics = true;
// Geometry of the enclosing numbered list, so a quote inside a list indents
// RELATIVE to that list instead of the page margin. Text indent of list level L
// is (base + L*step); a quote sits 0.25" further in. Defaults to the SLP/HC list
// geometry and is reset on every parseHtml call, so it never leaks between
// documents. The CAT OA passes its own (wider) geometry.
// `base`/`step` place a QUOTE inside a list. `itemLeft`/`itemStep`/`itemHanging`
// place the LIST ITEMS themselves, and exist because the CAT tool indents its
// sub-paragraphs differently from the other two: its Facts are authored as a
// list, and without this they sat at a different indent from its Grounds, which
// are numbered by the generator.
import { getHeadingSettings, type HeadingSettings } from "./heading-settings";

export interface ListGeom { base: number; step: number; itemLeft?: number; itemStep?: number; itemHanging?: number }
const DEFAULT_LIST_GEOM: ListGeom = { base: 360, step: 360, itemLeft: 720, itemStep: 360, itemHanging: 360 };
let quoteListGeom: ListGeom = DEFAULT_LIST_GEOM;

export interface DocxExportContext {
  quoteSingleSpacing?: boolean;
  quoteItalics?: boolean;
  outputFontSizePt?: number;
  outputLineSpacing?: number;
  outputParaAfterPt?: number;
  headingSettings?: HeadingSettings;
  annexureLabelMap?: Map<string, string>;
}

import type { DraftoProject } from "@/lib/schema";
import { annexureRowsOf } from "@/lib/wp/facts-mode";
import { annexSeriesForProject, formatAnnexureLabel } from "@/lib/annex-prefix";
import { annexureNumbering } from "@/lib/annexure-numbering";

export function buildDocxExportContext(project: Partial<DraftoProject>): DocxExportContext {
  const map = new Map<string, string>();
  const activeRows = annexureRowsOf(project as DraftoProject);
  const courtType = project.courtType || "SLP";
  const series = annexSeriesForProject(project);
  const numMap = annexureNumbering(activeRows, courtType);

  activeRows.forEach((r: any) => {
    (r.annexures || []).forEach((a: any) => {
      const num = numMap.get(a.id);
      if (num !== undefined) {
        map.set(a.id, formatAnnexureLabel(num, series, false));
      }
    });
  });

  let quoteSingleSpacing: boolean | undefined;
  let quoteItalics: boolean | undefined;
  let outputFontSizePt: number | undefined;
  let outputLineSpacing: number | undefined;
  let outputParaAfterPt: number | undefined;

  if (typeof localStorage !== "undefined") {
    try {
      const parsed = JSON.parse(localStorage.getItem("drafto-settings") || "{}");
      const isScWp = courtType === "WritPetitionSC" || courtType === "WritPetitionPIL";
      if (isScWp) {
        quoteSingleSpacing = (parsed?.scWpQuoteLineSpacing ?? parsed?.quoteLineSpacing) === "single";
        quoteItalics = parsed?.scWpQuoteItalics !== undefined ? parsed.scWpQuoteItalics !== false : parsed?.quoteItalics !== false;
        outputFontSizePt = parsed?.scWpOutputFontSizePt ?? parsed?.outputFontSizePt ?? 14;
        outputLineSpacing = parsed?.scWpOutputLineSpacing ?? parsed?.outputLineSpacing ?? 1.5;
        outputParaAfterPt = parsed?.scWpOutputParaAfterPt ?? parsed?.outputParaAfterPt ?? 12;
      } else if (courtType === "WritPetitionDHC" || courtType === "CustomCourt") {
        quoteSingleSpacing = parsed?.quoteLineSpacing === "single";
        quoteItalics = parsed?.quoteItalics !== false;
        outputFontSizePt = parsed?.wpOutputFontSizePt ?? 14;
        outputLineSpacing = parsed?.wpOutputLineSpacing ?? 1.5;
        outputParaAfterPt = parsed?.wpOutputParaAfterPt ?? 12;
      } else if (courtType === "OriginalApplicationCAT") {
        quoteSingleSpacing = parsed?.quoteLineSpacing === "single";
        quoteItalics = parsed?.quoteItalics !== false;
        outputFontSizePt = parsed?.oaOutputFontSizePt ?? 14;
        outputLineSpacing = parsed?.oaOutputLineSpacing ?? 1.5;
        outputParaAfterPt = parsed?.oaOutputParaAfterPt ?? 12;
      } else {
        quoteSingleSpacing = parsed?.quoteLineSpacing === "single";
        quoteItalics = parsed?.quoteItalics !== false;
        outputFontSizePt = parsed?.outputFontSizePt ?? 14;
        outputLineSpacing = parsed?.outputLineSpacing ?? 1.5;
        outputParaAfterPt = parsed?.outputParaAfterPt ?? 12;
      }
    } catch { /* ignore */ }
  }

  return {
    annexureLabelMap: map,
    headingSettings: getHeadingSettings(),
    quoteSingleSpacing,
    quoteItalics,
    outputFontSizePt,
    outputLineSpacing,
    outputParaAfterPt,
  };
}

let activeExportContext: DocxExportContext | null = null;

export function setDocxExportContext(ctx: DocxExportContext | null) {
  if (ctx && !ctx.headingSettings) {
    ctx.headingSettings = getHeadingSettings();
  }
  activeExportContext = ctx;
}
// Output formatting (mirrors Settings → Customize → Output Text Formatting), read
// at export time so the blockquote trailing space tracks the user's choices.
let exportOutputFontSizePt = 14;
let exportOutputLineSpacing = 1.5;
let exportOutputParaAfterPt = 12;

// Trailing space (twips) for the last paragraph of a single-spaced blockquote so
// that the visual gap to the next normal paragraph matches a normal-to-normal gap.
// A normal (L-spaced) paragraph carries extra leading of (L-1)×singleLineHeight
// below its last line; a single-spaced line has none, so we add that back on top
// of the normal after-paragraph spacing. singleLineHeight ≈ 1.15×fontSize.
function computeQuoteAfterTwips(): number {
    const afterTwips = exportOutputParaAfterPt * 20;          // 1pt = 20 twips
    const singleLineTwips = exportOutputFontSizePt * 20 * 1.15;
    const extraLeading = Math.max(0, exportOutputLineSpacing - 1) * singleLineTwips;
    return Math.round(afterTwips + extraLeading);
}

// A simple representation of a DOM node
interface SimpleNode {
    tagName: string;
    attributes: { [key: string]: string };
    children: (SimpleNode | string)[];
}

interface ParseResult {
    paragraphs: (Paragraph | Table)[];
    numbering: any[];
}

interface ParagraphSpacing {
    before?: number;
    after?: number;
    line?: number;
}

interface CompactListState {
    active: boolean;
    isFirst: boolean;
    isLast: boolean;
}

function applyCompactSpacing(
    targetProps: any,
    baseSpacing: ParagraphSpacing | undefined,
    compact: CompactListState | undefined,
) {
    if (!compact?.active) {
        if (baseSpacing) targetProps.spacing = baseSpacing;
        return;
    }
    const merged: ParagraphSpacing = { ...(baseSpacing ?? {}) };
    if (!compact.isFirst) merged.before = 0;
    if (!compact.isLast) {
        merged.after = 0;
        targetProps.contextualSpacing = true;
    }
    if (Object.keys(merged).length > 0) {
        targetProps.spacing = merged;
    }
}

// Decode HTML entities to their actual characters
function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&nbsp;/gi, ' ')
        .replace(/&ndash;/gi, '–')
        .replace(/&mdash;/gi, '—')
        .replace(/&lsquo;/gi, '‘')
        .replace(/&rsquo;/gi, '’')
        .replace(/&ldquo;/gi, '“')
        .replace(/&rdquo;/gi, '”')
        .replace(/&hellip;/gi, '…')
        .replace(/&sect;/gi, '§')
        .replace(/&para;/gi, '¶')
        .replace(/&bull;/gi, '•')
        .replace(/&deg;/gi, '°')
        .replace(/&copy;/gi, '©')
        .replace(/&reg;/gi, '®')
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
            const code = parseInt(hex, 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : _;
        })
        .replace(/&#(\d+);/g, (_, dec) => {
            const code = parseInt(dec, 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : _;
        })
        .replace(/&quot;/gi, '"')
        .replace(/&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&amp;/gi, '&');
}

// HTML void elements: they never have a closing tag, so the parser must not push
// them onto the open-tag stack (doing so misaligns every subsequent close tag).
const VOID_ELEMENTS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

// Cell margins (a.k.a. cell padding) for exported table cells, matching MS Word's
// default for a table inserted directly in Word: 0.08" (115 twips) left/right and
// none top/bottom. Without this the docx library leaves cells with no inset, so
// text sits flush against the borders — tighter than a Word-made table.
const WORD_DEFAULT_CELL_MARGINS = { top: 0, bottom: 0, left: 115, right: 115 };

// Approximate pixel width of the BadhiyaBox editor content area. Used only to
// reconstruct how much room a *fluid* (undragged) table column occupies relative
// to columns the user dragged to an explicit px width — the editor lays the table
// out at this width, so a fluid column shows (width − sized columns) of space.
const EDITOR_CONTENT_PX = 620;

// Process-wide seed for <ol> numbering references, so every parsed list gets a
// reference unique across ALL parseHtml calls (see the note in parseHtml).
let olRefSeed = 0;

// Basic HTML parser to create a tree structure
function htmlToTree(html: string): (SimpleNode | string)[] {
    const stack: SimpleNode[] = [];
    const root: SimpleNode = { tagName: 'root', attributes: {}, children: [] };
    stack.push(root);

    const tagRegex = /<(\/)?([a-zA-Z0-9]+)([^>]*)>/g;
    let lastIndex = 0;
    let match;

    while ((match = tagRegex.exec(html)) !== null) {
        const text = decodeHtmlEntities(html.substring(lastIndex, match.index));
        if (text) {
            stack[stack.length - 1].children.push(text);
        }

        const [fullMatch, isClosing, tagName, attrsStr] = match;
        const lowerTag = tagName.toLowerCase();
        const attributes: { [key: string]: string } = {};
        if (attrsStr) {
            attrsStr.trim().replace(/([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, (_, key, v1, v2) => {
                attributes[key] = v1 ?? v2 ?? '';
                return '';
            });
        }

        if (isClosing) {
            for (let sIdx = stack.length - 1; sIdx >= 1; sIdx--) {
                if (stack[sIdx].tagName === lowerTag) {
                    stack.length = sIdx;
                    break;
                }
            }
        } else {
            const newNode: SimpleNode = { tagName: lowerTag, attributes, children: [] };
            stack[stack.length - 1].children.push(newNode);
            // Void (self-closing) elements have no closing tag, so they must not be
            // pushed onto the stack. TipTap tables emit <colgroup><col>…</colgroup>;
            // an unclosed <col> previously corrupted the stack so the matching
            // </table> popped a <col> instead of the table, burying — and dropping —
            // every block that followed the table (e.g. text after a table in a box).
            if (!VOID_ELEMENTS.has(newNode.tagName) && !/\/\s*$/.test(attrsStr || '')) {
                stack.push(newNode);
            }
        }
        lastIndex = tagRegex.lastIndex;
    }

    const remainingText = decodeHtmlEntities(html.substring(lastIndex));
    if (remainingText) {
        stack[stack.length - 1].children.push(remainingText);
    }

    return root.children;
}

// Process the tree to create docx paragraphs and numbering configs
function treeToDocx(nodes: (SimpleNode | string)[], olCounterRef: { value: number }, listLevel = 0, inBlockquote = false, olRef?: string, spacing?: ParagraphSpacing, defaultNumbering?: { reference: string; level: number; claimed?: boolean }, exportHighlight = false, blockIndent?: { left: number }, olDepth = 0, compactState?: CompactListState): ParseResult {
    const result: ParseResult = { paragraphs: [], numbering: [] };

    // Buffer consecutive inline/string nodes so that loose inline content — e.g.
    // AI-proposed HTML that isn't wrapped in <p> — renders as ONE paragraph with
    // proper bold/italic runs, instead of one broken paragraph per fragment.
    // (Well-formed TipTap/toolbar content is all <p>/<ul>/… at this level, so the
    // buffer stays empty and behaviour is unchanged.)
    const INLINE_TAGS = new Set(['strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike', 'mark', 'span', 'a', 'sub', 'sup', 'code', 'br']);
    let inlineBuffer: (SimpleNode | string)[] = [];

    // True when the LAST emitted block is a table. A non-empty paragraph pushed
    // directly against a table hugs the bottom border in Word, so it gets 12pt
    // space-before for visual separation. A blank line the user left after the
    // table emits an empty paragraph first, which consumes the adjacency — the
    // rule then deliberately does nothing.
    const lastIsTable = () => result.paragraphs.length > 0 && result.paragraphs[result.paragraphs.length - 1] instanceof Table;
    const TABLE_GAP_BEFORE_TWIPS = 240; // 12pt

    const flushInline = () => {
        const plain = extractPlainText(inlineBuffer);
        if (!plain.trim()) { inlineBuffer = []; return; }
        const followsTable = lastIsTable();
        const converted = convertToSmartQuotes(plain);
        const runs = processInline(inlineBuffer, {}, converted, 0, exportHighlight).runs;
        const props: any = {
            children: runs.length ? runs : [new TextRun("")],
            style: "Normal",
            alignment: AlignmentType.JUSTIFIED,
        };
        if (inBlockquote) props.indent = { left: 720, right: 720 };
        else if (defaultNumbering?.claimed && !props.indent) props.indent = { left: blockIndent?.left ?? 720 };
        if (spacing) props.spacing = spacing;
        if (followsTable) props.spacing = { ...(props.spacing ?? {}), before: TABLE_GAP_BEFORE_TWIPS };
        if (defaultNumbering && !defaultNumbering.claimed) {
            props.numbering = { reference: defaultNumbering.reference, level: defaultNumbering.level };
            defaultNumbering.claimed = true;
        }
        result.paragraphs.push(new Paragraph(props));
        inlineBuffer = [];
    };

    nodes.forEach(node => {
        if (typeof node === 'string') { inlineBuffer.push(node); return; }
        if (node.tagName && INLINE_TAGS.has(node.tagName)) { inlineBuffer.push(node); return; }

        // A block-level node ends the current inline run.
        flushInline();

        const currentInBlockquote = inBlockquote || node.tagName === 'blockquote';
        let currentOlRef = olRef;

        switch (node.tagName) {
            case 'table': {
                // Build docx Table from <table> subtree
                const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
                const allBorders = { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder, insideH: cellBorder, insideV: cellBorder };

                // Collect all <tr> nodes (may be inside <tbody>/<thead>)
                const collectTr = (ns: (SimpleNode | string)[]): SimpleNode[] => {
                    const rows: SimpleNode[] = [];
                    ns.forEach(n => {
                        if (typeof n === 'string') return;
                        if (n.tagName === 'tr') rows.push(n);
                        else rows.push(...collectTr(n.children));
                    });
                    return rows;
                };

                // Per-column widths from the TipTap-emitted <colgroup>. A column the
                // user actually dragged is serialized as `<col style="width:Npx">`; an
                // untouched (fluid) column is `<col style="min-width:25px">` (the
                // cellMinWidth placeholder, NOT a real width). We must read ONLY the
                // real `width:` — matching `min-width` too made fluid columns collapse
                // to 25px in the export. Returns the px width, or null when fluid.
                const parseColWidths = (ns: (SimpleNode | string)[]): (number | null)[] => {
                    const cols: (number | null)[] = [];
                    const visit = (arr: (SimpleNode | string)[]) => {
                        arr.forEach(n => {
                            if (typeof n === 'string') return;
                            if (n.tagName === 'col') {
                                const style = n.attributes.style || '';
                                // `width:` not preceded by `-` (so `min-width:` is excluded).
                                const m = style.match(/(?<!-)\bwidth:\s*([\d.]+)px/);
                                const attr = parseFloat(n.attributes.width || '');
                                cols.push(m ? parseFloat(m[1]) : (isFinite(attr) ? attr : null));
                            } else if (n.tagName === 'colgroup') {
                                visit(n.children);
                            }
                        });
                    };
                    visit(ns);
                    return cols;
                };

                // Measured column ratios stamped by the editor (data-ratio on each
                // <col>): the column's rendered width ÷ the table's rendered width,
                // captured at serialization time (see annotateTableColRatios in
                // badhiya-box.tsx). When every column carries one, these ARE the
                // ground truth for proportions — the px/content heuristics below are
                // only the fallback for older saves and AI-written HTML.
                const parseColRatios = (ns: (SimpleNode | string)[]): (number | null)[] => {
                    const out: (number | null)[] = [];
                    const visit = (arr: (SimpleNode | string)[]) => {
                        arr.forEach(n => {
                            if (typeof n === 'string') return;
                            if (n.tagName === 'col') {
                                const r = parseFloat(n.attributes['data-ratio'] || '');
                                if (isFinite(r) && r > 0) {
                                    out.push(r);
                                } else {
                                    const style = n.attributes.style || '';
                                    const pct = style.match(/(?<!-)\bwidth:\s*([\d.]+)%/);
                                    out.push(pct ? parseFloat(pct[1]) / 100 : null);
                                }
                            } else if (n.tagName === 'colgroup') {
                                visit(n.children);
                            }
                        });
                    };
                    visit(ns);
                    return out;
                };

                const longestWord = (t: string): number =>
                    t.split(/\s+/).reduce((mx, w) => Math.max(mx, w.length), 0);

                const trNodes = collectTr(node.children);

                // Per-row cell metadata: the node, its colspan, text length and longest
                // single word (the last two drive content-proportional column sizing).
                const rowsData = trNodes.map(trNode =>
                    trNode.children
                        .filter((c): c is SimpleNode => typeof c !== 'string' && (c.tagName === 'td' || c.tagName === 'th'))
                        .map(cellNode => {
                            const span = Math.max(1, parseInt(cellNode.attributes.colspan || '1', 10) || 1);
                            const rowSpan = Math.max(1, parseInt(cellNode.attributes.rowspan || '1', 10) || 1);
                            const text = extractPlainText(cellNode.children).trim();
                            return { cellNode, span, rowSpan, textLen: text.length, word: longestWord(text) };
                        })
                );

                // Column count = widest row (summing colspans).
                const columnCount = rowsData.reduce(
                    (mx, cells) => Math.max(mx, cells.reduce((s, c) => s + c.span, 0)), 0,
                );

                // Per-column weight. If the user has dragged any column to an explicit
                // width, honour those px and let the remaining (fluid) columns split
                // the leftover of the editor's content width — mirroring how the editor
                // renders them (sized columns keep their px; fluid ones fill the rest).
                // Otherwise size each column by its heaviest content (longest of cell
                // text / longest word) so the busiest column is widest and words never
                // break mid-word.
                const manualCols = parseColWidths(node.children);
                const ratioCols = parseColRatios(node.children);
                const weights = new Array(columnCount).fill(0);
                const sizedCount = manualCols.filter((w): w is number => w != null).length;
                if (ratioCols.length === columnCount && ratioCols.every((r): r is number => r != null)) {
                    // Editor-measured ratios: reproduce the exact on-screen
                    // proportions at the docx table width.
                    for (let i = 0; i < columnCount; i++) weights[i] = ratioCols[i] as number;
                } else if (manualCols.length === columnCount && sizedCount > 0) {
                    const sumSized = manualCols.reduce((s, w) => s + (w ?? 0), 0);
                    const numFluid = columnCount - sizedCount;
                    // Reference editor content width (≈ BadhiyaBox width). Fluid columns
                    // share whatever px is left after the sized columns take their share.
                    const remaining = Math.max(0, EDITOR_CONTENT_PX - sumSized);
                    // The true editor width isn't serialized, and in wider editors (the
                    // WP workspace panels) the dragged columns can exceed the 620px
                    // reference — the old formula then collapsed every fluid column to a
                    // 40px sliver (one character wide in the export). When the leftover
                    // per fluid column is implausibly small the reference is clearly
                    // wrong: give each fluid column the average dragged width instead,
                    // which is roughly how an undragged column reads next to its sized
                    // siblings. Faithful behavior is kept whenever the leftover is real.
                    const MIN_FLUID_PX = 60;
                    const avgSized = sumSized / Math.max(1, sizedCount);
                    const fluidEach = numFluid > 0
                        ? (remaining / numFluid >= MIN_FLUID_PX
                            ? remaining / numFluid
                            : Math.max(MIN_FLUID_PX, avgSized))
                        : 0;
                    for (let i = 0; i < columnCount; i++) weights[i] = manualCols[i] ?? fluidEach;
                } else {
                    rowsData.forEach(cells => {
                        let col = 0;
                        cells.forEach(c => {
                            const share = Math.max(c.textLen, c.word) / c.span;
                            for (let k = 0; k < c.span && col + k < columnCount; k++) {
                                weights[col + k] = Math.max(weights[col + k], share);
                            }
                            col += c.span;
                        });
                    });
                }

                // Determine left indentation for the table:
                // When a table sits inside a list item (e.g., Grounds or nested list),
                // it should follow the left indent of that list rather than resetting to 0.
                const tableLeftIndentTwips = blockIndent?.left
                    ?? (listLevel > 0
                        ? (quoteListGeom.itemLeft ?? 720) + (listLevel - 1) * (quoteListGeom.itemStep ?? 360)
                        : (defaultNumbering ? (quoteListGeom.itemLeft ?? 720) : (currentInBlockquote ? 720 : 0)));

                // Normalise to dxa widths summing to a conservative usable width that
                // fits inside the page margins on both A4 and Letter. When indented,
                // subtract the left indent so internal column widths match the narrower table.
                const TABLE_TOTAL_TWIPS = Math.max(1000, 8200 - tableLeftIndentTwips);
                const sumW = weights.reduce((s, w) => s + w, 0);
                const colWidths: number[] = (columnCount === 0 || sumW === 0)
                    ? new Array(Math.max(1, columnCount)).fill(
                        columnCount > 0 ? Math.floor(TABLE_TOTAL_TWIPS / columnCount) : TABLE_TOTAL_TWIPS)
                    : weights.map(w => Math.max(360, Math.round((w / sumW) * TABLE_TOTAL_TWIPS)));

                const tableRows = rowsData.map(cells => {
                    let col = 0;
                    const docxCells = cells.map(c => {
                        // User-drawn tables in legal drafting require compact single line-spacing
                        // (240 twips = 1.0) with subtle padding (40 twips = 2pt after/before) rather than
                        // inheriting the bloated 1.5 line body spacing with 12pt paragraph gap.
                        const cellSpacing: ParagraphSpacing = {
                            line: 240, // 1.0 single line spacing
                            before: 30, // ~1.5pt space before
                            after: 30,  // ~1.5pt space after
                        };
                        const cellResult = treeToDocx(c.cellNode.children, olCounterRef, 0, false, undefined, cellSpacing, undefined, exportHighlight);
                        result.numbering.push(...cellResult.numbering);
                        // Ensure at least one paragraph in the cell
                        const cellChildren = cellResult.paragraphs.length > 0
                            ? cellResult.paragraphs
                            : [new Paragraph({ children: [new TextRun("")], spacing: cellSpacing })];
                        let widthDxa = 0;
                        for (let k = 0; k < c.span && col + k < colWidths.length; k++) widthDxa += colWidths[col + k];
                        col += c.span;
                        return new TableCell({
                            children: cellChildren as any,
                            borders: allBorders,
                            margins: { top: 60, bottom: 60, left: 115, right: 115 },
                            width: { size: widthDxa || Math.round(TABLE_TOTAL_TWIPS / Math.max(1, columnCount)), type: WidthType.DXA },
                            ...(c.span > 1 ? { columnSpan: c.span } : {}),
                            ...(c.rowSpan > 1 ? { rowSpan: c.rowSpan } : {}),
                        });
                    });
                    return new TableRow({ children: docxCells });
                });

                if (tableRows.length > 0) {
                    // In Word docx, table percentage width is relative to the page margin width
                    // (approx 8640 twips). If a table has an indent, 100% width extends past
                    // the right margin. To keep the right border aligned with the page margin:
                    // pct = ((8640 - tableLeftIndentTwips) / 8640) * 100%.
                    const tablePctWidth = tableLeftIndentTwips > 0
                        ? Math.max(10, Math.round(((8640 - tableLeftIndentTwips) / 8640) * 10000) / 100)
                        : 100;

                    result.paragraphs.push(new Table({
                        rows: tableRows,
                        width: { size: tablePctWidth, type: WidthType.PERCENTAGE },
                        ...(tableLeftIndentTwips > 0 ? { indent: { size: tableLeftIndentTwips, type: WidthType.DXA } } : {}),
                        layout: TableLayoutType.FIXED,
                        columnWidths: colWidths,
                    }));
                }
                break;
            }
            case 'p':
                let alignment: AlignmentType = AlignmentType.JUSTIFIED;
                if (node.attributes.style?.includes('text-align: center')) alignment = AlignmentType.CENTER;
                if (node.attributes.style?.includes('text-align: right')) alignment = AlignmentType.RIGHT;
                if (node.attributes.style?.includes('text-align: left')) alignment = AlignmentType.LEFT;
                
                // Extract plain text, convert quotes, then process with formatting
                const plainText = extractPlainText(node.children);
                const convertedText = convertToSmartQuotes(plainText);
                
                const paragraphProps: any = {
                    children: processInline(node.children, {}, convertedText, 0, exportHighlight).runs,
                    alignment: alignment,
                    style: "Normal",
                };
                if (currentInBlockquote) {
                    paragraphProps.indent = { left: 720, right: 720 };
                } else if (blockIndent) {
                    // A paragraph carried inside a list item — the second and
                    // later paragraphs of one fact, say — lines up with the
                    // item's own text rather than sliding back to the margin.
                    paragraphProps.indent = { left: blockIndent.left };
                } else if (defaultNumbering?.claimed) {
                    // Multi-paragraph grounds or facts: continuation paragraphs
                    // must indent flush under the numbered first line rather
                    // than receiving an erroneous second number.
                    paragraphProps.indent = { left: blockIndent?.left ?? (quoteListGeom.itemLeft ?? 720) };
                }
                applyCompactSpacing(paragraphProps, spacing, compactState);
                // 12pt space-before when non-whitespace text sits directly against
                // the preceding table (an intervening blank <p> suppresses this).
                if (plainText.trim() && lastIsTable()) {
                    paragraphProps.spacing = { ...(paragraphProps.spacing ?? {}), before: TABLE_GAP_BEFORE_TWIPS };
                }
                if (defaultNumbering && !defaultNumbering.claimed && !paragraphProps.numbering) {
                    paragraphProps.numbering = { reference: defaultNumbering.reference, level: defaultNumbering.level };
                    defaultNumbering.claimed = true;
                }
                result.paragraphs.push(new Paragraph(paragraphProps));
                break;
            case 'h1':
            case 'h2':
            case 'h3':
            case 'h4':
            case 'h5':
            case 'h6': {
                let hAlign: AlignmentType = AlignmentType.JUSTIFIED;
                if (node.attributes.style?.includes('text-align: left')) hAlign = AlignmentType.LEFT;
                if (node.attributes.style?.includes('text-align: center')) hAlign = AlignmentType.CENTER;
                if (node.attributes.style?.includes('text-align: right')) hAlign = AlignmentType.RIGHT;
                if (node.attributes.style?.includes('text-align: justify')) hAlign = AlignmentType.JUSTIFIED;

                const hPlainText = extractPlainText(node.children);
                const hConverted = convertToSmartQuotes(hPlainText);

                const levelNum = parseInt(node.tagName.substring(1), 10) || 1;
                const hKey = (levelNum <= 3 ? `h${levelNum}` : 'h3') as 'h1' | 'h2' | 'h3';
                const currentHeadingSettings = activeExportContext?.headingSettings || getHeadingSettings();
                const hConfig = currentHeadingSettings[hKey];

                const baseHStyle: any = {
                    bold: hConfig.bold,
                    italics: hConfig.italics,
                    ...(hConfig.underline ? { underline: { type: UnderlineType.SINGLE } } : {}),
                    ...(hConfig.smallCaps ? { smallCaps: true } : {}),
                    ...(hConfig.allCaps ? { allCaps: true } : {}),
                };

                const hParagraphProps: any = {
                    children: processInline(node.children, baseHStyle, hConverted, 0, exportHighlight).runs,
                    alignment: hAlign,
                    style: "Normal",
                    keepNext: true,
                    spacing: {
                        before: 240,
                        after: 120,
                    },
                };
                result.paragraphs.push(new Paragraph(hParagraphProps));
                break;
            }
            case 'blockquote': {
                // A quoted block is rendered as: the entire block wrapped in a
                // single pair of smart quotes, fully italicised, with an optional
                // forced single line spacing (+18pt after the last paragraph).
                // TipTap emits <blockquote><p>…</p><p>…</p></blockquote>, and may also
                // contain nested lists (<ol>/<ul>), tables (<table>), headings, or
                // nested <blockquote> elements. Preserve all non-<p> block children in
                // document order instead of dropping them.
                const RICH_QUOTE_BLOCKS = ['ul', 'ol', 'table', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
                const hasRichBlocks = node.children.some(
                    (c): c is SimpleNode => typeof c !== 'string' && RICH_QUOTE_BLOCKS.includes(c.tagName)
                );

                const quotePNodes = !hasRichBlocks
                    ? node.children.filter((c): c is SimpleNode => typeof c !== 'string' && c.tagName === 'p')
                    : [];
                const blockChildSets: (SimpleNode | string)[][] =
                    quotePNodes.length > 0 ? quotePNodes.map(p => p.children) : [node.children];

                // Don't double up quotes the user already typed at a boundary.
                // Strict check on the trimmed first/last char of the whole block.
                const blockFullText = (hasRichBlocks
                    ? extractPlainText(node.children)
                    : blockChildSets.map(cs => extractPlainText(cs)).join('')
                ).trim();
                const leadingQuoteChars = ['"', '“', "'", '‘'];   // " " ' '
                const trailingQuoteChars = ['"', '”', "'", '’'];  // " " ' '
                const singleQuoteChars = ["'", '‘', '’'];          // ' ' '
                const firstChar = blockFullText[0];
                const lastChar = blockFullText[blockFullText.length - 1];
                const hasLeadingQuote = blockFullText.length > 0 && leadingQuoteChars.includes(firstChar);
                const hasTrailingQuote = blockFullText.length > 0 && trailingQuoteChars.includes(lastChar);

                let wrapOpen = SMART_OPEN_QUOTE;
                let wrapClose = SMART_CLOSE_QUOTE;
                if (hasLeadingQuote && !hasTrailingQuote && singleQuoteChars.includes(firstChar)) {
                    wrapClose = '’';
                } else if (hasTrailingQuote && !hasLeadingQuote && singleQuoteChars.includes(lastChar)) {
                    wrapOpen = '‘';
                }

                const emphasisLabel = normaliseEmphasisLabel(node.attributes['data-emphasis']);

                const effectiveListLevel = listLevel > 0
                    ? listLevel
                    : (defaultNumbering ? defaultNumbering.level + 1 : 0);
                const quoteLeftIndent = effectiveListLevel > 0
                    ? (quoteListGeom.base + effectiveListLevel * quoteListGeom.step + 360)
                    : 720;

                const emitQuoteParagraph = (
                    childSet: (SimpleNode | string)[],
                    styleAttr: string,
                    isFirst: boolean,
                    isLast: boolean,
                    extraInlineStyle?: { bold?: boolean }
                ) => {
                    let quoteAlignment: AlignmentType = AlignmentType.JUSTIFIED;
                    if (styleAttr.includes('text-align: center')) quoteAlignment = AlignmentType.CENTER;
                    if (styleAttr.includes('text-align: right')) quoteAlignment = AlignmentType.RIGHT;
                    if (styleAttr.includes('text-align: left')) quoteAlignment = AlignmentType.LEFT;

                    const quotePlainText = extractPlainText(childSet);
                    const quoteConvertedText = convertToSmartQuotes(quotePlainText);
                    const runs = processInline(
                        childSet,
                        { italics: exportQuoteItalics, ...(extraInlineStyle || {}) },
                        quoteConvertedText,
                        0,
                        exportHighlight
                    ).runs;

                    if (isFirst && !hasLeadingQuote) runs.unshift(new TextRun({ text: wrapOpen, italics: exportQuoteItalics }));
                    if (isLast && !hasTrailingQuote) runs.push(new TextRun({ text: wrapClose, italics: exportQuoteItalics }));

                    const quoteParaProps: any = {
                        children: runs.length > 0 ? runs : [new TextRun({ text: '', italics: exportQuoteItalics })],
                        alignment: quoteAlignment,
                        style: "Normal",
                        indent: { left: quoteLeftIndent, right: 720 },
                    };

                    if (exportQuoteSingleSpacing) {
                        quoteParaProps.spacing = { line: 240, lineRule: LineRuleType.AUTO };
                        if (isLast && !emphasisLabel) quoteParaProps.spacing = { ...quoteParaProps.spacing, after: computeQuoteAfterTwips() };
                    } else if (spacing) {
                        quoteParaProps.spacing = spacing;
                    }

                    result.paragraphs.push(new Paragraph(quoteParaProps));
                };

                if (!hasRichBlocks) {
                    blockChildSets.forEach((childSet, idx) => {
                        emitQuoteParagraph(
                            childSet,
                            quotePNodes[idx]?.attributes.style || '',
                            idx === 0,
                            idx === blockChildSets.length - 1
                        );
                    });
                } else {
                    const orderedChildren = node.children.filter(
                        (c) => typeof c !== 'string' || c.trim().length > 0
                    );
                    const quoteChildSpacing: ParagraphSpacing | undefined = exportQuoteSingleSpacing
                        ? { line: 240 }
                        : spacing;

                    orderedChildren.forEach((child, idx) => {
                        const isFirst = idx === 0;
                        const isLast = idx === orderedChildren.length - 1;
                        if (typeof child === 'string') {
                            emitQuoteParagraph([child], '', isFirst, isLast);
                        } else if (child.tagName === 'p') {
                            emitQuoteParagraph(child.children, child.attributes.style || '', isFirst, isLast);
                        } else if (/^h[1-6]$/.test(child.tagName)) {
                            emitQuoteParagraph(child.children, child.attributes.style || '', isFirst, isLast, { bold: true });
                        } else {
                            // Preserve <ol>, <ul>, <table>, and nested <blockquote> intact in document order
                            const nestedResult = treeToDocx(
                                [child],
                                olCounterRef,
                                listLevel,
                                true,
                                undefined,
                                quoteChildSpacing,
                                undefined,
                                exportHighlight,
                                { left: quoteLeftIndent }
                            );
                            result.paragraphs.push(...nestedResult.paragraphs);
                            result.numbering.push(...nestedResult.numbering);
                        }
                    });
                }

                // "(emphasis supplied)" and the like: the user's own note about
                // emphasis in the extract. It sits OUTSIDE the closing quotation
                // mark, on its own line, ranged right to the same right indent as
                // the quote — and it closes the block, so the gap to whatever
                // follows is measured from the label.
                if (emphasisLabel) {
                    const labelProps: any = {
                        children: [new TextRun({ text: `(${emphasisLabel})` })],
                        alignment: AlignmentType.RIGHT,
                        style: "Normal",
                        indent: { left: quoteLeftIndent, right: 720 },
                    };
                    if (exportQuoteSingleSpacing) {
                        labelProps.spacing = { line: 240, lineRule: LineRuleType.AUTO, after: computeQuoteAfterTwips() };
                    } else if (spacing) {
                        labelProps.spacing = spacing;
                    }
                    result.paragraphs.push(new Paragraph(labelProps));
                }
                break;
            }
            case 'ul': {
                const bulletType = node.attributes['data-bullet'] || 'disc';
                let activeUlRef: string | undefined = undefined;
                if (bulletType === 'dash' || bulletType === 'square') {
                    activeUlRef = `bullet-${bulletType}-${olCounterRef.value++}`;
                    const bulletChar = bulletType === 'dash' ? '–' : '▪';
                    result.numbering.push({
                        reference: activeUlRef,
                        levels: [0, 1, 2, 3, 4].map(level => ({
                            level,
                            format: LevelFormat.BULLET,
                            text: bulletChar,
                            alignment: AlignmentType.START,
                        })),
                    });
                }
                const startsCompact = !compactState?.active && node.attributes['data-compact'] === 'true';
                const isCompact = Boolean(compactState?.active || startsCompact);
                if (!isCompact) {
                    const ulResult = treeToDocx(node.children, olCounterRef, listLevel + 1, currentInBlockquote, activeUlRef, spacing, defaultNumbering, exportHighlight, undefined, 0, undefined);
                    result.paragraphs.push(...ulResult.paragraphs);
                    result.numbering.push(...ulResult.numbering);
                } else {
                    const activeIndices: number[] = [];
                    node.children.forEach((c, idx) => {
                        if (typeof c === 'string') {
                            if (c.trim().length > 0) activeIndices.push(idx);
                        } else {
                            activeIndices.push(idx);
                        }
                    });
                    const firstIdx = activeIndices[0] ?? 0;
                    const lastIdx = activeIndices[activeIndices.length - 1] ?? 0;
                    for (const idx of activeIndices) {
                        const childCompact: CompactListState = {
                            active: true,
                            isFirst: (startsCompact || Boolean(compactState?.isFirst)) && idx === firstIdx,
                            isLast: (startsCompact || Boolean(compactState?.isLast)) && idx === lastIdx,
                        };
                        const ulResult = treeToDocx([node.children[idx]], olCounterRef, listLevel + 1, currentInBlockquote, activeUlRef, spacing, defaultNumbering, exportHighlight, undefined, 0, childCompact);
                        result.paragraphs.push(...ulResult.paragraphs);
                        result.numbering.push(...ulResult.numbering);
                    }
                }
                break;
            }
            case 'ol': {
                let activeOlRef = olRef;
                let nextOlDepth = olDepth;
                const hasExplicitRegime = !!node.attributes['data-regime'];
                const isUnderUl = !activeOlRef || activeOlRef.startsWith('bullet-');
                // Create a new numbering definition if:
                // 1. Top-level list (listLevel === 0)
                // 2. Nested under a <ul> where activeOlRef is unset or a bullet ref
                // 3. Has an explicit data-regime chosen by user
                if (listLevel === 0 || isUnderUl || hasExplicitRegime) {
                    const regime = listRegime(node.attributes['data-regime']);
                    const isExplicit = hasExplicitRegime;
                    activeOlRef = `${isExplicit ? 'olx' : 'ol'}-${olCounterRef.value++}`;
                    const startAt = Math.max(1, parseInt(node.attributes.start || '1', 10) || 1);
                    result.numbering.push({
                        reference: activeOlRef,
                        levels: regime.levels.map((format, level) => ({
                            level,
                            format,
                            text: regime.isParenthetical ? `(%${level + 1})` : `%${level + 1}.`,
                            alignment: AlignmentType.START,
                            ...(level === 0 ? { start: startAt } : {}),
                        })),
                    });
                    nextOlDepth = 0;
                } else {
                    nextOlDepth = olDepth + 1;
                }
                const startsCompact = !compactState?.active && node.attributes['data-compact'] === 'true';
                const isCompact = Boolean(compactState?.active || startsCompact);
                if (!isCompact) {
                    const olResult = treeToDocx(node.children, olCounterRef, listLevel + 1, currentInBlockquote, activeOlRef, spacing, defaultNumbering, exportHighlight, undefined, nextOlDepth, undefined);
                    result.paragraphs.push(...olResult.paragraphs);
                    result.numbering.push(...olResult.numbering);
                } else {
                    const activeIndices: number[] = [];
                    node.children.forEach((c, idx) => {
                        if (typeof c === 'string') {
                            if (c.trim().length > 0) activeIndices.push(idx);
                        } else {
                            activeIndices.push(idx);
                        }
                    });
                    const firstIdx = activeIndices[0] ?? 0;
                    const lastIdx = activeIndices[activeIndices.length - 1] ?? 0;
                    for (const idx of activeIndices) {
                        const childCompact: CompactListState = {
                            active: true,
                            isFirst: (startsCompact || Boolean(compactState?.isFirst)) && idx === firstIdx,
                            isLast: (startsCompact || Boolean(compactState?.isLast)) && idx === lastIdx,
                        };
                        const olResult = treeToDocx([node.children[idx]], olCounterRef, listLevel + 1, currentInBlockquote, activeOlRef, spacing, defaultNumbering, exportHighlight, undefined, nextOlDepth, childCompact);
                        result.paragraphs.push(...olResult.paragraphs);
                        result.numbering.push(...olResult.numbering);
                    }
                }
                break;
            }
            case 'li': {
                // The item's first paragraph is its own (numbered) text; nested
                // lists, quotes, TABLES and any FURTHER paragraphs are emitted
                // after it as their own blocks, unnumbered, at the item's level.
                //
                // Tables and second paragraphs used to be flattened into the
                // item's text, which is how a List-of-Dates entry with more than
                // one paragraph — or a table — arrived in the Facts as one
                // run-on sentence.
                const BLOCK_TAGS = ['ul', 'ol', 'blockquote', 'table'];
                const leadChildren: (SimpleNode | string)[] = [];
                const blockChildren: SimpleNode[] = [];
                let leadParagraphTaken = false;
                for (const child of node.children) {
                    if (typeof child === 'string') { leadChildren.push(child); continue; }
                    if (BLOCK_TAGS.includes(child.tagName)) { blockChildren.push(child); continue; }
                    if (child.tagName === 'p') {
                        // The first paragraph is the numbered line; the rest follow it.
                        if (!leadParagraphTaken && blockChildren.length === 0) {
                            leadParagraphTaken = true;
                            leadChildren.push(child);
                        } else {
                            blockChildren.push(child);
                        }
                        continue;
                    }
                    (leadParagraphTaken || blockChildren.length ? blockChildren : leadChildren).push(child as any);
                }

                // Extract plain text, convert quotes, then process with formatting
                const liPlainText = extractPlainText(leadChildren);
                const liConvertedText = convertToSmartQuotes(liPlainText);
                const listItemChildren = processInline(leadChildren, {}, liConvertedText, 0, exportHighlight).runs;
                const hasLead = liConvertedText.trim().length > 0;

                // docx numbering definitions cover levels 0-4 (5 visible levels);
                // clamp defensively in case an older doc nested deeper.
                const markerLevel = Math.min(listLevel - 1, 4);

                if (hasLead || blockChildren.length === 0) {
                     const listParaProps: any = {
                        children: listItemChildren.length > 0 ? listItemChildren : [new TextRun("")], // handle empty li
                        style: "Normal"
                     };

                     if (listLevel > 0) {
                         const itemLeft = quoteListGeom.itemLeft ?? 720;
                         const itemStep = quoteListGeom.itemStep ?? 360;
                         const itemHanging = quoteListGeom.itemHanging ?? 360;
                         const indentValue = itemLeft + (listLevel - 1) * itemStep;
                         const hangingValue = itemHanging + (listLevel > 1 ? (listLevel - 1) * 180 : 0);
                         // `hanging` must live inside `indent` (a positive twip value); a
                         // top-level `hanging` prop is ignored by the docx library, which
                         // is why wrapped list lines previously slid back under the number.
                         listParaProps.indent = { left: indentValue, hanging: hangingValue };
                         listParaProps.tabStops = [
                             { type: TabStopType.LEFT, position: indentValue }
                         ];
                     }

                     if (currentOlRef) {
                         const numberingLevel = Math.min(olDepth, 4);
                         listParaProps.numbering = { reference: currentOlRef, level: numberingLevel };
                     } else {
                         listParaProps.bullet = { level: markerLevel };
                     }

                     if (currentInBlockquote && !listParaProps.indent) {
                        listParaProps.indent = { left: 720, right: 720 };
                     }

                     const leadCompact: CompactListState | undefined = compactState?.active
                        ? { active: true, isFirst: compactState.isFirst, isLast: compactState.isLast && blockChildren.length === 0 }
                        : undefined;
                     applyCompactSpacing(listParaProps, spacing, leadCompact);

                     result.paragraphs.push(new Paragraph(listParaProps));
                }

                // Emit block children (quotes, nested lists) in document order, at the
                // item's level. Quotes are never numbered; an unnumbered quote doesn't
                // reference the list numbering, so the count of real items never skips.
                // Continuation paragraphs take the item's own text indent; nested
                // lists and quotes work out their own from the level, so they are
                // left alone.
                const itemTextIndent = listLevel > 0
                    ? { left: (quoteListGeom.itemLeft ?? 720) + (listLevel - 1) * (quoteListGeom.itemStep ?? 360) }
                    : undefined;
                blockChildren.forEach((bc, bIdx) => {
                    const bcCompact: CompactListState | undefined = compactState?.active
                        ? {
                            active: true,
                            isFirst: !hasLead && compactState.isFirst && bIdx === 0,
                            isLast: compactState.isLast && bIdx === blockChildren.length - 1,
                        }
                        : undefined;
                    const childResult = treeToDocx(
                        [bc], olCounterRef, listLevel, currentInBlockquote, currentOlRef, spacing, undefined, exportHighlight,
                        (bc.tagName === 'p' || bc.tagName === 'table') ? itemTextIndent : undefined,
                        olDepth,
                        bcCompact,
                    );
                    result.paragraphs.push(...childResult.paragraphs);
                    result.numbering.push(...childResult.numbering);
                });
                break;
            }
            default:
                 const defaultResult = treeToDocx(node.children, olCounterRef, listLevel, currentInBlockquote, olRef, spacing, defaultNumbering, exportHighlight, blockIndent, olDepth, compactState);
                 result.paragraphs.push(...defaultResult.paragraphs);
                 result.numbering.push(...defaultResult.numbering);
        }
    });

    // Flush any trailing inline run.
    flushInline();

    return result;
}


// Extract plain text from nodes (ignoring formatting) to determine quote context
function extractPlainText(nodes: (SimpleNode | string)[]): string {
    let text = '';
    nodes.forEach(node => {
        if (typeof node === 'string') {
            text += node;
        } else if (typeof node === 'object' && node.tagName) {
            if (node.tagName === 'br') {
                text += '\n';
            } else {
                text += extractPlainText(node.children);
            }
        }
    });
    return text;
}

// Process inline elements like strong, em, u
// fullText: the complete plain text (with smart quotes already converted) for context
// offset: current position in the fullText
function processInline(nodes: (SimpleNode | string)[], currentStyle = {}, fullText = '', offset = 0, exportHighlight = false): { runs: TextRun[], offset: number } {
    let runs: TextRun[] = [];
    let currentOffset = offset;
    
    nodes.forEach(node => {
        if (typeof node === 'string') {
            const length = node.length;
            const convertedText = fullText.substring(currentOffset, currentOffset + length);
            runs.push(new TextRun({ text: convertedText, ...currentStyle }));
            currentOffset += length;
        } else if (typeof node === 'object' && node.tagName) {
            if (node.attributes['data-type'] === 'annexure-badge' || node.attributes['data-annexure-id'] || node.tagName === 'annexure-badge') {
                const annexId = node.attributes['data-annexure-id'];
                const dynamicLabel = annexId && activeExportContext?.annexureLabelMap?.get(annexId);
                const badgeText = dynamicLabel || node.attributes['data-fallback-label'] || extractPlainText(node.children) || 'Annexure';
                runs.push(new TextRun({ text: badgeText, ...currentStyle, bold: true }));
                currentOffset += extractPlainText(node.children).length;
                return;
            }
            let style = { ...currentStyle };
            switch (node.tagName) {
                case 'strong':
                case 'b':
                    style = { ...style, bold: true };
                    break;
                case 'em':
                case 'i':
                    style = { ...style, italics: true };
                    break;
                case 'u':
                    style = { ...style, underline: { type: UnderlineType.SINGLE } };
                    break;
                case 's':
                case 'del':
                case 'strike':
                    style = { ...style, strike: true };
                    break;
                case 'sub':
                    style = { ...style, subScript: true };
                    break;
                case 'sup':
                    style = { ...style, superScript: true };
                    break;
                case 'mark':
                    if (exportHighlight) {
                        // Prefer data-color (always hex); fallback to hex in style (RGB may appear after browser re-serialization)
                        const dataColor = node.attributes['data-color'];
                        const styleHex = node.attributes.style?.match(/background-color:\s*(#[0-9a-fA-F]{6})/)?.[1];
                        const hexColor = /^#[0-9a-fA-F]{6}$/i.test(dataColor ?? '') ? dataColor : styleHex;
                        if (hexColor) {
                            style = { ...style, shading: { type: ShadingType.CLEAR, color: 'auto', fill: hexColor.replace('#', '').toUpperCase() } };
                        }
                    }
                    break;
                case 'br':
                    runs.push(new TextRun({ break: 1, ...style}));
                    currentOffset += 1; // Account for \n in fullText
                    return; // Continue to next node
            }
            if (node.tagName !== 'br') {
                const result = processInline(node.children, style, fullText, currentOffset, exportHighlight);
                runs.push(...result.runs);
                currentOffset = result.offset;
            }
        }
    });
    return { runs, offset: currentOffset };
}


export function parseHtml(html: string, spacing?: ParagraphSpacing, defaultNumbering?: { reference: string; level: number }, listGeom?: ListGeom): ParseResult {
    // Always reset (never leak the previous caller's geometry).
    quoteListGeom = listGeom ?? DEFAULT_LIST_GEOM;
    const emptyResult: ParseResult = { paragraphs: [new Paragraph("")], numbering: [] };
    if (!html || !html.trim()) return emptyResult;

    // Read exportHighlight and formatting options (activeExportContext wins per property, else localStorage)
    let exportHighlight = false;
    let parsedSettings: any = null;
    if (typeof localStorage !== 'undefined') {
        try {
            const stored = localStorage.getItem('drafto-settings');
            parsedSettings = stored ? JSON.parse(stored) : null;
            exportHighlight = parsedSettings?.exportHighlight === true;
        } catch { /* ignore */ }
    }
    exportQuoteSingleSpacing = activeExportContext?.quoteSingleSpacing ?? (parsedSettings?.quoteLineSpacing === 'single');
    exportQuoteItalics = activeExportContext?.quoteItalics ?? (parsedSettings?.quoteItalics !== false);
    exportOutputFontSizePt = activeExportContext?.outputFontSizePt ?? parsedSettings?.outputFontSizePt ?? 14;
    exportOutputLineSpacing = activeExportContext?.outputLineSpacing ?? parsedSettings?.outputLineSpacing ?? 1.5;
    exportOutputParaAfterPt = activeExportContext?.outputParaAfterPt ?? parsedSettings?.outputParaAfterPt ?? 12;

    // The <ol> reference counter continues across parseHtml calls (module-level
    // seed) instead of restarting at 0 per call. A document is assembled from
    // MANY parseHtml calls (one per rich-text field / list item), and per-call
    // counting gave every field's first list the same "ol-0" reference — in
    // docx one reference is ONE numbering instance, so Word silently CONTINUED
    // the count across unrelated lists: a list showing "1., 2." in the editor
    // printed as "2., 3." because some earlier field's list had consumed "1.".
    const olCounterRef = { value: olRefSeed };
    const sanitizedHtml = html.replace(/\n/g, '');

    const tree = htmlToTree(sanitizedHtml);
    const docxResult = treeToDocx(tree, olCounterRef, 0, false, undefined, spacing, defaultNumbering, exportHighlight);
    olRefSeed = olCounterRef.value;
    
    if (docxResult.paragraphs.length === 0 && !docxResult.numbering.length) {
      const plainText = html.replace(/<[^>]+>/g, '').trim();
      if (plainText) {
        const paraProps: any = { children: [new TextRun(convertToSmartQuotes(plainText))] };
        if (spacing) {
            paraProps.spacing = spacing;
        }
        if (defaultNumbering) {
            paraProps.numbering = defaultNumbering;
        }
        return { paragraphs: [new Paragraph(paraProps)], numbering: [] };
      }
    }
    return docxResult;
}
