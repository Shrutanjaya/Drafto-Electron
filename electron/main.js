const { app, BrowserWindow, ipcMain, shell, protocol, dialog, Menu } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { execFile, exec, spawn } = require("child_process");
const { promisify } = require("util");
const execAsync = promisify(exec);
const { autoUpdater } = require("electron-updater");
const { scanFolder, scanFiles, extractRichDraft } = require("./ipc/pdf-extract");
const { splitDocuments } = require("./ipc/pdf-split");
const {
  getKeysStatus,
  saveApiKey,
  fetchProviderModelsFromApi,
  runLlm,
  cancelActiveLlm,
} = require("./ipc/ai-llm");
const { startMcpBridge, stopMcpBridge } = require("./ipc/mcp-bridge");

// ── Environment ─────────────────────────────────────────────────────────────
const isDev = !app.isPackaged;

// Sandbox-safe synchronous hostname lookup for preload.js
ipcMain.on("get-device-hostname", (event) => {
  try {
    event.returnValue = os.hostname() || "";
  } catch {
    event.returnValue = "";
  }
});

// ── Project file extensions ───────────────────────────────────────────────────
// .drafto = SLP; .scappeal = Statutory Appeal; .scwp = SC Writ Petition;
// .scpil = SC PIL; .dhcwp = Delhi HC Writ Petition; .catoa = CAT OA.
const PROJECT_EXTS = [".drafto", ".scappeal", ".scwp", ".scpil", ".dhcwp", ".catoa", ".custom", ".filing"];
const isProjectFile = (f) => typeof f === "string" && PROJECT_EXTS.some((e) => f.toLowerCase().endsWith(e));
const stripProjectExt = (f) => {
  for (const e of PROJECT_EXTS) {
    if (f.toLowerCase().endsWith(e)) return f.slice(0, -e.length);
  }
  return f;
};

// ── Register custom protocol for OAuth callbacks (must be before app ready) ──
protocol.registerSchemesAsPrivileged([
  { scheme: "drafto", privileges: { standard: true, secure: true } },
]);

// ── Python (Windows/Linux only) ──────────────────────────────────────────────
let pythonCommand = null;
let pythonScriptsPath = null;
let pythonDepsReady = false;   // true once all pip packages confirmed importable
let pythonDepsSetupLog = [];   // progress lines forwarded to renderer

function findPython() {
  if (process.platform === "darwin") return; // Not used on macOS
  const candidates = [
    path.join(process.resourcesPath, "python", "python.exe"),
    path.join(__dirname, "..", "python", "python.exe"),
    "C:\\Python314\\python.exe",
    "C:\\Python313\\python.exe",
    "C:\\Python312\\python.exe",
    "C:\\Python311\\python.exe",
    "C:\\Python310\\python.exe",
    "python",
    "python3",
  ];
  // Prefer a Python that has pymupdf installed
  for (const p of candidates) {
    try {
      require("child_process").execFileSync(p, ["--version"], { stdio: "pipe" });
      try {
        require("child_process").execFileSync(p, ["-c", "import fitz"], { stdio: "pipe" });
        pythonCommand = p;
        break;
      } catch {
        // pymupdf not in this Python; keep searching but fall back to first working one
        if (!pythonCommand) pythonCommand = p;
      }
    } catch {}
  }
  pythonScriptsPath = fs.existsSync(path.join(process.resourcesPath, "python_scripts"))
    ? path.join(process.resourcesPath, "python_scripts")
    : path.join(__dirname, "..", "python_scripts");
}

/**
 * Ensures all pip packages needed for OCR are importable.
 * If they are missing, installs them silently using the resolved pythonCommand.
 * Safe to call multiple times (no-op once deps are present).
 */
async function ensurePythonDeps() {
  if (process.platform === "darwin") return;
  if (!pythonCommand) return;

  const required = ["fitz", "pytesseract", "PIL", "pikepdf"];
  const packageNames = { fitz: "pymupdf", PIL: "pillow" };

  const log = (msg) => {
    pythonDepsSetupLog.push(msg);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("python-deps-log", msg);
    }
  };

  // Quick import check first
  const checkScript = required.map(m => `import ${m}`).join("; ");
  try {
    require("child_process").execFileSync(pythonCommand, ["-c", checkScript], { stdio: "pipe" });
    pythonDepsReady = true;
    return; // all present
  } catch { /* some missing – continue to install */ }

  log("Installing OCR dependencies...");

  for (const mod of required) {
    try {
      require("child_process").execFileSync(pythonCommand, ["-c", `import ${mod}`], { stdio: "pipe" });
    } catch {
      const pkg = packageNames[mod] || mod;
      log(`  Installing ${pkg}...`);
      try {
        require("child_process").execFileSync(
          pythonCommand, ["-m", "pip", "install", pkg, "--no-warn-script-location", "--quiet"],
          { stdio: "pipe" }
        );
        log(`  ✓ ${pkg} installed`);
      } catch (err) {
        log(`  ✗ ${pkg} failed: ${err.message}`);
      }
    }
  }

  // Final check
  try {
    require("child_process").execFileSync(pythonCommand, ["-c", checkScript], { stdio: "pipe" });
    pythonDepsReady = true;
    log("OCR dependencies ready.");
  } catch {
    log("WARNING: Some OCR dependencies could not be installed.");
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("python-deps-ready", pythonDepsReady);
  }
}

// ── LibreOffice (macOS primary, Windows fallback) ─────────────────────────────
let sofficeCommand = null;

function findSoffice() {
  let candidates = [];

  if (process.platform === "win32") {
    // Packaged builds embed LibreOffice under resources/LibreOffice (see
    // beforePack.js + win.extraResources). soffice.exe lives in program/.
    const bundled = path.join(process.resourcesPath || "", "LibreOffice", "program", "soffice.exe");
    candidates = [
      bundled,
      "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
      "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
    ];
  } else {
    // macOS: LibreOffice.app embedded inside Drafto.app/Contents/Resources.
    const bundled = path.join(
      process.resourcesPath || "",
      "LibreOffice.app", "Contents", "MacOS", "soffice"
    );
    candidates = [
      bundled,
      "/Applications/LibreOffice.app/Contents/MacOS/soffice",
      "/usr/local/bin/soffice",
      "/opt/homebrew/bin/soffice",
      "/opt/local/bin/soffice",       // MacPorts
      "/usr/bin/soffice",
    ];
  }

  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      sofficeCommand = p;
      console.log(`[soffice] Using LibreOffice at: ${p}`);
      return;
    }
  }
  // Last-resort: shell PATH lookup (dev environments).
  try {
    const lookup = process.platform === "win32" ? "where soffice" : "which soffice 2>/dev/null";
    const result = require("child_process").execSync(lookup, { encoding: "utf8" }).trim().split(/\r?\n/)[0];
    if (result && fs.existsSync(result)) {
      sofficeCommand = result;
      console.log(`[soffice] Using LibreOffice from PATH: ${result}`);
    }
  } catch {}
  if (!sofficeCommand) {
    console.warn("[soffice] No LibreOffice found. PDF conversion will rely on Word only.");
  }
}

// ── OAuth / PKCE state ──────────────────────────────────────────────────────
let pendingAuthResolve = null;
let pendingAuthReject  = null;
let pendingCodeVerifier = null;
let pendingClientId    = null;

function base64URLEncode(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}
function generateCodeVerifier()  { return base64URLEncode(crypto.randomBytes(32)); }
function generateCodeChallenge(v) { return base64URLEncode(crypto.createHash("sha256").update(v).digest()); }

