"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  Check,
  Loader2,
  Plug,
  RefreshCw,
  Unplug,
  AlertCircle,
  Radio,
  Info,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

function formatShortTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("default", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function InfoTip({ text }: { text: string }) {
  return (
    <TooltipProvider delayDuration={180}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center justify-center text-muted-foreground/70 hover:text-foreground transition-colors cursor-help"
            aria-label="More information"
          >
            <Info className="h-3.5 w-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs text-[11px] leading-relaxed whitespace-pre-line">
          {text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function McpConnectCard() {
  const { toast } = useToast();
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyClient, setBusyClient] = useState<"antigravity" | "claudeDesktop" | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const isDesktop = Boolean(window.electron?.mcpGetStatus);

  const refreshStatus = useCallback(async () => {
    if (!window.electron?.mcpGetStatus) {
      setLoading(false);
      return;
    }
    try {
      const next = await window.electron.mcpGetStatus();
      setStatus(next);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (!window.electron?.onMcpActivity) return;
    const dispose = window.electron.onMcpActivity((entry) => {
      setStatus((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          recentActivity: [entry, ...(prev.recentActivity || [])].slice(0, 12),
        };
      });
    });
    return () => {
      if (typeof dispose === "function") dispose();
    };
  }, []);

  const handleToggleClient = async (
    client: "antigravity" | "claudeDesktop",
    action: "connect" | "disconnect"
  ) => {
    if (!window.electron?.mcpConfigureClient) return;
    const label = client === "antigravity" ? "Google Antigravity" : "Claude Desktop";
    setBusyClient(client);
    try {
      const res = await window.electron.mcpConfigureClient({ client, action });
      if (!res?.ok) {
        toast({
          variant: "destructive",
          title: `Could not update ${label}`,
          description: res?.error || "Unknown error modifying MCP config file.",
        });
        return;
      }
      if (res.status) setStatus(res.status);
      else await refreshStatus();

      toast({
        title: action === "connect" ? `Connected to ${label}` : `Disconnected from ${label}`,
        description:
          action === "connect"
            ? client === "antigravity"
              ? "Reload MCP servers (or restart Antigravity) to start drafting live into Drafto."
              : "Quit and reopen Claude Desktop once to activate Drafto's live tools."
            : `Removed Drafto from ${label}'s MCP configuration.`,
        duration: 6000,
      });
    } finally {
      setBusyClient(null);
    }
  };

  const handleCopySnippet = async () => {
    if (!status?.genericConfigSnippet) return;
    try {
      await navigator.clipboard.writeText(status.genericConfigSnippet);
      setCopiedSnippet(true);
      toast({ title: "Copied MCP config", description: "Paste under mcpServers in your MCP client." });
      setTimeout(() => setCopiedSnippet(false), 2000);
    } catch {
      toast({ variant: "destructive", title: "Copy failed", description: "Could not access clipboard." });
    }
  };

  const renderClientRow = (
    clientKey: "antigravity" | "claudeDesktop",
    title: string,
    tooltipText: string,
    info: McpClientStatus | undefined
  ) => {
    const isBusy = busyClient === clientKey;
    const connected = Boolean(info?.connected);
    const needsUpdate = Boolean(info?.needsUpdate);

    return (
      <div className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-background px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[12px] font-medium text-foreground">{title}</span>
            <InfoTip text={tooltipText} />
            {connected && !needsUpdate && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-2.5 w-2.5" />
                Connected
              </span>
            )}
            {connected && needsUpdate && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                <AlertCircle className="h-2.5 w-2.5" />
                Update needed
              </span>
            )}
            {!connected && info?.detected && (
              <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                Detected
              </span>
            )}
          </div>
          {info?.parseError && (
            <p className="text-[10.5px] text-destructive mt-1">
              Existing config has invalid JSON: {info.parseError}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {connected && needsUpdate && (
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1 text-[11px]"
              disabled={isBusy}
              onClick={() => handleToggleClient(clientKey, "connect")}
            >
              {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              Update
            </Button>
          )}
          {connected ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 text-[11px] text-muted-foreground hover:text-destructive"
              disabled={isBusy}
              onClick={() => handleToggleClient(clientKey, "disconnect")}
            >
              {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Unplug className="h-3 w-3" />}
              Disconnect
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1.5 text-[11px]"
              disabled={isBusy}
              onClick={() => handleToggleClient(clientKey, "connect")}
            >
              {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plug className="h-3 w-3" />}
              Connect
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="rounded-lg border border-primary/25 bg-primary/[0.025] p-3.5 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Plug className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="text-[12.5px] font-semibold text-foreground">
              Desktop AI Apps
            </span>
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
              Recommended · No API Key
            </span>
            {isDesktop && status?.bridgeRunning && (
              <TooltipProvider delayDuration={180}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 cursor-help">
                      <Radio className="h-2.5 w-2.5" />
                      Active
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="text-[11px]">
                    Local authenticated MCP bridge running on 127.0.0.1:{status.port}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
            <InfoTip
              text={
                "Connect Drafto directly to Claude Desktop or Google Antigravity over local MCP.\n\n" +
                "How to use: Keep Drafto open, attach your case files in Antigravity or Claude Desktop, and ask it to read or draft straight into your open petition. Every edit supports 1-click Undo."
              }
            />
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Draft live into Drafto using your existing Claude Pro/Max or Google AI Pro/Ultra subscription.
          </p>
        </div>

        {isDesktop && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0 shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => void refreshStatus()}
            title="Refresh connection status"
          >
            <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
          </Button>
        )}
      </div>

      {!isDesktop ? (
        <div className="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
          Desktop AI app sync is available inside the Drafto desktop app.
        </div>
      ) : loading ? (
        <div className="flex items-center gap-2 py-1.5 text-[11px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Checking installed AI apps…
        </div>
      ) : (
        <>
          <div className="space-y-1.5">
            {renderClientRow(
              "antigravity",
              "Google Antigravity",
              "Uses your Google AI Pro, Ultra, or Workspace subscription via ~/.gemini/config/mcp_config.json.\nAfter connecting, reload MCP servers (or restart Antigravity) once.",
              status?.clients.antigravity
            )}
            {renderClientRow(
              "claudeDesktop",
              "Claude Desktop",
              "Uses your Claude Pro or Max subscription via Claude Desktop's official local MCP config.\nAfter connecting, quit and reopen Claude Desktop once.",
              status?.clients.claudeDesktop
            )}
          </div>

          <details className="rounded-md border border-border/60 bg-background/60 px-2.5 py-1.5 text-[11px]">
            <summary className="cursor-pointer select-none font-medium text-muted-foreground hover:text-foreground">
              Other MCP apps (Claude Code, Cursor) &amp; Live Activity
              {status?.recentActivity && status.recentActivity.length > 0 && (
                <span className="ml-1.5 rounded-full bg-primary/15 px-1.5 py-0.2 text-[10px] text-primary">
                  {status.recentActivity.length}
                </span>
              )}
            </summary>

            <div className="mt-2.5 space-y-2.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10.5px] font-medium text-muted-foreground">
                    Standard MCP JSON snippet
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[10.5px] gap-1"
                    onClick={handleCopySnippet}
                  >
                    {copiedSnippet ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    {copiedSnippet ? "Copied" : "Copy JSON"}
                  </Button>
                </div>
                <pre className="max-h-32 overflow-auto rounded bg-muted/60 p-2 text-[10px] font-mono text-foreground/85 leading-relaxed">
                  {status?.genericConfigSnippet || ""}
                </pre>
              </div>

              {status?.recentActivity && status.recentActivity.length > 0 && (
                <div>
                  <div className="text-[10.5px] font-medium text-muted-foreground mb-1">
                    Recent live edits in this session
                  </div>
                  <div className="space-y-1 max-h-28 overflow-y-auto">
                    {status.recentActivity.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded bg-muted/40 px-2 py-1 text-[10.5px]"
                      >
                        <div className="min-w-0 truncate">
                          <span className={item.ok ? "text-emerald-600 mr-1.5" : "text-destructive mr-1.5"}>
                            {item.ok ? "✓" : "✗"}
                          </span>
                          <span className="text-foreground">{item.summary}</span>
                        </div>
                        <span className="text-[10px] text-muted-foreground shrink-0">
                          {formatShortTime(item.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </details>
        </>
      )}
    </div>
  );
}
