// ── Drafto Local MCP Bridge & 1-Click Client Connector ───────────────────────
// Runs inside the Electron main process:
//  1. Extracts/copies electron/mcp/drafto-mcp.js into userData/mcp/drafto-mcp.js
//     so external MCP hosts (Claude Desktop, Antigravity, Cursor, etc.) always
//     have a stable, non-ASAR script path that survives app auto-updates.
//  2. Starts a strictly localhost (127.0.0.1) HTTP server on an ephemeral port,
//     protected by a fresh 256-bit per-session Bearer token written to
//     ~/.drafto/mcp-bridge.json.
//  3. Routes incoming MCP tool calls from drafto-mcp.js to either main-process
//     helpers (e.g. drafto_list_projects) or the live Drafto renderer window
//     via IPC (`mcp-tool-request` / `mcp-tool-response`).
//  4. Provides 1-click Connect / Disconnect IPC helpers for Google Antigravity
//     (~/.gemini/config/mcp_config.json) and Claude Desktop
//     (claude_desktop_config.json on Windows / macOS / Linux).

"use strict";

const { app, ipcMain } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

const BRIDGE_DIR = path.join(os.homedir(), ".drafto");
const BRIDGE_FILE = path.join(BRIDGE_DIR, "mcp-bridge.json");

let bridgeServer = null;
let bridgePort = null;
let bridgeToken = null;
let deployedScriptPath = null;
let getMainWindowFn = null;
let listProjectsFn = null;

// Pending renderer round-trip requests keyed by requestId
const pendingRequests = new Map();

// Recent MCP tool activity (for live status display in Settings → Mayur)
const recentActivity = [];
function pushActivity(entry) {
  recentActivity.unshift({
    id: crypto.randomBytes(4).toString("hex"),
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (recentActivity.length > 20) recentActivity.length = 20;
  const win = getMainWindowFn && getMainWindowFn();
  if (win && !win.isDestroyed()) {
    try {
      win.webContents.send("mcp-activity", recentActivity[0]);
    } catch {}
  }
}

// ── Script Deployment (ASAR-safe) ────────────────────────────────────────────

function deployMcpScript() {
  const srcPath = path.join(__dirname, "..", "mcp", "drafto-mcp.js");
  const destDir = path.join(app.getPath("userData"), "mcp");
  const destPath = path.join(destDir, "drafto-mcp.js");

  fs.mkdirSync(destDir, { recursive: true });
  const content = fs.readFileSync(srcPath, "utf8");
  let needsWrite = true;
  try {
    if (fs.existsSync(destPath) && fs.readFileSync(destPath, "utf8") === content) {
      needsWrite = false;
    }
  } catch {}
  if (needsWrite) {
    fs.writeFileSync(destPath, content, { encoding: "utf8", mode: 0o755 });
  }
  deployedScriptPath = destPath;
  return destPath;
}

// Returns the exact MCP stdio server entry for Claude Desktop / Antigravity.
// Uses Drafto's OWN Electron executable with ELECTRON_RUN_AS_NODE=1 so the
// advocate never needs Node.js installed on their machine.
function getMcpServerEntry() {
  const scriptPath = deployedScriptPath || deployMcpScript();
  return {
    command: process.execPath,
    args: [scriptPath],
    env: {
      ELECTRON_RUN_AS_NODE: "1",
    },
  };
}

// ── External MCP Client Paths ────────────────────────────────────────────────

function getAntigravityConfigPath() {
  return path.join(os.homedir(), ".gemini", "config", "mcp_config.json");
}

function getClaudeDesktopConfigPath() {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "Claude", "claude_desktop_config.json");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
  }
  return path.join(os.homedir(), ".config", "Claude", "claude_desktop_config.json");
}

