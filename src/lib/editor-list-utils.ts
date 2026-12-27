import type { Editor } from "@tiptap/react";
import { DEFAULT_LIST_REGIME } from "@/lib/list-regimes";

export interface FoundListNode {
  pos: number;
  node: any;
  depth: number;
  type: "bulletList" | "orderedList";
}

export const BULLET_STYLES = [
  { id: "disc", short: "•", label: "•  Round" },
  { id: "dash", short: "–", label: "–  En-dash" },
  { id: "square", short: "▪", label: "▪  Square" },
] as const;

export function findAncestorLists(editor: Editor | null): FoundListNode[] {
  if (!editor) return [];
  const { $from } = editor.state.selection;
  const found: FoundListNode[] = [];
  for (let depth = $from.depth; depth >= 1; depth--) {
    const node = $from.node(depth);
    if (node.type.name === "bulletList" || node.type.name === "orderedList") {
      found.push({
        pos: $from.before(depth),
        node,
        depth,
        type: node.type.name,
      });
    }
  }
  return found;
}

export function findNearestList(editor: Editor | null): FoundListNode | null {
  return findAncestorLists(editor)[0] ?? null;
}

export function outermostBulletList(editor: Editor | null): { pos: number; node: any } | null {
  if (!editor) return null;
  const { $from } = editor.state.selection;
  for (let depth = 1; depth <= $from.depth; depth++) {
    const node = $from.node(depth);
    if (node.type.name === "bulletList") return { pos: $from.before(depth), node };
  }
  return null;
}

export function outermostOrderedList(editor: Editor | null): { pos: number; node: any } | null {
  if (!editor) return null;
  const { $from } = editor.state.selection;
  for (let depth = 1; depth <= $from.depth; depth++) {
    const node = $from.node(depth);
    if (node.type.name === "orderedList") return { pos: $from.before(depth), node };
  }
  return null;
}

export function currentBulletStyle(editor: Editor | null): string {
  return outermostBulletList(editor)?.node.attrs.bullet || "disc";
}

export function currentRegime(editor: Editor | null): string {
  return outermostOrderedList(editor)?.node.attrs.regime || DEFAULT_LIST_REGIME;
}

export function applyBulletStyle(editor: Editor | null, id: string): void {
  if (!editor) return;
  if (!editor.isActive("bulletList")) editor.chain().focus().toggleBulletList().run();
  const target = outermostBulletList(editor);
  if (!target) return;
  const bullet = id === "disc" ? "disc" : id;
  editor.view.dispatch(
    editor.state.tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, bullet })
  );
  editor.commands.focus();
}

export function applyRegime(editor: Editor | null, id: string): void {
  if (!editor) return;
  if (!editor.isActive("orderedList")) editor.chain().focus().toggleOrderedList().run();
  const target = outermostOrderedList(editor);
  if (!target) return;
  const regime = id === DEFAULT_LIST_REGIME ? null : id;
  editor.view.dispatch(
    editor.state.tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, regime })
  );
  editor.commands.focus();
}

/** True if the nearest list (or an enclosing ancestor list) has compact spacing enabled. */
export function isCompactListActive(editor: Editor | null): boolean {
  return findAncestorLists(editor).some((l) => Boolean(l.node.attrs?.compact));
}

/**
 * Toggles compact spacing ("Don't add space between paragraphs of the same style")
 * on the current list. When turning OFF, clears compact on any enclosing compact
 * ancestor too so the user always sees immediate expansion.
 */
export function toggleCompactList(editor: Editor | null): boolean {
  if (!editor) return false;
  const ancestors = findAncestorLists(editor);
  if (ancestors.length === 0) return false;

  const currentlyCompact = ancestors.some((l) => Boolean(l.node.attrs?.compact));
  const tr = editor.state.tr;

  if (currentlyCompact) {
    for (const l of ancestors) {
      if (l.node.attrs?.compact) {
        tr.setNodeMarkup(l.pos, undefined, { ...l.node.attrs, compact: false });
      }
    }
  } else {
    const nearest = ancestors[0];
    tr.setNodeMarkup(nearest.pos, undefined, { ...nearest.node.attrs, compact: true });
  }

  editor.view.dispatch(tr);
  editor.commands.focus();
  return !currentlyCompact;
}