async function exchangeCodeForTokens(code, codeVerifier, clientId) {
  const params = new URLSearchParams({
    code,
    client_id: clientId,
    redirect_uri: "drafto://auth-callback",
    grant_type: "authorization_code",
    code_verifier: codeVerifier,
  });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Token exchange failed: ${text}`);
  }
  return response.json();
}

async function handleProtocolUrl(url) {
  console.log("[OAuth] Protocol URL received:", url);
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "auth-callback") return;

    const code  = parsed.searchParams.get("code");
    const error = parsed.searchParams.get("error");
    const errorDesc = parsed.searchParams.get("error_description");

    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }

    if (error) {
      pendingAuthReject?.(new Error(errorDesc || `Google auth denied: ${error}`));
    } else if (code && pendingCodeVerifier && pendingClientId) {
      const tokens = await exchangeCodeForTokens(code, pendingCodeVerifier, pendingClientId);
      pendingAuthResolve?.({ idToken: tokens.id_token, accessToken: tokens.access_token });
    }
  } catch (err) {
    console.error("[OAuth] Error handling protocol URL:", err);
    pendingAuthReject?.(err);
  } finally {
    pendingAuthResolve = null;
    pendingAuthReject  = null;
    pendingCodeVerifier = null;
    pendingClientId    = null;
  }
}

// ── Main window ─────────────────────────────────────────────────────────────
let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: path.join(__dirname, "..", "build", process.platform === "win32" ? "icon.ico" : "icon.icns"),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: true,
      preload: path.join(__dirname, "preload.js"),
    },
    show: false,
  });

  if (isDev) {
    mainWindow.loadURL("http://localhost:5173");
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
    rendererReady = false;
  });

  // Fallback flush if renderer-ready was already signaled before load settled
  mainWindow.webContents.once("did-finish-load", () => {
    if (pendingOpenFilePath && rendererReady) {
      sendOpenFile(pendingOpenFilePath);
      pendingOpenFilePath = null;
    }
  });

  // Prevent Ctrl+R / Cmd+R from reloading the page (which would wipe all user data).
  // Blocking navigation in the main window is safe — all routing is handled by React Router
  // internally, and OAuth uses shell.openExternal (not in-window navigation).
  // This also allows the Tiptap editor to use Ctrl+R freely for right text alignment.
  mainWindow.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });

  // Configure Chromium spellchecker for Indian/Commonwealth/US English without automatic autocorrect.
  try {
    const sess = mainWindow.webContents.session;
    const avail = Array.isArray(sess.availableSpellCheckerLanguages)
      ? sess.availableSpellCheckerLanguages
      : [];
    const preferred = ["en-IN", "en-GB", "en-US"].filter((l) => avail.includes(l));
    if (preferred.length > 0) {
      sess.setSpellCheckerLanguages(preferred);
    }
  } catch (err) {
    console.warn("[spellcheck] Could not configure spellchecker languages:", err?.message || err);
  }

  // Forward native Chromium right-click + spellcheck info to the renderer.
  // Inside rich-text editors (BadhiyaBox), the renderer opens Drafto's compact
  // context-aware menu; on plain inputs/textareas/selections it calls back into
  // `show-native-context-menu` to display a clean native OS menu.
  mainWindow.webContents.on("context-menu", (_event, params) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("native-context-menu", {
      x: params.x,
      y: params.y,
      misspelledWord: params.misspelledWord || "",
      dictionarySuggestions: Array.isArray(params.dictionarySuggestions)
        ? params.dictionarySuggestions.slice(0, 6)
        : [],
      selectionText: params.selectionText || "",
      isEditable: !!params.isEditable,
      editFlags: {
        canCut: !!params.editFlags?.canCut,
        canCopy: !!params.editFlags?.canCopy,
        canPaste: !!params.editFlags?.canPaste,
        canSelectAll: !!params.editFlags?.canSelectAll,
        canUndo: !!params.editFlags?.canUndo,
        canRedo: !!params.editFlags?.canRedo,
      },
    });
  });

  // Auto-check for updates after the renderer has had time to mount (~4 s)
  if (!isDev) {
    mainWindow.webContents.once("did-finish-load", () => {
      setTimeout(() => {
        autoUpdater.checkForUpdates().catch((err) => {
          console.warn("[autoUpdater] startup check failed:", err);
          if (auState.status !== "error") {
            auState = { status: "error", version: auState.version, error: String(err) };
            sendUpdate("au-error", String(err));
          }
        });
      }, 4000);
    });
  }
}

// ── App lifecycle ────────────────────────────────────────────────────────────
// macOS: catch drafto:// callbacks (must register before app is ready)
app.on("open-url", (event, url) => {
  event.preventDefault();
  handleProtocolUrl(url);
});

// macOS: catch Finder double-click / "Open With" on .drafto/.dhcwp/.catoa/.scwp/.scpil/.scappeal files
app.on("open-file", (event, filePath) => {
  event.preventDefault();
  if (!isProjectFile(filePath)) return;
  if (app.isReady() && mainWindow && !mainWindow.isDestroyed() && rendererReady) {
    sendOpenFile(filePath);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else {
    pendingOpenFilePath = filePath;
  }
});

// Single-instance lock so Windows/Linux can receive the drafto:// callback
// (the OS launches a second instance with the URL on the command line)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const protocolUrl = argv.find((a) => a.startsWith("drafto://"));
    if (protocolUrl) handleProtocolUrl(protocolUrl);
    // Handle double-clicking a project file while app is already running
    const draftoFile = argv.find((a) => isProjectFile(a) && !a.startsWith("--"));
    if (draftoFile) sendOpenFile(draftoFile);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    app.setAsDefaultProtocolClient("drafto");
    // Check if launched by double-clicking a project file
    const launchFile = process.argv.find((a) => isProjectFile(a) && !a.startsWith("--"));
    if (launchFile) pendingOpenFilePath = launchFile;
    if (process.platform === "darwin") {
      findSoffice();
    } else {
      findPython();
      findSoffice(); // Windows: LibreOffice is the fallback when Word can't be driven
      // Ensure OCR packages are installed after the window is ready
      app.on("browser-window-created", (_e, win) => {
        win.webContents.once("did-finish-load", () => ensurePythonDeps());
      });
    }
    createWindow();
    // Start local authenticated MCP bridge so Claude Desktop / Antigravity can
    // connect to the live Drafto window without API keys.
    startMcpBridge({
      getMainWindow: () => mainWindow,
      listProjects: (limit) => {
        const seen = new Set();
        const combined = [];
        const addFile = (p, source) => {
          if (!p || seen.has(p) || !fs.existsSync(p)) return;
          seen.add(p);
          try {
            const stats = fs.statSync(p);
            const sub = draftoSubtitle(p);
            combined.push({
              name: stripProjectExt(path.basename(p)),
              fileName: path.basename(p),
              path: p,
              modifiedDate: stats.mtime.toISOString(),
              courtType: sub.courtType || "SLP",
              parties: sub.parties || "",
              caseNumber: sub.caseNumber || "",
              source,
            });
          } catch {}
        };
        for (const p of loadRecentFilePaths()) addFile(p, "recent");
        try {
          const dir = projectsDir();
          for (const f of fs.readdirSync(dir).filter(isProjectFile)) {
            addFile(path.join(dir, f), "folder");
          }
        } catch {}
        combined.sort((a, b) => new Date(b.modifiedDate) - new Date(a.modifiedDate));
        return combined.slice(0, limit);
      },
    });
  });
}

function cleanupTempDirectories() {
  const dirsToScan = [os.tmpdir()];
  try {
    const electronTemp = app.getPath("temp");
    if (electronTemp && !dirsToScan.includes(electronTemp)) dirsToScan.push(electronTemp);
  } catch {}
  const prefixes = [
    "drafto-ai-",
    "drafto-annexures-",
    "drafto-pdf-cache",
    "drafto_lo_profile_",
    "drafto_lo_batch_",
    "drafto_html_",
    "drafto-ocr-",
  ];
  for (const base of dirsToScan) {
    try {
      for (const entry of fs.readdirSync(base)) {
        if (prefixes.some((p) => entry.startsWith(p))) {
          try {
            fs.rmSync(path.join(base, entry), { recursive: true, force: true });
          } catch {}
        }
      }
    } catch {}
  }
}

app.on("before-quit", () => {
  stopMcpBridge();
  if (activeLockFilePath) {
    try { if (fs.existsSync(activeLockFilePath)) fs.unlinkSync(activeLockFilePath); } catch {}
    activeLockFilePath = null;
  }
  cleanupTempDirectories();
});

app.on("activate", () => {
  if (app.isReady() && BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// ── IPC: python deps setup status ───────────────────────────────────────────
ipcMain.handle("get-python-deps-status", () => ({
  ready: pythonDepsReady,
  log: pythonDepsSetupLog,
  pythonCommand,
}));

// ── IPC: environment info ────────────────────────────────────────────────────
ipcMain.handle("get-env", () => ({
  platform: process.platform,
  pythonCommand,
  pythonScriptsPath,
  sofficeCommand,
  resourcesPath: process.resourcesPath,
}));

// ── IPC: open external link (restricted to safe URL schemes) ─────────────────
ipcMain.handle("open-external", (_event, url) => {
  try {
    const parsed = new URL(String(url || ""));
    if (!["https:", "http:", "mailto:"].includes(parsed.protocol)) {
      throw new Error(`Blocked external URL protocol: ${parsed.protocol}`);
    }
    return shell.openExternal(parsed.toString());
  } catch (err) {
    return Promise.reject(err instanceof Error ? err : new Error("Invalid external URL"));
  }
});

// ── AI Plugin (Beta): prerequisite detection ─────────────────────────────────
// GUI-launched apps on macOS/Linux do NOT inherit the user's login-shell PATH,
// so a `claude` / `node` installed via Homebrew, nvm, fnm, volta, or npm-global
// is invisible unless we widen PATH ourselves. Build an augmented env once.
function aiAugmentedEnv() {
  const home = os.homedir();
  const extra =
    process.platform === "win32"
      ? [
          path.join(process.env.APPDATA || "", "npm"),
          path.join(home, "AppData", "Roaming", "npm"),
          "C:\\Program Files\\nodejs",
          // Where the official Claude Code installer (install.ps1) places claude.exe.
          // Including it here lets Drafto find it right after a one-click install,
          // before the OS-level PATH change is picked up (which needs a restart).
          path.join(home, ".local", "bin"),
        ]
      : [
          "/opt/homebrew/bin",
          "/usr/local/bin",
          "/usr/bin",
          "/bin",
          path.join(home, ".npm-global", "bin"),
          path.join(home, ".local", "bin"),
          path.join(home, ".volta", "bin"),
          path.join(home, ".bun", "bin"),
          path.join(home, "n", "bin"),
        ];
  const sep = process.platform === "win32" ? ";" : ":";
  const current = process.env.PATH || "";
  const merged = [current, ...extra].filter(Boolean).join(sep);
  return { ...process.env, PATH: merged, Path: merged };
}

// Resolve a runnable command + report its `--version`. Returns { found, version, path }.
function aiProbeCommand(command, env) {
  try {
    const out = require("child_process")
      .execFileSync(command, ["--version"], { stdio: "pipe", env, timeout: 8000 })
      .toString()
      .trim();
    return { found: true, version: out.split("\n")[0].trim(), path: command };
  } catch {
    return { found: false, version: null, path: null };
  }
}

// Known absolute install locations of the `claude` launcher. Probed directly so
// we can return a runnable ABSOLUTE path even when `where`/`which` and PATH are
// stale — e.g. immediately after the one-click install on Windows, where the
// installer's PATH edit only takes effect in shells started after a restart.
function aiKnownClaudePaths() {
  const home = os.homedir();
  if (process.platform === "win32") {
    return [
      // Native installer (install.ps1 → `claude install`) launcher location.
      path.join(home, ".local", "bin", "claude.exe"),
      path.join(home, ".local", "bin", "claude.cmd"),
      // npm global installs.
      path.join(process.env.APPDATA || "", "npm", "claude.cmd"),
      path.join(home, "AppData", "Roaming", "npm", "claude.cmd"),
    ];
  }
  return [
    path.join(home, ".local", "bin", "claude"),
    path.join(home, ".npm-global", "bin", "claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ];
}

// Locate the `claude` binary: explicit override → PATH lookup → known dirs → probe.
// Prefers an absolute path so callers (notably the sign-in terminal) never have
// to rely on the binary being on PATH.
function aiResolveClaude(customPath, env) {
  const candidates = [];
  if (customPath && customPath.trim()) candidates.push(customPath.trim());

  // which/where against the widened PATH
  try {
    const finder = process.platform === "win32" ? "where" : "which";
    const found = require("child_process")
      .execFileSync(finder, ["claude"], { stdio: "pipe", env, timeout: 8000 })
      .toString()
      .trim()
      .split("\n")[0]
      .trim();
    if (found) candidates.push(found);
  } catch {}

  // Known absolute install locations (covers stale PATH right after install).
  for (const p of aiKnownClaudePaths()) {
    try { if (fs.existsSync(p)) candidates.push(p); } catch {}
  }

  candidates.push("claude"); // last resort: rely on env PATH

  for (const c of candidates) {
    const probe = aiProbeCommand(c, env);
    if (probe.found) return probe;
  }
  return { found: false, version: null, path: null };
}

// Cheap, instant authentication check via `claude auth status --json`. This
// makes no inference call (no token cost), so it is safe to run automatically.
// Returns { loggedIn, authMethod }. Exit code is non-zero when not logged in,
// but the JSON still arrives on stdout, so we parse regardless of the error.
function aiAuthStatus(claudePath, env) {
  return new Promise((resolve) => {
    execFile(claudePath, ["auth", "status", "--json"], { env, timeout: 12000 }, (_err, stdout) => {
      try {
        const j = JSON.parse(stdout);
        resolve({ loggedIn: !!j.loggedIn, authMethod: j.authMethod || "none" });
      } catch {
        resolve({ loggedIn: false, authMethod: "none", message: "Could not read authentication status." });
      }
    });
  });
}

ipcMain.handle("ai-check-prerequisites", async (_event, opts) => {
  const env = aiAugmentedEnv();
  const node = aiProbeCommand("node", env);
  const claude = aiResolveClaude(opts && opts.customClaudePath, env);
  // Auth status is free + instant, so we always check it when the binary exists.
  let login = null;
  if (claude.found) {
    login = await aiAuthStatus(claude.path, env);
  }
  return {
    platform: process.platform,
    node,                 // { found, version, path }
    claude,               // { found, version, path }
    // `ok` = the plugin can actually run: a working, logged-in `claude` binary.
    ok: claude.found && !!login && login.loggedIn === true,
    nodeOk: node.found,
    loggedIn: login ? login.loggedIn : null,    // null = binary not found
    authMethod: login ? login.authMethod : undefined,
    needsLogin: !!(claude.found && login && !login.loggedIn),
  };
});

// Opens a Terminal and runs `claude auth login` so the user can sign in without
// knowing any commands. The interactive OAuth flow opens their browser; we keep
// it in a visible Terminal so any prompt is transparent. Returns once launched.
ipcMain.handle("ai-login", (_event, opts) => {
  const env = aiAugmentedEnv();
  const claude = aiResolveClaude(opts && opts.claudePath, env);
  if (!claude.found) return { ok: false, error: "Claude Code CLI not found. Install it first (see Settings → Mayur)." };
  // Validate resolved executable path before passing to a terminal launcher.
  if (!fs.existsSync(claude.path) || /[\r\n\0`$|;&<>]/.test(claude.path)) {
    return { ok: false, error: "Invalid Claude Code CLI path." };
  }

  try {
    if (process.platform === "darwin") {
      const shEscaped = claude.path.replace(/'/g, "'\\''");
      const asEscaped = `'${shEscaped}' auth login --claudeai`
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"');
      const appleScript = `tell application "Terminal" to do script "${asEscaped}"`;
      spawn("osascript", ["-e", appleScript, "-e", 'tell application "Terminal" to activate'], { env, detached: true });
    } else if (process.platform === "win32") {
      const safeWinPath = claude.path.replace(/"/g, "");
      spawn(
        "cmd.exe",
        ["/c", "start", '""', "cmd.exe", "/k", `"${safeWinPath}" auth login --claudeai`],
        { env, windowsHide: false, detached: true, windowsVerbatimArguments: true }
      );
    } else {
      const shEscaped = claude.path.replace(/'/g, "'\\''");
      const cmd = `'${shEscaped}' auth login --claudeai`;
      const terminals = ["x-terminal-emulator", "gnome-terminal", "konsole", "xterm"];
      const term = terminals.find((t) => { try { require("child_process").execFileSync("which", [t], { stdio: "pipe", env }); return true; } catch { return false; } });
      if (!term) return { ok: false, error: "No terminal emulator found. Run `claude auth login` manually." };
      spawn(term, ["-e", "sh", "-c", `${cmd}; exec sh`], { env, detached: true });
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// One-click install of the Claude Code CLI using Anthropic's official installer.
// Streams the installer's output to the renderer ("ai-install-log") and resolves
// when it finishes. The user consents in a dialog before this is invoked.
ipcMain.handle("ai-install-claude", async () => {
  const env = aiAugmentedEnv();
  const send = (line) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("ai-install-log", line);
  };

  let cmd, args;
  if (process.platform === "win32") {
    cmd = "powershell";
    args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"];
  } else {
    // macOS / Linux — login shell so PATH/curl resolve as in a normal terminal.
    cmd = "bash";
    args = ["-lc", "curl -fsSL https://claude.ai/install.sh | bash"];
  }

  return await new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { env });
    } catch (e) {
      send(`Failed to start installer: ${e.message}`);
      resolve({ ok: false, error: e.message });
      return;
    }
    send("Running the official Claude Code installer…");
    const onData = (buf) => buf.toString().split(/\r?\n/).forEach((l) => { if (l.trim() !== "") send(l); });
    if (child.stdout) child.stdout.on("data", onData);
    if (child.stderr) child.stderr.on("data", onData);
    child.on("error", (e) => { send(`Error: ${e.message}`); resolve({ ok: false, error: e.message }); });
    child.on("close", (code) => {
      const ok = code === 0;
      send(ok ? "✓ Installation finished." : `Installer exited with code ${code}.`);
      resolve({ ok, code });
    });
  });
});

