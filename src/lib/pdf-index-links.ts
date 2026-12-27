import { PDFDocument, PDFName, PDFArray, PDFDict, PDFNumber } from "pdf-lib";

export interface IndexLinkTarget {
  /** Human-readable entry text (e.g. "Synopsis and List of Dates", "Annexure P-1") */
  label: string;
  /** 0-based page index in the final merged PDF to jump to */
  pageIndex: number;
  /** Optional stamped page label (e.g. "12" or "A" or "A1") shown in the Pages column */
  pageLabel?: string | number;
  /** Optional 1-based Serial No. (S. No.) in the Index table for exact deterministic matching */
  sNo?: number;
}

interface TextItemBox {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RowBand {
  yBottom: number;
  yTop: number;
  xMin: number;
  xMax: number;
  items: TextItemBox[];
}

type Matrix = [number, number, number, number, number, number];

function mulMatrix(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/**
 * Extracts horizontal table border Y-coordinates from a pdf.js page operator list.
 * Word and LibreOffice both emit table row borders as wide thin rectangles or
 * horizontal moveTo/lineTo path segments inside OPS.constructPath / OPS.rectangle.
 */
async function extractTableRowBands(
  pdfjsPage: any,
  OPS: any,
  pageW: number,
  pageH: number
): Promise<{ yBottom: number; yTop: number; xMin: number; xMax: number }[]> {
  try {
    const opList = await pdfjsPage.getOperatorList();
    const fnArray: number[] = opList.fnArray || [];
    const argsArray: any[] = opList.argsArray || [];

    const stack: Matrix[] = [];
    let ctm: Matrix = [1, 0, 0, 1, 0, 0];
    // Word exports table borders per-cell as separate thin filled rectangles
    // (each spanning one column, e.g. 26pt..190pt wide and 0.48pt tall).
    // Collect ALL horizontal segments >= 10pt wide and merge segments sharing
    // the same Y (±2.5pt) to reconstruct full-width table row borders!
    const hLines: { y: number; xMin: number; xMax: number }[] = [];

    const recordSegment = (x1: number, y1: number, x2: number, y2: number) => {
      const [tx1, ty1] = applyMatrix(ctm, x1, y1);
      const [tx2, ty2] = applyMatrix(ctm, x2, y2);
      const dx = Math.abs(tx2 - tx1);
      const dy = Math.abs(ty2 - ty1);
      if (dx >= 10 && dy <= 4.5) {
        hLines.push({
          y: (ty1 + ty2) / 2,
          xMin: Math.min(tx1, tx2),
          xMax: Math.max(tx1, tx2),
        });
      }
    };

    const recordRect = (rx: number, ry: number, rw: number, rh: number) => {
      const [x1, y1] = applyMatrix(ctm, rx, ry);
      const [x2, y2] = applyMatrix(ctm, rx + rw, ry + rh);
      const dx = Math.abs(x2 - x1);
      const dy = Math.abs(y2 - y1);
      if (dx >= 10) {
        if (dy <= 4.5) {
          // Thin horizontal rule drawn as a filled rectangle (Word's default cell border)
          hLines.push({ y: (y1 + y2) / 2, xMin: Math.min(x1, x2), xMax: Math.max(x1, x2) });
        } else if (dx >= pageW * 0.30 && dy <= pageH * 0.65) {
          // Stroked table cell/row bounding rectangle — top & bottom edges are row borders
          const xMin = Math.min(x1, x2);
          const xMax = Math.max(x1, x2);
          hLines.push({ y: Math.min(y1, y2), xMin, xMax });
          hLines.push({ y: Math.max(y1, y2), xMin, xMax });
        }
      }
    };

    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) {
        stack.push([...ctm] as Matrix);
      } else if (fn === OPS.restore) {
        if (stack.length) ctm = stack.pop()!;
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = mulMatrix(ctm, args as Matrix);
      } else if (fn === OPS.rectangle && Array.isArray(args) && args.length >= 4) {
        recordRect(args[0], args[1], args[2], args[3]);
      } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
        const subOps: number[] = args[0] || [];
        const coords: number[] = args[1] || [];
        let ci = 0;
        let curX = 0;
        let curY = 0;
        for (const sop of subOps) {
          if (sop === OPS.moveTo) {
            curX = coords[ci++];
            curY = coords[ci++];
          } else if (sop === OPS.lineTo) {
            const nx = coords[ci++];
            const ny = coords[ci++];
            recordSegment(curX, curY, nx, ny);
            curX = nx;
            curY = ny;
          } else if (sop === OPS.curveTo) {
            ci += 4;
            curX = coords[ci++];
            curY = coords[ci++];
          } else if (sop === OPS.curveTo2 || sop === OPS.curveTo3) {
            ci += 2;
            curX = coords[ci++];
            curY = coords[ci++];
          } else if (sop === OPS.rectangle) {
            const rx = coords[ci++];
            const ry = coords[ci++];
            const rw = coords[ci++];
            const rh = coords[ci++];
            recordRect(rx, ry, rw, rh);
          }
        }
      }
    }

