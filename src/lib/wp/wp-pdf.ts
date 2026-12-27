// Writ Petition (Delhi HC) PDF assembly. Generates the WP component docx files,
// converts each to PDF (LibreOffice via electron IPC), merges them into one
// paper-book, stamps continuous top-right page numbers (the Index is left
// unnumbered, numbering starts at 1 on the Notice of Motion), and adds
// per-component bookmarks.
//
// v1 assembles the GENERATED components (front matter + petition + CMs +
// vakalatnama). Interleaving uploaded annexure PDFs, the Court Fee / Proof of
// Service, signed Affidavit/Vakalatnama overlays, nested colly bookmarks, and
// back-filling the Index page numbers are the next increment.

import { PDFDocument, rgb, degrees, PDFDict, PDFName, PDFArray, PDFHexString, PDFNumber, type PDFRef, type PDFPage, type PDFFont } from "pdf-lib";
import { embedStampFont } from "@/lib/pdf-stamp-fonts";
import { getWpStampSettings, type WpStampSettings } from "./wp-settings";
import { getSettings } from "@/components/dialogs/settings-dialog";
import {
  convertDocxToPdf as ipcConvertDocxToPdf,
  convertDocxBatchToPdf as ipcConvertDocxBatchToPdf,
} from "@/lib/ipc/pdf";
import type { DraftoProject } from "@/lib/schema";
import { getPaperbookFileName } from "@/lib/project-name";
import { vakalatnamaIndexTitle } from "@/lib/vakalatnama";
import { shortAnnexureTitle, findLodPageOffset, findHeadingPageOffset } from "@/lib/short-bookmarks";
import { addIndexPageLinks } from "@/lib/pdf-index-links";
import { wpAnnexureOrder, cmAnnexLabel, cmAnnexIndexText } from "./wp-annexures";
import { pageRotation } from "@/lib/pdf-rotation";
import {
  generateWpIndex,
  generateWpNoticeOfMotion,
  generateWpUrgencyApplication,
  generateWpMemoOfParties,
  generateWpSynopsisAndLod,
  generateWpPetition,
  generateWpAffidavit,
  generateWpSingleCm,
  wpCmSignedAffidavit,
  generateWpVakalatnama,
  wpActiveCms,
  wpCmTitle,
  wpFrontMatterOrder,
  wpIndexItems,
} from "./wp-actions";
import { cleanAnnexureTitle } from "@/lib/annexure-details";
import { factsAnnexureSentence, withAnnexureCustomText } from "./wp-facts";
import { resolveCourtFormat } from "@/lib/custom-court/court-format";
import { formatAnnexureLabel } from "@/lib/annex-prefix";

export function b64ToBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

// ── Rotation-aware stamping (ported from the SLP assembler's fix) ────────────
// A scanned page may carry /Rotate 90/180/270; drawing at plain mediabox
// coordinates then shows the stamp sideways or upside-down. All stamps are
// therefore positioned in the page's VISUAL frame — (alongRight, alongUp)
// offsets from the visual bottom-left — converted to mediabox x/y, and drawn
// with `rotate: degrees(rotation)` so they always read upright on screen.
export function visualFrame(page: PDFPage) {
  const { width, height } = page.getSize();
  const rotation = pageRotation(page);
  let cx: number, cy: number, rx: number, ry: number, ux: number, uy: number;
  if (rotation === 90) { cx = width; cy = 0; rx = 0; ry = 1; ux = -1; uy = 0; }
  else if (rotation === 180) { cx = width; cy = height; rx = -1; ry = 0; ux = 0; uy = -1; }
  else if (rotation === 270) { cx = 0; cy = height; rx = 0; ry = -1; ux = 1; uy = 0; }
  else { cx = 0; cy = 0; rx = 1; ry = 0; ux = 0; uy = 1; }
  const sideways = rotation === 90 || rotation === 270;
  return {
    rotation,
    visualWidth: sideways ? height : width,
    visualHeight: sideways ? width : height,
    toXY: (aRight: number, aUp: number) => ({ x: cx + aRight * rx + aUp * ux, y: cy + aRight * ry + aUp * uy }),
  };
}

// Draw `text` with its left baseline at (alongRight, alongUp) in the visual
// frame, optionally over a white background pad.
export function stampVisualText(page: PDFPage, font: PDFFont, text: string, sizePt: number, aRight: number, aUp: number, withBg: boolean) {
  const f = visualFrame(page);
  const tw = font.widthOfTextAtSize(text, sizePt);
  if (withBg) {
    const pad = 4;
    const a = f.toXY(aRight - pad, aUp - pad);
    page.drawRectangle({ x: a.x, y: a.y, width: tw + pad * 2, height: sizePt + pad * 2, color: rgb(1, 1, 1), rotate: degrees(f.rotation) });
  }
  const a = f.toXY(aRight, aUp);
  page.drawText(text, { x: a.x, y: a.y, size: sizePt, font, color: rgb(0, 0, 0), rotate: degrees(f.rotation) });
}

// Chunked to avoid call-stack overflow on large paper-books.
export function bytesToB64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}

