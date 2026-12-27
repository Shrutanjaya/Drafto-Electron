#!/usr/bin/env python3
"""
OCR & E-Filing Optimization Script for Drafto
- Smart Selective OCR: preserves native vector pages verbatim (>= 30 chars of
  selectable text) and runs Tesseract OCR only on truly scanned image pages.
- Multi-core parallel OCR via ThreadPoolExecutor (Tesseract runs out-of-process).
- Streams machine-readable `OCR_PROGRESS:{...}` JSON lines for live UI progress.
- Optional `--compress` / `--compress-only` mode downsamples bloated embedded
  scans to crisp 150 DPI JPEG while keeping vector text & bookmarks intact.
"""

import sys
import os
import io
import json
from concurrent.futures import ThreadPoolExecutor, as_completed


def _emit_progress(done, scanned, total, skipped_vector, phase="ocr"):
    payload = {
        "phase": phase,
        "done": done,
        "scanned": scanned,
        "total": total,
        "skippedVector": skipped_vector,
    }
    print(f"OCR_PROGRESS:{json.dumps(payload)}", flush=True)


def _find_tesseract():
    explicit = os.environ.get("TESSERACT_EXE")
    if explicit and os.path.isfile(explicit):
        return explicit
    for directory in os.environ.get("PATH", "").split(os.pathsep):
        candidate = os.path.join(directory.strip(), "tesseract.exe")
        if os.path.isfile(candidate):
            return candidate
    well_known = [
        r"C:\Program Files\Tesseract-OCR\tesseract.exe",
        r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "Tesseract-OCR", "tesseract.exe"),
    ]
    for wk in well_known:
        if os.path.isfile(wk):
            return wk
    return None


def compress_pdf_in_place(pdf_path, target_dpi=150, jpeg_quality=78):
    """
    Optimize a PDF for court e-filing portals:
    - Downsample oversized raster images (> target_dpi + 20) to crisp JPEG.
    - Keep all vector pleadings, selectable text, links, and bookmarks intact.
    """
    import fitz
    from PIL import Image

    doc = fitz.open(pdf_path)
    total = len(doc)
    _emit_progress(0, total, total, 0, phase="compress")
    seen_xrefs = set()

    for page_idx in range(total):
        page = doc[page_idx]
        for img_info in page.get_images(full=True):
            xref = img_info[0]
            if xref in seen_xrefs:
                continue
            seen_xrefs.add(xref)
            try:
                base = doc.extract_image(xref)
                if not base or not base.get("image"):
                    continue
                w = base.get("width", 0)
                h = base.get("height", 0)
                raw_bytes = base["image"]
                # Only re-encode large/high-res images (e.g. > 120 KB or > 1400px)
                if len(raw_bytes) < 120 * 1024 and max(w, h) <= 1400:
                    continue
                # Skip images with transparency / masks to avoid visual artifacts
                if base.get("smask", 0):
                    continue

                im = Image.open(io.BytesIO(raw_bytes))
                if im.mode not in ("RGB", "L"):
                    im = im.convert("RGB")

                # Cap longest edge roughly to A4 @ target_dpi (~1750 px for 150 DPI)
                max_dim = int(11.7 * target_dpi)
                if max(im.width, im.height) > max_dim:
                    im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

                out_buf = io.BytesIO()
                im.save(out_buf, format="JPEG", quality=jpeg_quality, optimize=True)
                new_bytes = out_buf.getvalue()
                if len(new_bytes) < len(raw_bytes) * 0.85:
                    page.replace_image(xref, stream=new_bytes)
            except Exception:
                # Never risk corrupting an unusual embedded image
                continue

        if (page_idx + 1) % 10 == 0 or (page_idx + 1) == total:
            _emit_progress(page_idx + 1, total, total, 0, phase="compress")

    tmp_out = pdf_path + ".opt.pdf"
    doc.save(tmp_out, garbage=4, deflate=True, deflate_images=True)
    doc.close()
    os.replace(tmp_out, pdf_path)


