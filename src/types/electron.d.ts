// Global type declarations for the Electron context bridge API
// Must match what preload.js exposes via contextBridge.exposeInMainWorld("electron", ...)

interface DraftoFileInfo {
  name: string;
  fileName: string;
  path: string;
  modifiedDate: string;
  size: number;
  parties?: string;
  caseNumber?: string;
  courtType?: string;
}

interface ElectronAPI {
  // Generic IPC invoke (used by lib/ipc/*)
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  platform: string;
  osName?: string;
  hostname?: string;

  // File system operations
  listDraftoFiles: () => Promise<DraftoFileInfo[]>;
  loadDraftoFile: (fileName: string) => Promise<string>;
  getRecentFiles: () => Promise<DraftoFileInfo[]>;
  removeRecentFile: (filePath: string) => Promise<void>;
  deleteDraftoFile: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  saveProject: (data: { petitionerName: string; content: string; extension?: string }) => Promise<string | null>;
  openProjectsFolder: () => Promise<void>;
  openFolderPath: (folderPath: string) => Promise<void>;
  // Reveals and selects a file in Explorer/Finder, reusing a window that is
  // already showing its folder. Prefer this over openFolderPath after writing a
  // file — see the handler in electron/main.js.
  revealFilePath: (filePath: string) => Promise<void>;
  // Asks once for a folder to put a batch of generated documents in.
  pickSaveFolder: () => Promise<string | null>;
  // Whether a stored attachment path still exists on this machine.
  pathExists: (filePath: string) => Promise<boolean>;
  pathsExistBatch?: (filePaths: string[]) => Promise<Record<string, boolean>>;
  listDraftoFilesFromPath: (folderPath: string) => Promise<DraftoFileInfo[]>;

  // Dialogs
  readFileByPath: (filePath: string) => Promise<{ path: string; name: string; data: string; type: string } | null>;
  openFileDialog: () => Promise<{ path: string; name: string; data: string; type: string } | null>;
  selectDirectory: () => Promise<string | null>;
  scanFolderPdfs?: (folderPath: string) => Promise<{ name: string; path: string }[]>;

  // Save files
  saveDocx: (data: { fileName: string; content: string; defaultPath?: string; projectFolder?: string }) => Promise<string | null>;
  savePdf: (data: { fileName: string; content: string | ArrayBuffer; defaultPath?: string; projectFolder?: string }) => Promise<string | null>;

  // OCR & E-Filing Compression
  processOcr: (pdfBase64: string, opts?: { compress?: boolean }) => Promise<{ success: boolean; pdf?: string; error?: string }>;
  compressPdf?: (pdfBase64: string) => Promise<{ success: boolean; pdf?: string; error?: string }>;
  cancelOcr: () => Promise<void>;
  onOcrProgress?: (cb: (payload: { phase: "ocr" | "compress"; done: number; scanned: number; total: number; skippedVector: number }) => void) => (() => void) | void;
  onPdfConvertProgress?: (cb: (payload: { batchId: string; key: string; label?: string; completed: number; total: number; cached?: boolean }) => void) => (() => void) | void;
  getPythonDepsStatus: () => Promise<{ ready: boolean; log: string[]; pythonCommand: string | null }>;
  onPythonDepsLog: (cb: (msg: string) => void) => (() => void) | void;
  onPythonDepsReady: (cb: (ready: boolean) => void) => (() => void) | void;

  // Shared-folder collaboration
  saveProjectToPath: (data: { filePath: string; content: string }) => Promise<string>;
  renameProjectFile: (data: { filePath: string; newStem: string }) => Promise<{
    ok: boolean;
    path?: string;
    reason?: "invalid" | "missing" | "exists" | "locked" | "busy";
    detail?: string;
    user?: string;
    since?: number;
  }>;
  loadProjectFromPath: (filePath: string) => Promise<string>;
  openDraftoFileDialog: () => Promise<string | null>;
  getFileMtime: (filePath: string) => Promise<number | null>;
  writeLockFile: (filePath: string) => Promise<{ locked: boolean; user?: string; since?: number } | null>;
  deleteLockFile: (filePath: string) => Promise<void>;

  // File-open via OS (double-click / macOS open-file / second-instance)
  signalRendererReady?: () => void;
  onOpenFilePath: (cb: (filePath: string) => void) => (() => void) | void;

  // Local MCP Server Bridge (Claude Desktop / Antigravity live sync)
  mcpGetStatus?: () => Promise<McpStatus>;
  mcpConfigureClient?: (opts: {
    client: "antigravity" | "claudeDesktop";
    action: "connect" | "disconnect";
  }) => Promise<{ ok: boolean; configPath?: string; status?: McpStatus; error?: string }>;
  mcpSendToolResponse?: (payload: { requestId: string; result: McpToolBridgeResult }) => void;
  onMcpToolRequest?: (
    cb: (req: { requestId: string; tool: string; args: Record<string, unknown> }) => void
  ) => (() => void) | void;
  onMcpActivity?: (cb: (entry: McpActivityEntry) => void) => (() => void) | void;

  // Auto-update
  auCheck: () => Promise<{ status: string } | null>;
  auGetState: () => Promise<{ status: string; version: string | null } | null>;
  auDownload: () => Promise<void>;
  auInstall: () => Promise<void>;
  onAuUpdateAvailable: (cb: (info: { version: string }) => void) => (() => void) | void;
  onAuUpdateNotAvailable: (cb: (info: unknown) => void) => (() => void) | void;
  onAuDownloadProgress: (cb: (prog: { percent: number }) => void) => (() => void) | void;
  onAuUpdateDownloaded: (cb: (info: unknown) => void) => (() => void) | void;
  onAuError: (cb: (msg: string) => void) => (() => void) | void;