export async function docxToPdf(docxB64: string): Promise<PDFDocument> {
  const res = await ipcConvertDocxToPdf(b64ToBytes(docxB64));
  if (!res.success || !res.pdfBase64) throw new Error(res.error || "PDF conversion failed");
  return PDFDocument.load(b64ToBytes(res.pdfBase64));
}

/**
 * Convert multiple base64 DOCX documents to PDFDocuments in a SINGLE batched
 * Word / LibreOffice session (streaming progress to `onProgress`).
 */
export async function docxBatchToPdfs(
  entries: { key: string; label?: string; docxB64: string }[],
  onProgress?: (label: string) => void,
): Promise<Map<string, PDFDocument>> {
  const out = new Map<string, PDFDocument>();
  if (!entries.length) return out;
  const batchRes = await ipcConvertDocxBatchToPdf(
    entries.map((e) => ({ key: e.key, label: e.label, docxBase64: e.docxB64 })),
    (ev) => {
      if (onProgress) {
        onProgress(
          ev.label
            ? `Converting ${ev.label} (${ev.completed}/${ev.total})…`
            : `Converting drafts (${ev.completed}/${ev.total})…`
        );
      }
    },
  );
  if (!batchRes.success && batchRes.error) {
    throw new Error(batchRes.error);
  }
  for (const e of entries) {
    const r = batchRes.results?.[e.key];
    if (!r?.success || !r.pdfBase64) {
      throw new Error(r?.error || `PDF conversion failed for ${e.label || e.key}`);
    }
    out.set(e.key, await PDFDocument.load(b64ToBytes(r.pdfBase64)));
  }
  return out;
}

export interface WpBookmark {
  title: string;
  pageIndex: number;
  startPage?: number;
  endPage?: number;
  children?: WpBookmark[]; // nested constituents (colly annexures)
}