    if (hLines.length < 2) return [];

    // Cluster horizontal segments with nearly identical Y (±2.5 pt) and merge
    // per-cell segments into full-width horizontal table borders.
    hLines.sort((a, b) => b.y - a.y);
    const rawClusters: { y: number; xMin: number; xMax: number; count: number }[] = [];
    for (const hl of hLines) {
      const last = rawClusters[rawClusters.length - 1];
      if (last && Math.abs(last.y - hl.y) <= 2.5) {
        last.y = (last.y * last.count + hl.y) / (last.count + 1);
        last.xMin = Math.min(last.xMin, hl.xMin);
        last.xMax = Math.max(last.xMax, hl.xMax);
        last.count++;
      } else {
        rawClusters.push({ y: hl.y, xMin: hl.xMin, xMax: hl.xMax, count: 1 });
      }
    }

    // Keep only full-width table row borders (skip partial column-span sub-headers
    // like the inner divider between "Page Nos." and "Part 1 / Part 2"!)
    const clusters = rawClusters.filter((c) => (c.xMax - c.xMin) >= pageW * 0.48);
    if (clusters.length < 2) return [];

    // Build consecutive vertical bands (top-to-bottom), using the full table X-span
    // across all borders so narrow S.No. / Page columns are always included.
    const tableXMin = Math.min(...clusters.map((c) => c.xMin));
    const tableXMax = Math.max(...clusters.map((c) => c.xMax));
    const bands: { yBottom: number; yTop: number; xMin: number; xMax: number }[] = [];
    for (let i = 0; i < clusters.length - 1; i++) {
      const yTop = clusters[i].y;
      const yBottom = clusters[i + 1].y;
      const height = yTop - yBottom;
      if (height >= 10 && height <= pageH * 0.55) {
        bands.push({
          yBottom,
          yTop,
          xMin: tableXMin,
          xMax: tableXMax,
        });
      }
    }
    return bands;
  } catch {
    return [];
  }
}

/**
 * Fallback row grouping when border geometry isn't available: groups text items
 * into horizontal lines and merges wrapped lines into logical rows.
 */
function fallbackLineBands(items: TextItemBox[], pageW: number): RowBand[] {
  const lines: { y: number; h: number; xMin: number; xMax: number; items: TextItemBox[] }[] = [];
  for (const it of items) {
    let line = lines.find((l) => Math.abs(l.y - it.y) <= 4.5);
    if (!line) {
      line = { y: it.y, h: it.h, xMin: it.x, xMax: it.x + it.w, items: [it] };
      lines.push(line);
    } else {
      line.items.push(it);
      line.xMin = Math.min(line.xMin, it.x);
      line.xMax = Math.max(line.xMax, it.x + it.w);
      line.h = Math.max(line.h, it.h);
    }
  }
  lines.sort((a, b) => b.y - a.y);

  return lines.map((l) => ({
    yBottom: Math.max(0, l.y - 3),
    yTop: l.y + l.h + 2,
    xMin: Math.max(36, l.xMin - 4),
    xMax: Math.min(pageW - 36, Math.max(l.xMax + 8, pageW * 0.85)),
    items: l.items,
  }));
}

