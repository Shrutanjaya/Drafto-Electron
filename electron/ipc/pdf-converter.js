/**
 * PDF conversion handler for the Electron main process.
 * Called via ipcMain.handle("convert-docx-to-pdf", ...)
 * Replaces the Server Action convertWithDocx2Pdf() from actions.ts.
 *
 * macOS conversion priority:
 *   1. LibreOffice soffice  (highest fidelity, requires LibreOffice installation)
 *   2. Microsoft Word via JXA  (requires Word; exportAsFixedFormat silently no-ops
 *      on macOS Tahoe 26.x, so this is treated as non-fatal and falls through)
 *   3. macOS textutil + Electron printToPDF  (built-in, no external tools needed;
 *      lower formatting fidelity but always available)
 */
const { exec, spawn } = require("child_process");
const { promisify } = require("util");
const { pathToFileURL } = require("url");
const path = require("path");
const fs = require("fs");
const os = require("os");

const execAsync = promisify(exec);

// ---------------------------------------------------------------------------
// Helper: textutil (DOCX → HTML) + Electron BrowserWindow.printToPDF
// ---------------------------------------------------------------------------
async function convertWithTextutilAndPrintToPDF(docxPath, pdfPath) {
  const { BrowserWindow } = require("electron");
  const htmlPath = path.join(os.tmpdir(), `drafto_html_${Date.now()}.html`);

  // Escape double-quotes in paths for the shell command.
  const esc = (p) => p.replace(/"/g, '\\"');
  await execAsync(`textutil -convert html "${esc(docxPath)}" -output "${esc(htmlPath)}"`, { timeout: 30000 });

  if (!fs.existsSync(htmlPath)) {
    throw new Error("textutil produced no HTML output");
  }

  await new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true },
    });

    const cleanup = () => {
      try { win.destroy(); } catch {}
      try { fs.unlinkSync(htmlPath); } catch {}
    };

    win.webContents.once("did-finish-load", async () => {
      try {
        const pdfData = await win.webContents.printToPDF({
          pageSize: "A4",
          printBackground: false,
          margins: {
            marginType: "custom",
            top: 1,      // inches
            bottom: 1,
            left: 1.5,   // extra left margin for binding
            right: 1,
          },
        });
        fs.writeFileSync(pdfPath, pdfData);
        cleanup();
        resolve();
      } catch (e) {
        cleanup();
        reject(new Error(`printToPDF failed: ${e.message}`));
      }
    });

    win.webContents.once("did-fail-load", (_ev, code, desc) => {
      cleanup();
      reject(new Error(`HTML load failed (${code}): ${desc}`));
    });

    win.loadFile(htmlPath);
  });
}