// Relaunch Drafto (used after installing the CLI, so the app re-detects it with
// a refreshed PATH).
ipcMain.handle("relaunch-app", () => {
  app.relaunch();
  app.exit(0);
});

// A human-friendly label for a streamed tool call, so the user sees what the
// assistant is doing (e.g. "Reading judgment.pdf…") instead of a blank spinner.
function aiToolLabel(block) {
  const name = block.name || "tool";
  const input = block.input || {};
  const base = (p) => { try { return require("path").basename(String(p)); } catch { return String(p); } };
  if (name === "Read" && input.file_path) return `Reading ${base(input.file_path)}…`;
  if (name === "Glob") return "Looking through the folder…";
  if (name === "Grep") return "Searching the documents…";
  if (name === "Bash") return "Inspecting files…";
  return `Working (${name})…`;
}

// A friendly label for a Drafto field path, for the activity log.
const AI_FIELD_LABELS = {
  caseType: "Case Type",
  petitioners: "Petitioners",
  respondents: "Respondents",
  impugnedOrders: "Impugned Order(s)",
  synopsis: "Synopsis",
  listOfDates: "List of Dates",
  questionsOfLaw: "Questions of Law",
  grounds: "Grounds",
  wantsInterimRelief: "Interim Relief",
};
function aiFieldLabel(path) {
  if (AI_FIELD_LABELS[path]) return AI_FIELD_LABELS[path];
  if (path.startsWith("advocate.")) return "Advocate details";
  if (path.startsWith("deponent.")) return "Deponent";
  if (path.startsWith("listingProforma")) return "Listing Proforma";
  const seg = String(path).split(".").pop() || String(path);
  return seg.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).trim();
}