function inspectClientConfig(configPath, detectedDir) {
  const desired = getMcpServerEntry();
  const detected = fs.existsSync(detectedDir);
  if (!fs.existsSync(configPath)) {
    return {
      detected,
      connected: false,
      needsUpdate: false,
      configPath,
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const entry = parsed && parsed.mcpServers && parsed.mcpServers.drafto;
    if (!entry || typeof entry !== "object") {
      return { detected: true, connected: false, needsUpdate: false, configPath };
    }
    const argsMatch =
      Array.isArray(entry.args) &&
      entry.args.length === desired.args.length &&
      entry.args[0] === desired.args[0];
    const cmdMatch = entry.command === desired.command;
    const envMatch = entry.env && entry.env.ELECTRON_RUN_AS_NODE === "1";
    return {
      detected: true,
      connected: true,
      needsUpdate: !(cmdMatch && argsMatch && envMatch),
      configPath,
    };
  } catch (err) {
    return {
      detected: true,
      connected: false,
      needsUpdate: false,
      configPath,
      parseError: err.message,
    };
  }
}

function configureClient(client, action) {
  const configPath =
    client === "antigravity"
      ? getAntigravityConfigPath()
      : client === "claudeDesktop"
        ? getClaudeDesktopConfigPath()
        : null;

  if (!configPath) {
    return { ok: false, error: `Unknown MCP client: ${client}` };
  }

  let data = {};
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, "utf8").trim();
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch (err) {
        return {
          ok: false,
          error: `Existing config file is not valid JSON (${configPath}): ${err.message}. Please fix it manually so Drafto does not overwrite your other settings.`,
        };
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        return {
          ok: false,
          error: `Unexpected JSON root in ${configPath}. Expected an object.`,
        };
      }
      // Best-effort backup before modifying user's existing config
      try {
        fs.copyFileSync(configPath, `${configPath}.drafto-bak`);
      } catch {}
    }
  }

  if (!data.mcpServers || typeof data.mcpServers !== "object" || Array.isArray(data.mcpServers)) {
    data.mcpServers = {};
  }

  if (action === "connect") {
    data.mcpServers.drafto = getMcpServerEntry();
  } else if (action === "disconnect") {
    delete data.mcpServers.drafto;
  } else {
    return { ok: false, error: `Invalid action: ${action}` };
  }

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmpPath = `${configPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, configPath);

  return { ok: true, configPath, status: getMcpStatus() };
}

function getMcpStatus() {
  const entry = getMcpServerEntry();
  const agPath = getAntigravityConfigPath();
  const claudePath = getClaudeDesktopConfigPath();

  const genericSnippet = JSON.stringify(
    {
      mcpServers: {
        drafto: entry,
      },
    },
    null,
    2
  );

  return {
    bridgeRunning: Boolean(bridgeServer && bridgePort),
    port: bridgePort,
    scriptPath: deployedScriptPath,
    command: entry.command,
    args: entry.args,
    env: entry.env,
    clients: {
      antigravity: inspectClientConfig(agPath, path.join(os.homedir(), ".gemini")),
      claudeDesktop: inspectClientConfig(claudePath, path.dirname(claudePath)),
    },
    genericConfigSnippet: genericSnippet,
    recentActivity: recentActivity.slice(0, 12),
  };
}

// ── Renderer IPC Round-Trip ──────────────────────────────────────────────────

function callRendererTool(tool, args, timeoutMs = 55000) {
  return new Promise((resolve) => {
    const win = getMainWindowFn && getMainWindowFn();
    if (!win || win.isDestroyed()) {
      return resolve({
        ok: false,
        error: "Drafto main window is not available. Please ensure Drafto is open.",
      });
    }

    const requestId = `mcp_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const timer = setTimeout(() => {
      pendingRequests.delete(requestId);
      resolve({
        ok: false,
        error: `Drafto renderer timed out handling ${tool}.`,
      });
    }, timeoutMs);

    pendingRequests.set(requestId, (result) => {
      clearTimeout(timer);
      pendingRequests.delete(requestId);
      resolve(result);
    });

    try {
      win.webContents.send("mcp-tool-request", { requestId, tool, args: args || {} });
    } catch (err) {
      clearTimeout(timer);
      pendingRequests.delete(requestId);
      resolve({ ok: false, error: `Failed to reach Drafto renderer: ${err.message}` });
    }
  });
}

// ── Localhost HTTP Bridge Server ─────────────────────────────────────────────