  // Utilities
  openExternal: (url: string) => Promise<void>;

  // Native spellcheck & context-menu bridge
  onNativeContextMenu?: (cb: (payload: NativeContextMenuPayload) => void) => () => void;
  showNativeContextMenu?: (payload: NativeContextMenuPayload) => Promise<void>;
  replaceMisspelling?: (suggestion: string) => Promise<boolean>;
  addWordToDictionary?: (word: string) => Promise<boolean>;
  contextMenuEditAction?: (
    action: "cut" | "copy" | "paste" | "pasteAndMatchStyle" | "selectAll" | "undo" | "redo"
  ) => Promise<boolean>;

  // Mayur (Multi-LLM AI Assistant)
  aiGetKeysStatus: () => Promise<Record<"gemini" | "anthropic" | "openai", {
    hasKey: boolean;
    masked: string;
    models: { id: string; label: string }[];
    updatedAt: string | null;
  }>>;
  aiSaveKey: (opts: { provider: "gemini" | "anthropic" | "openai"; apiKey: string }) => Promise<{
    ok: boolean;
    hasKey?: boolean;
    masked?: string;
    models?: { id: string; label: string }[];
    error?: string;
  }>;
  aiFetchModels: (opts: { provider: "gemini" | "anthropic" | "openai"; apiKey?: string }) => Promise<{
    ok: boolean;
    models: { id: string; label: string }[];
    error?: string;
  }>;
  aiSelectDraftFile: () => Promise<string | null>;
  aiExtractDraft: (filePath: string) => Promise<{
    ok: boolean;
    fileName?: string;
    format?: "docx" | "pdf";
    richText?: string;
    tokens?: number;
    error?: string;
  }>;
  aiCheckPrerequisites: (opts?: { customClaudePath?: string }) => Promise<AiPrerequisites>;
  aiRun: (opts: AiRunOptions) => Promise<AiRunResult>;
  aiCancel: () => Promise<{ ok: boolean }>;
  aiScanFolder: (folderPath: string) => Promise<AiFolderScan>;
  aiSelectSourceFiles: () => Promise<string[]>;
  aiScanFiles: (filePaths: string[]) => Promise<AiFolderScan>;
  aiSplitDocuments: (opts: {
    projectPath?: string | null;
    documents: { id: string; sourcePath: string; startPage: number; endPage: number; title: string }[];
  }) => Promise<{
    ok: boolean;
    error?: string;
    outputDir?: string;
    managed?: boolean;
    results?: { id: string; ok: boolean; filePath?: string; error?: string }[];
  }>;
  aiLogin: (opts?: { claudePath?: string }) => Promise<{ ok: boolean; error?: string }>;
  aiInstallClaude: () => Promise<{ ok: boolean; code?: number; error?: string }>;
  onAiInstallLog: (cb: (msg: string) => void) => () => void;
  relaunchApp: () => Promise<void>;
  onAiStream: (cb: (msg: AiStreamMsg) => void) => () => void;
}

interface AiScanFile {
  name: string;
  originalPath: string;
  pageCount: number;
  scannedPages: number[];
  txtName?: string;
  error?: string;
}

interface AiFolderScan {
  ok: boolean;
  error?: string;
  contextDir?: string;
  files?: AiScanFile[];
  textTokens?: number;
  scannedPageCount?: number;
  imageTokens?: number;
}

interface AiStreamMsg {
  kind: "status" | "partial" | "usage";
  text?: string;
  input?: number;
  output?: number;
}

interface AiRunOptions {
  prompt: string;
  systemPrompt?: string;
  sourceFolder?: string;
  addDirs?: string[];
  resumeSessionId?: string;
  model?: string;
  claudePath?: string;
}

interface AiRunResult {
  ok: boolean;
  text?: string;
  error?: string;
  needsLogin?: boolean;
  cancelled?: boolean;
  truncated?: boolean;
  partialText?: string;
  sessionId?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number | null;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
}

interface AiToolProbe {
  found: boolean;
  version: string | null;
  path: string | null;
}

interface AiPrerequisites {
  platform: string;
  node: AiToolProbe;
  claude: AiToolProbe;
  ok: boolean;      // claude binary is runnable AND logged in
  nodeOk: boolean;  // node is runnable
  loggedIn: boolean | null;   // null = binary not found
  authMethod?: string;
  needsLogin?: boolean;
}

interface McpClientStatus {
  detected: boolean;
  connected: boolean;
  needsUpdate: boolean;
  configPath: string;
  parseError?: string;
}

interface McpActivityEntry {
  id: string;
  timestamp: string;
  tool: string;
  ok: boolean;
  summary: string;
}

interface McpStatus {
  bridgeRunning: boolean;
  port: number | null;
  scriptPath: string | null;
  command: string;
  args: string[];
  env: Record<string, string>;
  clients: {
    antigravity: McpClientStatus;
    claudeDesktop: McpClientStatus;
  };
  genericConfigSnippet: string;
  recentActivity: McpActivityEntry[];
}

interface McpToolBridgeResult {
  ok: boolean;
  data?: unknown;
  text?: string;
  error?: string;
  activitySummary?: string;
}

interface NativeContextMenuPayload {
  x: number;
  y: number;
  misspelledWord: string;
  dictionarySuggestions: string[];
  selectionText: string;
  isEditable: boolean;
  editFlags: {
    canCut: boolean;
    canCopy: boolean;
    canPaste: boolean;
    canSelectAll: boolean;
    canUndo: boolean;
    canRedo: boolean;
  };
}

interface Window {
  electron?: ElectronAPI;
}
