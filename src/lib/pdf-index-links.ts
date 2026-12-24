import { PDFDocument, PDFName, PDFArray, PDFDict, PDFNumber } from "pdf-lib";

export interface IndexLinkTarget {
  /** Human-readable entry text (e.g. "Synopsis and List of Dates", "Annexure P-1") */
  label: string;
  /** 0-based page index in the final merged PDF to jump to */
  pageIndex: number;
  /** Optional stamped page label (e.g. "12" or "A" or "12-18") shown in the Pages column */
  pageLabel?: string | number;
}

/**
 * Adds clickable PDF `/Link` (`/GoTo`) annotations onto Index pages so judges
 * and counsel reading the paperbook on an iPad or PDF viewer can tap any row
 * in the Index table to jump straight to that document or annexure.
 *
 * Matches each Index page's rendered text lines (via pdfjs-dist) against the
 * stamped page number and/or entry title/annexure label. Safe best-effort:
 * never throws or corrupts the PDF if text extraction is unavailable.
 */
export async function addIndexPageLinks(
  mergedPdf: PDFDocument,
  indexPageIndices: number[],
  targets: IndexLinkTarget[]
): Promise<number> {
  if (!indexPageIndices.length || !targets.length) return 0;

  try {
    const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.js");
    const workerUrl = await import("pdfjs-dist/legacy/build/pdf.worker.min.js?url");
    if (pdfjsLib?.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl.default || workerUrl;
    }

    // Build a mini PDF containing ONLY the Index pages so pdfjs-dist parses in ~15 ms
    // instead of scanning a 400-page paperbook!
    const indexOnly = await PDFDocument.create();
    const validIdxPages = indexPageIndices.filter(
      (i) => i >= 0 && i < mergedPdf.getPageCount()
    );
    if (!validIdxPages.length) return 0;
    const copied = await indexOnly.copyPages(mergedPdf, validIdxPages);
    copied.forEach((p) => indexOnly.addPage(p));
    const indexBytes = await indexOnly.save();

    const loadingTask = pdfjsLib.getDocument({ data: indexBytes });
    const parsedIndex = await loadingTask.promise;

    const allPages = mergedPdf.getPages();
    const ctx = mergedPdf.context;

    // Pre-build normalized matchers for each target
    const normalizedTargets = targets
      .filter((t) => t.pageIndex >= 0 && t.pageIndex < allPages.length && !validIdxPages.includes(t.pageIndex))
      .map((t) => {
        const cleanLabel = (t.label || "").replace(/\s+/g, " ").trim().toLowerCase();
        const annexMatch = cleanLabel.match(/annexure\s+[a-z]+-\d+/i);
        const pageStr = t.pageLabel !== undefined ? String(t.pageLabel).trim().toLowerCase() : "";
        // Significant words (> 3 chars) for title fallback matching
        const keyWords = cleanLabel
          .replace(/[^a-z0-9\s-]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 4 && !["with", "from", "that", "this", "copy", "true", "dated", "under", "application", "petition"].includes(w))
          .slice(0, 4);
        return {
          target: t,
          cleanLabel,
          annexToken: annexMatch ? annexMatch[0].toLowerCase() : "",
          pageStr,
          keyWords,
        };
      });

    let linksAdded = 0;
    const usedTargets = new Set<number>();

    for (let k = 0; k < validIdxPages.length; k++) {
      const mergedPageIdx = validIdxPages[k];
      const targetPdfPage = allPages[mergedPageIdx];
      const { width: pageW } = targetPdfPage.getSize();

      const pdfjsPage = await parsedIndex.getPage(k + 1);
      const tc = await pdfjsPage.getTextContent();

      // Group text items into horizontal visual rows (tolerance ±4 pt on Y)
      const rows: { y: number; h: number; xMin: number; xMax: number; text: string }[] = [];
      for (const item of tc.items as any[]) {
        const str = String(item?.str || "").trim();
        if (!str) continue;
        const tx = item.transform || [1, 0, 0, 1, 0, 0];
        const x = Number(tx[4]) || 0;
        const y = Number(tx[5]) || 0;
        const h = Math.max(10, Math.abs(Number(item.height || tx[3]) || 12));
        const w = Math.max(4, Number(item.width) || str.length * 5);

        let row = rows.find((r) => Math.abs(r.y - y) <= 4.5);
        if (!row) {
          row = { y, h, xMin: x, xMax: x + w, text: str };
          rows.push(row);
        } else {
          row.text += " " + str;
          row.xMin = Math.min(row.xMin, x);
          row.xMax = Math.max(row.xMax, x + w);
          row.h = Math.max(row.h, h);
        }
      }

      // Sort top-to-bottom (descending Y in PDF coordinates)
      rows.sort((a, b) => b.y - a.y);

      const linkAnnots: any[] = [];
      for (const row of rows) {
        const lower = row.text.replace(/\s+/g, " ").trim().toLowerCase();
        if (!lower || lower.length < 3) continue;
        // Skip header row
        if (/\bparticulars\b.*\bpage/i.test(lower) || /^index$/i.test(lower)) continue;

        let bestIdx = -1;
        let bestScore = 0;

        for (let ti = 0; ti < normalizedTargets.length; ti++) {
          if (usedTargets.has(ti)) continue;
          const nt = normalizedTargets[ti];
          let score = 0;

          if (nt.annexToken && lower.includes(nt.annexToken)) {
            score += 6;
          }
          if (nt.pageStr) {
            const pageRe = new RegExp(`(?:^|\\s|-)${nt.pageStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s|-|$)`, "i");
            if (pageRe.test(lower)) score += 3;
          }
          if (nt.keyWords.length > 0) {
            let hits = 0;
            for (const kw of nt.keyWords) {
              if (lower.includes(kw)) hits++;
            }
            if (hits > 0) score += (hits / nt.keyWords.length) * 4;
          }

          if (score > bestScore) {
            bestScore = score;
            bestIdx = ti;
          }
        }

        if (bestIdx !== -1 && bestScore >= 3.5) {
          usedTargets.add(bestIdx);
          const destPage = allPages[normalizedTargets[bestIdx].target.pageIndex];
          const destArray = PDFArray.withContext(ctx);
          destArray.push(destPage.ref);
          destArray.push(PDFName.of("Fit"));

          const action = PDFDict.withContext(ctx);
          action.set(PDFName.of("S"), PDFName.of("GoTo"));
          action.set(PDFName.of("D"), destArray);

          const rect = PDFArray.withContext(ctx);
          const x1 = Math.max(36, row.xMin - 4);
          const x2 = Math.min(pageW - 36, Math.max(row.xMax + 8, pageW * 0.85));
          const y1 = Math.max(0, row.y - 3);
          const y2 = row.y + row.h + 2;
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
          annot.set(PDFName.of("A"), action);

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