function normalizeRowText(items: TextItemBox[]): string {
  // Sort top-to-bottom into lines (±4.5 pt), then left-to-right within each line
  const lines: { y: number; items: TextItemBox[] }[] = [];
  for (const it of items) {
    let l = lines.find((ln) => Math.abs(ln.y - it.y) <= 4.5);
    if (!l) {
      l = { y: it.y, items: [it] };
      lines.push(l);
    } else {
      l.items.push(it);
    }
  }
  lines.sort((a, b) => b.y - a.y);
  const parts: string[] = [];
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    parts.push(l.items.map((it) => it.str).join(" "));
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function extractAnnexureToken(text: string): string {
  const m = text.match(/\bannexure(?:[-\s]+(?:[a-z]+-\d+|[a-z]+\b))/i);
  if (!m) return "";
  return m[0].replace(/\s+/g, " ").trim().toLowerCase();
}

function hasExactAnnexureToken(haystack: string, token: string): boolean {
  if (!token) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  // Negative lookahead prevents "annexure p-1" from matching "annexure p-10"
  const re = new RegExp(`\\b${escaped}(?!\\d)`, "i");
  return re.test(haystack);
}

/**
 * Adds clickable PDF `/Link` (`/GoTo`) annotations onto Index pages so judges
 * and counsel reading the paperbook on an iPad or PDF viewer can tap any row
 * in the Index table to jump straight to that document or annexure.
 *
 * Extracts exact table row bounding boxes from the PDF border geometry (with a
 * line-grouping fallback) and matches each row via deterministic S. No. when
 * provided, plus Annexure label, Page-column start number, and title keywords.
 * Safe best-effort: never throws or corrupts the PDF if text extraction fails.
 */
export async function addIndexPageLinks(
  mergedPdf: PDFDocument,
  indexPageIndices: number[],
  targets: IndexLinkTarget[]
): Promise<number> {
  if (!indexPageIndices.length || !targets.length) return 0;

  try {
    const pdfjsMod: any = await import("pdfjs-dist/legacy/build/pdf.js");
    const pdfjsLib = pdfjsMod?.getDocument ? pdfjsMod : pdfjsMod?.default ?? pdfjsMod;
    if (!pdfjsLib?.getDocument) {
      console.warn("[PDF Index Links] pdfjs getDocument unavailable");
      return 0;
    }

    try {
      const workerUrl: any = await import("pdfjs-dist/legacy/build/pdf.worker.min.js?url");
      if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl?.default || workerUrl;
      }
    } catch {
      // disableWorker below keeps parsing working even without a worker URL
    }

    // Build a mini PDF containing ONLY the Index pages so pdfjs-dist parses in ~15 ms
    // instead of scanning a 400-page paperbook!
    const validIdxPages = indexPageIndices.filter(
      (i) => i >= 0 && i < mergedPdf.getPageCount()
    );
    if (!validIdxPages.length) return 0;

    const indexOnly = await PDFDocument.create();
    const copied = await indexOnly.copyPages(mergedPdf, validIdxPages);
    copied.forEach((p) => indexOnly.addPage(p));
    const indexBytes = await indexOnly.save();

    let parsedIndex: any;
    try {
      const loadingTask = pdfjsLib.getDocument({
        data: indexBytes,
        disableWorker: true,
        isEvalSupported: false,
      });
      parsedIndex = await loadingTask.promise;
    } catch {
      const loadingTask = pdfjsLib.getDocument({ data: indexBytes });
      parsedIndex = await loadingTask.promise;
    }

    const OPS = pdfjsLib.OPS || {};
    const allPages = mergedPdf.getPages();
    const ctx = mergedPdf.context;

    const STOP_WORDS = new Set([
      "with", "from", "that", "this", "copy", "true", "dated", "under",
      "application", "petition", "supporting", "affidavit", "honble", "court",
      "passed", "order", "dated", "copies", "along", "annexure",
    ]);

    const normalizedTargets = targets
      .filter((t) => t.pageIndex >= 0 && t.pageIndex < allPages.length && !validIdxPages.includes(t.pageIndex))
      .map((t) => {
        const cleanLabel = (t.label || "").replace(/\s+/g, " ").trim().toLowerCase();
        const annexToken = extractAnnexureToken(cleanLabel);
        const pageStr = t.pageLabel !== undefined && t.pageLabel !== ""
          ? String(t.pageLabel).trim().toLowerCase()
          : "";
        const keyWords = cleanLabel
          .replace(/[^a-z0-9\s-]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !STOP_WORDS.has(w))
          .slice(0, 6);
        return {
          target: t,
          sNo: typeof t.sNo === "number" && t.sNo > 0 ? t.sNo : null,
          cleanLabel,
          annexToken,
          pageStr,
          keyWords,
        };
      });

    if (!normalizedTargets.length) return 0;

    let linksAdded = 0;
    // Track used targets per table section (reset if a second Index starts, e.g. Master Index + Vol I Index)
    let usedTargets = new Set<number>();

    for (let k = 0; k < validIdxPages.length; k++) {
      const mergedPageIdx = validIdxPages[k];
      const targetPdfPage = allPages[mergedPageIdx];
      const { width: pageW, height: pageH } = targetPdfPage.getSize();

      const pdfjsPage = await parsedIndex.getPage(k + 1);
      const tc = await pdfjsPage.getTextContent();

      const textItems: TextItemBox[] = [];
      for (const item of tc.items as any[]) {
        const str = String(item?.str || "").trim();
        if (!str) continue;
        const tx = item.transform || [1, 0, 0, 1, 0, 0];
        const x = Number(tx[4]) || 0;
        const y = Number(tx[5]) || 0;
        const h = Math.max(8, Math.abs(Number(item.height || tx[3]) || 12));
        const w = Math.max(3, Number(item.width) || str.length * 5);
        textItems.push({ str, x, y, w, h });
      }

      // If this page starts a fresh Index heading (e.g. "INDEX – VOLUME I" after Master Index),
      // allow targets to be linked again on the new Index table.
      const pageUpperText = textItems.map((t) => t.str).join(" ");
      if (k > 0 && /\bINDEX\s*[–—-]\s*VOLUME\b/i.test(pageUpperText)) {
        usedTargets = new Set<number>();
      }

      // Try exact border-based table row extraction first
      const borderBands = await extractTableRowBands(pdfjsPage, OPS, pageW, pageH);
      let rowBands: RowBand[] = [];

      if (borderBands.length >= 2) {
        rowBands = borderBands.map((b) => ({ ...b, items: [] }));
        for (const it of textItems) {
          const cy = it.y + it.h * 0.35;
          // Match by Y band across the full row width (including S.No. and Pages cells)
          const band = rowBands.find(
            (b) => cy >= b.yBottom - 2.5 && cy <= b.yTop + 2.5
          );
          if (band) {
            band.items.push(it);
            band.xMin = Math.min(band.xMin, it.x - 6);
            band.xMax = Math.max(band.xMax, it.x + it.w + 6);
          }
        }
        rowBands = rowBands.filter((b) => b.items.length > 0);
      }

      if (rowBands.length < 2) {
        rowBands = fallbackLineBands(textItems, pageW);
      }

      const linkAnnots: any[] = [];
      for (const band of rowBands) {
        const rowText = normalizeRowText(band.items);
        const lower = rowText.toLowerCase();
        if (!lower || lower.length < 2) continue;

        // Skip table header rows and volume divider rows
        if (/\bparticulars\b/.test(lower) && /\b(page|serial|s\.\s*no|remarks)\b/.test(lower)) continue;
        if (/\bpart\s*1\b/.test(lower) && /\b(part\s*2|contents|paper\s*book|s\.)\b/.test(lower)) continue;
        if (/^\(i\)\s*\(ii\)\s*\(iii\)/i.test(lower)) continue;
        if (/^(?:master\s+)?index(?:\s*[–—-]\s*volume\s+[ivxlcdm]+)?$/i.test(lower)) continue;
        if (/^volume\s+[ivxlcdm]+$/i.test(lower)) continue;

        const bandW = Math.max(1, band.xMax - band.xMin);
        const rightCutoff = band.xMin + bandW * 0.58;

        // Extract S. No. from the leftmost cell without bleeding into Particulars
        // (Word often auto-fits the S. No. column to ~6-10% of table width).
        const minItemX = band.items.reduce((m, it) => Math.min(m, it.x), Infinity);
        const leftMostItems = band.items
          .filter((it) => it.x <= minItemX + 12 && it.x < band.xMin + bandW * 0.14)
          .sort((a, b) => a.x - b.x);
        const leftText = leftMostItems.map((it) => it.str).join("").trim();
        const sNoMatch = leftText.match(/^(\d{1,3})\.?$/);
        const rowSNo = sNoMatch ? parseInt(sNoMatch[1], 10) : null;

        // Extract page-start tokens from right-hand Page column(s)
        const rightText = band.items
          .filter((it) => it.x >= rightCutoff)
          .sort((a, b) => a.x - b.x)
          .map((it) => it.str)
          .join(" ")
          .toLowerCase();
        const pageStartTokens = new Set<string>();
        for (const m of rightText.matchAll(/\b([a-z]{1,2}\d+|\d+|[a-z])(?:\s*[-–—]\s*[a-z0-9_]+)?\b/gi)) {
          pageStartTokens.add(m[1].toLowerCase());
        }

        const hasDeterministicSNoTargets = normalizedTargets.some((nt) => nt.sNo !== null);
        let bestIdx = -1;
        let bestScore = 0;

        for (let ti = 0; ti < normalizedTargets.length; ti++) {
          if (usedTargets.has(ti)) continue;
          const nt = normalizedTargets[ti];
          let score = 0;

          // 1. Deterministic S. No. match (highest confidence)
          if (rowSNo !== null && nt.sNo !== null) {
            if (rowSNo === nt.sNo) {
              score = 100;
            } else {
              // Both have explicit S. Nos. and they differ — never cross-match!
              continue;
            }
          } else if (hasDeterministicSNoTargets && rowSNo !== null && nt.sNo === null) {
            // Skip unnumbered targets when rowSNo is known and deterministic S.Nos exist
            continue;
          } else {
            // 2. Exact Annexure token match (word-boundary safe: P-1 won't match P-10)
            if (nt.annexToken && hasExactAnnexureToken(lower, nt.annexToken)) {
              score += 20;
            }
            // 3. Exact Page-column start token match
            if (nt.pageStr && pageStartTokens.has(nt.pageStr)) {
              score += 10;
            } else if (nt.pageStr) {
              const esc = nt.pageStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              const pageRe = new RegExp(`(?:^|\\s)${esc}(?:\\s*[-–—]|\\s|$)`, "i");
              if (pageRe.test(rightText)) score += 8;
            }
            // 4. Title / keyword overlap
            if (nt.cleanLabel.length >= 6 && lower.includes(nt.cleanLabel)) {
              score += 10;
            } else if (nt.keyWords.length > 0) {
              let hits = 0;
              for (const kw of nt.keyWords) {
                if (lower.includes(kw)) hits++;
              }
              if (hits > 0) score += (hits / nt.keyWords.length) * 6;
            }
          }

          if (score > bestScore) {
            bestScore = score;
            bestIdx = ti;
          }
        }

        // Require strong confidence: S.No match (100), Annexure match (20+),
        // or Page+Title / exact title match
        const minThreshold = hasDeterministicSNoTargets ? 10 : 5.5;
        if (bestIdx !== -1 && bestScore >= minThreshold) {
          usedTargets.add(bestIdx);
          const destPage = allPages[normalizedTargets[bestIdx].target.pageIndex];
          const destHeight = destPage.getHeight();
          const destArray = PDFArray.withContext(ctx);
          destArray.push(destPage.ref);
          destArray.push(PDFName.of("XYZ"));
          destArray.push(PDFNumber.of(0));
          destArray.push(PDFNumber.of(destHeight));
          destArray.push(PDFNumber.of(0));

          const rect = PDFArray.withContext(ctx);
          const x1 = Math.max(24, band.xMin);
          const x2 = Math.min(pageW - 24, band.xMax);
          const y1 = Math.max(0, band.yBottom);
          const y2 = Math.min(pageH, band.yTop);
          rect.push(PDFNumber.of(x1));
          rect.push(PDFNumber.of(y1));
          rect.push(PDFNumber.of(x2));
          rect.push(PDFNumber.of(y2));

          const border = PDFArray.withContext(ctx);
          border.push(PDFNumber.of(0));
          border.push(PDFNumber.of(0));
          border.push(PDFNumber.of(0));

          const annot = PDFDict.withContext(ctx);
          annot.set(PDFName.of("Type"), PDFName.of("Annot"));
          annot.set(PDFName.of("Subtype"), PDFName.of("Link"));
          annot.set(PDFName.of("Rect"), rect);
          annot.set(PDFName.of("Border"), border);
          // Direct /Dest [pageRef /XYZ 0 height 0] is universally recognized as
          // a native GoTo link across Adobe Acrobat, Chrome, Apple Preview, iPad, and MuPDF.
          annot.set(PDFName.of("Dest"), destArray);

          linkAnnots.push(ctx.register(annot));
          linksAdded++;
        }
      }

      if (linkAnnots.length > 0) {
        const existingAnnots = targetPdfPage.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
        if (existingAnnots) {
          for (const ref of linkAnnots) existingAnnots.push(ref);
        } else {
          const arr = PDFArray.withContext(ctx);
          for (const ref of linkAnnots) arr.push(ref);
          targetPdfPage.node.set(PDFName.of("Annots"), arr);
        }
      }
    }

    return linksAdded;
  } catch (err) {
    console.warn("[PDF Index Links] skipped:", err);
    return 0;
  }
}
