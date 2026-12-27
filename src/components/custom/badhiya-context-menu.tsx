"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Bold,
  BookPlus,
  Bookmark,
  Check,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  Clipboard,
  ClipboardType,
  Columns2,
  Copy,
  Eraser,
  Highlighter,
  IndentDecrease,
  IndentIncrease,
  Italic,
  ListCollapse,
  Paperclip,
  Plus,
  Quote,
  Rows2,
  Scissors,
  SpellCheck2,
  TableCellsMerge,
  TableCellsSplit,
  Trash2,
  Underline,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAnnexureNumbering } from "@/lib/annexure-numbering-context";
import { moveTableRow } from "./editor-toolbar";
import {
  BULLET_STYLES,
  applyBulletStyle,
  applyRegime,
  currentBulletStyle,
  currentRegime,
  isCompactListActive,
  toggleCompactList,
} from "@/lib/editor-list-utils";

// ── Global Electron context-menu router ──────────────────────────────────────
// One single listener for Electron's `native-context-menu` IPC event. When a
// right-click lands inside a registered BadhiyaBox, that editor opens Drafto's
// compact, context-aware React menu (with native spellcheck suggestions). When
// it lands on a plain <input>, <textarea>, or selectable static text, Electron
// displays a clean native OS menu instead.

type BadhiyaContextHandler = (payload: NativeContextMenuPayload) => void;
const registeredHandlers = new WeakMap<HTMLElement, BadhiyaContextHandler>();
let routerInitialized = false;

export function ensureGlobalContextMenuRouter(): void {
  if (routerInitialized || typeof window === "undefined") return;
  const onNative = window.electron?.onNativeContextMenu;
  if (!onNative) return;
  routerInitialized = true;

  const dispatchPayload = (payload: NativeContextMenuPayload, allowRetry: boolean) => {
    const target = document.elementFromPoint(payload.x, payload.y) as HTMLElement | null;
    const boxRoot = target?.closest("[data-badhiya-context-root]") as HTMLElement | null;
    if (boxRoot) {
      const handler = registeredHandlers.get(boxRoot);
      if (handler) {
        handler(payload);
        return;
      }
    }
    // If the user right-clicked a lazy table cell, pointerdown just triggered
    // activation; wait one animation frame for BadhiyaBoxInner to mount.
    if (allowRetry && target?.closest("[data-badhiya-lazy]")) {
      requestAnimationFrame(() => dispatchPayload(payload, false));
      return;
    }

    // Outside BadhiyaBox: show clean native menu for plain inputs/textareas or selected text.
    if (payload.isEditable || (payload.selectionText && payload.selectionText.trim().length > 0)) {
      window.electron?.showNativeContextMenu?.(payload);
    }
  };

  onNative((payload) => dispatchPayload(payload, true));
}

export function registerBadhiyaContextHandler(
  el: HTMLElement,
  handler: BadhiyaContextHandler
): () => void {
  ensureGlobalContextMenuRouter();
  registeredHandlers.set(el, handler);
  return () => {
    if (registeredHandlers.get(el) === handler) {
      registeredHandlers.delete(el);
    }
  };
}

// ── Quick ordered-list style pills shown in the List context section ─────────
const QUICK_REGIMES = [
  { id: "decimal", label: "1." },
  { id: "parens-decimal", label: "(1)" },
  { id: "lower-alpha", label: "a." },
  { id: "parens-lower-alpha", label: "(a)" },
  { id: "lower-roman", label: "i." },
  { id: "parens-lower-roman", label: "(i)" },
] as const;

export interface BadhiyaContextMenuProps {
  editor: Editor;
  x: number;
  y: number;
  spellcheck?: {
    misspelledWord: string;
    suggestions: string[];
  } | null;
  editFlags?: NativeContextMenuPayload["editFlags"];
  onClose: () => void;
  onInsertRowBelow?: () => void;
  onMoveRow?: (direction: -1 | 1) => void;
  onAddAnnexure?: () => void;
}

