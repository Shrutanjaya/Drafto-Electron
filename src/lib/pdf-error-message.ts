export interface FriendlyPdfError {
  title: string;
  summary: string;
  suggestion: string;
  technicalDetail?: string;
}

/**
 * Translates raw technical PDF generation / conversion errors into clear,
 * plain-English explanations that lawyers can understand and act on, while
 * keeping the original detail tucked away for optional troubleshooting.
 */
export function formatFriendlyPdfError(raw: unknown): FriendlyPdfError {
  const detail =
    typeof raw === "string"
      ? raw.trim()
      : raw instanceof Error
        ? (raw.message || String(raw)).trim()
        : String(raw || "").trim();

  const lower = detail.toLowerCase();

  // 1. Timed out
  if (lower.includes("timed out") || lower.includes("timeout")) {
    return {
      title: "PDF Generation Timed Out",
      summary: "Converting your pleadings to PDF took longer than expected and had to stop.",
      suggestion:
        "Please try again. If Microsoft Word is showing an open prompt or dialog box, close it first. On a very large paperbook, closing other heavy apps can also help.",
      technicalDetail: detail || undefined,
    };
  }

  // 2. Microsoft Word / LibreOffice conversion failure
  if (
    lower.includes("libreoffice") ||
    lower.includes("soffice") ||
    lower.includes("microsoft word") ||
    lower.includes("open.saveas") ||
    lower.includes("docx2pdf") ||
    lower.includes("textutil") ||
    lower.includes("printtopdf") ||
    lower.includes("pdf conversion failed") ||
    lower.includes("could not be automated")
  ) {
    return {
      title: "Could Not Convert Drafts to PDF",
      summary: "Drafto was unable to convert one or more of your drafted pleadings into PDF pages.",
      suggestion:
        "On Windows, check if Microsoft Word has an open pop-up, recovery prompt, or activation window, close Word completely, and try again. On Mac, try restarting Drafto and generating the PDF again.",
      technicalDetail: detail || undefined,
    };
  }

  // 3. Corrupted, password-protected, or unreadable annexure PDF
  if (
    lower.includes("encrypted") ||
    lower.includes("password") ||
    lower.includes("invalid pdf") ||
    lower.includes("no pdf header") ||
    lower.includes("failed to parse") ||
    lower.includes("xref") ||
    lower.includes("pdfdocument.load") ||
    lower.includes("corrupt")
  ) {
    return {
      title: "An Attached PDF Could Not Be Read",
      summary: "One of the annexures or signed files attached to this paperbook appears to be password-protected, damaged, or not a valid PDF.",
      suggestion:
        "Check your attached PDFs — if any file asks for a password or fails to open in your PDF viewer, print/re-save it as a fresh PDF and re-attach it.",
      technicalDetail: detail || undefined,
    };
  }

  // 4. Out of disk space
  if (lower.includes("enospc") || lower.includes("no space left")) {
    return {
      title: "Not Enough Disk Space",
      summary: "Your computer does not have enough free storage space to save this PDF paperbook.",
      suggestion: "Free up some disk space on your drive and try generating the PDF again.",
      technicalDetail: detail || undefined,
    };
  }

  // 5. File locked, permission denied, or cloud-only OneDrive/iCloud file
  if (
    lower.includes("ebusy") ||
    lower.includes("eperm") ||
    lower.includes("eacces") ||
    lower.includes("enoent") ||
    lower.includes("permission denied") ||
    lower.includes("not found") ||
    lower.includes("cannot access")
  ) {
    return {
      title: "Could Not Access or Save a File",
      summary: "Drafto could not read one of the attached files or write the final PDF to the selected folder.",
      suggestion:
        "Make sure the output PDF is not already open in another program (such as Adobe Acrobat or Preview), and check that all OneDrive / iCloud annexure files are downloaded locally to this computer.",
      technicalDetail: detail || undefined,
    };
  }

  // 6. Memory / oversized paperbook / IPC limit
  if (
    lower.includes("out of memory") ||
    lower.includes("allocation failed") ||
    lower.includes("maximum call stack") ||
    lower.includes("rangeerror") ||
    lower.includes("too large") ||
    lower.includes("message size") ||
    lower.includes("ipc")
  ) {
    return {
      title: "Paperbook Is Too Large to Assemble in One Go",
      summary: "The combined size of the attached annexure PDFs exceeded the memory available to assemble the paperbook.",
      suggestion:
        "Check whether one or more scanned annexures are unusually large (e.g., 50+ MB each). Compressing those scans first — or closing other memory-heavy apps — usually resolves this.",
      technicalDetail: detail || undefined,
    };
  }

  // 7. Generic plain-English fallback
  return {
    title: "Could Not Generate PDF Paperbook",
    summary: "Something unexpected interrupted PDF generation before the paperbook could be saved.",
    suggestion:
      "Please try generating the PDF again. If the problem repeats, restart Drafto and check that all attached annexures open normally.",
    technicalDetail: detail || undefined,
  };
}