def process_ocr(input_pdf, output_pdf, compress=False, compress_only=False):
    """
    Smart Selective Parallel OCR using PyMuPDF + pytesseract + pikepdf.
    """
    try:
        import fitz  # PyMuPDF
    except ImportError:
        print("ERROR: pymupdf not found. Run: pip install pymupdf", file=sys.stderr)
        sys.exit(1)

    if not os.path.exists(input_pdf):
        print(f"ERROR: Input file not found: {input_pdf}", file=sys.stderr)
        sys.exit(1)

    if compress_only:
        import shutil
        shutil.copyfile(input_pdf, output_pdf)
        compress_pdf_in_place(output_pdf)
        print("Compression completed successfully", flush=True)
        return

    try:
        import pytesseract
        from PIL import Image
    except ImportError:
        print("ERROR: pytesseract/Pillow not found. Run: pip install pytesseract pillow", file=sys.stderr)
        sys.exit(1)

    tess_exe = _find_tesseract()
    if not tess_exe:
        print("ERROR: tesseract.exe not found. Install Tesseract OCR and ensure it is on PATH.", file=sys.stderr)
        sys.exit(1)
    pytesseract.pytesseract.tesseract_cmd = tess_exe
    print(f"Using Tesseract: {tess_exe}", flush=True)

    try:
        import pikepdf
    except ImportError:
        print("ERROR: pikepdf not found. Run: pip install pikepdf", file=sys.stderr)
        sys.exit(1)

    try:
        print(f"Processing Smart Selective OCR for: {input_pdf}", flush=True)
        doc = fitz.open(input_pdf)
        total_pages = len(doc)

        # Preserve outline/bookmarks & page links from the original PDF
        toc = doc.get_toc(simple=False)
        page_links = {}
        for pno in range(total_pages):
            links = doc[pno].get_links()
            if links:
                page_links[pno] = links

        # Classify pages: native vector pages vs scanned pages.
        # Scanned annexures often carry Drafto's native page number / "TRUE COPY"
        # stamp (30-150 chars of text) over a full-page raster scan, so check both
        # bare-text length AND full-page raster coverage with short overlay text.
        scanned_indices = []
        orig_page_rects = {}
        for pno in range(total_pages):
            page = doc[pno]
            txt = page.get_text("text").strip()
            is_scanned = len(txt) < 30
            if not is_scanned and len(txt) < 180:
                page_area = max(1.0, page.rect.width * page.rect.height)
                try:
                    for info in page.get_image_info(xrefs=False):
                        bbox = info.get("bbox")
                        if bbox and len(bbox) == 4:
                            img_area = max(0.0, (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]))
                            if img_area / page_area >= 0.55:
                                is_scanned = True
                                break
                except Exception:
                    pass
            if is_scanned:
                scanned_indices.append(pno)
                orig_page_rects[pno] = (page.rect.width, page.rect.height)

        skipped_vector = total_pages - len(scanned_indices)
        scanned_count = len(scanned_indices)
        print(
            f"Total pages: {total_pages} | Scanned pages to OCR: {scanned_count} | Native vector pages kept verbatim: {skipped_vector}",
            flush=True,
        )
        _emit_progress(0, scanned_count, total_pages, skipped_vector, phase="ocr")

        # Fast path: if every page already has native text, copy verbatim!
        if scanned_count == 0:
            doc.close()
            import shutil
            shutil.copyfile(input_pdf, output_pdf)
            if compress:
                compress_pdf_in_place(output_pdf)
            print("All pages already contain selectable text — kept sharp verbatim.", flush=True)
            return

        # Pre-render PNG bytes for scanned pages on the main thread (PyMuPDF Doc
        # is not thread-safe across threads), then run Tesseract in parallel!
        OCR_DPI = 200
        mat = fitz.Matrix(OCR_DPI / 72, OCR_DPI / 72)

        def _ocr_single_page(pno, png_bytes):
            img = Image.open(io.BytesIO(png_bytes))
            img.info["dpi"] = (OCR_DPI, OCR_DPI)
            pdf_bytes = pytesseract.image_to_pdf_or_hocr(
                img,
                extension="pdf",
                lang="eng",
                config=f"--dpi {OCR_DPI}",
            )
            return pno, pdf_bytes

        ocr_results = {}
        failed_pages = []
        max_workers = max(1, min(4, (os.cpu_count() or 2)))

        # Process scanned pages in bounded batches to cap RAM on 500+ page paperbooks
        batch_size = max_workers * 3
        done_count = 0

        for start in range(0, scanned_count, batch_size):
            batch = scanned_indices[start : start + batch_size]
            rendered = []
            for pno in batch:
                try:
                    pix = doc[pno].get_pixmap(matrix=mat, colorspace=fitz.csRGB)
                    # Stamp explicit 200 DPI metadata onto PNG so Tesseract preserves
                    # exact original A4/Legal page dimensions instead of inflating to A2.
                    if hasattr(pix, "set_dpi"):
                        pix.set_dpi(OCR_DPI, OCR_DPI)
                    rendered.append((pno, pix.tobytes("png")))
                except Exception as render_err:
                    print(f"  Warning: Render failed on page {pno + 1}: {render_err}", flush=True)
                    failed_pages.append(pno + 1)
                    done_count += 1
                    _emit_progress(done_count, scanned_count, total_pages, skipped_vector, phase="ocr")

            with ThreadPoolExecutor(max_workers=max_workers) as pool:
                futures = {pool.submit(_ocr_single_page, pno, png): pno for pno, png in rendered}
                for fut in as_completed(futures):
                    pno = futures[fut]
                    try:
                        idx, pdf_bytes = fut.result()
                        # Guard page dimensions against original page MediaBox
                        orig_w, orig_h = orig_page_rects.get(idx, (0, 0))
                        if orig_w > 0 and orig_h > 0:
                            chk = fitz.open(stream=pdf_bytes, filetype="pdf")
                            if len(chk) > 0:
                                cw, ch = chk[0].rect.width, chk[0].rect.height
                                if abs(cw - orig_w) > 3.0 or abs(ch - orig_h) > 3.0:
                                    norm = fitz.open()
                                    np = norm.new_page(width=orig_w, height=orig_h)
                                    np.show_pdf_page(fitz.Rect(0, 0, orig_w, orig_h), chk, 0)
                                    pdf_bytes = norm.tobytes()
                                    norm.close()
                            chk.close()
                        ocr_results[idx] = pdf_bytes
                    except Exception as page_err:
                        print(f"  Warning: OCR failed on page {pno + 1}, keeping original: {page_err}", flush=True)
                        failed_pages.append(pno + 1)
                    done_count += 1
                    _emit_progress(done_count, scanned_count, total_pages, skipped_vector, phase="ocr")

        doc.close()

        # Assemble final PDF preserving native vector pages verbatim and inserting
        # OCR-layered pages for scanned pages
        src_pikepdf = pikepdf.Pdf.open(input_pdf)
        merged = pikepdf.Pdf.new()

        for pno in range(total_pages):
            if pno in ocr_results:
                ocr_single = pikepdf.Pdf.open(io.BytesIO(ocr_results[pno]))
                merged.pages.extend(ocr_single.pages)
                ocr_single.close()
                # Free bytes immediately
                del ocr_results[pno]
            else:
                merged.pages.append(src_pikepdf.pages[pno])

        merged.save(output_pdf)
        merged.close()
        src_pikepdf.close()

        if failed_pages:
            print(f"  Note: {len(failed_pages)} page(s) kept without OCR text: {failed_pages[:10]}", flush=True)

        # Restore bookmarks & internal GoTo links via PyMuPDF.
        # Unconditionally replace stale pikepdf links on linked pages so Index
        # GoTo targets pointing to OCR-replaced pages stay clickable.
        if toc or page_links:
            try:
                out_doc = fitz.open(output_pdf)
                if toc:
                    out_doc.set_toc(toc)
                for pno, links in page_links.items():
                    if pno < len(out_doc):
                        for existing in out_doc[pno].get_links():
                            try:
                                out_doc[pno].delete_link(existing)
                            except Exception:
                                pass
                        for lnk in links:
                            try:
                                out_doc[pno].insert_link(lnk)
                            except Exception:
                                pass
                tmp_output = output_pdf + ".tmp.pdf"
                out_doc.save(tmp_output, garbage=3, deflate=True)
                out_doc.close()
                os.replace(tmp_output, output_pdf)
                print(f"Bookmarks restored ({len(toc)} entries)", flush=True)
            except Exception as bm_err:
                print(f"Warning: Could not restore bookmarks/links: {bm_err}", flush=True)

        if compress:
            compress_pdf_in_place(output_pdf)

        print("OCR processing completed successfully", flush=True)
        print(f"Output saved to: {output_pdf}", flush=True)

    except Exception as e:
        print(f"ERROR during OCR processing: {str(e)}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    args = sys.argv[1:]
    compress = "--compress" in args
    compress_only = "--compress-only" in args
    positional = [a for a in args if not a.startswith("--")]
    if len(positional) != 2:
        print("Usage: python process_ocr.py [--compress|--compress-only] <input_pdf> <output_pdf>", file=sys.stderr)
        sys.exit(1)

    process_ocr(positional[0], positional[1], compress=compress, compress_only=compress_only)