// Read an annexure/constituent file to bytes (File object, or disk path via the
// electron IPC).
export async function fileBytes(file: any, filePath?: string): Promise<Uint8Array | null> {
  try {
    if (file && typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
    const path = filePath || (file as any)?.path;
    const el = (typeof window !== "undefined" ? (window as any).electron : null);
    if (path && el?.readFileByPath) {
      const res = await el.readFileByPath(path);
      if (res?.data) return b64ToBytes(res.data);
    }
  } catch { /* ignore */ }
  return null;
}

// Bytes → a PDFDocument. PDFs load directly; images (PNG/JPG) become a one-page
// PDF. Returns null if neither works.
export async function pdfFromBytes(bytes: Uint8Array): Promise<PDFDocument | null> {
  try { return await PDFDocument.load(bytes, { ignoreEncryption: true }); } catch { /* not a PDF */ }
  try {
    const d = await PDFDocument.create();
    let img;
    try { img = await d.embedPng(bytes); } catch { img = await d.embedJpg(bytes); }
    const pg = d.addPage([img.width, img.height]);
    pg.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    return d;
  } catch { /* not an image either */ }
  return null;
}

// Build one outline dict (recursively for children). Returns its ref and the
// number of descendants (for the parent's Count).
function buildOutline(ctx: any, pages: any[], bm: WpBookmark): { ref: PDFRef; count: number } {
  const pageRef = pages[bm.pageIndex].ref;
  const h = pages[bm.pageIndex].getHeight();
  let title = bm.title;
  if (bm.startPage !== undefined && bm.endPage !== undefined) {
    title += bm.startPage === bm.endPage ? ` [p.${bm.startPage}]` : ` [pp.${bm.startPage}-${bm.endPage}]`;
  }
  const d = PDFDict.withContext(ctx);
  d.set(PDFName.of("Title"), PDFHexString.fromText(title));
  const dest = PDFArray.withContext(ctx);
  dest.push(pageRef); dest.push(PDFName.of("XYZ")); dest.push(PDFNumber.of(0)); dest.push(PDFNumber.of(h)); dest.push(PDFNumber.of(0));
  d.set(PDFName.of("Dest"), dest);
  const ref = ctx.register(d);

  const kids = (bm.children || []).filter(c => c.pageIndex >= 0 && c.pageIndex < pages.length);
  if (kids.length) {
    const childRefs: PDFRef[] = [];
    let total = 0;
    for (const c of kids) { const r = buildOutline(ctx, pages, c); childRefs.push(r.ref); total += 1 + r.count; }
    for (let i = 0; i < childRefs.length; i++) {
      const cd = ctx.lookup(childRefs[i]) as PDFDict;
      cd.set(PDFName.of("Parent"), ref);
      if (i > 0) cd.set(PDFName.of("Prev"), childRefs[i - 1]);
      if (i < childRefs.length - 1) cd.set(PDFName.of("Next"), childRefs[i + 1]);
    }
    d.set(PDFName.of("First"), childRefs[0]);
    d.set(PDFName.of("Last"), childRefs[childRefs.length - 1]);
    d.set(PDFName.of("Count"), PDFNumber.of(total));
    return { ref, count: total };
  }
  return { ref, count: 0 };
}

// Nesting-capable outline (one level deep for colly constituents).
export function applyWpBookmarks(pdf: PDFDocument, entries: WpBookmark[]) {
  const top = entries.filter(bm => bm.pageIndex >= 0 && bm.pageIndex < pdf.getPageCount());
  if (top.length === 0) return;
  try {
    const ctx = pdf.context;
    const pages = pdf.getPages();
    const built = top.map(bm => buildOutline(ctx, pages, bm));
    const refs = built.map(b => b.ref);
    for (let i = 0; i < refs.length; i++) {
      const d = ctx.lookup(refs[i]) as PDFDict;
      if (i > 0) d.set(PDFName.of("Prev"), refs[i - 1]);
      if (i < refs.length - 1) d.set(PDFName.of("Next"), refs[i + 1]);
    }
    const outlines = PDFDict.withContext(ctx);
    outlines.set(PDFName.of("Type"), PDFName.of("Outlines"));
    outlines.set(PDFName.of("First"), refs[0]);
    outlines.set(PDFName.of("Last"), refs[refs.length - 1]);
    outlines.set(PDFName.of("Count"), PDFNumber.of(built.reduce((s, b) => s + 1 + b.count, 0)));
    const ref = ctx.register(outlines);
    for (const r of refs) (ctx.lookup(r) as PDFDict).set(PDFName.of("Parent"), ref);
    (ctx.lookup(ctx.trailerInfo.Root) as PDFDict).set(PDFName.of("Outlines"), ref);
  } catch (e) {
    console.warn("[WP PDF] bookmark application failed:", e);
  }
}

export async function generateWpPdf(
  project: DraftoProject,
  onProgress?: (label: string) => void,
  signal?: AbortSignal,
): Promise<{ success: boolean; pdfBase64?: string; shortPdfBase64?: string; shortBookmarksFileName?: string; fileName: string; error?: string; annexureFirstPages?: Record<string, string | number> }> {
  const fmt = resolveCourtFormat(project);
  const fileName = getPaperbookFileName(project, fmt.isCustom ? fmt.documentType : "Writ Petition");
  try {
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    const merged = await PDFDocument.create();
    const bookmarks: WpBookmark[] = [];
    const stamps: { pageIndex: number; number: number }[] = [];
    const annexLabelStamps: { pageIndex: number; text: string }[] = [];
    const trueCopyPages: number[] = [];
    const uploads = project.wp.uploads || ({} as any);

    // ── PASS 1: collect every body component (the Index is generated last, once
    // page ranges are known). Each carries its index key so ranges line up. ──
    // `pdf: null` marks a PHANTOM item: it consumes `phantomPages` printed page
    // number(s) in the Index without adding any pages to the PDF — used for the
    // Court Fee / Proof of Service slots when nothing is uploaded (the printed
    // receipt/acknowledgement is inserted physically at that page).
    // `trueCopy` marks annexure pages that receive the True Copy stamp.
    interface BodyItem { key: string; title: string; pdf: PDFDocument | null; paginated: boolean; colly?: { title: string; offset: number }[]; label?: string; phantomPages?: number; trueCopy?: boolean; subCopy?: { typedOffset: number; trueOffset: number }; }
    const items: BodyItem[] = [];
    const pendingDocx: { key: string; label: string; docxB64: string; itemIdx: number }[] = [];

    const queueDocx = (docx: string | undefined, key: string, title: string) => {
      if (!docx) return;
      const itemIdx = items.length;
      items.push({ key, title, pdf: null, paginated: true });
      pendingDocx.push({ key: `wp_${itemIdx}_${key}`, label: title, docxB64: docx, itemIdx });
    };
    const genItem = async (gen: (p: DraftoProject) => Promise<{ docx?: string }>, key: string, title: string) => {
      const res = await gen(project);
      queueDocx(res.docx, key, title);
    };
    const uploadItem = async (entry: any, key: string, title: string): Promise<boolean> => {
      const bytes = await fileBytes(entry?.file, entry?.filePath);
      if (!bytes) return false;
      const pdf = await pdfFromBytes(bytes);
      if (!pdf || pdf.getPageCount() === 0) return false;
      items.push({ key, title, pdf, paginated: true });
      return true;
    };

    onProgress?.("Building front matter…");
    // Front matter follows the user-configured order (must match wpIndexItems).
    // The PDF path opts into the advocate signature (Settings → Writ Petition);
    // plain .docx exports never carry it.
    const frontGens: Record<"notice" | "urgency" | "memo", { gen: (p: DraftoProject) => Promise<{ docx?: string }>; title: string }> = {
      notice: { gen: (p) => generateWpNoticeOfMotion(p, true), title: "Notice of Motion" },
      urgency: { gen: (p) => generateWpUrgencyApplication(p, true), title: "Urgency Application" },
      memo: { gen: (p) => generateWpMemoOfParties(p, true), title: "Memo of Parties" },
    };
    for (const k of wpFrontMatterOrder(project)) await genItem(frontGens[k].gen, k, frontGens[k].title);
    await genItem(generateWpSynopsisAndLod, "slod", "Synopsis and List of Dates");
    const petBookmarkTitle = fmt.isCustom ? fmt.documentType : `Writ Petition under Article ${project.wp.articleBasis}`;
    await genItem((p) => generateWpPetition(p, { includeAffidavit: false, includeSignature: true }), "petition", petBookmarkTitle);
    if (!(await uploadItem(uploads.signedAffidavit, "affidavit", "Affidavit"))) {
      await genItem(generateWpAffidavit, "affidavit", "Affidavit");
    }

    // Helper to find matching annexure across both wp.factsRows and listOfDates,
    // preferring whichever record actually carries attached PDF file(s).
    const hasAnyAnnexFile = (x: any) =>
      Boolean(
        x?.file ||
        x?.filePath ||
        x?.typedOrTranslatedFile ||
        x?.typedOrTranslatedFilePath ||
        (Array.isArray(x?.collyDocuments) && x.collyDocuments.some((c: any) => c?.file || c?.filePath))
      );
    const findMatchingAnnex = (annexId: string) => {
      const pools = [
        ...((project.wp as any)?.factsRows || []),
        ...(project.listOfDates || []),
      ];
      let firstMatch: any = null;
      for (const r of pools) {
        const found = (r.annexures || []).find((a: any) => a.id === annexId);
        if (found) {
          if (hasAnyAnnexFile(found)) return found;
          if (!firstMatch) firstMatch = found;
        }
      }
      return firstMatch;
    };

    // Annexures (impugned-order first). Colly annexures are assembled from their
    // constituent files with nested bookmarks; missing files get a placeholder.
    const annexCopiesMeta: Record<string, { typedOffset: number; trueOffset: number }> = {};
    for (const { annex, pNumber } of wpAnnexureOrder(project)) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      const aLabelBase = formatAnnexureLabel(pNumber, fmt.annexureSeries, false);
      const aLabelColly = formatAnnexureLabel(pNumber, fmt.annexureSeries, true);
      onProgress?.(`${aLabelBase}…`);
      let src: PDFDocument | null = null;
      const collyChildren: { title: string; offset: number }[] = [];
      const altAnnex = findMatchingAnnex(annex.id);

      const baseTitle = factsAnnexureSentence(pNumber, annex, fmt.annexureSeries).replace(/\.\s*$/, "");
      if (annex.isColly && (annex.collyDocuments?.length ?? 0) > 0) {
        src = await PDFDocument.create();
        for (let cIdx = 0; cIdx < annex.collyDocuments.length; cIdx++) {
          if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
          const cd = annex.collyDocuments[cIdx];
          const altCd = altAnnex?.collyDocuments?.[cIdx];
          const offset = src.getPageCount();
          let bytes = await fileBytes(cd.file, cd.filePath);
          if (!bytes && altCd) {
            bytes = await fileBytes(altCd.file, altCd.filePath);
          }
          const cpdf = bytes ? await pdfFromBytes(bytes) : null;
          if (cpdf && cpdf.getPageCount() > 0) {
            const cp = await src.copyPages(cpdf, cpdf.getPageIndices());
            cp.forEach(p => src!.addPage(p));
          } else { src.addPage(); }
          collyChildren.push({ title: cd.title || cd.date || "Document", offset });
        }
        if (!src || src.getPageCount() === 0) { src = await PDFDocument.create(); src.addPage(); }
        items.push({
          key: `annex:${annex.id}`,
          title: baseTitle,
          pdf: src,
          paginated: true,
          colly: collyChildren.length ? collyChildren : undefined,
          label: aLabelColly,
          trueCopy: true,
        });
      } else {
        let bytes = await fileBytes(annex.file, annex.filePath);
        if (!bytes && altAnnex) {
          bytes = await fileBytes(altAnnex.file, altAnnex.filePath);
        }
        const isPairedCopy =
          annex.copyType === "true and typed copy" ||
          annex.copyType === "true and translated copy";
        let typedBytes = isPairedCopy
          ? await fileBytes(annex.typedOrTranslatedFile, annex.typedOrTranslatedFilePath)
          : null;
        if (isPairedCopy && !typedBytes && altAnnex) {
          typedBytes = await fileBytes(altAnnex.typedOrTranslatedFile, altAnnex.typedOrTranslatedFilePath);
        }
        const hasTyped = isPairedCopy && !!typedBytes;
        const copyKind =
          annex.copyType === "true and translated copy" || annex.copyType === "translated copy"
            ? "Translated Copy"
            : "Typed Copy";
        const translatedFirst = !!getSettings().slpTranslatedCopyFirst;

        const rawDesc = cleanAnnexureTitle(annex.title, annex.date, { stripCopyPrefix: true }) || "[description]";
        const datedPart = annex.date?.trim() ? ` dated ${annex.date.trim()}` : "";
        const cleanDesc = withAnnexureCustomText(`${rawDesc}${datedPart}`, annex).replace(/\.\s*$/, "");

        if (hasTyped && bytes) {
          let origPdf = await pdfFromBytes(bytes);
          let typedPdf = await pdfFromBytes(typedBytes!);
          if (!origPdf || origPdf.getPageCount() === 0) { origPdf = await PDFDocument.create(); origPdf.addPage(); }
          if (!typedPdf || typedPdf.getPageCount() === 0) { typedPdf = await PDFDocument.create(); typedPdf.addPage(); }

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
          if (translatedFirst) {
            items.push(typedItem, origItem);
          } else {
            items.push(origItem, typedItem);
          }
        } else if (hasTyped && !bytes) {
          src = await pdfFromBytes(typedBytes!);
          if (!src || src.getPageCount() === 0) { src = await PDFDocument.create(); src.addPage(); }
          items.push({
            key: `annex:${annex.id}`,
            title: `${aLabelBase}: ${copyKind.toLowerCase().replace(/^./, (c) => c.toUpperCase())} of ${cleanDesc}`,
            pdf: src,
            paginated: true,
            label: `${copyKind} of ${aLabelBase}`,
            trueCopy: true,
          });
        } else {
          src = bytes ? await pdfFromBytes(bytes) : null;
          if (!src || src.getPageCount() === 0) { src = await PDFDocument.create(); src.addPage(); }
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

    // CM/IA applications (each separately bookmarked, immediately followed by its
    // own A-series annexures), then Vakalatnama, Court Fee, Proof of Service.
    const cms = wpActiveCms(project);
    for (let i = 0; i < cms.length; i++) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      onProgress?.(`${fmt.appShort} Application ${i + 1}…`);
      const signed = wpCmSignedAffidavit(project, cms[i].key);
      const signedBytes = signed ? await fileBytes(signed.file, signed.filePath) : null;
      const signedPdf = signedBytes ? await pdfFromBytes(signedBytes) : null;

      const cmBookmarkTitle = wpCmTitle(cms[i], project);
      const res = await generateWpSingleCm(project, i, true, !!signedPdf);
      queueDocx(res.docx, `cm:${i}`, cmBookmarkTitle);
      if (signedPdf) {
        items.push({ key: `cmaff:${i}`, title: `${cmBookmarkTitle} — Affidavit (signed)`, pdf: signedPdf, paginated: true });
      }
      for (const { annex, aNumber } of cms[i].annexures) {
        onProgress?.(`${fmt.appShort} ${i + 1} — Annexure A-${aNumber}…`);
        const bytes = await fileBytes(annex.file, annex.filePath);
        let src = bytes ? await pdfFromBytes(bytes) : null;
        if (!src || src.getPageCount() === 0) { src = await PDFDocument.create(); src.addPage(); }
        items.push({
          key: `cmannex:${annex.id}`,
          title: `${cmAnnexLabel(aNumber)}: ${cmAnnexIndexText(annex).replace(/\.\s*$/, "")}`,
          pdf: src,
          paginated: true,
          label: cmAnnexLabel(aNumber),
          trueCopy: true,
        });
      }
    }
    const vakTitle = vakalatnamaIndexTitle("Vakalatnama", project.vakalatnamaWithBoardResolution, project.vakalatnamaWithAuthorityLetter);
    const vakExtras: PDFDocument[] = [];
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
      await genItem(generateWpVakalatnama, "vakalatnama", vakTitle);
    }

    // Batch-convert ALL generated WP drafts in a SINGLE Word/LibreOffice session!
    if (pendingDocx.length > 0) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      onProgress?.(`Converting ${pendingDocx.length} drafts to PDF…`);
      const converted = await docxBatchToPdfs(pendingDocx, onProgress);
      for (const job of pendingDocx) {
        items[job.itemIdx].pdf = converted.get(job.key) ?? null;
      }
    }

    if (vakExtras.length > 0) {
      const vakItem = items.find((it) => it.key === "vakalatnama");
      if (vakItem?.pdf) {
        for (const extraPdf of vakExtras) {
          const cp = await vakItem.pdf.copyPages(extraPdf, extraPdf.getPageIndices());
          cp.forEach((p) => vakItem.pdf!.addPage(p));
        }
      } else {
        const mergedExtras = await PDFDocument.create();
        for (const extraPdf of vakExtras) {
          const cp = await mergedExtras.copyPages(extraPdf, extraPdf.getPageIndices());
          cp.forEach((p) => mergedExtras.addPage(p));
        }
        items.push({ key: "vakalatnama", title: vakTitle, pdf: mergedExtras, paginated: true });
      }
    }
    // Court Fee / Proof of Service: when not uploaded, the Index still reserves
    // one page each so the row carries the page number the physical insert will
    // occupy; nothing is added to the PDF itself.
    if (!(await uploadItem(uploads.courtFee, "courtfee", "Court Fee"))) {
      items.push({ key: "courtfee", title: "Court Fee", pdf: null, paginated: true, phantomPages: 1 });
    }
    if (!(await uploadItem(uploads.proofOfService, "proofofservice", "Proof of Service"))) {
      items.push({ key: "proofofservice", title: "Proof of Service", pdf: null, paginated: true, phantomPages: 1 });
    }

    // ── Compute printed page ranges (continuous from 1) for the Index. ──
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
    // Combine split annex + typed/translated ranges into one Index row range.
    for (const k in rangeByKey) {
      if (k.endsWith(":typed")) {
        const baseKey = k.slice(0, -":typed".length);
        const rBase = rangeByKey[baseKey];
        const rTyped = rangeByKey[k];
        if (rBase && rTyped) {
          pageRanges[baseKey] = fmtRange({ s: Math.min(rBase.s, rTyped.s), e: Math.max(rBase.e, rTyped.e) });
        }
      }
    }
    // Annexure-id → first paper-book page (P-series and CM A-series), for the
    // quick briefing note.
    const annexureFirstPages: Record<string, string | number> = {};
    for (const k in rangeByKey) {
      if (k.endsWith(":typed")) continue;
      const m = k.match(/^(?:annex|cmannex):(.+)$/);
      if (m) {
        const id = m[1];
        const base = rangeByKey[k].s;
        const typedRange = rangeByKey[`${k}:typed`];
        if (typedRange) {
          annexureFirstPages[id] = `${typedRange.s} [${base}]`;
        } else {
          annexureFirstPages[id] = base;
        }
      }
    }
    if (rangeByKey["petition"]) {
      annexureFirstPages["petition"] = rangeByKey["petition"].s;
    }
    // The Index "Writ Petition … with affidavit" row spans petition + affidavit.
    if (rangeByKey["petition"]) {
      pageRanges["petition"] = fmtRange({ s: rangeByKey["petition"].s, e: (rangeByKey["affidavit"] ?? rangeByKey["petition"]).e });
      for (let i = 0; i < cms.length; i++) {
        if (rangeByKey[`cm:${i}`] && rangeByKey[`cmaff:${i}`]) {
          pageRanges[`cm:${i}`] = fmtRange({ s: rangeByKey[`cm:${i}`].s, e: rangeByKey[`cmaff:${i}`].e });
        }
      }
    }

    // ── Generate the Index with the page ranges, then assemble Index-first. ──
    onProgress?.("Building index…");
    const idxRes = await generateWpIndex(project, pageRanges, true);
    const indexPdf = idxRes.docx ? await docxToPdf(idxRes.docx) : null;

    // Locate the page offset of "PRAYERS:" in the Writ Petition and each CM so we
    // can emit independent "PRAYER [pg.__]" bookmarks with the stamped page number.
    const prayerOffsetByKey: Record<string, number> = {};
    for (const it of items) {
      if ((it.key === "petition" || /^cm:\d+$/.test(it.key)) && it.pdf) {
        try {
          const off = await findHeadingPageOffset(await it.pdf.save(), /\bPRAYERS\s*:/i);
          if (off >= 0) prayerOffsetByKey[it.key] = off;
        } catch (e) {
          console.warn(`Could not find PRAYERS offset in ${it.key}:`, e);
        }
      }
    }

    let printedPage = 1;
    const addToMerged = async (src: PDFDocument | null, title: string, paginated: boolean, opts?: { key?: string; colly?: { title: string; offset: number }[]; label?: string; phantomPages?: number; trueCopy?: boolean }) => {
      if (!src) {
        // Phantom slot: advance the printed page counter without adding pages
        // (no bookmark — there is no page to point at).
        if (paginated) printedPage += opts?.phantomPages ?? 0;
        return;
      }
      const count = src.getPageCount();
      if (count === 0) return;
      const startIndex = merged.getPageCount();
      const cp = await merged.copyPages(src, src.getPageIndices());
      cp.forEach(p => merged.addPage(p));
      const bm: WpBookmark = { title, pageIndex: startIndex };
      if (paginated) {
        bm.startPage = printedPage;
        bm.endPage = printedPage + count - 1;
        for (let i = 0; i < count; i++) stamps.push({ pageIndex: startIndex + i, number: printedPage + i });
        printedPage += count;
      }
      if (opts?.colly) bm.children = opts.colly.map(c => ({ title: c.title, pageIndex: startIndex + c.offset }));
      // The annexure label goes on the FIRST page of the annexure only.
      if (opts?.label) annexLabelStamps.push({ pageIndex: startIndex, text: opts.label });
      if (opts?.trueCopy) for (let i = 0; i < count; i++) trueCopyPages.push(startIndex + i);
      bookmarks.push(bm);
      if (opts?.key && prayerOffsetByKey[opts.key] !== undefined && paginated && bm.startPage !== undefined) {
        const off = prayerOffsetByKey[opts.key];
        const prayerPage = bm.startPage + off;
        bookmarks.push({
          title: "PRAYER",
          pageIndex: startIndex + off,
          startPage: prayerPage,
          endPage: prayerPage,
        });
      }
    };

    if (indexPdf) await addToMerged(indexPdf, "Index", false); // Index pages are unnumbered
    for (const it of items) await addToMerged(it.pdf, it.title, it.paginated, { key: it.key, colly: it.colly, label: it.label, phantomPages: it.phantomPages, trueCopy: it.trueCopy });

    // Stamp page numbers, annexure labels (first page of each annexure) and the
    // True Copy mark — all settings-driven (Settings → Writ Petition) and
    // rotation-aware (see visualFrame above).
    onProgress?.("Numbering pages…");
    const st: WpStampSettings = getWpStampSettings();
        const font = await embedStampFont(merged, st.font);

    for (const s of stamps) {
      const page = merged.getPage(s.pageIndex);
      const f = visualFrame(page);
      const text = String(s.number);
      const tw = font.widthOfTextAtSize(text, st.pageNumberSizePt);
      stampVisualText(page, font, text, st.pageNumberSizePt,
        f.visualWidth - st.pageNumberMarginRightPt - tw,
        f.visualHeight - st.pageNumberMarginTopPt - st.pageNumberSizePt,
        st.stampBackground);
    }

    for (const s of annexLabelStamps) {
      const page = merged.getPage(s.pageIndex);
      const f = visualFrame(page);
      const tw = font.widthOfTextAtSize(s.text, st.annexureLabelSizePt);
      const aRight = st.annexureLabelPosition === "center"
        ? (f.visualWidth - tw) / 2
        : f.visualWidth - st.pageNumberMarginRightPt - tw; // right: aligned under the page number
      const aUp = st.annexureLabelPosition === "center"
        ? f.visualHeight - st.annexureLabelMarginPt - st.annexureLabelSizePt
        : f.visualHeight - st.pageNumberMarginTopPt - st.pageNumberSizePt - st.annexureLabelSizePt - 8;
      stampVisualText(page, font, s.text, st.annexureLabelSizePt, aRight, aUp, st.stampBackground);
    }

    // True Copy mark ("True Copy" text, with small advocate signature above it
    // when uploaded) at the visual bottom-left/centre of EVERY annexure page.
    // Decoupled from signature PNG so advocates without an uploaded signature
    // still get "True Copy" stamped cleanly.
    if (st.trueCopy && trueCopyPages.length) {
      let sigImage = null;
      if (st.signaturePngBase64 && st.signatureAspect > 0) {
        try { sigImage = await merged.embedPng(b64ToBytes(st.signaturePngBase64)); } catch { sigImage = null; }
      }
      const tcSize = 9;
      const gap = 3;
      const tcText = "True Copy";
      const tcTw = font.widthOfTextAtSize(tcText, tcSize);
      const imgW = sigImage ? st.signatureHalfWidthPt : 0;
      const imgH = sigImage ? imgW * st.signatureAspect : 0;
      for (const pageIndex of trueCopyPages) {
        const page = merged.getPage(pageIndex);
        const f = visualFrame(page);
        const isCentre = st.trueCopyPosition === "center";
        const textRightOff = isCentre ? (f.visualWidth - tcTw) / 2 : st.trueCopyMarginXPt;
        const imgRightOff = isCentre ? (f.visualWidth - imgW) / 2 : st.trueCopyMarginXPt;
        const textUpOff = st.trueCopyMarginBottomPt;
        const imgUpOff = st.trueCopyMarginBottomPt + tcSize + gap;
        if (st.trueCopyBackground) {
          const pad = 3;
          const rMin = (sigImage ? Math.min(textRightOff, imgRightOff) : textRightOff) - pad;
          const rMax = (sigImage ? Math.max(textRightOff + tcTw, imgRightOff + imgW) : textRightOff + tcTw) + pad;
          const upMin = textUpOff - tcSize * 0.25 - pad;
          const upMax = (sigImage ? imgUpOff + imgH : textUpOff + tcSize) + pad;
          const a = f.toXY(rMin, upMin);
          page.drawRectangle({ x: a.x, y: a.y, width: rMax - rMin, height: upMax - upMin, color: rgb(1, 1, 1), rotate: degrees(f.rotation) });
        }
        if (sigImage) {
          const imgA = f.toXY(imgRightOff, imgUpOff);
          page.drawImage(sigImage, { x: imgA.x, y: imgA.y, width: imgW, height: imgH, rotate: degrees(f.rotation) });
        }
        const textA = f.toXY(textRightOff, textUpOff);
        page.drawText(tcText, { x: textA.x, y: textA.y, size: tcSize, font, color: rgb(0, 0, 0), rotate: degrees(f.rotation) });
      }
    }

    onProgress?.("Adding bookmarks & clickable Index…");
    applyWpBookmarks(merged, bookmarks);

    // Add clickable GoTo link annotations on the Index pages so judges can tap
    // any Index row to jump straight to that pleading or annexure.
    const indexPageCount = indexPdf ? indexPdf.getPageCount() : 0;
    if (indexPageCount > 0) {
      const idxPages = Array.from({ length: indexPageCount }, (_, i) => i);
      const sNoByKey: Record<string, number> = {};
      wpIndexItems(project).forEach((it, idx) => { sNoByKey[it.key] = idx + 1; });

      // Build targets keyed cleanly to each Index row (using first merged page per key)
      const firstBmByKey = new Map<string, WpBookmark>();
      const itemKeys = items.map((it) => it.key);
      // Match bookmarks (skipping Index and PRAYER) back to item keys in order
      let bmCursor = 0;
      for (let ii = 0; ii < items.length; ii++) {
        const it = items[ii];
        if (!it.pdf || it.pdf.getPageCount() === 0) continue;
        while (bmCursor < bookmarks.length && (bookmarks[bmCursor].title === "Index" || bookmarks[bmCursor].title === "PRAYER")) {
          bmCursor++;
        }
        const bm = bookmarks[bmCursor];
        if (bm) {
          const baseKey = it.key.endsWith(":typed") ? it.key.slice(0, -":typed".length) : it.key;
          if (!firstBmByKey.has(baseKey)) firstBmByKey.set(baseKey, bm);
          bmCursor++;
        }
      }
      void itemKeys;

      const linkTargets = Array.from(firstBmByKey.entries()).map(([key, bm]) => ({
        label: bm.title,
        pageIndex: bm.pageIndex,
        pageLabel: bm.startPage,
        sNo: sNoByKey[key],
      }));

      await addIndexPageLinks(merged, idxPages, linkTargets);
    }

    let wpLodOffset = -1;
    const slodItem = items.find((it) => it.key === "slod");
    if (slodItem?.pdf) {
      try {
        wpLodOffset = await findLodPageOffset(await slodItem.pdf.save());
      } catch (e) {
        console.warn("Could not find LoD page offset in WP:", e);
      }
    }

    const shortBookmarks: WpBookmark[] = [];
    for (const b of bookmarks) {
      if (b.title === "Index" || b.title === "Notice of Motion" || b.title === "Urgency Application" || b.title === "Urgent Application" || b.title === "Memo of Parties") {
        continue;
      }
      if (b.title === "Synopsis and List of Dates") {
        const slodStart = rangeByKey["slod"]?.s ?? b.startPage ?? 1;
        shortBookmarks.push({ title: `Synopsis @${slodStart}`, pageIndex: b.pageIndex });
        if (wpLodOffset > 0) {
          shortBookmarks.push({
            title: `List of Dates @${slodStart + wpLodOffset}`,
            pageIndex: b.pageIndex + wpLodOffset,
          });
        }
      } else if (b.title.startsWith("Writ Petition") || (fmt.isCustom && b.title === fmt.documentType)) {
        shortBookmarks.push({ title: `${fmt.isCustom ? fmt.documentType : "Writ Petition"} @${b.startPage || 1}`, pageIndex: b.pageIndex });
      } else if (b.title === "PRAYER" || b.title.startsWith("PRAYER [pg.")) {
        shortBookmarks.push({
          title: b.title === "PRAYER" && b.startPage !== undefined ? `PRAYER [pg.${b.startPage}]` : b.title,
          pageIndex: b.pageIndex,
        });
      } else if (/^(?:(?:Typed|Translated) Copy of )?(?:Annexure|Ex\.|Exhibit)/i.test(b.title)) {
        const isTyped = /^Typed Copy of |\bTyped copy\b|\(Typed Copy\)/i.test(b.title);
        const isTranslated = /^Translated Copy of |\bTranslated copy\b|\(Translated Copy\)/i.test(b.title);
        const cleanTitle = b.title
          .replace(/^(?:Typed|Translated) Copy of /i, "")
          .replace(/\s*\((Typed|Translated) Copy\)\s*$/i, "");
        const colonMatch = cleanTitle.match(/^((?:Annexure|Ex\.|Exhibit)[^:]+?)(?:\s*\(Colly\))?:\s*(.+)$/i);
        const proseMatch = cleanTitle.match(
          /^((?:Annexure|Ex\.|Exhibit)\s*\S+?)(?:\s*\(Colly\))?\s+(?:is|are)\s+(?:a\s+(?:true(?:\s+and\s+(?:typed|translated))?|typed|translated)\s+copy|(?:Typed|Translated)\s+Copy|true\s+copies)\s+of\s+(.+)$/i
        );
        const m = colonMatch || proseMatch;
        const shortTag = m ? m[1].replace(/^Annexure[\s-]*/i, "").trim() : "";
        const desc = m ? shortAnnexureTitle(m[2]) : "Annexure";
        const suffix = isTranslated ? " (Translated)" : isTyped ? " (Typed)" : "";
        shortBookmarks.push({ title: `${shortTag ? `${shortTag}: ` : ""}${desc}${suffix} @${b.startPage || ""}`, pageIndex: b.pageIndex });
      } else if ((b.title.startsWith("CM Appl.") || b.title.startsWith("CM Application") || b.title.startsWith(`${fmt.appNoPrefix} No.`)) && !b.title.endsWith("— Affidavit (signed)")) {
        const desc = shortAnnexureTitle(b.title.replace(/^(?:CM Appl(?:ication)?|I\.A\.|C\.M\. Appl\.|M\.A\.|[^:]+?)\.?\s*(?:No\.?\s*[^\s]+\s*of\s*\d+:|\d+:)\s*/i, ""));
        shortBookmarks.push({ title: `${fmt.appShort}: ${desc} @${b.startPage || ""}`, pageIndex: b.pageIndex });
      } else if (b.title.startsWith("Vakalatnama") || b.title === "Court Fee" || b.title === "Proof of Service") {
        shortBookmarks.push({ title: `${b.title} @${b.startPage || ""}`, pageIndex: b.pageIndex });
      }
    }

    let shortPdfBase64: string | undefined;
    try {
      const shortDoc = await PDFDocument.create();
      const cp = await shortDoc.copyPages(merged, merged.getPageIndices());
      cp.forEach((p) => shortDoc.addPage(p));
      applyWpBookmarks(shortDoc, shortBookmarks);
      shortPdfBase64 = bytesToB64(await shortDoc.save());
    } catch (err) {
      console.warn("Failed to generate short bookmarks copy:", err);
    }
    const shortBookmarksFileName = getPaperbookFileName(project, "Paperbook (Short Bookmarks)");

    const bytes = await merged.save();
    return { success: true, pdfBase64: bytesToB64(bytes), fileName, shortPdfBase64, shortBookmarksFileName, annexureFirstPages };
  } catch (e: any) {
    return { success: false, fileName, error: e?.message || "WP PDF assembly failed" };
  }
}
