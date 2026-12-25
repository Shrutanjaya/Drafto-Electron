"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Info,
  KeyRound,
  Loader2,
  Plug,
  RefreshCw,
  Sparkles,
  Unplug,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import type { AiProvider, AiModel } from "@/components/dialogs/settings-dialog";

interface ProviderMeta {
  id: AiProvider;
  title: string;
  placeholder: string;
  portalUrl: string;
  tooltip: string;
}

const PROVIDERS: ProviderMeta[] = [
  {
    id: "gemini",
    title: "Google Gemini",
    placeholder: "AIzaSy...",
    portalUrl: "https://aistudio.google.com/app/apikey",
    tooltip:
      "Connect using a Google AI Studio API key.\nNote: Free-tier Gemini API keys have strict rate limits; paid API billing or Desktop AI Apps above is recommended for long briefs.",
  },
  {
    id: "anthropic",
    title: "Claude (Anthropic)",
    placeholder: "sk-ant-...",
    portalUrl: "https://console.anthropic.com/settings/keys",
    tooltip:
      "Connect using an Anthropic Console API key (billed pay-as-you-go separately from Claude Pro/Max).\nIf you already have Claude Pro/Max, connect Claude Desktop above instead.",
  },
  {
    id: "openai",
    title: "ChatGPT (OpenAI)",
    placeholder: "sk-proj-...",
    portalUrl: "https://platform.openai.com/api-keys",
    tooltip:
      "Connect using an OpenAI Platform API key (billed pay-as-you-go separately from ChatGPT Plus).",
  },
];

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