function writeBridgeDiscoveryFile(port, token) {
  fs.mkdirSync(BRIDGE_DIR, { recursive: true });
  const payload = {
    port,
    token,
    pid: process.pid,
    version: app.getVersion(),
    startedAt: new Date().toISOString(),
  };
  const tmp = `${BRIDGE_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, BRIDGE_FILE);
}

function cleanupBridgeDiscoveryFile() {
  try {
    if (!fs.existsSync(BRIDGE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(BRIDGE_FILE, "utf8"));
    if (raw && raw.pid === process.pid) {
      fs.unlinkSync(BRIDGE_FILE);
    }
  } catch {}
}

async function handleBridgeTool(tool, args) {
  // Handle project listing directly in main process so it works even on login/welcome screens
  if (tool === "drafto_list_projects" && typeof listProjectsFn === "function") {
    try {
      const limit = Math.max(1, Math.min(100, Number(args?.limit) || 25));
      const projects = await listProjectsFn(limit);
      pushActivity({ tool, ok: true, summary: `Listed ${projects.length} project(s)` });
      return { ok: true, data: { count: projects.length, projects } };
    } catch (err) {
      pushActivity({ tool, ok: false, summary: err.message });
      return { ok: false, error: err.message };
    }
  }

  // Validate local PDF path existence before forwarding attach requests
  if (tool === "drafto_attach_annexure_pdf" || tool === "drafto_attach_file") {
    const fp = args && typeof args.filePath === "string" ? args.filePath.trim() : "";
    if (!fp || !fs.existsSync(fp)) {
      const err = `PDF file not found on disk: ${fp || "(empty path)"}`;
      pushActivity({ tool, ok: false, summary: err });
      return { ok: false, error: err };
    }
    if (!fp.toLowerCase().endsWith(".pdf")) {
      const err = `Expected a .pdf file, got: ${path.basename(fp)}`;
      pushActivity({ tool, ok: false, summary: err });
      return { ok: false, error: err };
    }
  }

  // Validate project file existence before forwarding open_project
  if (tool === "drafto_open_project") {
    const fp = args && typeof args.filePath === "string" ? args.filePath.trim() : "";
    if (!fp || !fs.existsSync(fp)) {
      const err = `Drafto project file not found on disk: ${fp || "(empty path)"}`;
      pushActivity({ tool, ok: false, summary: err });
      return { ok: false, error: err };
    }
  }

  const res = await callRendererTool(tool, args);
  pushActivity({
    tool,
    ok: Boolean(res && res.ok),
    summary:
      (res && (res.activitySummary || res.error)) ||
      (res && res.ok ? "Completed" : "Failed"),
  });
  return res;
}

function startMcpBridge({ getMainWindow, listProjects }) {
  getMainWindowFn = getMainWindow;
  listProjectsFn = listProjects;

  try {
    deployMcpScript();
  } catch (err) {
    console.error("[MCP] Failed to deploy drafto-mcp.js:", err);
  }

  // Register IPC listeners once
  ipcMain.removeHandler("mcp-get-status");
  ipcMain.handle("mcp-get-status", () => getMcpStatus());

  ipcMain.removeHandler("mcp-configure-client");
  ipcMain.handle("mcp-configure-client", (_e, opts) => {
    try {
      return configureClient(opts?.client, opts?.action);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.removeAllListeners("mcp-tool-response");
  ipcMain.on("mcp-tool-response", (_e, payload) => {
    if (!payload || !payload.requestId) return;
    const resolver = pendingRequests.get(payload.requestId);
    if (resolver) {
      resolver(payload.result);
    }
  });

  if (bridgeServer) return;

  bridgeToken = crypto.randomBytes(32).toString("hex");

  bridgeServer = http.createServer((req, res) => {
    // Strictly reject non-loopback requests
    const remote = req.socket && req.socket.remoteAddress;
    if (remote && remote !== "127.0.0.1" && remote !== "::1" && remote !== "::ffff:127.0.0.1") {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Forbidden" }));
      return;
    }

    // Strictly verify Bearer token (constant-time comparison)
    const authHeader = String(req.headers.authorization || "");
    const expected = `Bearer ${bridgeToken}`;
    const validAuth =
      authHeader.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected));

    if (!validAuth) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
      return;
    }

    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, pid: process.pid, version: app.getVersion() }));
      return;
    }

    if (req.method === "POST" && req.url === "/mcp/tool") {
      const chunks = [];
      let totalBytes = 0;
      const MAX_BODY = 15 * 1024 * 1024; // 15 MB generous ceiling for huge petitions
      let aborted = false;

      req.on("data", (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_BODY) {
          aborted = true;
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on("end", async () => {
        if (aborted) return;
        let parsed;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: `Invalid JSON: ${err.message}` }));
          return;
        }
        try {
          const result = await handleBridgeTool(parsed.tool, parsed.args);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "Not found" }));
  });

  bridgeServer.on("error", (err) => {
    console.error("[MCP] Bridge HTTP server error:", err);
  });

  bridgeServer.listen(0, "127.0.0.1", () => {
    const addr = bridgeServer.address();
    bridgePort = addr && typeof addr === "object" ? addr.port : null;
    if (bridgePort) {
      try {
        writeBridgeDiscoveryFile(bridgePort, bridgeToken);
        console.log(`[MCP] Local bridge listening on 127.0.0.1:${bridgePort}`);
      } catch (err) {
        console.error("[MCP] Failed to write bridge discovery file:", err);
      }
    }
  });
}

function stopMcpBridge() {
  cleanupBridgeDiscoveryFile();
  if (bridgeServer) {
    try {
      bridgeServer.close();
    } catch {}
    bridgeServer = null;
    bridgePort = null;
  }
}

module.exports = {
  startMcpBridge,
  stopMcpBridge,
  getMcpStatus,
};
