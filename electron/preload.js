const { contextBridge, ipcRenderer } = require("electron");

const friendlyOs =
  process.platform === "win32" ? "Windows"
  : process.platform === "darwin" ? "macOS"
  : process.platform === "linux" ? "Linux"
  : process.platform;

const ALLOWED_INVOKE_CHANNELS = new Set([
  "get-python-deps-status",
  "get-env",
  "open-external",
  "ai-check-prerequisites",
  "ai-login",
  "ai-install-claude",
  "relaunch-app",
  "ai-get-keys-status",
  "ai-save-key",
  "ai-fetch-models",
  "ai-select-draft-file",
  "ai-extract-draft",
  "ai-run",
  "ai-cancel",
  "ai-scan-folder",
  "ai-select-source-files",
  "ai-scan-files",
  "ai-split-documents",
  "au-get-state",
  "au-check",
  "au-download",
  "au-install",
  "google-auth-start",
  "convert-docx-to-pdf",
  "convert-docx-batch-to-pdf",
  "remove-recent-file",
  "get-recent-files",
  "delete-drafto-file",
  "save-project",
  "list-drafto-files",
  "load-drafto-file",
  "path-exists",
  "paths-exist-batch",
  "open-projects-folder",
  "open-folder-path",
  "reveal-file-path",
  "list-drafto-files-from-path",
  "save-project-to-path",
  "load-project-from-path",
  "open-drafto-file-dialog",
  "get-file-mtime",
  "write-lock-file",
  "scan-folder-pdfs",
  "delete-lock-file",
  "rename-project-file",
  "read-file-by-path",
  "open-file-dialog",
  "select-directory",
  "pick-save-folder",
  "save-docx",
  "save-pdf",
  "process-ocr",
  "compress-pdf",
  "cancel-ocr",
  "spellcheck-replace",
  "spellcheck-add-word",
  "context-menu-edit-action",
  "show-native-context-menu",
  "mcp-get-status",
  "mcp-configure-client",
]);