// ---------------------------------------------------------------------------
// Helper: LibreOffice headless conversion (cross-platform)
// ---------------------------------------------------------------------------
async function convertWithSoffice(docxPath, pdfPath, sofficeCommand) {
  if (!sofficeCommand || !fs.existsSync(sofficeCommand)) {
    throw new Error("LibreOffice (soffice) was not found.");
  }
  const outDir = path.dirname(pdfPath);
  const stem = path.basename(docxPath, path.extname(docxPath));
  const sofficePdfPath = path.join(outDir, stem + ".pdf");

  // Use a private, per-conversion user profile. This avoids the single-instance
  // lock (soffice refuses to start headless if another LibreOffice is open) and
  // sidesteps a read-only/locked profile under Program Files on Windows.
  const profileDir = path.join(os.tmpdir(), `drafto_lo_profile_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  const profileUrl = pathToFileURL(profileDir).href;
  const cmd = `"${sofficeCommand}" -env:UserInstallation=${profileUrl} --headless --norestore --convert-to pdf --outdir "${outDir}" "${docxPath}"`;

  try {
    const { stdout, stderr } = await execAsync(cmd, { timeout: 120000 });
    console.log("[PDF] soffice stdout:", stdout);
    if (stderr) console.warn("[PDF] soffice stderr:", stderr);
  } catch (e) {
    throw new Error(`LibreOffice conversion failed: ${e.message}`);
  } finally {
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
  if (!fs.existsSync(sofficePdfPath)) {
    throw new Error(`LibreOffice did not produce output PDF at: ${sofficePdfPath}`);
  }
  if (sofficePdfPath !== pdfPath) fs.renameSync(sofficePdfPath, pdfPath);
}

async function convertWithDocx2Pdf(docxPath, pdfPath, { pythonCommand, pythonScriptsPath, sofficeCommand }) {
  if (process.platform === "darwin") {
    // ── 1. LibreOffice soffice (best quality; fall back to textutil on failure) ──
    if (sofficeCommand && fs.existsSync(sofficeCommand)) {
      try {
        await convertWithSoffice(docxPath, pdfPath, sofficeCommand);
        if (fs.existsSync(pdfPath)) return;
      } catch (e) {
        console.warn("[PDF] macOS soffice failed, falling back to textutil+printToPDF:", e.message);
      }
    }

    // NOTE: Microsoft Word's exportAsFixedFormat Apple Event silently no-ops
    // on macOS Tahoe 26.x (confirmed via telemetry log analysis — no internal
    // activity is triggered and no file is written anywhere on disk). The Word
    // JXA branch has been removed to avoid the unnecessary ~10 s delay it added
    // to every PDF export while producing no benefit.

    // ── 2. macOS textutil + Electron printToPDF (built-in fallback) ───────
    try {
      await convertWithTextutilAndPrintToPDF(docxPath, pdfPath);
      if (fs.existsSync(pdfPath)) return;
    } catch (e) {
      console.warn("[PDF] textutil+printToPDF fallback failed:", e.message);
      throw new Error(
        "PDF conversion failed on macOS.\n" +
        "For best results, install LibreOffice (free): https://libreoffice.org\n" +
        `Detail: ${e.message}`
      );
    }

    throw new Error(
      "PDF conversion failed on macOS. " +
      "Please install LibreOffice from https://libreoffice.org and restart the app."
    );
  }

  // ── Windows / Linux ──────────────────────────────────────────────────────
  // 1. Microsoft Word via bundled Python (highest fidelity; the hardened
  //    convert_to_pdf.py clears the common "Open.SaveAs" failure modes).
  // 2. Fall back to bundled LibreOffice if Word can't be driven at all
  //    (Word not installed, or stuck behind a modal it can't clear).

  const pyCmd = pythonCommand || "python";
  const scriptPath = path.join(pythonScriptsPath || "", "convert_to_pdf.py");

  let wordError = null;
  if (fs.existsSync(scriptPath)) {
    const cmd = `"${pyCmd}" "${scriptPath}" "${docxPath}" "${pdfPath}"`;
    try {
      const { stdout, stderr } = await execAsync(cmd, { timeout: 120000 });
      if (stdout.includes("SUCCESS") && fs.existsSync(pdfPath)) return;
      wordError = stderr || stdout || "Unknown Word conversion error.";
    } catch (e) {
      // execAsync rejects on non-zero exit; capture its stderr for context.
      wordError = (e && (e.stderr || e.message)) || "Word conversion process failed.";
    }
    console.warn("[PDF] Word/docx2pdf path failed, trying LibreOffice fallback:", wordError);
  } else {
    wordError = `Python script not found at: ${scriptPath}`;
  }

  // Fallback: bundled LibreOffice.
  if (sofficeCommand && fs.existsSync(sofficeCommand)) {
    try {
      await convertWithSoffice(docxPath, pdfPath, sofficeCommand);
      if (fs.existsSync(pdfPath)) return;
    } catch (e) {
      throw new Error(
        "PDF conversion failed.\n" +
        `Microsoft Word: ${wordError}\n` +
        `LibreOffice: ${e.message}`
      );
    }
  }

  // No fallback available — surface a clear, actionable message.
  let msg = "PDF conversion failed. ";
  if (wordError && (wordError.includes("No module named") || wordError.includes("docx2pdf"))) {
    msg += "Please install docx2pdf: pip install docx2pdf";
  } else {
    msg +=
      "Microsoft Word could not be automated and LibreOffice was not available. " +
      `Detail: ${wordError || "Unknown error."}`;
  }
  throw new Error(msg);
}

// ---------------------------------------------------------------------------
// Helper: Batched LibreOffice headless conversion (single soffice boot)
// ---------------------------------------------------------------------------
async function convertBatchWithSoffice(items, sofficeCommand, onItemDone) {
  if (!sofficeCommand || !fs.existsSync(sofficeCommand)) {
    throw new Error("LibreOffice (soffice) was not found.");
  }
  if (!items.length) return;

  const outDir = path.dirname(items[0].pdfPath);
  // Process in bounded chunks so large multi-applicant / multi-IA filings never
  // overload a single LibreOffice process or hit OS command-line limits.
  const CHUNK_SIZE = 20;

  for (let offset = 0; offset < items.length; offset += CHUNK_SIZE) {
    const chunk = items.slice(offset, offset + CHUNK_SIZE);
    const itemByStem = new Map();
    for (const it of chunk) {
      const stem = path.basename(it.docxPath, path.extname(it.docxPath));
      itemByStem.set(stem, it);
    }
    const notified = new Set();

    const profileDir = path.join(
      os.tmpdir(),
      `drafto_lo_batch_${Date.now()}_${Math.random().toString(36).slice(2)}`
    );
    const profileUrl = pathToFileURL(profileDir).href;
    const args = [
      `-env:UserInstallation=${profileUrl}`,
      "--headless",
      "--norestore",
      "--convert-to",
      "pdf",
      "--outdir",
      outDir,
      ...chunk.map((it) => it.docxPath),
    ];

    try {
      await new Promise((resolve, reject) => {
        const child = spawn(sofficeCommand, args, {
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdoutBuf = "";
        let stderr = "";
        const timer = setTimeout(() => {
          try { child.kill(); } catch {}
          reject(new Error("LibreOffice batch conversion timed out."));
        }, Math.max(120000, chunk.length * 30000));

        const handleStdoutLine = (line) => {
          // Always drain stdout so the OS pipe buffer (4 KB on Windows, 64 KB on macOS)
          // can never fill up and deadlock soffice, and parse conversion lines for live progress.
          const m = line.match(/->\s*(.+?\.pdf)\s+using\s+filter/i);
          if (m) {
            const stem = path.basename(m[1].trim(), ".pdf");
            const matched = itemByStem.get(stem);
            if (matched && !notified.has(matched.id)) {
              notified.add(matched.id);
              if (typeof onItemDone === "function") {
                try { onItemDone(matched.id); } catch {}
              }
            }
          }
        };

        if (child.stdout) {
          child.stdout.on("data", (data) => {
            stdoutBuf += data.toString();
            let nl;
            while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
              handleStdoutLine(stdoutBuf.slice(0, nl));
              stdoutBuf = stdoutBuf.slice(nl + 1);
            }
          });
        }
        if (child.stderr) {
          child.stderr.on("data", (data) => {
            stderr += data.toString();
          });
        }
        child.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (stdoutBuf.trim()) handleStdoutLine(stdoutBuf);
          if (code === 0) resolve();
          else reject(new Error(`LibreOffice batch exited with code ${code}: ${stderr.trim()}`));
        });
      });
    } finally {
      try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
    }

    for (const it of chunk) {
      const stem = path.basename(it.docxPath, path.extname(it.docxPath));
      const produced = path.join(outDir, stem + ".pdf");
      if (fs.existsSync(produced)) {
        if (produced !== it.pdfPath) fs.renameSync(produced, it.pdfPath);
        if (!notified.has(it.id) && typeof onItemDone === "function") {
          notified.add(it.id);
          onItemDone(it.id);
        }
      }
    }
  }
}

/**
 * Convert multiple DOCX files to PDF in ONE Word (Windows) or ONE LibreOffice
 * session, streaming per-document progress via `onItemDone(id)`.
 *
 * Each item in `items` must have `{ id, docxPath, pdfPath }`.
 * Returns a Map<id, { ok: boolean, error?: string }>.
 */
async function convertBatchWithDocx2Pdf(items, { pythonCommand, pythonScriptsPath, sofficeCommand, onItemDone } = {}) {
  const status = new Map();
  for (const it of items) status.set(it.id, { ok: false, error: undefined });
  if (!items.length) return status;

  const markOk = (id) => {
    const prev = status.get(id);
    if (!prev || !prev.ok) {
      status.set(id, { ok: true });
      if (typeof onItemDone === "function") {
        try { onItemDone(id); } catch {}
      }
    }
  };

  if (process.platform === "darwin") {
    if (sofficeCommand && fs.existsSync(sofficeCommand)) {
      try {
        await convertBatchWithSoffice(items, sofficeCommand, markOk);
      } catch (e) {
        console.warn("[PDF Batch] macOS soffice batch failed, falling back per-item:", e.message);
      }
    }
    // Fallback for any unconverted items on macOS
    for (const it of items) {
      if (fs.existsSync(it.pdfPath) && fs.statSync(it.pdfPath).size > 0) {
        markOk(it.id);
        continue;
      }
      try {
        await convertWithDocx2Pdf(it.docxPath, it.pdfPath, { pythonCommand, pythonScriptsPath, sofficeCommand });
        if (fs.existsSync(it.pdfPath)) markOk(it.id);
      } catch (e) {
        status.set(it.id, { ok: false, error: e.message });
      }
    }
    return status;
  }

  // ── Windows / Linux ──────────────────────────────────────────────────────
  const pyCmd = pythonCommand || "python";
  const scriptPath = path.join(pythonScriptsPath || "", "convert_to_pdf.py");

  if (fs.existsSync(scriptPath)) {
    const manifestPath = path.join(
      path.dirname(items[0].docxPath),
      `_batch_manifest_${Date.now()}.json`
    );
    const manifestData = items.map((it) => ({
      id: it.id,
      docx: it.docxPath,
      pdf: it.pdfPath,
    }));
    fs.writeFileSync(manifestPath, JSON.stringify(manifestData), "utf8");

    try {
      await new Promise((resolve) => {
        const child = spawn(pyCmd, [scriptPath, "--batch", manifestPath], {
          windowsHide: true,
        });
        let stdoutBuf = "";
        let stderrBuf = "";
        const timeoutMs = Math.max(120000, items.length * 45000);
        const timer = setTimeout(() => {
          try { child.kill(); } catch {}
          resolve();
        }, timeoutMs);

        const processLine = (line) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          if (trimmed.startsWith("ITEM_OK:")) {
            const id = trimmed.slice("ITEM_OK:".length);
            markOk(id);
          } else if (trimmed.startsWith("ITEM_ERR:")) {
            const rest = trimmed.slice("ITEM_ERR:".length);
            const sep = rest.indexOf(":");
            const id = sep >= 0 ? rest.slice(0, sep) : rest;
            const err = sep >= 0 ? rest.slice(sep + 1) : "Word conversion failed";
            if (!status.get(id)?.ok) {
              status.set(id, { ok: false, error: err });
            }
          }
        };

        child.stdout.on("data", (chunk) => {
          stdoutBuf += chunk.toString();
          let nl;
          while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
            processLine(stdoutBuf.slice(0, nl));
            stdoutBuf = stdoutBuf.slice(nl + 1);
          }
        });
        child.stderr.on("data", (chunk) => {
          stderrBuf += chunk.toString();
        });
        child.on("error", (err) => {
          clearTimeout(timer);
          console.warn("[PDF Batch] Python Word spawn error:", err.message);
          resolve();
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (stdoutBuf.trim()) processLine(stdoutBuf);
          if (code !== 0 && stderrBuf.trim()) {
            console.warn("[PDF Batch] Python Word stderr:", stderrBuf.trim());
          }
          resolve();
        });
      });
    } finally {
      try { fs.unlinkSync(manifestPath); } catch {}
    }
  }

  // Reconcile disk outputs and collect any items that still need fallback
  const remaining = [];
  for (const it of items) {
    if (fs.existsSync(it.pdfPath) && fs.statSync(it.pdfPath).size > 0) {
      markOk(it.id);
    } else {
      remaining.push(it);
    }
  }

  // Batched LibreOffice fallback for any remaining items
  if (remaining.length > 0 && sofficeCommand && fs.existsSync(sofficeCommand)) {
    try {
      await convertBatchWithSoffice(remaining, sofficeCommand, markOk);
    } catch (e) {
      console.warn("[PDF Batch] LibreOffice batch fallback failed:", e.message);
      for (const it of remaining) {
        if (fs.existsSync(it.pdfPath) && fs.statSync(it.pdfPath).size > 0) {
          markOk(it.id);
        } else {
          const prevErr = status.get(it.id)?.error;
          status.set(it.id, {
            ok: false,
            error: prevErr
              ? `Microsoft Word: ${prevErr}\nLibreOffice: ${e.message}`
              : `LibreOffice: ${e.message}`,
          });
        }
      }
    }
  }

  // Final check for every remaining item
  for (const it of remaining) {
    if (fs.existsSync(it.pdfPath) && fs.statSync(it.pdfPath).size > 0) {
      markOk(it.id);
    } else if (!status.get(it.id)?.error) {
      status.set(it.id, {
        ok: false,
        error: "Microsoft Word could not be automated and LibreOffice was not available.",
      });
    }
  }

  return status;
}

module.exports = { convertWithDocx2Pdf, convertBatchWithDocx2Pdf };