function openExternal(url: string) {
  if (window.electron?.openExternal) void window.electron.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

export interface ApiConnectCardProps {
  enabled: boolean;
  onToggleEnabled: (next: boolean) => void;
  activeProvider: AiProvider;
  activeModel: AiModel;
  onSelectProviderAndModel: (provider: AiProvider, model: AiModel) => void;
  onSelectModel: (model: AiModel) => void;
  keysStatus: Record<AiProvider, { configured: boolean; masked: string }> | null;
  modelsByProvider: Record<AiProvider, { id: string; label: string }[]>;
  refreshingModels: boolean;
  onRefreshModels: (provider: AiProvider) => Promise<void>;
  onReloadKeys: () => Promise<void>;
}

export function ApiConnectCard({
  enabled,
  onToggleEnabled,
  activeProvider,
  activeModel,
  onSelectProviderAndModel,
  onSelectModel,
  keysStatus,
  modelsByProvider,
  refreshingModels,
  onRefreshModels,
  onReloadKeys,
}: ApiConnectCardProps) {
  const { toast } = useToast();
  const [editingProvider, setEditingProvider] = useState<AiProvider | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [busyProvider, setBusyProvider] = useState<AiProvider | null>(null);

  const isDesktop = Boolean(window.electron?.aiSaveKey);

  const handleSaveKeyFor = async (p: ProviderMeta) => {
    if (!window.electron?.aiSaveKey) {
      toast({ variant: "destructive", title: "Desktop required", description: "API keys can only be saved in the desktop app." });
      return;
    }
    const trimmed = keyDraft.trim();
    if (!trimmed) return;
    setBusyProvider(p.id);
    try {
      const res = await window.electron.aiSaveKey({ provider: p.id, apiKey: trimmed });
      if (res?.hasKey) {
        setKeyDraft("");
        setEditingProvider(null);
        await onReloadKeys();
        // Automatically make this newly connected provider active
        const nextModels = res.models?.length ? res.models : (modelsByProvider[p.id] || []);
        const nextModel = nextModels[0]?.id || activeModel;
        onSelectProviderAndModel(p.id, nextModel);
        toast({
          title: `Connected ${p.title}`,
          description: res.ok
            ? "Key encrypted locally and live model list updated."
            : res.error
              ? `Key saved locally (${res.error}).`
              : "Key saved locally on this computer.",
        });
      } else {
        toast({
          variant: "destructive",
          title: `Could not connect ${p.title}`,
          description: res?.error || "Unknown error saving API key.",
        });
      }
    } finally {
      setBusyProvider(null);
    }
  };

  const handleDisconnectFor = async (p: ProviderMeta) => {
    if (!window.electron?.aiSaveKey) return;
    setBusyProvider(p.id);
    try {
      await window.electron.aiSaveKey({ provider: p.id, apiKey: "" });
      await onReloadKeys();
      if (editingProvider === p.id) {
        setEditingProvider(null);
        setKeyDraft("");
      }
      toast({ title: `Disconnected ${p.title}`, description: "Removed the stored API key from this computer." });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleActivateProvider = (p: ProviderMeta) => {
    const models = modelsByProvider[p.id] || [];
    const currentValid = p.id === activeProvider && models.some((m) => m.id === activeModel);
    const nextModel = currentValid ? activeModel : (models[0]?.id || activeModel);
    onSelectProviderAndModel(p.id, nextModel);
  };

  return (
    <div className="rounded-lg border border-border/80 bg-card/50 p-3.5 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="text-[12.5px] font-semibold text-foreground">
              In-App Mayur (Direct API)
            </span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              Optional
            </span>
            <InfoTip
              text={
                "Places Mayur buttons directly next to each section heading inside Drafto.\n\n" +
                "Requires a developer API key (billed separately from consumer chat plans). All keys are encrypted with your OS keychain and never leave your computer."
              }
            />
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Run Mayur directly inside Drafto section headings using your own API key.
          </p>
        </div>

        <label
          htmlFor="ai-plugin-enabled"
          className="inline-flex items-center gap-1.5 cursor-pointer select-none rounded-md border border-border/70 bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:border-primary/40 transition-colors shrink-0"
          title="Show or hide Mayur buttons inside the workspace"
        >
          <input
            type="checkbox"
            id="ai-plugin-enabled"
            checked={enabled}
            onChange={(e) => onToggleEnabled(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-muted-foreground/30 accent-primary cursor-pointer"
          />
          <span>Show buttons</span>
        </label>
      </div>

      {enabled && (
        <div className="space-y-1.5">
          {PROVIDERS.map((p) => {
            const status = keysStatus?.[p.id];
            const connected = Boolean(status?.configured);
            const isActive = activeProvider === p.id;
            const isEditing = editingProvider === p.id;
            const isBusy = busyProvider === p.id;
            const providerModels = modelsByProvider[p.id] || [];
            const effectiveModel = providerModels.some((m) => m.id === activeModel)
              ? activeModel
              : (providerModels[0]?.id || activeModel);

            return (
              <div
                key={p.id}
                className={cn(
                  "rounded-md border bg-background px-3 py-2 transition-colors",
                  connected && isActive ? "border-primary/40" : "border-border/70"
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
                    <span className="text-[12px] font-medium text-foreground">{p.title}</span>
                    <InfoTip text={p.tooltip} />
                    {connected && (
                      <TooltipProvider delayDuration={180}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 cursor-help">
                              <CheckCircle2 className="h-2.5 w-2.5" />
                              Connected
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="top" className="text-[11px]">
                            Encrypted key stored locally ({status?.masked})
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    )}
                    {connected && isActive && (
                      <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                        Active
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {connected ? (
                      <>
                        {!isActive && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-[11px]"
                            disabled={isBusy}
                            onClick={() => handleActivateProvider(p)}
                          >
                            Use
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1 text-[11px] text-muted-foreground hover:text-destructive"
                          disabled={isBusy}
                          onClick={() => void handleDisconnectFor(p)}
                        >
                          {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Unplug className="h-3 w-3" />}
                          Disconnect
                        </Button>
                      </>
                    ) : isEditing ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground"
                        onClick={() => {
                          setEditingProvider(null);
                          setKeyDraft("");
                        }}
                        title="Cancel"
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 gap-1.5 text-[11px]"
                        disabled={!isDesktop || isBusy}
                        onClick={() => {
                          setEditingProvider(p.id);
                          setKeyDraft("");
                        }}
                      >
                        <Plug className="h-3 w-3" />
                        Connect
                      </Button>
                    )}
                  </div>
                </div>

                {/* Inline Connect API Key drawer — only appears when user clicks Connect */}
                {isEditing && !connected && (
                  <div className="mt-2 pt-2 border-t border-border/50 flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <Input
                      type="password"
                      autoFocus
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && keyDraft.trim()) void handleSaveKeyFor(p);
                        if (e.key === "Escape") {
                          setEditingProvider(null);
                          setKeyDraft("");
                        }
                      }}
                      placeholder={`Paste ${p.title} API key (${p.placeholder})`}
                      className="h-7 flex-1 text-[11.5px] font-mono"
                    />
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 text-[11px] shrink-0"
                      disabled={isBusy || !keyDraft.trim()}
                      onClick={() => void handleSaveKeyFor(p)}
                    >
                      {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : "Save"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[11px] gap-1 text-primary shrink-0"
                      onClick={() => openExternal(p.portalUrl)}
                      title={`Open ${p.title} key portal in browser`}
                    >
                      Get Key <ExternalLink className="h-2.5 w-2.5" />
                    </Button>
                  </div>
                )}

                {/* Compact inline model selector for the active connected provider */}
                {connected && isActive && (
                  <div className="mt-2 pt-2 border-t border-border/50 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground shrink-0">Model</span>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Select value={effectiveModel} onValueChange={(v) => onSelectModel(v)}>
                        <SelectTrigger className="h-7 w-[255px] text-[11.5px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {providerModels.map((m) => (
                            <SelectItem key={m.id} value={m.id} className="text-[11.5px]">
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 w-7 p-0 shrink-0"
                        onClick={() => void onRefreshModels(p.id)}
                        disabled={refreshingModels}
                        title="Refresh live models from provider"
                      >
                        <RefreshCw className={cn("h-3 w-3", refreshingModels && "animate-spin")} />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
