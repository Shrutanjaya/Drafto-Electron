// ── Existing-Matter Filings — PDF Paperbook Assembler ───────────────────────
// Reuses battle-tested rotation-aware stamping, batched DOCX->PDF conversion,
// paired True/Typed/Translated bookmarks, clickable Index GoTo links, and
// True Copy stamps across all 5 subsequent filing types.

import { PDFDocument, rgb, degrees } from "pdf-lib";
import { embedStampFont } from "@/lib/pdf-stamp-fonts";
import { getWpStampSettings, type WpStampSettings } from "@/lib/wp/wp-settings";
import { getSettings } from "@/components/dialogs/settings-dialog";
import type { DraftoProject } from "@/lib/schema";
import { getPaperbookFileName } from "@/lib/project-name";
import { vakalatnamaIndexTitle } from "@/lib/vakalatnama";
import { addIndexPageLinks } from "@/lib/pdf-index-links";
import { cleanAnnexureTitle } from "@/lib/annexure-details";
import { withAnnexureCustomText } from "@/lib/wp/wp-facts";
import { formatAnnexureLabel } from "@/lib/annex-prefix";
import {
  b64ToBytes,
  bytesToB64,
  docxToPdf,
  docxBatchToPdfs,
  fileBytes,
  pdfFromBytes,
  visualFrame,
  stampVisualText,
  applyWpBookmarks,
  type WpBookmark,
} from "@/lib/wp/wp-pdf";
import {
  resolveFilingFormat,
  filingAnnexureOrder,
  effectiveIncludeCourtFee,
} from "./filing-helpers";
import {
  generateFilingIndex,
  generateFilingMainDoc,
  generateFilingIaAffidavit,
  generateFilingOtIa,
  generateFilingOtAffidavit,
  generateFilingVakalatnama,
  filingIndexItems,
  isFilingOtActive,
} from "./filing-actions";