export const BadhiyaContextMenu: React.FC<BadhiyaContextMenuProps> = ({
  editor,
  x,
  y,
  spellcheck,
  editFlags,
  onClose,
  onInsertRowBelow,
  onMoveRow,
  onAddAnnexure,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });
  const [showAnnexPicker, setShowAnnexPicker] = useState(false);
  const [annexSearch, setAnnexSearch] = useState("");
  const { items: annexureItems } = useAnnexureNumbering();

  // Keep menu fully inside viewport bounds (both initial render and when Annex picker expands)
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    const nextLeft = Math.min(Math.max(pad, x), maxLeft);
    const nextTop = Math.min(Math.max(pad, y), maxTop);
    setPos((prev) => (prev.left === nextLeft && prev.top === nextTop ? prev : { left: nextLeft, top: nextTop }));
  }, [x, y, showAnnexPicker]);

  useEffect(() => {
    const handleDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const handleScroll = (e: Event) => {
      // Ignore scrolling inside the menu itself (e.g., annexure picker list)
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      onClose();
    };
    document.addEventListener("mousedown", handleDown, true);
    document.addEventListener("keydown", handleKey, true);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("mousedown", handleDown, true);
      document.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  const filteredAnnexures = useMemo(() => {
    if (!showAnnexPicker) return [];
    const q = annexSearch.trim().toLowerCase();
    if (!q) return annexureItems;
    return annexureItems.filter(
      (a) => a.label.toLowerCase().includes(q) || a.details.toLowerCase().includes(q)
    );
  }, [showAnnexPicker, annexureItems, annexSearch]);

  const inTable = editor.isActive("table");
  const inBulletList = editor.isActive("bulletList");
  const inOrderedList = editor.isActive("orderedList");
  const inList = inBulletList || inOrderedList;
  const compactActive = inList && isCompactListActive(editor);
  const hasSelection = !editor.state.selection.empty;
  const hasRowActions = !inTable && Boolean(onInsertRowBelow || onMoveRow || onAddAnnexure);
  const misspelled = spellcheck?.misspelledWord?.trim() || "";
  const suggestions = spellcheck?.suggestions || [];

  const canCut = editFlags ? editFlags.canCut || hasSelection : hasSelection;
  const canCopy = editFlags ? editFlags.canCopy || hasSelection : hasSelection;
  const canPaste = editFlags ? editFlags.canPaste : true;

  const preventFocusSteal = (e: React.MouseEvent) => e.preventDefault();

  const runClipboard = async (action: "cut" | "copy" | "paste" | "pasteAndMatchStyle") => {
    onClose();
    editor.commands.focus();
    if (window.electron?.contextMenuEditAction) {
      await window.electron.contextMenuEditAction(action);
      return;
    }
    try {
      if (action === "cut") document.execCommand("cut");
      else if (action === "copy") document.execCommand("copy");
      else if (action === "paste" || action === "pasteAndMatchStyle") {
        const txt = await navigator.clipboard.readText();
        if (txt) editor.chain().focus().insertContent(txt).run();
      }
    } catch { /* ignore fallback errors */ }
  };

  const handleReplaceMisspelling = async (suggestion: string) => {
    onClose();
    if (window.electron?.replaceMisspelling) {
      await window.electron.replaceMisspelling(suggestion);
    }
    editor.commands.focus();
  };

  const handleAddToDictionary = async () => {
    if (!misspelled) return;
    onClose();
    await window.electron?.addWordToDictionary?.(misspelled);
    editor.commands.focus();
  };

  const handleInsertAnnexureBadge = (item: { id: string; label: string }) => {
    editor
      .chain()
      .focus()
      .insertContent([
        {
          type: "annexureBadge",
          attrs: {
            annexureId: item.id,
            fallbackLabel: item.label,
          },
        },
        { type: "text", text: " " },
      ])
      .run();
    onClose();
  };

  const menuNode = (
    <div
      ref={menuRef}
      role="menu"
      data-testid="badhiya-context-menu"
      style={{ top: pos.top, left: pos.left }}
      className="fixed z-[100] w-[248px] max-h-[85vh] overflow-y-auto rounded-lg border border-border/80 bg-popover text-popover-foreground shadow-xl py-1 text-xs select-none"
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* 1. Native Spellcheck Suggestions (only on a misspelled word) */}
      {misspelled && (
        <>
          <div className="px-2.5 py-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <SpellCheck2 className="h-3 w-3 text-destructive shrink-0" />
            <span className="truncate">Spelling · “{misspelled}”</span>
          </div>
          {suggestions.length > 0 ? (
            <div className="px-1 space-y-0.5">
              {suggestions.slice(0, 5).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="menuitem"
                  onMouseDown={preventFocusSteal}
                  onClick={() => handleReplaceMisspelling(s)}
                  className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-accent font-semibold text-foreground text-left cursor-pointer"
                >
                  <span className="truncate">{s}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="px-3 py-1 text-[11px] italic text-muted-foreground">
              No spelling suggestions
            </div>
          )}
          <div className="px-1 mt-0.5">
            <button
              type="button"
              role="menuitem"
              onMouseDown={preventFocusSteal}
              onClick={handleAddToDictionary}
              className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-accent text-left text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <BookPlus className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Add “{misspelled}” to Dictionary</span>
            </button>
          </div>
          <div className="border-t border-border/70 my-1" />
        </>
      )}

      {/* 2. Compact Inline Formatting Strip */}
      <div className="px-2 py-1 flex items-center justify-between gap-0.5">
        <button
          type="button"
          title="Bold (Ctrl+B)"
          onMouseDown={preventFocusSteal}
          onClick={() => { editor.chain().focus().toggleBold().run(); onClose(); }}
          className={cn(
            "h-7 flex-1 flex items-center justify-center rounded hover:bg-accent transition-colors cursor-pointer",
            editor.isActive("bold") && "bg-primary/15 text-primary"
          )}
        >
          <Bold className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Italic (Ctrl+I)"
          onMouseDown={preventFocusSteal}
          onClick={() => { editor.chain().focus().toggleItalic().run(); onClose(); }}
          className={cn(
            "h-7 flex-1 flex items-center justify-center rounded hover:bg-accent transition-colors cursor-pointer",
            editor.isActive("italic") && "bg-primary/15 text-primary"
          )}
        >
          <Italic className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Underline (Ctrl+U)"
          onMouseDown={preventFocusSteal}
          onClick={() => { editor.chain().focus().toggleUnderline().run(); onClose(); }}
          className={cn(
            "h-7 flex-1 flex items-center justify-center rounded hover:bg-accent transition-colors cursor-pointer",
            editor.isActive("underline") && "bg-primary/15 text-primary"
          )}
        >
          <Underline className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Highlight (Ctrl+Shift+H)"
          onMouseDown={preventFocusSteal}
          onClick={() => { editor.chain().focus().toggleHighlight({ color: "#fef08a" }).run(); onClose(); }}
          className={cn(
            "h-7 flex-1 flex items-center justify-center rounded hover:bg-accent transition-colors cursor-pointer",
            editor.isActive("highlight") && "bg-primary/15 text-primary"
          )}
        >
          <Highlighter className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Quote"
          onMouseDown={preventFocusSteal}
          onClick={() => { editor.chain().focus().toggleBlockquote().run(); onClose(); }}
          className={cn(
            "h-7 flex-1 flex items-center justify-center rounded hover:bg-accent transition-colors cursor-pointer",
            editor.isActive("blockquote") && "bg-primary/15 text-primary"
          )}
        >
          <Quote className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Clear formatting"
          onMouseDown={preventFocusSteal}
          onClick={() => { editor.chain().focus().unsetAllMarks().clearNodes().run(); onClose(); }}
          className="h-7 flex-1 flex items-center justify-center rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
        >
          <Eraser className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 3. List Actions (only inside bullet/numbered lists) */}
      {inList && (
        <>
          <div className="border-t border-border/70 my-1" />
          <div className="px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            List
          </div>
          <div className="px-1 space-y-0.5">
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={compactActive}
              data-testid="ctx-compact-list"
              onMouseDown={preventFocusSteal}
              onClick={() => { toggleCompactList(editor); onClose(); }}
              title="Remove extra space between items in this list (matches Word's 'Don't add space between paragraphs of the same style')"
              className={cn(
                "w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded hover:bg-accent text-left cursor-pointer",
                compactActive && "bg-primary/10 text-primary font-medium"
              )}
            >
              <span className="inline-flex items-center gap-2">
                <ListCollapse className="h-3.5 w-3.5 shrink-0" />
                <span>Compact spacing (no gap)</span>
              </span>
              {compactActive && <Check className="h-3.5 w-3.5 shrink-0" />}
            </button>

            {/* Quick bullet or numbering style switcher */}
            {inBulletList && (
              <div className="px-1.5 py-1 flex items-center gap-1">
                <span className="text-[10px] text-muted-foreground mr-1">Style:</span>
                {BULLET_STYLES.map((st) => {
                  const active = currentBulletStyle(editor) === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onMouseDown={preventFocusSteal}
                      onClick={() => { applyBulletStyle(editor, st.id); onClose(); }}
                      className={cn(
                        "h-6 flex-1 rounded border text-xs transition-colors cursor-pointer",
                        active
                          ? "border-primary bg-primary/15 text-primary font-semibold"
                          : "border-border/70 hover:bg-accent"
                      )}
                      title={st.label}
                    >
                      {st.short}
                    </button>
                  );
                })}
              </div>
            )}
            {inOrderedList && (
              <div className="px-1.5 py-1 grid grid-cols-6 gap-1">
                {QUICK_REGIMES.map((r) => {
                  const active = currentRegime(editor) === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onMouseDown={preventFocusSteal}
                      onClick={() => { applyRegime(editor, r.id); onClose(); }}
                      className={cn(
                        "h-6 rounded border text-[11px] tabular-nums transition-colors cursor-pointer",
                        active
                          ? "border-primary bg-primary/15 text-primary font-semibold"
                          : "border-border/70 hover:bg-accent"
                      )}
                      title={`Numbering style: ${r.label}`}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Indent / Outdent compact pair */}
            <div className="grid grid-cols-2 gap-1 px-1 pt-0.5">
              <button
                type="button"
                disabled={!editor.can().liftListItem("listItem")}
                onMouseDown={preventFocusSteal}
                onClick={() => { editor.chain().focus().liftListItem("listItem").run(); onClose(); }}
                className="flex items-center justify-center gap-1.5 py-1 rounded hover:bg-accent disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                title="Decrease indent (Shift+Tab)"
              >
                <IndentDecrease className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Outdent</span>
              </button>
              <button
                type="button"
                disabled={!editor.can().sinkListItem("listItem")}
                onMouseDown={preventFocusSteal}
                onClick={() => { editor.chain().focus().sinkListItem("listItem").run(); onClose(); }}
                className="flex items-center justify-center gap-1.5 py-1 rounded hover:bg-accent disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                title="Increase indent (Tab)"
              >
                <IndentIncrease className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Indent</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* 4. Table Actions (only inside a rich-text table) */}
      {inTable && (
        <>
          <div className="border-t border-border/70 my-1" />
          <div className="px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Table
          </div>
          <div className="px-1 grid grid-cols-2 gap-0.5">
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => { editor.chain().focus().addRowBefore().run(); onClose(); }}
              className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
            >
              <ArrowUpToLine className="h-3 w-3 text-muted-foreground shrink-0" />
              <span className="truncate">Row above</span>
            </button>
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => { editor.chain().focus().addRowAfter().run(); onClose(); }}
              className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
            >
              <ArrowDownToLine className="h-3 w-3 text-muted-foreground shrink-0" />
              <span className="truncate">Row below</span>
            </button>
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => { editor.chain().focus().addColumnBefore().run(); onClose(); }}
              className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
            >
              <ArrowLeftToLine className="h-3 w-3 text-muted-foreground shrink-0" />
              <span className="truncate">Col left</span>
            </button>
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => { editor.chain().focus().addColumnAfter().run(); onClose(); }}
              className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
            >
              <ArrowRightToLine className="h-3 w-3 text-muted-foreground shrink-0" />
              <span className="truncate">Col right</span>
            </button>
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => { moveTableRow(editor, -1); onClose(); }}
              className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
            >
              <ChevronsUp className="h-3 w-3 text-muted-foreground shrink-0" />
              <span className="truncate">Move up</span>
            </button>
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => { moveTableRow(editor, 1); onClose(); }}
              className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
            >
              <ChevronsDown className="h-3 w-3 text-muted-foreground shrink-0" />
              <span className="truncate">Move down</span>
            </button>
          </div>
          {(editor.can().mergeCells() || editor.can().splitCell()) && (
            <div className="px-1 mt-0.5 space-y-0.5">
              {editor.can().mergeCells() && (
                <button
                  type="button"
                  onMouseDown={preventFocusSteal}
                  onClick={() => { editor.chain().focus().mergeCells().run(); onClose(); }}
                  className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
                >
                  <TableCellsMerge className="h-3.5 w-3.5 text-muted-foreground" /> Merge cells
                </button>
              )}
              {editor.can().splitCell() && (
                <button
                  type="button"
                  onMouseDown={preventFocusSteal}
                  onClick={() => { editor.chain().focus().splitCell().run(); onClose(); }}
                  className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
                >
                  <TableCellsSplit className="h-3.5 w-3.5 text-muted-foreground" /> Split cell
                </button>
              )}
            </div>
          )}
          <div className="px-1 mt-1 grid grid-cols-3 gap-0.5">
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => { editor.chain().focus().deleteRow().run(); onClose(); }}
              className="flex items-center justify-center gap-1 py-1 rounded hover:bg-destructive/10 text-destructive cursor-pointer text-[11px]"
              title="Delete row"
            >
              <Rows2 className="h-3 w-3" /> Del row
            </button>
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => { editor.chain().focus().deleteColumn().run(); onClose(); }}
              className="flex items-center justify-center gap-1 py-1 rounded hover:bg-destructive/10 text-destructive cursor-pointer text-[11px]"
              title="Delete column"
            >
              <Columns2 className="h-3 w-3" /> Del col
            </button>
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => { editor.chain().focus().deleteTable().run(); onClose(); }}
              className="flex items-center justify-center gap-1 py-1 rounded hover:bg-destructive/10 text-destructive cursor-pointer text-[11px]"
              title="Delete table"
            >
              <Trash2 className="h-3 w-3" /> Table
            </button>
          </div>
        </>
      )}

      {/* 5. Row Actions (LoD / Facts / Grounds rows) */}
      {hasRowActions && (
        <>
          <div className="border-t border-border/70 my-1" />
          <div className="px-1 space-y-0.5">
            {onInsertRowBelow && (
              <button
                type="button"
                role="menuitem"
                onMouseDown={preventFocusSteal}
                onClick={() => { onInsertRowBelow(); onClose(); }}
                className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Insert row below</span>
                </span>
                <span className="text-[10px] text-muted-foreground">Ctrl+Space</span>
              </button>
            )}
            {onMoveRow && (
              <div className="grid grid-cols-2 gap-1 px-0.5">
                <button
                  type="button"
                  onMouseDown={preventFocusSteal}
                  onClick={() => { onMoveRow(-1); onClose(); }}
                  className="flex items-center justify-center gap-1 py-1 rounded hover:bg-accent cursor-pointer"
                  title="Move row up (Alt+Up)"
                >
                  <ChevronsUp className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Move up</span>
                </button>
                <button
                  type="button"
                  onMouseDown={preventFocusSteal}
                  onClick={() => { onMoveRow(1); onClose(); }}
                  className="flex items-center justify-center gap-1 py-1 rounded hover:bg-accent cursor-pointer"
                  title="Move row down (Alt+Down)"
                >
                  <ChevronsDown className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Move down</span>
                </button>
              </div>
            )}
            {onAddAnnexure && (
              <button
                type="button"
                role="menuitem"
                onMouseDown={preventFocusSteal}
                onClick={() => { onAddAnnexure(); onClose(); }}
                className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-accent text-left cursor-pointer"
              >
                <Paperclip className="h-3.5 w-3.5 text-primary" />
                <span>Add Annexure to row</span>
              </button>
            )}
          </div>
        </>
      )}

      {/* 6. Insert Dynamic Annexure Reference (when annexures exist) */}
      {annexureItems.length > 0 && (
        <>
          <div className="border-t border-border/70 my-1" />
          <div className="px-1">
            <button
              type="button"
              onMouseDown={preventFocusSteal}
              onClick={() => setShowAnnexPicker((v) => !v)}
              className={cn(
                "w-full flex items-center justify-between px-2 py-1 rounded hover:bg-accent text-left cursor-pointer",
                showAnnexPicker && "bg-accent"
              )}
            >
              <span className="inline-flex items-center gap-2">
                <Bookmark className="h-3.5 w-3.5 text-primary" />
                <span>Insert Annexure reference</span>
              </span>
              <ChevronRight className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", showAnnexPicker && "rotate-90")} />
            </button>
            {showAnnexPicker && (
              <div className="mt-1 mb-0.5 px-1 space-y-1">
                {annexureItems.length > 4 && (
                  <input
                    type="text"
                    value={annexSearch}
                    onChange={(e) => setAnnexSearch(e.target.value)}
                    placeholder="Filter annexures..."
                    className="w-full h-6 px-2 rounded border border-input bg-background text-[11px] focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                )}
                <div className="max-h-36 overflow-y-auto space-y-0.5">
                  {filteredAnnexures.length === 0 ? (
                    <div className="py-1.5 text-center text-[11px] text-muted-foreground">No matches</div>
                  ) : (
                    filteredAnnexures.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onMouseDown={preventFocusSteal}
                        onClick={() => handleInsertAnnexureBadge(item)}
                        className="w-full text-left px-2 py-1 rounded hover:bg-accent cursor-pointer flex flex-col"
                      >
                        <span className="font-semibold text-primary text-[11px]">{item.label}</span>
                        {item.details && (
                          <span className="text-[10px] text-muted-foreground truncate">{item.details}</span>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* 7. Clipboard */}
      <div className="border-t border-border/70 my-1" />
      <div className="px-1 space-y-0.5">
        <button
          type="button"
          role="menuitem"
          disabled={!canCut}
          onMouseDown={preventFocusSteal}
          onClick={() => runClipboard("cut")}
          className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-accent disabled:opacity-40 disabled:pointer-events-none text-left cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Scissors className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Cut</span>
          </span>
          <span className="text-[10px] text-muted-foreground">Ctrl+X</span>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!canCopy}
          onMouseDown={preventFocusSteal}
          onClick={() => runClipboard("copy")}
          className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-accent disabled:opacity-40 disabled:pointer-events-none text-left cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Copy className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Copy</span>
          </span>
          <span className="text-[10px] text-muted-foreground">Ctrl+C</span>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!canPaste}
          onMouseDown={preventFocusSteal}
          onClick={() => runClipboard("paste")}
          className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-accent disabled:opacity-40 disabled:pointer-events-none text-left cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Clipboard className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Paste</span>
          </span>
          <span className="text-[10px] text-muted-foreground">Ctrl+V</span>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!canPaste}
          onMouseDown={preventFocusSteal}
          onClick={() => runClipboard("pasteAndMatchStyle")}
          className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-accent disabled:opacity-40 disabled:pointer-events-none text-left cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <ClipboardType className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Paste as Plain Text</span>
          </span>
          <span className="text-[10px] text-muted-foreground">Ctrl+Shift+V</span>
        </button>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(menuNode, document.body) : null;
};