// Tracks the in-flight assistant process so it can be cancelled, and records an
// explicit cancel so we can report "Stopped" rather than a generic error.
let activeAiChild = null;
let aiCancelRequested = false;

// Run a single turn against the user's Claude Code CLI, STREAMING progress.
// Read-only by construction: the available toolset is restricted to Read/Glob/
// Grep (no Write/Edit/Bash/ExitPlanMode), so Claude can read the source files
// but literally cannot modify anything — and it won't drop into plan mode's
// "present a plan and wait for approval" flow (which has no headless approval,
// so it would just stall). Stream events are forwarded to the renderer
// ("ai-stream") for live activity; an *idle* timeout (reset on every event)
// replaces a flat timeout so long-but-active tasks aren't killed mid-work.
const AI_READONLY_TOOLS = "Read,Glob,Grep";
// Allowed model aliases for the plugin's model selector. "default" = whatever the
// CLI is configured to use (currently Sonnet); no --model flag is passed.
const AI_ALLOWED_MODELS = new Set(["haiku", "sonnet", "opus"]);
// A clean, empty working directory for the spawned CLI. Running in the user's
// home (or any real project) makes Claude Code auto-load its CLAUDE.md / personal
// auto-memory, which leaks dev notes into the assistant and sends it reading
// unrelated files. An empty temp dir has no project memory, so none loads.
// (Config-dir / --bare isolation can't be used — they break OAuth login.)
function aiScratchCwd() {
  const dir = path.join(os.tmpdir(), "drafto-ai-cwd");
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  return dir;
}
// ── Mayur Multi-LLM & Rich Draft IPC ─────────────────────────────────────────
ipcMain.handle("ai-get-keys-status", () => {
  try {
    return getKeysStatus();
  } catch (e) {
    return { error: e.message };
  }
});

ipcMain.handle("ai-save-key", async (_event, opts) => {
  try {
    return await saveApiKey(opts || {});
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle("ai-fetch-models", async (_event, opts) => {
  try {
    return await fetchProviderModelsFromApi(opts?.provider, opts?.apiKey);
  } catch (e) {
    return { ok: false, error: e.message, models: [] };
  }
});

ipcMain.handle("ai-select-draft-file", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Select a Draft (.docx or .pdf) to Import Verbatim",
    properties: ["openFile"],
    filters: [{ name: "Draft Documents (.docx, .pdf)", extensions: ["docx", "pdf"] }],
  });
  return result.canceled || !result.filePaths?.length ? null : result.filePaths[0];
});