export async function generateFilingPdf(
  project: DraftoProject,
  onProgress?: (label: string) => void,
  signal?: AbortSignal
): Promise<{
  success: boolean;
  pdfBase64?: string;
  fileName: string;
  error?: string;
  annexureFirstPages?: Record<string, string | number>;
}> {
  const fmt = resolveFilingFormat(project);
  const fileName = getPaperbookFileName(project, fmt.meta.shortLabel);

  try {
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    const merged = await PDFDocument.create();
    const bookmarks: WpBookmark[] = [];
    const stamps: { pageIndex: number; number: number }[] = [];
    const annexLabelStamps: { pageIndex: number; text: string }[] = [];
    const trueCopyPages: number[] = [];

    const uploads = project.filing?.uploads || ({} as any);

    interface BodyItem {
      key: string;
      title: string;
      pdf: PDFDocument | null;
      paginated: boolean;
      colly?: { title: string; offset: number }[];
      label?: string;
      phantomPages?: number;
      trueCopy?: boolean;
    }

    const items: BodyItem[] = [];
    const pendingDocx: { key: string; label: string; docxB64: string; itemIdx: number }[] = [];

    const queueDocx = (docx: string | undefined, key: string, title: string) => {
      if (!docx) return;
      const itemIdx = items.length;
      items.push({ key, title, pdf: null, paginated: true });
      pendingDocx.push({ key: `fl_${itemIdx}_${key}`, label: title, docxB64: docx, itemIdx });
    };

    const uploadItem = async (entry: any, key: string, title: string): Promise<boolean> => {
      const bytes = await fileBytes(entry?.file, entry?.filePath);
      if (!bytes) return false;
      const pdf = await pdfFromBytes(bytes);
      if (!pdf || pdf.getPageCount() === 0) return false;
      items.push({ key, title, pdf, paginated: true });
      return true;
    };

    // 1. Main Filing (uploaded signed filing/affidavit replaces generated main doc)
    onProgress?.(`Building ${fmt.meta.shortLabel}…`);
    const hadSignedMain = await uploadItem(uploads.signedMain, "main", fmt.mainTitle);
    if (!hadSignedMain) {
      const mainRes = await generateFilingMainDoc(project, {
        includeAffidavit: false,
        includeSignature: true,
      });
      queueDocx(mainRes.docx, "main", fmt.mainTitle);
    }

    // 2. For IA / CM / MA, append separate supporting Affidavit (unless signedMain already uploaded)
    if (fmt.filingType === "ia" && !hadSignedMain) {
      const hadSignedAff = await uploadItem(
        uploads.signedAffidavit,
        "affidavit",
        `Affidavit — ${fmt.mainTitle}`
      );
      if (!hadSignedAff) {
        const affRes = await generateFilingIaAffidavit(project);
        queueDocx(affRes.docx, "affidavit", "Affidavit");
      }
    }

    // 3. Annexures (continuous unbroken series across all active sections)
    const translatedFirst = !!getSettings().slpTranslatedCopyFirst;
    for (const entry of filingAnnexureOrder(project)) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      const { annex, ordinal } = entry;
      const aLabelBase = formatAnnexureLabel(ordinal, fmt.annexureSeries, false);
      const aLabelColly = formatAnnexureLabel(ordinal, fmt.annexureSeries, true);
      onProgress?.(`${aLabelBase}…`);

      const rawDesc =
        cleanAnnexureTitle(annex.title, annex.date, { stripCopyPrefix: true }) || "[description]";
      const datedPart = annex.date?.trim() ? ` dated ${annex.date.trim()}` : "";
      const cleanDesc = withAnnexureCustomText(`${rawDesc}${datedPart}`, annex).replace(/\.\s*$/, "");

      if (annex.isColly && (annex.collyDocuments?.length ?? 0) > 0) {
        const src = await PDFDocument.create();
        const collyChildren: { title: string; offset: number }[] = [];
        for (const cd of annex.collyDocuments) {
          const offset = src.getPageCount();
          const b = await fileBytes(cd.file, cd.filePath);
          const cpdf = b ? await pdfFromBytes(b) : null;
          if (cpdf && cpdf.getPageCount() > 0) {
            const cp = await src.copyPages(cpdf, cpdf.getPageIndices());
            cp.forEach((p) => src.addPage(p));
          } else {
            src.addPage();
          }
          collyChildren.push({ title: cd.title || cd.date || "Document", offset });
        }
        if (src.getPageCount() === 0) src.addPage();
        items.push({
          key: `annex:${annex.id}`,
          title: `${aLabelColly}: True copies of ${cleanDesc}`,
          pdf: src,
          paginated: true,
          colly: collyChildren.length ? collyChildren : undefined,
          label: aLabelColly,
          trueCopy: true,
        });
      } else {
        const bytes = await fileBytes(annex.file, annex.filePath);
        const isPairedCopy =
          annex.copyType === "true and typed copy" ||
          annex.copyType === "true and translated copy";
        const typedBytes = isPairedCopy
          ? await fileBytes(annex.typedOrTranslatedFile, annex.typedOrTranslatedFilePath)
          : null;
        const copyKind =
          annex.copyType === "true and translated copy" || annex.copyType === "translated copy"
            ? "Translated Copy"
            : "Typed Copy";

        if (isPairedCopy && typedBytes && bytes) {
          let origPdf = await pdfFromBytes(bytes);
          let typedPdf = await pdfFromBytes(typedBytes);
          if (!origPdf || origPdf.getPageCount() === 0) {
            origPdf = await PDFDocument.create();
            origPdf.addPage();
          }
          if (!typedPdf || typedPdf.getPageCount() === 0) {
            typedPdf = await PDFDocument.create();
            typedPdf.addPage();
          }
          const origItem: BodyItem = {
            key: `annex:${annex.id}`,
            title: `${aLabelBase}: True copy of ${cleanDesc}`,
            pdf: origPdf,
            paginated: true,
            label: aLabelBase,
            trueCopy: true,
          };
          const typedItem: BodyItem = {
            key: `annex:${annex.id}:typed`,
            title: `${copyKind} of ${aLabelBase}: ${cleanDesc}`,
            pdf: typedPdf,
            paginated: true,
            label: `${copyKind} of ${aLabelBase}`,
            trueCopy: true,
          };
          if (translatedFirst) items.push(typedItem, origItem);
          else items.push(origItem, typedItem);
        } else if (isPairedCopy && typedBytes && !bytes) {
          let src = await pdfFromBytes(typedBytes);
          if (!src || src.getPageCount() === 0) {
            src = await PDFDocument.create();
            src.addPage();
          }
          items.push({
            key: `annex:${annex.id}`,
            title: `${copyKind} of ${aLabelBase}: ${cleanDesc}`,
            pdf: src,
            paginated: true,
            label: `${copyKind} of ${aLabelBase}`,
            trueCopy: true,
          });
        } else {
          let src = bytes ? await pdfFromBytes(bytes) : null;
          if (!src || src.getPageCount() === 0) {
            src = await PDFDocument.create();
            src.addPage();
          }
          const singleCopy = (annex.copyType || "true copy").replace(/^./, (c) => c.toUpperCase());
          items.push({
            key: `annex:${annex.id}`,
            title: `${aLabelBase}: ${singleCopy} of ${cleanDesc}`,
            pdf: src,
            paginated: true,
            label: aLabelBase,
            trueCopy: true,
          });
        }
      }
    }

    // 4. Authorities (for Written Submissions when enabled)
    if (fmt.filingType === "writtenSubmissions" && project.filing?.includeAuthorities) {
      const auths = project.filing.authorities || [];
      for (let i = 0; i < auths.length; i++) {
        const auth = auths[i];
        if (!auth?.citation?.trim() && !auth?.file && !auth?.filePath) continue;
        onProgress?.(`Authority ${i + 1}…`);
        const bytes = await fileBytes(auth.file, auth.filePath);
        const authPdf = bytes ? await pdfFromBytes(bytes) : null;
        if (authPdf && authPdf.getPageCount() > 0) {
          items.push({
            key: `auth:${auth.id}`,
            title: `Authority ${i + 1}: ${auth.citation?.trim() || "Judgment"}`,
            pdf: authPdf,
            paginated: true,
          });
        } else {
          items.push({
            key: `auth:${auth.id}`,
            title: `Authority ${i + 1}: ${auth.citation?.trim() || "Judgment"}`,
            pdf: null,
            paginated: true,
            phantomPages: 1,
          });
        }
      }
    }

    // 5. Auto-triggered Exemption from Official Translation IA + Affidavit
    if (isFilingOtActive(project)) {
      onProgress?.("Building Exemption from Official Translation IA…");
      const otSignedBytes = await fileBytes(
        uploads.otSignedAffidavit?.file,
        uploads.otSignedAffidavit?.filePath
      );
      const otSignedPdf = otSignedBytes ? await pdfFromBytes(otSignedBytes) : null;

      const otRes = await generateFilingOtIa(project, {
        includeAffidavit: !otSignedPdf,
        includeSignature: true,
      });
      queueDocx(
        otRes.docx,
        "otia",
        `${fmt.appNoPrefix}: Application for Exemption from Official Translation`
      );
      if (otSignedPdf && otSignedPdf.getPageCount() > 0) {
        items.push({
          key: "otia_aff",
          title: "Affidavit — Exemption from Official Translation",
          pdf: otSignedPdf,
          paginated: true,
        });
      }
    }

    // 6. Proof of Service
    if (!(await uploadItem(uploads.proofOfService, "proofofservice", "Proof of Service"))) {
      items.push({
        key: "proofofservice",
        title: "Proof of Service",
        pdf: null,
        paginated: true,
        phantomPages: 1,
      });
    }

    // 7. Vakalatnama (optional — e.g. for Respondent entering appearance)
    const hasSignedVakUpload = Boolean(
      uploads.signedVakalatnama?.file || uploads.signedVakalatnama?.filePath
    );
    const vakTitle = vakalatnamaIndexTitle(
      "Vakalatnama",
      project.vakalatnamaWithBoardResolution,
      project.vakalatnamaWithAuthorityLetter
    );
    const vakExtras: PDFDocument[] = [];
    if (project.filing?.includeVakalatnama || hasSignedVakUpload) {
      for (const [enabled, entry] of [
        [project.vakalatnamaWithBoardResolution, project.vakalatnamaBoardResolution],
        [project.vakalatnamaWithAuthorityLetter, project.vakalatnamaAuthorityLetter],
      ] as const) {
        if (!enabled || !entry) continue;
        const b = await fileBytes(entry?.file, entry?.filePath);
        const p = b ? await pdfFromBytes(b) : null;
        if (p && p.getPageCount() > 0) vakExtras.push(p);
      }

      const hadVak = await uploadItem(uploads.signedVakalatnama, "vakalatnama", vakTitle);
      if (!hadVak) {
        const vakRes = await generateFilingVakalatnama(project);
        queueDocx(vakRes.docx, "vakalatnama", vakTitle);
      }
    }

    // 8. Court Fee (default ON for IA; optional toggle for Counter/Rejoinder/Additional/WS)
    if (effectiveIncludeCourtFee(project)) {
      const hadCourtFee = await uploadItem(uploads.courtFee, "courtfee", "Court Fee");
      if (!hadCourtFee) {
        items.push({
          key: "courtfee",
          title: "Court Fee",
          pdf: null,
          paginated: true,
          phantomPages: 1,
        });
      }
    }

    // Batch-convert ALL generated drafts in ONE Word/LibreOffice session!
    if (pendingDocx.length > 0) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      onProgress?.(`Converting ${pendingDocx.length} drafts to PDF…`);
      const converted = await docxBatchToPdfs(pendingDocx, onProgress);
      for (const job of pendingDocx) {
        items[job.itemIdx].pdf = converted.get(job.key) ?? null;
      }
    }

    // Append Vakalatnama Board Resolution / Authority Letter extras
    if (vakExtras.length > 0) {
      const vakItem = items.find((it) => it.key === "vakalatnama");
      if (vakItem?.pdf) {
        for (const extraPdf of vakExtras) {
          const cp = await vakItem.pdf.copyPages(extraPdf, extraPdf.getPageIndices());
          cp.forEach((p) => vakItem.pdf!.addPage(p));
        }
      }
    }

    // ── Compute printed page ranges (continuous from 1) for the Index ──
    let calc = 1;
    const rangeByKey: Record<string, { s: number; e: number }> = {};
    for (const it of items) {
      if (!it.paginated) continue;
      const n = it.pdf ? it.pdf.getPageCount() : (it.phantomPages ?? 0);
      if (n === 0) continue;
      rangeByKey[it.key] = { s: calc, e: calc + n - 1 };
      calc += n;
    }

    const fmtRange = (r: { s: number; e: number }) => (r.s === r.e ? `${r.s}` : `${r.s}-${r.e}`);
    const pageRanges: Record<string, string> = {};
    for (const k in rangeByKey) pageRanges[k] = fmtRange(rangeByKey[k]);

    // Combine main + IA affidavit into one Index row range
    if (rangeByKey["main"] && rangeByKey["affidavit"]) {
      pageRanges["main"] = fmtRange({
        s: rangeByKey["main"].s,
        e: rangeByKey["affidavit"].e,
      });
    }
    if (rangeByKey["otia"] && rangeByKey["otia_aff"]) {
      pageRanges["otia"] = fmtRange({
        s: rangeByKey["otia"].s,
        e: rangeByKey["otia_aff"].e,
      });
    }
    // Combine split annex + typed/translated ranges into one Index row range
    for (const k in rangeByKey) {
      if (k.endsWith(":typed")) {
        const baseKey = k.slice(0, -":typed".length);
        const rBase = rangeByKey[baseKey];
        const rTyped = rangeByKey[k];
        if (rBase && rTyped) {
          pageRanges[baseKey] = fmtRange({
            s: Math.min(rBase.s, rTyped.s),
            e: Math.max(rBase.e, rTyped.e),
          });
        }
      }
    }

    const annexureFirstPages: Record<string, string | number> = {};
    for (const k in rangeByKey) {
      if (k.endsWith(":typed")) continue;
      const m = k.match(/^annex:(.+)$/);
      if (m) {
        const id = m[1];
        const base = rangeByKey[k].s;
        const typedRange = rangeByKey[`${k}:typed`];
        annexureFirstPages[id] = typedRange ? `${typedRange.s} [${base}]` : base;
      }
    }

    // ── Generate Index with real page ranges, then assemble Index-first ──
    onProgress?.("Building Index…");
    const idxRes = await generateFilingIndex(project, pageRanges, true);
    const indexPdf = idxRes.docx ? await docxToPdf(idxRes.docx) : null;

    let printedPage = 1;
    const addToMerged = async (
      src: PDFDocument | null,
      title: string,
      paginated: boolean,
      opts?: {
        colly?: { title: string; offset: number }[];
        label?: string;
        phantomPages?: number;
        trueCopy?: boolean;
      }
    ) => {
      if (!src) {
        if (paginated) printedPage += opts?.phantomPages ?? 0;
        return;
      }
      const count = src.getPageCount();
      if (count === 0) return;
      const startIndex = merged.getPageCount();
      const cp = await merged.copyPages(src, src.getPageIndices());
      cp.forEach((p) => merged.addPage(p));
      const bm: WpBookmark = { title, pageIndex: startIndex };
      if (paginated) {
        bm.startPage = printedPage;
        bm.endPage = printedPage + count - 1;
        for (let i = 0; i < count; i++) {
          stamps.push({ pageIndex: startIndex + i, number: printedPage + i });
        }
        printedPage += count;
      }
      if (opts?.colly) {
        bm.children = opts.colly.map((c) => ({
          title: c.title,
          pageIndex: startIndex + c.offset,
        }));
      }
      if (opts?.label) annexLabelStamps.push({ pageIndex: startIndex, text: opts.label });
      if (opts?.trueCopy) {
        for (let i = 0; i < count; i++) trueCopyPages.push(startIndex + i);
      }
      bookmarks.push(bm);
    };

    if (indexPdf) await addToMerged(indexPdf, "Index", false);
    for (const it of items) {
      await addToMerged(it.pdf, it.title, it.paginated, {
        colly: it.colly,
        label: it.label,
        phantomPages: it.phantomPages,
        trueCopy: it.trueCopy,
      });
    }

    // ── Stamp Page Numbers, Annexure Labels, and True Copy Marks ──
    onProgress?.("Numbering pages & stamping annexures…");
    const st: WpStampSettings = getWpStampSettings();
    const font = await embedStampFont(merged, st.font);

    for (const s of stamps) {
      const page = merged.getPage(s.pageIndex);
      const f = visualFrame(page);
      const text = String(s.number);
      const tw = font.widthOfTextAtSize(text, st.pageNumberSizePt);
      stampVisualText(
        page,
        font,
        text,
        st.pageNumberSizePt,
        f.visualWidth - st.pageNumberMarginRightPt - tw,
        f.visualHeight - st.pageNumberMarginTopPt - st.pageNumberSizePt,
        st.stampBackground
      );
    }

    for (const s of annexLabelStamps) {
      const page = merged.getPage(s.pageIndex);
      const f = visualFrame(page);
      const tw = font.widthOfTextAtSize(s.text, st.annexureLabelSizePt);
      const aRight =
        st.annexureLabelPosition === "center"
          ? (f.visualWidth - tw) / 2
          : f.visualWidth - st.pageNumberMarginRightPt - tw;
      const aUp =
        st.annexureLabelPosition === "center"
          ? f.visualHeight - st.annexureLabelMarginPt - st.annexureLabelSizePt
          : f.visualHeight - st.pageNumberMarginTopPt - st.pageNumberSizePt - st.annexureLabelSizePt - 8;
      stampVisualText(page, font, s.text, st.annexureLabelSizePt, aRight, aUp, st.stampBackground);
    }

    const appSettings = getSettings();
    const wantTrueCopy = fmt.isSc ? Boolean(appSettings.placeTrueCopyText) : Boolean(st.trueCopy);
    const wantSignatureOnTrueCopy = fmt.isSc
      ? Boolean(appSettings.placeSignatureInPaperbook)
      : Boolean(appSettings.wpPlaceSignatureInPaperbook);
    const tcPos = fmt.isSc ? appSettings.trueCopyPosition : st.trueCopyPosition;
    const tcBg = fmt.isSc ? appSettings.trueCopyBackground : st.trueCopyBackground;
    const tcMarginX = fmt.isSc ? appSettings.trueCopyMarginXPt : st.trueCopyMarginXPt;
    const tcMarginBottom = fmt.isSc ? appSettings.trueCopyMarginBottomPt : st.trueCopyMarginBottomPt;

    if (wantTrueCopy && trueCopyPages.length) {
      let sigImage = null;
      // Never fall back to Delhi HC signature on SC filings, and never stamp signature when disabled!
      const rawSigB64 = wantSignatureOnTrueCopy
        ? (fmt.isSc
            ? (appSettings.aorSignaturePng || "").split(",").pop() || ""
            : st.signaturePngBase64 || "")
        : "";
      if (rawSigB64) {
        try {
          sigImage = await merged.embedPng(b64ToBytes(rawSigB64));
        } catch {
          sigImage = null;
        }
      }
      const tcSize = 9;
      const gap = 3;
      const tcText = "True Copy";
      const tcTw = font.widthOfTextAtSize(tcText, tcSize);
      const imgW = sigImage ? st.signatureHalfWidthPt : 0;
      const imgH = sigImage
        ? imgW * (sigImage.height / Math.max(1, sigImage.width))
        : 0;

      for (const pageIndex of trueCopyPages) {
        const page = merged.getPage(pageIndex);
        const f = visualFrame(page);
        const isCentre = tcPos === "center";
        const textRightOff = isCentre ? (f.visualWidth - tcTw) / 2 : tcMarginX;
        const imgRightOff = isCentre ? (f.visualWidth - imgW) / 2 : tcMarginX;
        const textUpOff = tcMarginBottom;
        const imgUpOff = tcMarginBottom + tcSize + gap;
        if (tcBg) {
          const pad = 3;
          const rMin = (sigImage ? Math.min(textRightOff, imgRightOff) : textRightOff) - pad;
          const rMax =
            (sigImage ? Math.max(textRightOff + tcTw, imgRightOff + imgW) : textRightOff + tcTw) +
            pad;
          const upMin = textUpOff - tcSize * 0.25 - pad;
          const upMax = (sigImage ? imgUpOff + imgH : textUpOff + tcSize) + pad;
          const a = f.toXY(rMin, upMin);
          page.drawRectangle({
            x: a.x,
            y: a.y,
            width: rMax - rMin,
            height: upMax - upMin,
            color: rgb(1, 1, 1),
            rotate: degrees(f.rotation),
          });
        }
        if (sigImage) {
          const imgA = f.toXY(imgRightOff, imgUpOff);
          page.drawImage(sigImage, {
            x: imgA.x,
            y: imgA.y,
            width: imgW,
            height: imgH,
            rotate: degrees(f.rotation),
          });
        }
        const textA = f.toXY(textRightOff, textUpOff);
        page.drawText(tcText, {
          x: textA.x,
          y: textA.y,
          size: tcSize,
          font,
          color: rgb(0, 0, 0),
          rotate: degrees(f.rotation),
        });
      }
    }

    onProgress?.("Adding bookmarks & clickable Index…");
    applyWpBookmarks(merged, bookmarks);

    const indexPageCount = indexPdf ? indexPdf.getPageCount() : 0;
    if (indexPageCount > 0) {
      const idxPages = Array.from({ length: indexPageCount }, (_, i) => i);
      const sNoByKey: Record<string, number> = {};
      filingIndexItems(project).forEach((it, idx) => {
        sNoByKey[it.key] = idx + 1;
      });

      const firstBmByKey = new Map<string, WpBookmark>();
      let bmCursor = 0;
      for (const it of items) {
        if (!it.pdf || it.pdf.getPageCount() === 0) continue;
        while (bmCursor < bookmarks.length && bookmarks[bmCursor].title === "Index") {
          bmCursor++;
        }
        const bm = bookmarks[bmCursor];
        if (bm) {
          const baseKey = it.key.endsWith(":typed")
            ? it.key.slice(0, -":typed".length)
            : it.key;
          if (!firstBmByKey.has(baseKey)) firstBmByKey.set(baseKey, bm);
          bmCursor++;
        }
      }

      const linkTargets = Array.from(firstBmByKey.entries()).map(([key, bm]) => ({
        label: bm.title,
        pageIndex: bm.pageIndex,
        pageLabel: bm.startPage,
        sNo: sNoByKey[key],
      }));
      await addIndexPageLinks(merged, idxPages, linkTargets);
    }

    const pdfBytes = await merged.save();
    return {
      success: true,
      pdfBase64: bytesToB64(pdfBytes),
      fileName,
      annexureFirstPages,
    };
  } catch (err: any) {
    if (err?.name === "AbortError") {
      return { success: false, fileName, error: "Cancelled" };
    }
    return {
      success: false,
      fileName,
      error: err?.message || String(err),
    };
  }
}
