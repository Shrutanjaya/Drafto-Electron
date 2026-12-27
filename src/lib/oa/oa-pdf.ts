// CAT Original Application paper-book assembler.
//
// Mirrors the Writ Petition assembler: every generated component is converted to
// PDF, merged in filing order with the uploaded annexures and filing documents,
// then stamped with continuous top-right page numbers, "Annexure A-N" labels on
// each annexure's first page, and the True Copy mark — all driven by
// Settings → Original Application. Bookmarks are added for navigation.
//
// Filing order:
//   Index → Memo of Parties → Synopsis & List of Dates → Petition for Transfer
//   (+ Affidavit) → Miscellaneous Applications (each + Affidavit) → Original
//   Application (Paras 1–9) → Last Page(s) → Annexures → Vakalatnama →
//   Authority Letter(s) → Court Fee → Proof of Service

import { PDFDocument, rgb, degrees } from "pdf-lib";
import { embedStampFont } from "@/lib/pdf-stamp-fonts";
import { withAnnexureCustomText } from "@/lib/wp/wp-facts";
import type { DraftoProject } from "@/lib/schema";
import { getPaperbookFileName } from "@/lib/project-name";
import { cleanAnnexureTitle } from "@/lib/annexure-details";
import { shortAnnexureTitle, findLodPageOffset } from "@/lib/short-bookmarks";
import {
  b64ToBytes, bytesToB64, docxToPdf, docxBatchToPdfs, fileBytes, pdfFromBytes,
  applyWpBookmarks, visualFrame, stampVisualText, type WpBookmark,
} from "@/lib/wp/wp-pdf";
import { addIndexPageLinks } from "@/lib/pdf-index-links";
import { wpAnnexureOrder } from "@/lib/wp/wp-annexures";
import { getOaStampSettings } from "@/lib/oa/oa-settings";
import { getSettings } from "@/components/dialogs/settings-dialog";
import {
  generateOaIndexDoc, generateOaMemoDoc, generateOaSynopsisDoc, generateOaBodyOnly,
  generateOaLastPageDoc, generateOaMaDoc, generateOaMaAffidavitForDoc, generateOaVakalatnamaDoc,
  generateOaVakalatnamaForDoc, generateOaAuthorityLetterDoc, oaAnnexLabel, oaMaAnnexureOrder, oaSigning,
} from "@/lib/oa/oa-actions";

interface Item {
  key: string;
  title: string;
  pdf: PDFDocument | null;
  paginated: boolean;
  label?: string;                                   // annexure label stamp
  trueCopy?: boolean;                               // stamp True Copy on every page
  colly?: { title: string; offset: number }[];      // nested bookmarks
  phantomPages?: number;                            // consumes numbers, adds no pages
}