ipcMain.handle("ai-extract-draft", async (_event, filePath) => {
  try {
    return await extractRichDraft(String(filePath || ""));
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle("ai-run", async (_event, opts) => {
  opts = opts || {};
  const send = (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("ai-stream", payload);
  };
  return await runLlm(opts, send);
});

// Cancel an in-flight assistant turn (the Stop button).
ipcMain.handle("ai-cancel", () => {
  const res = cancelActiveLlm();
  if (activeAiChild) {
    aiCancelRequested = true;
    try { activeAiChild.kill(); } catch {}
    return { ok: true };
  }
  return res;
});

// Extract text from every PDF in a folder (pdf.js) into a temp context dir and
// report scanned-page counts + a token estimate, so the renderer can show the
// cost and let the user decide before any image reading happens.
ipcMain.handle("ai-scan-folder", async (_event, folderPath) => {
  try {
    return await scanFolder(String(folderPath));
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// Let the user pick specific source files (PDF or Word) instead of a folder.
ipcMain.handle("ai-select-source-files", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose source documents",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Case documents", extensions: ["pdf", "docx"] }],
  });
  return result.canceled ? [] : (result.filePaths || []);
});

// Extract text from an explicit list of picked files (PDF + DOCX).
ipcMain.handle("ai-scan-files", async (_event, filePaths) => {
  try {
    return await scanFiles(Array.isArray(filePaths) ? filePaths.map(String) : []);
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// Split an approved document map into separate PDFs (pdf-lib) in a managed
// folder next to the .drafto project. Deterministic; source files untouched.
ipcMain.handle("ai-split-documents", async (_event, opts) => {
  try {
    return await splitDocuments(opts || {});
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// ── Auto-updater ─────────────────────────────────────────────────────────────
autoUpdater.autoDownload = true;
// Never silently install an unverified/unconfirmed update on quit; require explicit user click.
autoUpdater.autoInstallOnAppQuit = false;
autoUpdater.logger = {
  info: (...args) => console.log("[autoUpdater]", ...args),
  warn: (...args) => console.warn("[autoUpdater]", ...args),
  error: (...args) => console.error("[autoUpdater]", ...args),
};

// Persisted state so the renderer can query it any time (e.g. on mount)
let auState = { status: 'idle', version: null, error: null };

function sendUpdate(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data);
  }
}

autoUpdater.on("update-available", (info) => {
  auState = { status: 'downloading', version: info.version, error: null };
  sendUpdate("au-update-available", info);
});
autoUpdater.on("update-not-available", (info) => {
  auState = { status: 'up-to-date', version: null, error: null };
  sendUpdate("au-update-not-available", info);
});
autoUpdater.on("download-progress", (prog) => {
  auState = { ...auState, status: 'downloading' };
  sendUpdate("au-download-progress", prog);
});
autoUpdater.on("update-downloaded", (info) => {
  auState = { status: 'downloaded', version: info.version, error: null };
  sendUpdate("au-update-downloaded", info);
});
autoUpdater.on("error", (err) => {
  auState = { status: 'error', version: auState.version, error: String(err) };
  sendUpdate("au-error", String(err));
});

ipcMain.handle("au-get-state", () => auState);

ipcMain.handle("au-check", async () => {
  if (isDev) return { status: "dev" };
  try {
    await autoUpdater.checkForUpdates();
    return { status: "checking" };
  } catch (err) {
    return { status: "error", message: String(err) };
  }
});

ipcMain.handle("au-download", async () => {
  if (isDev) return;
  await autoUpdater.downloadUpdate();
});

ipcMain.handle("au-install", () => {
  // Give windows a moment to flush pending saves, then install:
  // On Windows, pass isSilent = false so the user sees the NSIS progress dialog
  // instead of a silent termination that can abort if a file handle is closing.
  setImmediate(() => {
    app.removeAllListeners("window-all-closed");
    autoUpdater.quitAndInstall(false, true);
  });
});

// ── IPC: Google OAuth (PKCE flow) ───────────────────────────────────────────
// Renderer sends the Google OAuth client ID; main opens the system browser
// and awaits the drafto://auth-callback with the authorization code.
ipcMain.handle("google-auth-start", (_event, { clientId }) => {
  return new Promise((resolve, reject) => {
    let authTimeout;
    pendingAuthResolve = (val) => { clearTimeout(authTimeout); resolve(val); };
    pendingAuthReject  = (err) => { clearTimeout(authTimeout); reject(err); };
    pendingClientId    = clientId;

    const codeVerifier   = generateCodeVerifier();
    pendingCodeVerifier  = codeVerifier;
    const codeChallenge  = generateCodeChallenge(codeVerifier);

    const params = new URLSearchParams({
      client_id:             clientId,
      redirect_uri:          "drafto://auth-callback",
      response_type:         "code",
      scope:                 "openid email profile",
      code_challenge:        codeChallenge,
      code_challenge_method: "S256",
      access_type:           "offline",
      prompt:                "select_account",
    });

    const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
    console.log("[OAuth] Opening Google OAuth URL in system browser");
    shell.openExternal(authUrl);

    authTimeout = setTimeout(() => {
      const rej = pendingAuthReject;
      pendingAuthResolve = null;
      pendingAuthReject  = null;
      pendingCodeVerifier = null;
      pendingClientId    = null;
      rej?.(new Error("Authentication timed out. Please try again."));
    }, 5 * 60 * 1000);
  });
});

// ── IPC: PDF conversion (with session SHA-256 content-hash cache) ────────────
// All heavy document operations run here in the main process.
// Defect-curing rebuilds reuse unchanged DOCX→PDF outputs in ~5 ms instead of
// invoking LibreOffice again.
const { convertWithDocx2Pdf, convertBatchWithDocx2Pdf } = require("./ipc/pdf-converter");
const PDF_CACHE_MAX = 80;

function getDocxPdfCacheDir() {
  const dir = path.join(app.getPath("temp"), "drafto-pdf-cache");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function pruneDocxPdfCache(dir) {
  try {
    const entries = fs.readdirSync(dir)
      .filter((f) => f.endsWith(".pdf"))
      .map((f) => {
        const full = path.join(dir, f);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    for (const stale of entries.slice(PDF_CACHE_MAX)) {
      fs.unlink(stale.full, () => {});
    }
  } catch { /* non-critical */ }
}

ipcMain.handle("convert-docx-to-pdf", async (_event, { docxBase64 }) => {
  const tmp = require("tmp");
  const fsPromises = require("fs").promises;

  const buf = Buffer.from(docxBase64, "base64");
  const hash = crypto.createHash("sha256").update(buf).digest("hex");
  const cacheDir = getDocxPdfCacheDir();
  const cachedPdfPath = path.join(cacheDir, `${hash}.pdf`);

  try {
    if (fs.existsSync(cachedPdfPath)) {
      const cachedBuf = await fsPromises.readFile(cachedPdfPath);
      if (cachedBuf.length > 100) {
        // Touch mtime so LRU keeps recently reused components warm
        const now = new Date();
        fsPromises.utimes(cachedPdfPath, now, now).catch(() => {});
        return { success: true, pdfBase64: cachedBuf.toString("base64"), cached: true };
      }
    }
  } catch { /* fall through to fresh conversion */ }

  const tempDocx = tmp.fileSync({ postfix: ".docx", keep: true });
  const tempPdf  = tmp.fileSync({ postfix: ".pdf",  keep: true });
  try {
    tempDocx.removeCallback();
    tempPdf.removeCallback();
    await fsPromises.writeFile(tempDocx.name, buf);
    await new Promise(resolve => setTimeout(resolve, 100));
    await convertWithDocx2Pdf(tempDocx.name, tempPdf.name, {
      pythonCommand,
      pythonScriptsPath,
      sofficeCommand,
    });
    const pdfBuf = await fsPromises.readFile(tempPdf.name);
    // Write to cache atomically (best-effort)
    fsPromises.writeFile(cachedPdfPath + ".tmp", pdfBuf)
      .then(() => fsPromises.rename(cachedPdfPath + ".tmp", cachedPdfPath))
      .then(() => pruneDocxPdfCache(cacheDir))
      .catch(() => {});
    return { success: true, pdfBase64: pdfBuf.toString("base64"), cached: false };
  } catch (err) {
    return { success: false, error: err.message };
  } finally {
    fsPromises.unlink(tempDocx.name).catch(() => {});
    fsPromises.unlink(tempPdf.name).catch(() => {});
  }
});

ipcMain.handle("convert-docx-batch-to-pdf", async (event, { batchId, items }) => {
  const fsPromises = require("fs").promises;
  if (!Array.isArray(items) || items.length === 0) {
    return { success: true, results: {} };
  }

  const cacheDir = getDocxPdfCacheDir();
  const results = {};
  const misses = [];
  const total = items.length;
  let completed = 0;

  const emitProgress = (key, label, cached) => {
    completed++;
    try {
      if (event && event.sender && !event.sender.isDestroyed()) {
        event.sender.send("pdf-convert-progress", {
          batchId,
          key,
          label,
          completed,
          total,
          cached,
        });
      }
    } catch { /* non-critical */ }
  };

  // 1. Check SHA-256 content-hash cache first
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const key = String(it.key);
    const buf = Buffer.from(it.docxBase64 || "", "base64");
    const hash = crypto.createHash("sha256").update(buf).digest("hex");
    const cachedPdfPath = path.join(cacheDir, `${hash}.pdf`);
    let hit = false;
    try {
      if (fs.existsSync(cachedPdfPath)) {
        const cachedBuf = await fsPromises.readFile(cachedPdfPath);
        if (cachedBuf.length > 100) {
          const now = new Date();
          fsPromises.utimes(cachedPdfPath, now, now).catch(() => {});
          results[key] = { success: true, pdfBase64: cachedBuf.toString("base64"), cached: true };
          emitProgress(key, it.label, true);
          hit = true;
        }
      }
    } catch { /* fall through to fresh conversion */ }

    if (!hit) {
      misses.push({
        id: String(i),
        key,
        label: it.label,
        buf,
        cachedPdfPath,
      });
    }
  }

  if (misses.length === 0) {
    return { success: true, results };
  }

  // 2. Write all cache-miss DOCX files to one temp directory and convert in ONE session
  const batchDir = path.join(
    os.tmpdir(),
    `drafto_pdf_batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  await fsPromises.mkdir(batchDir, { recursive: true });

  try {
    const batchJobs = [];
    const jobById = new Map();
    for (let idx = 0; idx < misses.length; idx++) {
      const m = misses[idx];
      const docxPath = path.join(batchDir, `doc_${idx}.docx`);
      const pdfPath = path.join(batchDir, `doc_${idx}.pdf`);
      await fsPromises.writeFile(docxPath, m.buf);
      const job = { id: m.id, docxPath, pdfPath };
      batchJobs.push(job);
      jobById.set(m.id, { ...m, docxPath, pdfPath });
    }

    const statusMap = await convertBatchWithDocx2Pdf(batchJobs, {
      pythonCommand,
      pythonScriptsPath,
      sofficeCommand,
      onItemDone: (id) => {
        const meta = jobById.get(id);
        if (meta) emitProgress(meta.key, meta.label, false);
      },
    });

    // 3. Read converted PDFs and populate cache atomically
    for (const m of misses) {
      const info = jobById.get(m.id);
      const st = statusMap.get(m.id);
      if (st?.ok && fs.existsSync(info.pdfPath)) {
        try {
          const pdfBuf = await fsPromises.readFile(info.pdfPath);
          results[m.key] = { success: true, pdfBase64: pdfBuf.toString("base64"), cached: false };
          fsPromises.writeFile(m.cachedPdfPath + ".tmp", pdfBuf)
            .then(() => fsPromises.rename(m.cachedPdfPath + ".tmp", m.cachedPdfPath))
            .then(() => pruneDocxPdfCache(cacheDir))
            .catch(() => {});
        } catch (readErr) {
          results[m.key] = { success: false, error: readErr.message };
        }
      } else {
        results[m.key] = { success: false, error: st?.error || "PDF conversion failed." };
      }
    }

    return { success: true, results };
  } catch (err) {
    return { success: false, results, error: err.message };
  } finally {
    fsPromises.rm(batchDir, { recursive: true, force: true }).catch(() => {});
  }
});

// ── Helpers ──────────────────────────────────────────────────────────────────
function getUniqueFilePath(directory, baseName, extension) {
  const base = baseName.replace(new RegExp(`\\.${extension}$`), "");
  let filePath = path.join(directory, `${base}.${extension}`);
  let counter = 1;
  while (fs.existsSync(filePath)) {
    filePath = path.join(directory, `${base} ${counter}.${extension}`);
    counter++;
  }
  return filePath;
}

function getTesseractDir() {
  const local = process.env.LOCALAPPDATA || "";
  const candidates = [
    isDev
      ? path.join(__dirname, "..", "python", "tesseract", "tesseract.exe")
      : path.join(process.resourcesPath, "python", "tesseract", "tesseract.exe"),
    "C:\\Program Files\\Tesseract-OCR\\tesseract.exe",
    "C:\\Program Files (x86)\\Tesseract-OCR\\tesseract.exe",
    path.join(local, "Programs", "Tesseract-OCR", "tesseract.exe"),
    path.join(local, "Tesseract-OCR", "tesseract.exe"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return path.dirname(c);
  }
  return null;
}

function getGhostscriptDir() {
  const bundled = isDev
    ? path.join(__dirname, "..", "python", "ghostscript", "bin", "gswin64c.exe")
    : path.join(process.resourcesPath, "python", "ghostscript", "bin", "gswin64c.exe");
  if (fs.existsSync(bundled)) return path.dirname(bundled);
  const gsRoot = "C:\\Program Files\\gs";
  if (fs.existsSync(gsRoot)) {
    try {
      const versions = fs.readdirSync(gsRoot).filter(d => d.startsWith("gs")).sort().reverse();
      for (const ver of versions) {
        const c = path.join(gsRoot, ver, "bin", "gswin64c.exe");
        if (fs.existsSync(c)) return path.dirname(c);
      }
    } catch {}
  }
  return null;
}

// ── Atomic crash-safe file writes + rolling project backups ──────────────────
// Writes to a sibling temp file, fsyncs, and atomically renames over targetPath
// (with brief retry backoff for Windows OneDrive / antivirus transient locks).
function writeFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, "w");
    fs.writeFileSync(fd, content, "utf-8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;

    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        fs.renameSync(tmpPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        const code = err && err.code;
        if (code !== "EBUSY" && code !== "EPERM" && code !== "EACCES") break;
        const waitUntil = Date.now() + 30 * Math.pow(2, attempt);
        while (Date.now() < waitUntil) { /* brief backoff for OneDrive/AV lock */ }
      }
    }
    throw lastErr;
  } catch (err) {
    if (fd !== null) { try { fs.closeSync(fd); } catch {} }
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

// Keep the last 5 rolling backups of every saved project in userData/backups/<hash>/
function saveRollingBackup(filePath, content) {
  try {
    const key = crypto.createHash("sha1").update(path.resolve(filePath).toLowerCase()).digest("hex").slice(0, 12);
    const dir = path.join(app.getPath("userData"), "backups", key);
    fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(filePath);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const bakPath = path.join(dir, `${stamp}_${base}`);
    fs.writeFileSync(bakPath, content, "utf-8");
    const files = fs.readdirSync(dir).sort();
    while (files.length > 5) {
      const oldest = files.shift();
      try { fs.unlinkSync(path.join(dir, oldest)); } catch {}
    }
  } catch (e) {
    console.warn("[backup] rolling backup failed:", e);
  }
}

// ── IPC: project file management ─────────────────────────────────────────────
const projectsDir = () => {
  const dir = path.join(app.getPath("userData"), "projects");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
};

// ── Recent files ─────────────────────────────────────────────────────────────
const recentFilesPath = () => path.join(app.getPath("userData"), "recent-files.json");

function loadRecentFilePaths() {
  try {
    if (fs.existsSync(recentFilesPath())) {
      return JSON.parse(fs.readFileSync(recentFilesPath(), "utf-8"));
    }
  } catch {}
  return [];
}

function addRecentFile(filePath) {
  let recent = loadRecentFilePaths().filter(p => p !== filePath);
  recent.unshift(filePath);
  if (recent.length > 20) recent = recent.slice(0, 20);
  try { writeFileAtomic(recentFilesPath(), JSON.stringify(recent)); } catch {}
}

function removeRecentFile(filePath) {
  const recent = loadRecentFilePaths().filter(p => p !== filePath);
  try { writeFileAtomic(recentFilesPath(), JSON.stringify(recent)); } catch {}
}

ipcMain.handle("remove-recent-file", (_event, filePath) => {
  if (filePath && typeof filePath === "string") removeRecentFile(filePath);
});

// Infer courtType from file extension when the JSON predates the courtType field
function courtTypeFromExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".scappeal") return "Appeal";
  if (ext === ".scwp") return "WritPetitionSC";
  if (ext === ".scpil") return "WritPetitionPIL";
  if (ext === ".dhcwp") return "WritPetitionDHC";
  if (ext === ".catoa") return "OriginalApplicationCAT";
  if (ext === ".custom") return "CustomCourt";
  if (ext === ".filing") return "ExistingMatterFiling";
  return "SLP";
}

// Best-effort: read a project file and pull a short subtitle (parties + case number + courtType)
// so the Welcome Hub and Load dialog can show badges and distinguish similar names.
function draftoSubtitle(filePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    const d = (raw && raw.petitioners) ? raw : (raw && (raw.data || raw.project)) || raw || {};
    const pet = Array.isArray(d.petitioners) && d.petitioners[0] && d.petitioners[0].name ? d.petitioners[0].name : "";
    const res = Array.isArray(d.respondents) && d.respondents[0] && d.respondents[0].name ? d.respondents[0].name : "";
    const caseNo = Array.isArray(d.impugnedOrders) && d.impugnedOrders[0] && d.impugnedOrders[0].caseNumber ? d.impugnedOrders[0].caseNumber : "";
    const parties = (pet || res) ? `${pet || "—"} v. ${res || "—"}` : "";
    const courtType = typeof d.courtType === "string" && d.courtType ? d.courtType : courtTypeFromExt(filePath);
    return { parties: parties || undefined, caseNumber: caseNo || undefined, courtType };
  } catch {
    return { courtType: courtTypeFromExt(filePath) };
  }
}

ipcMain.handle("get-recent-files", () => {
  return loadRecentFilePaths()
    .filter(p => fs.existsSync(p))
    .map(p => {
      try {
        const stats = fs.statSync(p);
        const sub = draftoSubtitle(p);
        return {
          name: stripProjectExt(path.basename(p)),
          fileName: path.basename(p),
          path: p,
          modifiedDate: stats.mtime.toISOString(),
          size: stats.size,
          parties: sub.parties,
          caseNumber: sub.caseNumber,
          courtType: sub.courtType,
        };
      } catch { return null; }
    })
    .filter(Boolean)
    .slice(0, 20);
});

ipcMain.handle("delete-drafto-file", (_event, filePath) => {
  try {
    if (isProjectFile(filePath) && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return { ok: true };
    }
    return { ok: false, error: "File not found" };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle("save-project", (_event, { petitionerName, content, extension }) => {
  const dir = projectsDir();
  const allowedExts = ["drafto", "scappeal", "scwp", "scpil", "dhcwp", "catoa", "custom", "filing"];
  const ext = allowedExts.includes(extension) ? extension : "drafto";
  // Sanitize illegal filename characters (e.g. "M/s ABC Ltd." -> "M-s ABC Ltd")
  // so Windows/macOS path creation never fails or traverses subdirectories.
  const sanitized = String(petitionerName || "Untitled")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim() || "Untitled";
  // This only ever creates a project — once one exists the app saves to its
  // path instead. So a name already in use belongs to a different matter, and
  // writing over it would lose that matter. Take the next free name instead.
  const base = sanitized.replace(/ \((\d+)\)$/, "");
  let filePath = path.join(dir, `${sanitized}.${ext}`);
  for (let n = 2; n < 1000 && fs.existsSync(filePath); n++) {
    filePath = path.join(dir, `${base} (${n}).${ext}`);
  }
  writeFileAtomic(filePath, content);
  saveRollingBackup(filePath, content);
  addRecentFile(filePath);
  return filePath;
});

ipcMain.handle("list-drafto-files", () => {
  const dir = projectsDir();
  try {
    return fs.readdirSync(dir)
      .filter(isProjectFile)
      .map(f => {
        const fp = path.join(dir, f);
        const stats = fs.statSync(fp);
        const sub = draftoSubtitle(fp);
        return {
          name: stripProjectExt(f),
          fileName: f,
          path: fp,
          modifiedDate: stats.mtime.toISOString(),
          size: stats.size,
          parties: sub.parties,
          caseNumber: sub.caseNumber,
          courtType: sub.courtType,
        };
      })
      .sort((a, b) => new Date(b.modifiedDate) - new Date(a.modifiedDate));
  } catch { return []; }
});

ipcMain.handle("load-drafto-file", (_event, fileName) => {
  if (!fileName || typeof fileName !== "string") throw new Error("Invalid file name");
  const root = path.resolve(projectsDir());
  const fp = path.resolve(root, path.basename(fileName));
  if (!fp.startsWith(root + path.sep) || path.basename(fileName) !== fileName) {
    throw new Error("Invalid file path");
  }
  if (!fs.existsSync(fp)) throw new Error("File not found");
  addRecentFile(fp);
  return fs.readFileSync(fp, "utf-8");
});

// Does this path still exist on this machine? Used to tell an attachment that
// is genuinely here from one the project merely remembers from another
// computer — without reading the file itself.
ipcMain.handle("path-exists", (_event, filePath) => {
  if (!filePath || typeof filePath !== "string") return false;
  try {
    return fs.existsSync(filePath);
  } catch {
    return false;
  }
});

// Batched parallel file-existence check used on project load so opening a large
// project with 100+ annexures verifies every attachment in ~10 ms without reading
// tens of megabytes of PDF bytes into RAM until preview or PDF generation.
ipcMain.handle("paths-exist-batch", async (_event, filePaths) => {
  const out = {};
  if (!Array.isArray(filePaths) || filePaths.length === 0) return out;
  const unique = Array.from(new Set(filePaths.filter((p) => typeof p === "string" && p.length > 0)));
  const fsPromises = fs.promises;
  await Promise.all(
    unique.map(async (fp) => {
      try {
        const st = await fsPromises.stat(fp);
        out[fp] = st.isFile();
      } catch {
        out[fp] = false;
      }
    })
  );
  return out;
});

ipcMain.handle("open-projects-folder", () => {
  shell.openPath(projectsDir());
});

// Coalesce rapid repeat opens of the SAME folder into one window. Generating
// several docx at once fires one open per file; Windows opens a new Explorer
// window each time (macOS reuses a single Finder window), so without this the
// user gets N windows. Opening the same folder again after a short gap still works.
let lastFolderOpen = { path: null, at: 0 };
const coalesceFolderOpen = (folderPath) => {
  const now = Date.now();
  if (folderPath === lastFolderOpen.path && now - lastFolderOpen.at < 10000) return false;
  lastFolderOpen = { path: folderPath, at: now };
  return true;
};

ipcMain.handle("open-folder-path", (_event, folderPath) => {
  if (!folderPath || typeof folderPath !== "string") return;
  if (!coalesceFolderOpen(folderPath)) return;
  shell.openPath(folderPath);
});

// Show a file the app has just written. Preferred over open-folder-path:
// shell.openPath on a directory always spawns a NEW Explorer window on Windows,
// even when that folder is already open, whereas showItemInFolder reuses a
// window that is already showing the folder — and it selects the file, so the
// user can see which one was just written. Same behaviour on macOS (Finder
// reveals and selects the file).
ipcMain.handle("reveal-file-path", (_event, filePath) => {
  if (!filePath || typeof filePath !== "string") return;
  const folder = path.dirname(filePath);
  if (!coalesceFolderOpen(folder)) return;
  if (!fs.existsSync(filePath)) { shell.openPath(folder); return; }
  shell.showItemInFolder(filePath);
});

ipcMain.handle("list-drafto-files-from-path", (_event, folderPath) => {
  if (!folderPath || typeof folderPath !== "string") return [];
  if (!fs.existsSync(folderPath)) return [];
  try {
    return fs.readdirSync(folderPath)
      .filter(isProjectFile)
      .map(f => {
        const fp = path.join(folderPath, f);
        const stats = fs.statSync(fp);
        const sub = draftoSubtitle(fp);
        return {
          name: stripProjectExt(f),
          fileName: f,
          path: fp,
          modifiedDate: stats.mtime.toISOString(),
          size: stats.size,
          parties: sub.parties,
          caseNumber: sub.caseNumber,
          courtType: sub.courtType,
        };
      })
      .sort((a, b) => new Date(b.modifiedDate) - new Date(a.modifiedDate));
  } catch { return []; }
});

// ── IPC: shared-path project save/load/lock ───────────────────────────────
ipcMain.handle("save-project-to-path", (_event, { filePath, content }) => {
  if (!filePath || typeof filePath !== "string") throw new Error("Invalid path");
  writeFileAtomic(filePath, content);
  saveRollingBackup(filePath, content);
  addRecentFile(filePath);
  return filePath;
});

ipcMain.handle("load-project-from-path", (_event, filePath) => {
  if (!filePath || typeof filePath !== "string") throw new Error("Invalid path");
  if (!fs.existsSync(filePath)) throw new Error("File not found: " + filePath);
  addRecentFile(filePath);
  return fs.readFileSync(filePath, "utf-8");
});

ipcMain.handle("open-drafto-file-dialog", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openFile"],
    filters: [
      { name: "Drafto Projects", extensions: ["drafto", "scappeal", "scwp", "scpil", "dhcwp", "catoa", "custom", "filing"] },
      { name: "All Files", extensions: ["*"] },
    ],
  });
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
});

ipcMain.handle("get-file-mtime", (_event, filePath) => {
  try { return fs.statSync(filePath).mtimeMs; } catch { return null; }
});

const LOCK_STALE_MS = 30 * 60 * 1000; // 30 minutes
let activeLockFilePath = null; // track the current lock so we can clean it on quit

ipcMain.handle("write-lock-file", (_event, filePath) => {
  const lockPath = filePath + ".lock";
  // Clean up the previous lock if switching to a different file
  if (activeLockFilePath && activeLockFilePath !== lockPath) {
    try { if (fs.existsSync(activeLockFilePath)) fs.unlinkSync(activeLockFilePath); } catch {}
    activeLockFilePath = null;
  }
  // Check for an existing, non-stale lock held by someone else (allow our own 5-min heartbeat)
  if (fs.existsSync(lockPath) && activeLockFilePath !== lockPath) {
    try {
      const existing = JSON.parse(fs.readFileSync(lockPath, "utf-8"));
      if (Date.now() - existing.since < LOCK_STALE_MS) {
        return { locked: true, user: existing.user, since: existing.since };
      }
    } catch {}
  }
  try {
    fs.writeFileSync(lockPath, JSON.stringify({
      user: os.userInfo().username,
      since: Date.now(),
    }), "utf-8");
    activeLockFilePath = lockPath;
  } catch {}
  return { locked: false };
});

ipcMain.handle("scan-folder-pdfs", (_event, folderPath) => {
  if (!folderPath || typeof folderPath !== "string" || !fs.existsSync(folderPath)) return [];
  const results = [];
  const walk = (dir, depth) => {
    if (depth > 3 || results.length > 2000) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!ent.name.startsWith(".")) walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith(".pdf")) {
        results.push({ name: ent.name, path: full });
      }
    }
  };
  walk(folderPath, 0);
  return results;
});

ipcMain.handle("delete-lock-file", (_event, filePath) => {
  const lockPath = filePath + ".lock";
  try { if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath); } catch {}
  if (activeLockFilePath === lockPath) activeLockFilePath = null;
});

// ── Renaming a project ───────────────────────────────────────────────────────
// The file's own name IS the project's name, so renaming has to carry with it
// everything that points at the file: the advisory lock a colleague reads, and
// the recent-files list. The renderer normalises the name it asks for; this
// side is the gatekeeper, and refuses rather than guesses.
//
// Windows cannot hold a file called CON, PRN, AUX, NUL, COM1-9 or LPT1-9, nor
// one ending in a space or a full stop, whatever the user types.
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
function badProjectName(stem) {
  if (typeof stem !== "string") return "empty";
  const s = stem.trim();
  if (!s) return "empty";
  if (s.length > 120) return "too long";
  if (/[\\/:*?"<>|]/.test(s)) return "illegal characters";
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f]/.test(s)) return "illegal characters";
  if (/[. ]$/.test(s)) return "a trailing space or full stop";
  if (WINDOWS_RESERVED.test(s)) return "a name Windows reserves";
  return null;
}

ipcMain.handle("rename-project-file", (_event, { filePath, newStem }) => {
  if (!filePath || typeof filePath !== "string") return { ok: false, reason: "invalid" };
  const bad = badProjectName(newStem);
  if (bad) return { ok: false, reason: "invalid", detail: bad };

  const dir = path.dirname(filePath);
  const ext = path.extname(filePath);
  const target = path.join(dir, newStem.trim() + ext);

  // The file has been moved or deleted behind our back — let the caller save
  // under the new name instead of failing.
  if (!fs.existsSync(filePath)) return { ok: false, reason: "missing", path: target };
  if (path.resolve(target) === path.resolve(filePath)) return { ok: true, path: filePath };

  // Changing only the capitalisation is a real rename, but on Windows and macOS
  // the old and new names are the same file — so the "already taken" check
  // below must not fire on it.
  const caseOnly = target.toLowerCase() === filePath.toLowerCase();
  if (!caseOnly && fs.existsSync(target)) return { ok: false, reason: "exists", path: target };

  // Someone else has this project open on a shared drive. Renaming it out from
  // under them would break their save.
  const lockPath = filePath + ".lock";
  if (fs.existsSync(lockPath) && lockPath !== activeLockFilePath) {
    try {
      const existing = JSON.parse(fs.readFileSync(lockPath, "utf-8"));
      if (Date.now() - existing.since < LOCK_STALE_MS) {
        return { ok: false, reason: "locked", user: existing.user, since: existing.since };
      }
    } catch {}
  }

  try {
    fs.renameSync(filePath, target);
  } catch (e) {
    // Held open by a sync client, an antivirus scan or Explorer itself.
    return { ok: false, reason: "busy", detail: e.message };
  }

  // Everything past this point is best-effort tidying: the rename has happened.
  const heldOurLock = activeLockFilePath === lockPath;
  try { if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath); } catch {}
  if (heldOurLock) {
    activeLockFilePath = null;
    try {
      fs.writeFileSync(target + ".lock", JSON.stringify({ user: os.userInfo().username, since: Date.now() }), "utf-8");
      activeLockFilePath = target + ".lock";
    } catch {}
  }
  removeRecentFile(filePath);
  addRecentFile(target);
  return { ok: true, path: target };
});

// Notify renderer to open a .drafto file by path (used on launch, macOS open-file, and second-instance)
let rendererReady = false;
let pendingOpenFilePath = null;

function sendOpenFile(filePath) {
  if (!isProjectFile(filePath)) return;
  if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
    mainWindow.webContents.send("open-file-path", filePath);
  } else {
    pendingOpenFilePath = filePath;
  }
}

ipcMain.on("renderer-ready", () => {
  rendererReady = true;
  if (pendingOpenFilePath) {
    const fp = pendingOpenFilePath;
    pendingOpenFilePath = null;
    sendOpenFile(fp);
  }
});

// ── IPC: dialogs ─────────────────────────────────────────────────────────────
ipcMain.handle("read-file-by-path", (_event, filePath) => {
  if (!filePath || typeof filePath !== "string") return null;
  if (!fs.existsSync(filePath)) return null;
  const fileName = path.basename(filePath);
  const fileBuffer = fs.readFileSync(filePath);
  return { path: filePath, name: fileName, data: fileBuffer.toString("base64"), type: "application/pdf" };
});

ipcMain.handle("open-file-dialog", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openFile"],
    filters: [{ name: "PDF Files", extensions: ["pdf"] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  const fileName = path.basename(filePath);
  const fileBuffer = fs.readFileSync(filePath);
  return { path: filePath, name: fileName, data: fileBuffer.toString("base64"), type: "application/pdf" };
});

ipcMain.handle("select-directory", async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory"] });
  return result.canceled ? null : (result.filePaths[0] ?? null);
});

// ── IPC: save DOCX / PDF ──────────────────────────────────────────────────────
// Only one native Save dialog can be on screen at a time: asking for a second
// while the first is open gets it dropped by the system, and the file it was
// for is silently never written. Generating several documents at once now saves
// them one at a time (see runExport in header.tsx), and this queue is the
// backstop — any overlapping request waits its turn instead of vanishing.
let saveDialogQueue = Promise.resolve();
const queueSaveDialog = (run) => {
  const next = saveDialogQueue.then(run, run);
  // Keep the chain alive even if one save throws.
  saveDialogQueue = next.then(() => undefined, () => undefined);
  return next;
};

// Asks once where a batch of documents should go. Generating several at a time
// with no default folder set otherwise means a Save dialog per file.
ipcMain.handle("pick-save-folder", async () => {
  const result = await queueSaveDialog(() => dialog.showOpenDialog(mainWindow, {
    title: "Choose a folder for the generated documents",
    buttonLabel: "Save here",
    properties: ["openDirectory", "createDirectory"],
  }));
  if (result.canceled || !result.filePaths || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle("save-docx", async (_event, { fileName, content, defaultPath, projectFolder }) => {
  let filePath;
  if (defaultPath) {
    const targetDir = projectFolder ? path.join(defaultPath, projectFolder) : defaultPath;
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    filePath = getUniqueFilePath(targetDir, fileName, "docx");
  } else {
    const result = await queueSaveDialog(() => dialog.showSaveDialog(mainWindow, {
      defaultPath: fileName,
      filters: [{ name: "Word Document", extensions: ["docx"] }],
    }));
    filePath = result.filePath;
  }
  if (filePath) {
    fs.writeFileSync(filePath, Buffer.from(content, "base64"));
    return filePath;
  }
  return null;
});

ipcMain.handle("save-pdf", async (_event, { fileName, content, defaultPath, projectFolder }) => {
  let filePath;
  if (defaultPath) {
    const targetDir = projectFolder ? path.join(defaultPath, projectFolder) : defaultPath;
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    filePath = getUniqueFilePath(targetDir, fileName, "pdf");
  } else {
    const result = await queueSaveDialog(() => dialog.showSaveDialog(mainWindow, {
      defaultPath: fileName,
      filters: [{ name: "PDF Document", extensions: ["pdf"] }],
    }));
    filePath = result.filePath;
  }
  if (filePath) {
    const buf = typeof content === "string" ? Buffer.from(content, "base64") : Buffer.from(content);
    fs.writeFileSync(filePath, buf);
    return filePath;
  }
  return null;
});

// ── IPC: OCR & E-Filing PDF Compression (streaming progress via spawn) ───────
let activeOcrProcess = null;

function runPythonPdfScript(pdfBase64, extraFlags = [], requireTesseract = true) {
  return new Promise((resolve) => {
    try {
      if (requireTesseract && process.platform === "darwin") {
        return resolve({ success: false, error: "OCR is currently unavailable on macOS." });
      }
      if (!pythonCommand) return resolve({ success: false, error: "Python is not available" });

      const tempDir = path.join(app.getPath("temp"), "drafto-ocr");
      if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

      const stamp = `${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const inputPdf  = path.join(tempDir, `input_${stamp}.pdf`);
      const outputPdf = path.join(tempDir, `output_${stamp}.pdf`);
      fs.writeFileSync(inputPdf, Buffer.from(pdfBase64, "base64"));

      const scriptsPath = pythonScriptsPath ||
        (isDev ? path.join(__dirname, "..", "python_scripts") : path.join(process.resourcesPath, "python_scripts"));
      const ocrScript = path.join(scriptsPath, "process_ocr.py");

      const tesseractDir   = getTesseractDir();
      const ghostscriptDir = getGhostscriptDir();
      if (requireTesseract && !tesseractDir) {
        fs.unlink(inputPdf, () => {});
        return resolve({ success: false, error: "Tesseract OCR engine not found. Please reinstall Drafto." });
      }

      const extraDirs = [tesseractDir, ghostscriptDir].filter(Boolean);
      const gsRoot    = ghostscriptDir ? path.dirname(ghostscriptDir) : null;
      const gsLib     = gsRoot ? [path.join(gsRoot, "lib"), path.join(gsRoot, "Resource", "Init"), path.join(gsRoot, "Resource")].join(path.delimiter) : undefined;

      const ocrEnv = {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        ...(extraDirs.length ? { PATH: `${extraDirs.join(path.delimiter)}${path.delimiter}${process.env.PATH || ""}` } : {}),
        ...(tesseractDir ? { TESSDATA_PREFIX: path.join(tesseractDir, "tessdata"), TESSERACT_EXE: path.join(tesseractDir, "tesseract.exe") } : {}),
        ...(gsLib ? { GS_LIB: gsLib } : {}),
      };

      const args = [ocrScript, ...extraFlags, inputPdf, outputPdf];
      const proc = spawn(pythonCommand, args, { env: ocrEnv, windowsHide: true });
      activeOcrProcess = proc;

      let stdoutBuf = "";
      let stderrBuf = "";
      let cancelled = false;
      const timeoutId = setTimeout(() => {
        try { proc.kill(); } catch {}
      }, 1800000);

      proc.stdout.on("data", (chunk) => {
        stdoutBuf += chunk.toString();
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() || "";
        for (const line of lines) {
          if (line.startsWith("OCR_PROGRESS:")) {
            try {
              const payload = JSON.parse(line.slice("OCR_PROGRESS:".length));
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send("ocr-progress", payload);
              }
            } catch {}
          } else if (line.trim()) {
            console.log("[OCR]", line.trim());
          }
        }
      });

      proc.stderr.on("data", (chunk) => {
        stderrBuf += chunk.toString();
      });

      proc.on("error", (err) => {
        clearTimeout(timeoutId);
        activeOcrProcess = null;
        fs.unlink(inputPdf, () => {});
        fs.unlink(outputPdf, () => {});
        resolve({ success: false, error: err.message });
      });

      proc.on("close", (code, signal) => {
        clearTimeout(timeoutId);
        if (activeOcrProcess === proc) activeOcrProcess = null;
        if (stderrBuf.trim()) console.warn("[OCR stderr]", stderrBuf.trim());
        if (cancelled || signal) {
          fs.unlink(inputPdf, () => {});
          fs.unlink(outputPdf, () => {});
          return resolve({ success: false, error: "cancelled" });
        }
        if (code !== 0) {
          fs.unlink(inputPdf, () => {});
          fs.unlink(outputPdf, () => {});
          return resolve({ success: false, error: stderrBuf.trim() || `Process exited with code ${code}` });
        }
        if (fs.existsSync(outputPdf)) {
          const result = fs.readFileSync(outputPdf).toString("base64");
          fs.unlink(inputPdf, () => {});
          fs.unlink(outputPdf, () => {});
          resolve({ success: true, pdf: result });
        } else {
          fs.unlink(inputPdf, () => {});
          resolve({ success: false, error: "PDF processing output file not found" });
        }
      });

      proc._markCancelled = () => { cancelled = true; };
    } catch (err) {
      resolve({ success: false, error: err.message });
    }
  });
}

ipcMain.handle("process-ocr", async (_event, pdfBase64, opts) => {
  const flags = opts && opts.compress ? ["--compress"] : [];
  return runPythonPdfScript(pdfBase64, flags, true);
});

ipcMain.handle("compress-pdf", async (_event, pdfBase64) => {
  return runPythonPdfScript(pdfBase64, ["--compress-only"], false);
});

ipcMain.handle("cancel-ocr", () => {
  if (activeOcrProcess) {
    try { activeOcrProcess._markCancelled?.(); } catch {}
    try { activeOcrProcess.kill(); } catch {}
    activeOcrProcess = null;
  }
});

// ── Native Spellcheck & Context-Menu IPC ────────────────────────────────────
ipcMain.handle("spellcheck-replace", (event, suggestion) => {
  if (typeof suggestion === "string" && suggestion.length > 0) {
    event.sender.replaceMisspelling(suggestion);
    return true;
  }
  return false;
});

ipcMain.handle("spellcheck-add-word", (event, word) => {
  if (typeof word === "string" && word.trim().length > 0) {
    return event.sender.session.addWordToSpellCheckerDictionary(word.trim());
  }
  return false;
});

ipcMain.handle("context-menu-edit-action", (event, action) => {
  const wc = event.sender;
  switch (action) {
    case "cut": wc.cut(); return true;
    case "copy": wc.copy(); return true;
    case "paste": wc.paste(); return true;
    case "pasteAndMatchStyle": wc.pasteAndMatchStyle(); return true;
    case "selectAll": wc.selectAll(); return true;
    case "undo": wc.undo(); return true;
    case "redo": wc.redo(); return true;
    default: return false;
  }
});

ipcMain.handle("show-native-context-menu", (event, payload) => {
  const wc = event.sender;
  const win = BrowserWindow.fromWebContents(wc) || mainWindow;
  if (!win || win.isDestroyed()) return;

  const isEditable = !!payload?.isEditable;
  const misspelledWord = typeof payload?.misspelledWord === "string" ? payload.misspelledWord : "";
  const suggestions = Array.isArray(payload?.dictionarySuggestions) ? payload.dictionarySuggestions : [];
  const selectionText = typeof payload?.selectionText === "string" ? payload.selectionText : "";
  const editFlags = payload?.editFlags || {};

  const template = [];

  if (isEditable && misspelledWord) {
    if (suggestions.length > 0) {
      for (const s of suggestions.slice(0, 6)) {
        template.push({
          label: s,
          click: () => wc.replaceMisspelling(s),
        });
      }
    } else {
      template.push({ label: "No spelling suggestions", enabled: false });
    }
    template.push({ type: "separator" });
    template.push({
      label: `Add "${misspelledWord}" to Dictionary`,
      click: () => wc.session.addWordToSpellCheckerDictionary(misspelledWord),
    });
    template.push({ type: "separator" });
  }

  if (isEditable) {
    template.push(
      { label: "Cut", role: "cut", enabled: !!editFlags.canCut },
      { label: "Copy", role: "copy", enabled: !!editFlags.canCopy },
      { label: "Paste", role: "paste", enabled: !!editFlags.canPaste },
      { label: "Paste as Plain Text", role: "pasteAndMatchStyle", enabled: !!editFlags.canPaste },
      { type: "separator" },
      { label: "Select All", role: "selectAll", enabled: !!editFlags.canSelectAll },
    );
  } else if (selectionText.trim().length > 0) {
    template.push({ label: "Copy", role: "copy" });
  }

  if (template.length === 0) return;
  const menu = Menu.buildFromTemplate(template);
  menu.popup({ window: win });
});