contextBridge.exposeInMainWorld("electron", {
  // Allowlisted generic IPC invoke (used by lib/ipc/*)
  invoke: (channel, ...args) => {
    if (!ALLOWED_INVOKE_CHANNELS.has(channel)) {
      return Promise.reject(new Error(`Disallowed IPC channel: ${String(channel)}`));
    }
    return ipcRenderer.invoke(channel, ...args);
  },
  platform: process.platform,
  osName:   friendlyOs,
  hostname: (() => { try { return ipcRenderer.sendSync("get-device-hostname") || ""; } catch { return ""; } })(),

  // File system operations
  listDraftoFiles:  ()           => ipcRenderer.invoke("list-drafto-files"),
  loadDraftoFile:   (fileName)   => ipcRenderer.invoke("load-drafto-file", fileName),
  getRecentFiles:   ()           => ipcRenderer.invoke("get-recent-files"),
  deleteDraftoFile: (fp)         => ipcRenderer.invoke("delete-drafto-file", fp),
  removeRecentFile: (filePath)   => ipcRenderer.invoke("remove-recent-file", filePath),
  saveProject:      (data)       => ipcRenderer.invoke("save-project", data),
  openProjectsFolder: ()         => ipcRenderer.invoke("open-projects-folder"),
  openFolderPath:     (fp)        => ipcRenderer.invoke("open-folder-path", fp),
  revealFilePath:     (fp)        => ipcRenderer.invoke("reveal-file-path", fp),
  pickSaveFolder:     ()          => ipcRenderer.invoke("pick-save-folder"),
  pathExists:         (fp)        => ipcRenderer.invoke("path-exists", fp),
  pathsExistBatch:    (fps)       => ipcRenderer.invoke("paths-exist-batch", fps),
  listDraftoFilesFromPath: (fp)   => ipcRenderer.invoke("list-drafto-files-from-path", fp),

  // Dialogs
  readFileByPath:   (filePath)   => ipcRenderer.invoke("read-file-by-path", filePath),
  openFileDialog:   ()           => ipcRenderer.invoke("open-file-dialog"),
  selectDirectory:  ()           => ipcRenderer.invoke("select-directory"),
  scanFolderPdfs:   (folderPath) => ipcRenderer.invoke("scan-folder-pdfs", folderPath),

  // Save files
  saveDocx: (data) => ipcRenderer.invoke("save-docx", data),
  savePdf:  (data) => ipcRenderer.invoke("save-pdf", data),

  // Utilities
  openExternal: (url) => ipcRenderer.invoke("open-external", url),

  // Native spellcheck & context-menu bridge
  onNativeContextMenu: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on("native-context-menu", h);
    return () => ipcRenderer.removeListener("native-context-menu", h);
  },
  showNativeContextMenu: (payload) => ipcRenderer.invoke("show-native-context-menu", payload),
  replaceMisspelling: (suggestion) => ipcRenderer.invoke("spellcheck-replace", suggestion),
  addWordToDictionary: (word) => ipcRenderer.invoke("spellcheck-add-word", word),
  contextMenuEditAction: (action) => ipcRenderer.invoke("context-menu-edit-action", action),

  // Mayur (Multi-LLM AI Assistant)
  aiGetKeysStatus:     ()           => ipcRenderer.invoke("ai-get-keys-status"),
  aiSaveKey:           (opts)       => ipcRenderer.invoke("ai-save-key", opts),
  aiFetchModels:       (opts)       => ipcRenderer.invoke("ai-fetch-models", opts),
  aiSelectDraftFile:   ()           => ipcRenderer.invoke("ai-select-draft-file"),
  aiExtractDraft:      (filePath)   => ipcRenderer.invoke("ai-extract-draft", filePath),
  aiCheckPrerequisites: (opts)      => ipcRenderer.invoke("ai-check-prerequisites", opts),
  aiRun:               (opts)       => ipcRenderer.invoke("ai-run", opts),
  aiCancel:            ()           => ipcRenderer.invoke("ai-cancel"),
  aiScanFolder:        (folderPath) => ipcRenderer.invoke("ai-scan-folder", folderPath),
  aiSelectSourceFiles: ()           => ipcRenderer.invoke("ai-select-source-files"),
  aiScanFiles:         (filePaths)  => ipcRenderer.invoke("ai-scan-files", filePaths),
  aiSplitDocuments:    (opts)       => ipcRenderer.invoke("ai-split-documents", opts),
  aiLogin:             (opts)       => ipcRenderer.invoke("ai-login", opts),
  aiInstallClaude:     ()           => ipcRenderer.invoke("ai-install-claude"),
  relaunchApp:         ()           => ipcRenderer.invoke("relaunch-app"),
  // Live installer output. Returns a disposer to remove the listener.
  onAiInstallLog: (cb) => {
    const h = (_e, msg) => cb(msg);
    ipcRenderer.on("ai-install-log", h);
    return () => ipcRenderer.removeListener("ai-install-log", h);
  },
  // Live progress while a turn runs. Returns a disposer to remove the listener.
  onAiStream: (cb) => {
    const h = (_e, msg) => cb(msg);
    ipcRenderer.on("ai-stream", h);
    return () => ipcRenderer.removeListener("ai-stream", h);
  },

  // Auto-update (all listeners return an unsubscribe disposer)
  auCheck:    () => ipcRenderer.invoke("au-check"),
  auGetState: () => ipcRenderer.invoke("au-get-state"),
  auDownload: () => ipcRenderer.invoke("au-download"),
  auInstall:  () => ipcRenderer.invoke("au-install"),
  onAuUpdateAvailable: (cb) => {
    const h = (_e, info) => cb(info);
    ipcRenderer.on("au-update-available", h);
    return () => ipcRenderer.removeListener("au-update-available", h);
  },
  onAuUpdateNotAvailable: (cb) => {
    const h = (_e, info) => cb(info);
    ipcRenderer.on("au-update-not-available", h);
    return () => ipcRenderer.removeListener("au-update-not-available", h);
  },
  onAuDownloadProgress: (cb) => {
    const h = (_e, prog) => cb(prog);
    ipcRenderer.on("au-download-progress", h);
    return () => ipcRenderer.removeListener("au-download-progress", h);
  },
  onAuUpdateDownloaded: (cb) => {
    const h = (_e, info) => cb(info);
    ipcRenderer.on("au-update-downloaded", h);
    return () => ipcRenderer.removeListener("au-update-downloaded", h);
  },
  onAuError: (cb) => {
    const h = (_e, msg) => cb(msg);
    ipcRenderer.on("au-error", h);
    return () => ipcRenderer.removeListener("au-error", h);
  },

  // OCR & E-Filing Compression
  processOcr:          (pdfBase64, opts) => ipcRenderer.invoke("process-ocr", pdfBase64, opts),
  compressPdf:         (pdfBase64)       => ipcRenderer.invoke("compress-pdf", pdfBase64),
  cancelOcr:           ()                => ipcRenderer.invoke("cancel-ocr"),
  onOcrProgress: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on("ocr-progress", h);
    return () => ipcRenderer.removeListener("ocr-progress", h);
  },
  onPdfConvertProgress: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on("pdf-convert-progress", h);
    return () => ipcRenderer.removeListener("pdf-convert-progress", h);
  },
  getPythonDepsStatus: ()          => ipcRenderer.invoke("get-python-deps-status"),

  // Python deps setup notifications (main → renderer)
  onPythonDepsLog: (cb) => {
    const h = (_e, msg) => cb(msg);
    ipcRenderer.on("python-deps-log", h);
    return () => ipcRenderer.removeListener("python-deps-log", h);
  },
  onPythonDepsReady: (cb) => {
    const h = (_e, ok) => cb(ok);
    ipcRenderer.on("python-deps-ready", h);
    return () => ipcRenderer.removeListener("python-deps-ready", h);
  },

  // Shared-folder project management
  saveProjectToPath:      (data)     => ipcRenderer.invoke("save-project-to-path", data),
  renameProjectFile:      (data)     => ipcRenderer.invoke("rename-project-file", data),
  loadProjectFromPath:    (filePath) => ipcRenderer.invoke("load-project-from-path", filePath),
  openDraftoFileDialog:   ()         => ipcRenderer.invoke("open-drafto-file-dialog"),
  getFileMtime:           (filePath) => ipcRenderer.invoke("get-file-mtime", filePath),
  writeLockFile:          (filePath) => ipcRenderer.invoke("write-lock-file", filePath),
  deleteLockFile:         (filePath) => ipcRenderer.invoke("delete-lock-file", filePath),

  // File-open-via-OS (double-click / macOS open-file / second-instance)
  signalRendererReady: () => ipcRenderer.send("renderer-ready"),
  onOpenFilePath: (cb) => {
    const h = (_e, fp) => cb(fp);
    ipcRenderer.on("open-file-path", h);
    return () => ipcRenderer.removeListener("open-file-path", h);
  },

  // Local MCP Server Bridge (Claude Desktop / Antigravity live sync)
  mcpGetStatus:       ()     => ipcRenderer.invoke("mcp-get-status"),
  mcpConfigureClient: (opts) => ipcRenderer.invoke("mcp-configure-client", opts),
  mcpSendToolResponse: (payload) => ipcRenderer.send("mcp-tool-response", payload),
  onMcpToolRequest: (cb) => {
    const h = (_e, req) => cb(req);
    ipcRenderer.on("mcp-tool-request", h);
    return () => ipcRenderer.removeListener("mcp-tool-request", h);
  },
  onMcpActivity: (cb) => {
    const h = (_e, entry) => cb(entry);
    ipcRenderer.on("mcp-activity", h);
    return () => ipcRenderer.removeListener("mcp-activity", h);
  },
});