export async function generateOaPdf(
  project: DraftoProject,
  onProgress?: (label: string) => void,
  signal?: AbortSignal,
): Promise<{ success: boolean; pdfBase64?: string; shortPdfBase64?: string; shortBookmarksFileName?: string; fileName: string; error?: string; annexureFirstPages?: Record<string, string | number> }> {
  const fileName = getPaperbookFileName(project, "Original Application");
  try {
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    const merged = await PDFDocument.create();
    const bookmarks: WpBookmark[] = [];
    const stamps: { pageIndex: number; number: number }[] = [];
    const annexLabelStamps: { pageIndex: number; text: string }[] = [];
    const trueCopyPages: number[] = [];
    const uploads = (project.oa.uploads || {}) as any;
    const items: Item[] = [];
    const pendingDocx: { key: string; label: string; docxB64: string; itemIdx: number }[] = [];

    const add = async (docx: string | undefined, key: string, title: string) => {
      if (!docx) return;
      const itemIdx = items.length;
      items.push({ key, title, pdf: null, paginated: true });
      pendingDocx.push({ key: `oa_${itemIdx}_${key}`, label: title, docxB64: docx, itemIdx });
    };

    // ── PASS 1: body components (the Index is generated last, once page ranges
    //    are known, so its page column can be filled in). ──
    onProgress?.("Generating Memo of Parties…");
    await add((await generateOaMemoDoc(project, true)).docx, "memo", "Memo of Parties");

    onProgress?.("Generating Synopsis & List of Dates…");
    await add((await generateOaSynopsisDoc(project)).docx, "synopsis", "Synopsis and List of Dates");

    const sg = oaSigning(project);
    // Who swears each application's affidavit: Applicant No. 1 alone when the
    // others have given authority letters, otherwise every Applicant.
    const swearers: (number | undefined)[] = !sg.multi
      ? [undefined]
      : sg.authorityLetters ? [0] : sg.applicants.map((_, i) => i);

    const maJobs: { ma: any; key: string; bodyItemIdx: number }[] = [];

    const addApplication = async (ma: any, key: string, title: string) => {
      const bodyItemIdx = items.length;
      await add((await generateOaMaDoc(project, ma, { includeAffidavit: false, includeSignature: true })).docx, key, title);
      const maAnnexEntries = oaMaAnnexureOrder(ma);
      if (maAnnexEntries.length > 0 && items[bodyItemIdx]) {
        maJobs.push({ ma, key, bodyItemIdx });
      }
      // An uploaded signed affidavit (one PDF holding every signed copy)
      // replaces the generated ones.
      const signed = await fileBytes(ma.signedAffidavit?.file, ma.signedAffidavit?.filePath);
      const signedPdf = signed ? await pdfFromBytes(signed) : null;
      if (signedPdf) {
        items.push({ key, title: `${title} — Affidavit (signed)`, pdf: signedPdf, paginated: true });
      } else {
        for (const idx of swearers) {
          const suffix = idx != null && swearers.length > 1 ? ` — Applicant No. ${idx + 1}` : "";
          await add((await generateOaMaAffidavitForDoc(project, ma, idx)).docx, key, `${title} — Affidavit${suffix}`);
        }
      }
      // Application-specific annexures (Annexure-A, Annexure-B, … — fresh per application).
      for (const e of maAnnexEntries) {
        if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
        const bytes = await fileBytes(e.annex.file, e.annex.filePath);
        let src = bytes ? await pdfFromBytes(bytes) : null;
        if (!src || src.getPageCount() === 0) {
          src = await PDFDocument.create();
          src.addPage();
        }
        items.push({
          key: `${key}:annex:${e.annex.id}`,
          title: `${e.label}: ${e.annex.title || "[description]"}`,
          pdf: src,
          paginated: true,
          label: e.label,
          trueCopy: true,
        });
      }
    };
    let maCounter = 0;
    for (const ma of (project.oa.mas || [])) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (ma.kind === "pt") {
        onProgress?.("Generating Petition for Transfer…");
        await addApplication(ma, `ma:${ma.id}`, "Petition for Transfer");
      } else {
        maCounter++;
        onProgress?.(`Generating Miscellaneous Application ${maCounter}…`);
        await addApplication(ma, `ma:${ma.id}`, "Miscellaneous Application");
      }
    }

    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    onProgress?.("Generating the Original Application…");
    await add((await generateOaBodyOnly(project)).docx, "oa", "Original Application");

    // Last page(s): one per applicant when several sign, else a single copy. An
    // uploaded signed last page replaces the generated one.
    const applicants = (project.petitioners || []).filter((p) => p.name?.trim());
    const signedLast = await fileBytes(uploads.signedLastPage?.file, uploads.signedLastPage?.filePath);
    if (signedLast) {
      const src = await pdfFromBytes(signedLast);
      if (src) items.push({ key: "oa", title: "Last Page (signed)", pdf: src, paginated: true });
    } else if (applicants.length > 1 && sg.separateLastPages) {
      for (let i = 0; i < applicants.length; i++) {
        await add((await generateOaLastPageDoc(project, i, true)).docx, "oa", `Last Page — Applicant No. ${i + 1}`);
      }
    } else {
      await add((await generateOaLastPageDoc(project, null, true)).docx, "oa", "Last Page");
    }

    // ── Annexures (in A-order), each stamped and True-Copy marked ──
    onProgress?.("Adding annexures…");
    // Search BOTH oa.factsRows and listOfDates, prioritizing whichever matching
    // record actually carries attached PDF file(s) so uploaded files are never
    // shadowed by a file-less duplicate in the other table.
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
        ...((project.oa as any)?.factsRows || []),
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

    for (const entry of wpAnnexureOrder(project)) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      const a: any = entry.annex;
      const altAnnex = findMatchingAnnex(a.id);
      const label = oaAnnexLabel(entry.pNumber, a);
      const baseTitle = withAnnexureCustomText(`${label}: ${cleanAnnexureTitle(a.title, a.date) || "[description]"}`, a).replace(/\.\s*$/, "");
      let src: PDFDocument | null = null;
      const colly: { title: string; offset: number }[] = [];

      if (a.isColly && (a.collyDocuments || []).length) {
        // Each constituent is appended in order and bookmarked separately.
        src = await PDFDocument.create();
        for (let cIdx = 0; cIdx < a.collyDocuments.length; cIdx++) {
          const cd = a.collyDocuments[cIdx];
          const altCd = altAnnex?.collyDocuments?.[cIdx];
          let bytes = await fileBytes(cd.file, cd.filePath);
          if (!bytes && altCd) bytes = await fileBytes(altCd.file, altCd.filePath);
          const part = bytes ? await pdfFromBytes(bytes) : null;
          if (!part) continue;
          colly.push({ title: cd.title || cd.date || "Document", offset: src.getPageCount() });
          const copied = await src.copyPages(part, part.getPageIndices());
          copied.forEach((pg) => src!.addPage(pg));
        }
        if (!src || src.getPageCount() === 0) { src = await PDFDocument.create(); src.addPage(); }
        items.push({
          key: `annex:${a.id}`,
          title: baseTitle,
          pdf: src,
          paginated: true,
          label,
          trueCopy: true,
          colly: colly.length ? colly : undefined,
        });
      } else {
        let bytes = await fileBytes(a.file, a.filePath);
        if (!bytes && altAnnex) bytes = await fileBytes(altAnnex.file, altAnnex.filePath);
        const isPairedCopy =
          a.copyType === "true and typed copy" ||
          a.copyType === "true and translated copy";
        let typedBytes = isPairedCopy
          ? await fileBytes(a.typedOrTranslatedFile, a.typedOrTranslatedFilePath)
          : null;
        if (isPairedCopy && !typedBytes && altAnnex) {
          typedBytes = await fileBytes(altAnnex.typedOrTranslatedFile, altAnnex.typedOrTranslatedFilePath);
        }
        const hasTyped = isPairedCopy && !!typedBytes;
        const copyKind =
          a.copyType === "true and translated copy" || a.copyType === "translated copy"
            ? "Translated Copy"
            : "Typed Copy";
        const translatedFirst = !!getSettings().slpTranslatedCopyFirst;

        const rawDesc = cleanAnnexureTitle(a.title, a.date, { stripCopyPrefix: true }) || "[description]";
        const datedPart = a.date?.trim() ? ` dated ${a.date.trim()}` : "";
        const cleanDesc = withAnnexureCustomText(`${rawDesc}${datedPart}`, a).replace(/\.\s*$/, "");

        if (hasTyped && bytes) {
          let origPdf = await pdfFromBytes(bytes);
          let typedPdf = await pdfFromBytes(typedBytes!);
          if (!origPdf || origPdf.getPageCount() === 0) { origPdf = await PDFDocument.create(); origPdf.addPage(); }
          if (!typedPdf || typedPdf.getPageCount() === 0) { typedPdf = await PDFDocument.create(); typedPdf.addPage(); }

          const origItem: Item = {
            key: `annex:${a.id}`,
            title: `${label}: True copy of ${cleanDesc}`,
            pdf: origPdf,
            paginated: true,
            label,
            trueCopy: true,
          };
          const typedItem: Item = {
            key: `annex:${a.id}:typed`,
            title: `${copyKind} of ${label}: ${cleanDesc}`,
            pdf: typedPdf,
            paginated: true,
            label: `${copyKind} of ${label}`,
            trueCopy: true,
          };
          if (translatedFirst) items.push(typedItem, origItem);
          else items.push(origItem, typedItem);
        } else if (hasTyped && !bytes) {
          src = await pdfFromBytes(typedBytes!);
          if (!src || src.getPageCount() === 0) { src = await PDFDocument.create(); src.addPage(); }
          items.push({
            key: `annex:${a.id}`,
            title: `${label}: ${copyKind.toLowerCase().replace(/^./, (c) => c.toUpperCase())} of ${cleanDesc}`,
            pdf: src,
            paginated: true,
            label: `${copyKind} of ${label}`,
            trueCopy: true,
          });
        } else {
          src = bytes ? await pdfFromBytes(bytes) : null;
          if (!src || src.getPageCount() === 0) { src = await PDFDocument.create(); src.addPage(); }
          const singleCopy = (a.copyType || "true copy").replace(/^./, (c: string) => c.toUpperCase());
          items.push({
            key: `annex:${a.id}`,
            title: `${label}: ${singleCopy} of ${cleanDesc}`,
            pdf: src,
            paginated: true,
            label,
            trueCopy: true,
          });
        }
      }
    }

    // ── Vakalatnama (uploaded signed copy wins), Authority Letters ──
    // Vakalatnama(s), each followed by that Applicant's Authority Letter. They
    // share one Index key ("Vakalatnama(s) and Authority Letter(s)"), so the
    // page range spans the whole group.
    const signedVak = await fileBytes(uploads.signedVakalatnama?.file, uploads.signedVakalatnama?.filePath);
    if (signedVak) {
      const src = await pdfFromBytes(signedVak);
      if (src) items.push({ key: "vakalatnama", title: "Vakalatnama (signed)", pdf: src, paginated: true });
    } else if (sg.separateVakalatnamas) {
      for (let i = 0; i < sg.count; i++) {
        await add((await generateOaVakalatnamaForDoc(project, i)).docx, "vakalatnama", `Vakalatnama — Applicant No. ${i + 1}`);
        if (sg.authorityLetters && i > 0) {
          await add((await generateOaAuthorityLetterDoc(project, i)).docx, "vakalatnama", `Authority Letter — Applicant No. ${i + 1}`);
        }
      }
    } else {
      await add((await generateOaVakalatnamaDoc(project)).docx, "vakalatnama", "Vakalatnama");
      if (sg.authorityLetters) {
        for (let i = 1; i < sg.count; i++) {
          await add((await generateOaAuthorityLetterDoc(project, i)).docx, "vakalatnama", `Authority Letter — Applicant No. ${i + 1}`);
        }
      }
    }
    for (const [enabled, entry, extraTitle] of [
      [project.vakalatnamaWithBoardResolution, project.vakalatnamaBoardResolution, "Board Resolution"],
      [project.vakalatnamaWithAuthorityLetter, project.vakalatnamaAuthorityLetter, "Authority Letter"],
    ] as const) {
      if (!enabled || !entry) continue;
      const b = await fileBytes(entry?.file, entry?.filePath);
      const src = b ? await pdfFromBytes(b) : null;
      if (src) items.push({ key: "vakalatnama", title: extraTitle, pdf: src, paginated: true });
    }

    // ── Filing documents ──
    for (const [key, title, up] of [
      ["courtFee", "Court Fee", uploads.courtFee],
      ["proofOfService", "Proof of Service", uploads.proofOfService],
    ] as const) {
      const bytes = await fileBytes(up?.file, up?.filePath);
      const src = bytes ? await pdfFromBytes(bytes) : null;
      if (src) items.push({ key, title, pdf: src, paginated: true });
      else { const blank = await PDFDocument.create(); blank.addPage(); items.push({ key, title, pdf: blank, paginated: true }); } // 1-page blank placeholder
    }

    // Batch-convert ALL generated OA drafts in ONE single Word/LibreOffice session!
    if (pendingDocx.length > 0) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      onProgress?.(`Converting ${pendingDocx.length} drafts to PDF…`);
      const converted = await docxBatchToPdfs(pendingDocx, onProgress);
      for (const job of pendingDocx) {
        items[job.itemIdx].pdf = converted.get(job.key) ?? null;
      }
    }

    // Compute ranges ahead of merge so MA bodies can receive their annexure page ranges,
    // and the Index receives combined ranges (including :typed copies).
    const computeRanges = () => {
      let calc = 1;
      const rangeByKey: Record<string, { s: number; e: number }> = {};
      for (const it of items) {
        if (!it.paginated) continue;
        const n = it.pdf ? it.pdf.getPageCount() : (it.phantomPages ?? 0);
        if (n === 0) continue;
        const prev = rangeByKey[it.key];
        rangeByKey[it.key] = { s: prev ? prev.s : calc, e: calc + n - 1 };
        calc += n;
      }
      return rangeByKey;
    };

    let rangeByKey = computeRanges();
    if (maJobs.length > 0) {
      const regenBatch: { key: string; label: string; docxB64: string; bodyItemIdx: number }[] = [];
      for (let ji = 0; ji < maJobs.length; ji++) {
        const job = maJobs[ji];
        if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
        const annexPageRanges: Record<string, string> = {};
        for (const e of oaMaAnnexureOrder(job.ma)) {
          const r = rangeByKey[`${job.key}:annex:${e.annex.id}`];
          if (r) annexPageRanges[e.annex.id] = r.s === r.e ? String(r.s) : `${r.s}-${r.e}`;
        }
        const regen = await generateOaMaDoc(project, job.ma, { includeAffidavit: false, annexPageRanges, includeSignature: true });
        if (regen.docx) {
          regenBatch.push({
            key: `ma_regen_${ji}_${job.key}`,
            label: items[job.bodyItemIdx]?.title || "Application",
            docxB64: regen.docx,
            bodyItemIdx: job.bodyItemIdx,
          });
        }
      }
      if (regenBatch.length > 0) {
        const regenPdfs = await docxBatchToPdfs(regenBatch, onProgress);
        let pageCountChanged = false;
        for (const rj of regenBatch) {
          const newPdf = regenPdfs.get(rj.key);
          if (newPdf) {
            const oldCount = items[rj.bodyItemIdx].pdf?.getPageCount() ?? 0;
            items[rj.bodyItemIdx].pdf = newPdf;
            if (newPdf.getPageCount() !== oldCount) pageCountChanged = true;
          }
        }
        if (pageCountChanged) {
          rangeByKey = computeRanges();
        }
      }
    }

    // ── PASS 2: merge, tracking printed page numbers and stamp targets ──
    onProgress?.("Assembling the paper-book…");
    let printedPage = 1;
    const pageRanges: Record<string, string> = {};
    const mergedRangeByKey: Record<string, { s: number; e: number }> = {};
    const firstMergedPageByKey: Record<string, { pageIndex: number; title: string; startPage?: number }> = {};

    const addToMerged = async (it: Item) => {
      const startIndex = merged.getPageCount();
      if (it.pdf) {
        const copied = await merged.copyPages(it.pdf, it.pdf.getPageIndices());
        copied.forEach((pg) => merged.addPage(pg));
      }
      const count = it.pdf ? it.pdf.getPageCount() : (it.phantomPages ?? 0);
      if (count > 0) {
        const itemStartPage = it.paginated ? printedPage : undefined;
        const itemEndPage = it.paginated ? printedPage + count - 1 : undefined;
        if (it.paginated) {
          for (let i = 0; i < count; i++) if (it.pdf) stamps.push({ pageIndex: startIndex + i, number: printedPage + i });
          const end = printedPage + count - 1;
          const prev = mergedRangeByKey[it.key];
          const startOf = prev ? prev.s : printedPage;
          mergedRangeByKey[it.key] = { s: startOf, e: end };
          pageRanges[it.key] = startOf === end ? `${startOf}` : `${startOf}–${end}`;
          printedPage += count;
        }
        if (it.pdf) {
          const baseKey = it.key.endsWith(":typed") ? it.key.slice(0, -":typed".length) : it.key;
          if (!firstMergedPageByKey[baseKey]) {
            firstMergedPageByKey[baseKey] = { pageIndex: startIndex, title: it.title, startPage: itemStartPage };
          }
          if (it.label) annexLabelStamps.push({ pageIndex: startIndex, text: it.label });
          if (it.trueCopy) for (let i = 0; i < count; i++) trueCopyPages.push(startIndex + i);
          bookmarks.push({
            title: it.title,
            pageIndex: startIndex,
            startPage: itemStartPage,
            endPage: itemEndPage,
            children: it.colly?.map((c) => ({ title: c.title, pageIndex: startIndex + c.offset })),
          } as WpBookmark);
        }
      }
    };

    // The Index itself is unnumbered and sits first, so build the body first and
    // then splice the Index pages in at the front.
    for (const it of items) await addToMerged(it);

    // Fold typed/translated copy ranges into their parent annexure Index row
    for (const k in mergedRangeByKey) {
      if (k.endsWith(":typed")) {
        const baseKey = k.slice(0, -":typed".length);
        const rBase = mergedRangeByKey[baseKey];
        const rTyped = mergedRangeByKey[k];
        if (rBase && rTyped) {
          const s = Math.min(rBase.s, rTyped.s);
          const e = Math.max(rBase.e, rTyped.e);
          pageRanges[baseKey] = s === e ? `${s}` : `${s}–${e}`;
        }
      }
    }

    const annexureFirstPages: Record<string, string | number> = {};
    for (const k in mergedRangeByKey) {
      if (k.endsWith(":typed")) continue;
      const m = k.match(/^annex:(.+)$/);
      if (m) {
        const id = m[1];
        const baseStart = mergedRangeByKey[k].s;
        const typedRange = mergedRangeByKey[`${k}:typed`];
        if (typedRange) {
          annexureFirstPages[id] = `${typedRange.s} [${baseStart}]`;
        } else {
          annexureFirstPages[id] = baseStart;
        }
      }
    }
    if (mergedRangeByKey["oa"]) {
      annexureFirstPages["petition"] = mergedRangeByKey["oa"].s;
    }

    onProgress?.("Building the Index…");
    const indexRes = await generateOaIndexDoc(project, pageRanges, true);
    const indexPdf = indexRes.docx ? await docxToPdf(indexRes.docx) : null;
    let indexCount = 0;
    if (indexPdf) {
      indexCount = indexPdf.getPageCount();
      const copied = await merged.copyPages(indexPdf, indexPdf.getPageIndices());
      // Insert at the front, preserving order.
      copied.forEach((pg, i) => merged.insertPage(i, pg));
    }
    // Everything shifted down by the Index's page count.
    const shift = (n: number) => n + indexCount;
    for (const s of stamps) s.pageIndex = shift(s.pageIndex);
    for (const s of annexLabelStamps) s.pageIndex = shift(s.pageIndex);
    for (let i = 0; i < trueCopyPages.length; i++) trueCopyPages[i] = shift(trueCopyPages[i]);
    for (const b of bookmarks) {
      b.pageIndex = shift(b.pageIndex);
      b.children?.forEach((c) => { c.pageIndex = shift(c.pageIndex); });
    }
    if (indexPdf) bookmarks.unshift({ title: "Index", pageIndex: 0 } as WpBookmark);

    // ── PASS 3: stamps (settings-driven, rotation-aware) ──
    onProgress?.("Numbering pages…");
    const st = getOaStampSettings();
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
        : f.visualWidth - st.pageNumberMarginRightPt - tw;
      const aUp = st.annexureLabelPosition === "center"
        ? f.visualHeight - st.annexureLabelMarginPt - st.annexureLabelSizePt
        : f.visualHeight - st.pageNumberMarginTopPt - st.pageNumberSizePt - st.annexureLabelSizePt - 8;
      stampVisualText(page, font, s.text, st.annexureLabelSizePt, aRight, aUp, st.stampBackground);
    }

    if (st.trueCopy && trueCopyPages.length) {
      let sigImage = null;
      if (st.signaturePngBase64 && st.signatureAspect > 0) {
        try { sigImage = await merged.embedPng(b64ToBytes(st.signaturePngBase64)); } catch { sigImage = null; }
      }
      const tcSize = 9, gap = 3, tcText = "True Copy";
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

    // Add clickable GoTo link annotations onto the OA Index pages
    if (indexCount > 0) {
      const idxPages = Array.from({ length: indexCount }, (_, i) => i);
      // Mirror buildOaIndex row order so S. No. matching is 100% deterministic
      const oaIndexKeys: string[] = ["memo", "synopsis"];
      for (const m of project.oa.mas || []) {
        const mk = `ma:${m.id}`;
        oaIndexKeys.push(mk);
        for (const e of oaMaAnnexureOrder(m)) oaIndexKeys.push(`${mk}:annex:${e.annex.id}`);
      }
      oaIndexKeys.push("oa");
      for (const e of wpAnnexureOrder(project)) oaIndexKeys.push(`annex:${e.annex.id}`);
      oaIndexKeys.push("vakalatnama", "courtFee", "proofOfService");

      const linkTargets = oaIndexKeys
        .map((key, idx) => {
          const info = firstMergedPageByKey[key];
          if (!info) return null;
          return {
            label: info.title,
            pageIndex: shift(info.pageIndex),
            pageLabel: info.startPage,
            sNo: idx + 1,
          };
        })
        .filter((t): t is NonNullable<typeof t> => t !== null);

      await addIndexPageLinks(merged, idxPages, linkTargets);
    }

    let oaLodOffset = -1;
    const synItem = items.find((it) => it.key === "synopsis");
    if (synItem?.pdf) {
      try {
        oaLodOffset = await findLodPageOffset(await synItem.pdf.save());
      } catch (e) {
        console.warn("Could not find LoD page offset in OA:", e);
      }
    }

    const shortBookmarks: WpBookmark[] = [];
    for (const b of bookmarks) {
      if (b.title === "Index" || b.title === "Memo of Parties") {
        continue;
      }
      if (b.title.includes("Synopsis")) {
        const synStart = b.startPage ?? 1;
        shortBookmarks.push({ title: `Synopsis @${synStart}`, pageIndex: b.pageIndex });
        if (oaLodOffset > 0) {
          shortBookmarks.push({
            title: `List of Dates @${synStart + oaLodOffset}`,
            pageIndex: b.pageIndex + oaLodOffset,
          });
        }
      } else if (b.title.includes("Original Application")) {
        shortBookmarks.push({ title: "OA", pageIndex: b.pageIndex });
      } else if (
        b.title.startsWith("Annexure A-") ||
        b.title.startsWith("Annexure-") ||
        b.title.startsWith("Annexure ") ||
        /^(?:Typed|Translated) Copy of Annexure/i.test(b.title)
      ) {
        const isTyped = /^Typed Copy of |\(Typed Copy\)\s*$/i.test(b.title);
        const isTranslated = /^Translated Copy of |\(Translated Copy\)\s*$/i.test(b.title);
        const cleanTitle = b.title
          .replace(/^(?:Typed|Translated) Copy of /i, "")
          .replace(/\s*\((Typed|Translated) Copy\)\s*$/i, "");
        const m = cleanTitle.match(/^Annexure[-\s]+[A-Za-z0-9-]+(?:\s*\(Colly\))?:\s*(.+)$/);
        const desc = m ? shortAnnexureTitle(m[1]) : "Annexure";
        const suffix = isTranslated ? " (Translated)" : isTyped ? " (Typed)" : "";
        shortBookmarks.push({ title: `${desc}${suffix}`, pageIndex: b.pageIndex });
      } else if (b.title.includes("Application")) {
        shortBookmarks.push({ title: shortAnnexureTitle(b.title), pageIndex: b.pageIndex });
      } else if (b.title.includes("Vakalatnama") || b.title.includes("Proof of Service")) {
        shortBookmarks.push({ title: b.title, pageIndex: b.pageIndex });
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
    return { success: false, fileName, error: e?.message || "OA PDF assembly failed" };
  }
}
