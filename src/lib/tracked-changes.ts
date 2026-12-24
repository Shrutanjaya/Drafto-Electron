// Read Word tracked changes (revisions) out of a .docx the client returned, and
// map each change back onto a Drafto field so it can be applied to the project.
//
// A .docx is a zip; revisions live in word/document.xml as <w:ins>, <w:del>,
// <w:moveTo>, and <w:moveFrom>. Using DOMParser we reconstruct two versions of
// each changed paragraph:
//   • original — with insertions/moveTo removed and deletions/moveFrom kept
//   • accepted — with insertions/moveTo kept and deletions/moveFrom removed
// Matching & replacement normalize smart quotes and non-breaking spaces, extract
// contextual diff snippets when generated prefixes/suffixes wrap a field, and
// map character offsets back onto HTML text nodes so inline formatting tags
// (<b>, <i>, <u>) never break replacement.

import JSZip from "jszip";
import { buildSearchableFields, type SearchGroup } from "./find-replace";

export interface TrackedChange {
  id: string;
  original: string;
  accepted: string;
  /** Minimal changed original span with brief surrounding context (for generated-prefix resilience). */
  diffOriginal?: string;
  /** Corresponding replacement for `diffOriginal`. */
  diffAccepted?: string;
  /** Preceding paragraph text when `original` is empty (newly inserted paragraph). */
  anchorBefore?: string;
  authors: string[];
}

export interface MatchedChange extends TrackedChange {
  // The Drafto field this change was located in (undefined = no match found).
  path?: string;
  group?: SearchGroup;
  isHtml?: boolean;
  /** True when the matched change is a brand-new paragraph insertion after `path`. */
  isNewParagraph?: boolean;
}

const normalizeQuotesAndSpaces = (s: string): string =>
  (s || "")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/\u00A0/g, " ");

const collapse = (s: string): string => normalizeQuotesAndSpaces(s).replace(/\s+/g, " ").trim();

const decodeHtmlEntities = (s: string): string =>
  s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const stripHtml = (s: string): string => collapse(decodeHtmlEntities(s.replace(/<[^>]*>/g, " ")));

// Recursively extract text from a <w:p> DOM node under either "accepted" or "original" mode.
function extractParaText(node: Node, mode: "original" | "accepted"): string {
  if (node.nodeType === 3 /* TEXT_NODE */) return node.nodeValue || "";
  if (node.nodeType !== 1 /* ELEMENT_NODE */) return "";
  const el = node as Element;
  const local = el.localName;

  if (mode === "accepted") {
    if (local === "del" || local === "moveFrom" || local === "delText") return "";
  } else {
    if (local === "ins" || local === "moveTo") return "";
  }

  if (local === "tab") return " ";
  if (local === "br" || local === "cr") return " ";

  let out = "";
  for (let i = 0; i < el.childNodes.length; i++) {
    out += extractParaText(el.childNodes[i], mode);
  }
  return out;
}

// Compute a minimal diff with up to ~28 chars of surrounding context on each side
// so matching works even when the exported paragraph wraps a field with generated
// prefixes/suffixes (e.g. "On 12.03.2021, ... Annexure P-1").
function computeContextualDiff(orig: string, acc: string): { diffOriginal: string; diffAccepted: string } | null {
  if (!orig || !acc || orig === acc) return null;
  let prefix = 0;
  const minLen = Math.min(orig.length, acc.length);
  while (prefix < minLen && orig[prefix] === acc[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    orig[orig.length - 1 - suffix] === acc[acc.length - 1 - suffix]
  ) {
    suffix++;
  }

  // Snap context outwards by ~28 chars (to word boundary if possible)
  const ctxBeforeStart = Math.max(0, prefix - 28);
  const ctxAfterOrigEnd = Math.min(orig.length, orig.length - suffix + 28);
  const ctxAfterAccEnd = Math.min(acc.length, acc.length - suffix + 28);

  const diffOriginal = orig.slice(ctxBeforeStart, ctxAfterOrigEnd).trim();
  const diffAccepted = acc.slice(ctxBeforeStart, ctxAfterAccEnd).trim();
  if (!diffOriginal || diffOriginal === diffAccepted) return null;
  return { diffOriginal, diffAccepted };
}

const REVISION_TAGS = new Set(["ins", "del", "moveTo", "moveFrom"]);

function collectParaRevisions(p: Element): { hasRevision: boolean; authors: string[] } {
  let hasRevision = false;
  const authors = new Set<string>();
  const walk = (el: Element) => {
    if (REVISION_TAGS.has(el.localName)) {
      hasRevision = true;
      const author = el.getAttribute("w:author") || el.getAttribute("author");
      if (author) authors.add(author);
    }
    for (let i = 0; i < el.children.length; i++) {
      walk(el.children[i]);
    }
  };
  walk(p);
  return { hasRevision, authors: Array.from(authors) };
}

export async function parseTrackedChanges(buffer: ArrayBuffer): Promise<TrackedChange[]> {
  const zip = await JSZip.loadAsync(buffer);
  const entry = zip.file("word/document.xml");
  if (!entry) return [];
  const xml = await entry.async("string");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const paras = Array.from(doc.getElementsByTagName("*")).filter((el) => el.localName === "p");

  const changes: TrackedChange[] = [];
  let idx = 0;
  let lastOriginalPara = "";

  for (const p of paras) {
    const { hasRevision, authors } = collectParaRevisions(p);
    const original = collapse(extractParaText(p, "original"));
    const accepted = collapse(extractParaText(p, "accepted"));

    if (!hasRevision || accepted === original) {
      if (original) lastOriginalPara = original;
      continue;
    }

    const ctxDiff = computeContextualDiff(original, accepted);
    changes.push({
      id: `tc_${idx++}`,
      original,
      accepted,
      ...(ctxDiff ? { diffOriginal: ctxDiff.diffOriginal, diffAccepted: ctxDiff.diffAccepted } : {}),
      ...(!original && lastOriginalPara ? { anchorBefore: lastOriginalPara } : {}),
      authors,
    });
    if (original) lastOriginalPara = original;
  }
  return changes;
}

// Locate each change in the project's fields.
// 1. Try matching the full `original` against normalized field plain text (shortest wins).
// 2. Fallback to `diffOriginal` (handles generated prefixes/suffixes).
// 3. For newly inserted paragraphs (`original === ""`), match `anchorBefore` so the new
//    paragraph can be appended to the preceding field.
export function matchChanges(values: unknown, changes: TrackedChange[]): MatchedChange[] {
  const fields = buildSearchableFields(values as any);
  const getVal = (path: string): string | undefined => {
    const v = path.split(".").reduce<any>((acc, k) => (acc == null ? undefined : acc[k]), values);
    return typeof v === "string" ? v : undefined;
  };

  const prepared = fields
    .map((f) => {
      const raw = getVal(f.path);
      if (raw == null) return null;
      const hay = f.isHtml ? stripHtml(raw) : collapse(raw);
      return { path: f.path, group: f.group, isHtml: f.isHtml, hay, len: hay.length };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const findBest = (needle: string) => {
    if (!needle) return null;
    let best: (typeof prepared)[number] | null = null;
    for (const f of prepared) {
      if (!f.hay.includes(needle)) continue;
      if (!best || f.len < best.len) best = f;
    }
    return best;
  };

  return changes.map((c) => {
    const fullNeedle = collapse(c.original);
    if (!fullNeedle) {
      if (c.anchorBefore) {
        const anchorMatch = findBest(collapse(c.anchorBefore));
        if (anchorMatch) {
          return {
            ...c,
            path: anchorMatch.path,
            group: anchorMatch.group,
            isHtml: anchorMatch.isHtml,
            isNewParagraph: true,
          };
        }
      }
      return { ...c };
    }

    const exact = findBest(fullNeedle);
    if (exact) {
      return { ...c, path: exact.path, group: exact.group, isHtml: exact.isHtml };
    }

    if (c.diffOriginal) {
      const partial = findBest(collapse(c.diffOriginal));
      if (partial) {
        return { ...c, path: partial.path, group: partial.group, isHtml: partial.isHtml };
      }
    }

    return { ...c };
  });
}

// Offset-aware replacement inside HTML: maps normalized plain-text character positions
// back onto raw HTML offsets so inline tags (<b>, <i>, <u>) never break matching or get lost.
function replaceNormalizedInHtml(html: string, needle: string, replacement: string): string | null {
  const normNeedle = collapse(needle);
  if (!normNeedle) return null;

  // Build normalized plain text while recording raw [start, end) of each emitted char
  let plain = "";
  const rawPos: { start: number; end: number }[] = [];
  let inTag = false;
  let i = 0;

  while (i < html.length) {
    const ch = html[i];
    if (ch === "<") {
      inTag = true;
      i++;
      continue;
    }
    if (inTag) {
      if (ch === ">") inTag = false;
      i++;
      continue;
    }

    // Handle HTML entities
    if (ch === "&") {
      const semi = html.indexOf(";", i);
      if (semi !== -1 && semi - i <= 8) {
        const ent = html.slice(i, semi + 1);
        const decoded = normalizeQuotesAndSpaces(decodeHtmlEntities(ent));
        if (decoded === " ") {
          if (plain.length > 0 && plain[plain.length - 1] !== " ") {
            plain += " ";
            rawPos.push({ start: i, end: semi + 1 });
          }
          i = semi + 1;
          continue;
        }
        for (const dCh of decoded) {
          plain += dCh;
          rawPos.push({ start: i, end: semi + 1 });
        }
        i = semi + 1;
        continue;
      }
    }

    const normCh = normalizeQuotesAndSpaces(ch);
    if (/\s/.test(normCh)) {
      if (plain.length > 0 && plain[plain.length - 1] !== " ") {
        plain += " ";
        rawPos.push({ start: i, end: i + 1 });
      }
    } else {
      plain += normCh;
      rawPos.push({ start: i, end: i + 1 });
    }
    i++;
  }

  const trimmedPlain = plain.trimEnd();
  const matchIdx = trimmedPlain.indexOf(normNeedle);
  if (matchIdx < 0) return null;

  // Narrow down to only the changed inner span between normNeedle and replacement
  // so surrounding formatting tags are preserved intact!
  const normRepl = normalizeQuotesAndSpaces(replacement).replace(/\s+/g, " ").trim();
  let p = 0;
  const minLen = Math.min(normNeedle.length, normRepl.length);
  while (p < minLen && normNeedle[p] === normRepl[p]) p++;

  let s = 0;
  while (
    s < minLen - p &&
    normNeedle[normNeedle.length - 1 - s] === normRepl[normRepl.length - 1 - s]
  ) {
    s++;
  }

  const diffStartInPlain = matchIdx + p;
  const diffEndInPlain = matchIdx + normNeedle.length - s; // exclusive
  const diffRepl = normRepl.slice(p, normRepl.length - s);

  if (diffStartInPlain === diffEndInPlain) {
    // Pure insertion at diffStartInPlain
    const anchor = rawPos[Math.min(diffStartInPlain, rawPos.length - 1)];
    const insertAt = diffStartInPlain >= rawPos.length ? anchor.end : anchor.start;
    return html.slice(0, insertAt) + escapeHtml(diffRepl) + html.slice(insertAt);
  }

  const rawStart = rawPos[diffStartInPlain].start;
  const rawEnd = rawPos[diffEndInPlain - 1].end;
  // Preserve any HTML tags inside [rawStart, rawEnd) by keeping them before/after?
  // Removing only text inside [rawStart, rawEnd) keeps opening/closing tags balanced!
  const slice = html.slice(rawStart, rawEnd);
  const tagsOnly = (slice.match(/<[^>]+>/g) || []).join("");
  return html.slice(0, rawStart) + escapeHtml(diffRepl) + tagsOnly + html.slice(rawEnd);
}

function replaceNormalizedInPlain(value: string, needle: string, replacement: string): string | null {
  const normNeedle = collapse(needle);
  if (!normNeedle) return null;
  const normVal = normalizeQuotesAndSpaces(value);
  const idx = normVal.indexOf(normNeedle);
  if (idx >= 0) {
    return value.slice(0, idx) + replacement + value.slice(idx + normNeedle.length);
  }
  return null;
}

// Apply one matched change to its field's value (text-only replace; tags kept).
export function applyChangeToValue(value: string, isHtml: boolean, change: MatchedChange): string {
  if (change.isNewParagraph && change.accepted) {
    if (isHtml) {
      return `${value.trimEnd()}<p>${escapeHtml(change.accepted)}</p>`;
    }
    return value ? `${value}\n${change.accepted}` : change.accepted;
  }

  const candidates: Array<[string, string]> = [[change.original, change.accepted]];
  if (change.diffOriginal && change.diffAccepted !== undefined) {
    candidates.push([change.diffOriginal, change.diffAccepted]);
  }

  for (const [needle, repl] of candidates) {
    if (isHtml) {
      const updated = replaceNormalizedInHtml(value, needle, repl);
      if (updated !== null) return updated;
    } else {
      const updated = replaceNormalizedInPlain(value, needle, repl);
      if (updated !== null) return updated;
    }
  }
  return value;
}

// ── Word Margin Comments (`word/comments.xml`) ───────────────────────────────
export interface WordComment {
  id: string;
  author: string;
  date?: string;
  text: string;
  anchorText?: string;
  path?: string;
  group?: SearchGroup;
}

export async function parseWordComments(buffer: ArrayBuffer): Promise<WordComment[]> {
  const zip = await JSZip.loadAsync(buffer);
  const commentsEntry = zip.file("word/comments.xml");
  if (!commentsEntry) return [];

  const commentsXml = await commentsEntry.async("string");
  const cDoc = new DOMParser().parseFromString(commentsXml, "application/xml");
  const cNodes = Array.from(cDoc.getElementsByTagName("*")).filter((el) => el.localName === "comment");
  if (!cNodes.length) return [];

  // Map comment id -> anchored paragraph text from word/document.xml
  const anchorById = new Map<string, string>();
  const docEntry = zip.file("word/document.xml");
  if (docEntry) {
    const docXml = await docEntry.async("string");
    const dDoc = new DOMParser().parseFromString(docXml, "application/xml");
    const paras = Array.from(dDoc.getElementsByTagName("*")).filter((el) => el.localName === "p");
    for (const p of paras) {
      const markers = Array.from(p.getElementsByTagName("*")).filter(
        (el) => el.localName === "commentRangeStart" || el.localName === "commentReference"
      );
      if (!markers.length) continue;
      const paraText = collapse(extractParaText(p, "accepted"));
      for (const m of markers) {
        const cid = m.getAttribute("w:id") || m.getAttribute("id");
        if (cid && paraText && !anchorById.has(cid)) {
          anchorById.set(cid, paraText);
        }
      }
    }
  }

  const out: WordComment[] = [];
  for (const c of cNodes) {
    const id = c.getAttribute("w:id") || c.getAttribute("id") || `c_${out.length}`;
    const author = c.getAttribute("w:author") || c.getAttribute("author") || "Reviewer";
    const date = c.getAttribute("w:date") || c.getAttribute("date") || undefined;
    const text = collapse(extractParaText(c, "accepted"));
    if (!text) continue;
    out.push({
      id,
      author,
      date,
      text,
      anchorText: anchorById.get(id),
    });
  }
  return out;
}

export function matchWordComments(values: unknown, comments: WordComment[]): WordComment[] {
  if (!comments.length) return [];
  const fields = buildSearchableFields(values as any);
  const getVal = (path: string): string | undefined => {
    const v = path.split(".").reduce<any>((acc, k) => (acc == null ? undefined : acc[k]), values);
    return typeof v === "string" ? v : undefined;
  };
  const prepared = fields
    .map((f) => {
      const raw = getVal(f.path);
      if (!raw) return null;
      const plain = f.isHtml ? stripHtml(raw) : collapse(raw);
      return plain ? { field: f, plain } : null;
    })
    .filter((x): x is { field: (typeof fields)[number]; plain: string } => x !== null);

  return comments.map((c) => {
    if (!c.anchorText) return c;
    const anchorLower = c.anchorText.toLowerCase();
    // Exact substring or first-40-chars prefix match
    const probe = anchorLower.slice(0, 48);
    let best: (typeof prepared)[number] | null = null;
    for (const p of prepared) {
      const pl = p.plain.toLowerCase();
      if (pl.includes(anchorLower) || anchorLower.includes(pl) || (probe.length >= 16 && pl.includes(probe))) {
        if (!best || p.plain.length < best.plain.length) best = p;
      }
    }
    return best ? { ...c, path: best.field.path, group: best.field.group } : c;
  });
}

// ── Untracked Senior DOCX Comparison (when Track Changes was left OFF) ───────
function tokenizeWords(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * Fallback when a returned `.docx` has zero `<w:ins>`/`<w:del>` revisions:
 * compares every substantial paragraph in the Word doc against Drafto's fields
 * using token-set similarity to surface Senior's untracked prose edits.
 */
export async function parseUntrackedDiffChanges(
  buffer: ArrayBuffer,
  values: unknown
): Promise<MatchedChange[]> {
  const zip = await JSZip.loadAsync(buffer);
  const entry = zip.file("word/document.xml");
  if (!entry) return [];
  const xml = await entry.async("string");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const paras = Array.from(doc.getElementsByTagName("*"))
    .filter((el) => el.localName === "p")
    .map((p) => collapse(extractParaText(p, "accepted")))
    .filter((t) => t.length >= 25);

  if (!paras.length) return [];

  const fields = buildSearchableFields(values as any);
  const getVal = (path: string): string | undefined => {
    const v = path.split(".").reduce<any>((acc, k) => (acc == null ? undefined : acc[k]), values);
    return typeof v === "string" ? v : undefined;
  };

  const docEntries = paras.map((text) => ({ text, tokens: tokenizeWords(text) }));
  const matched: MatchedChange[] = [];
  let idx = 0;

  for (const f of fields) {
    const raw = getVal(f.path);
    if (!raw) continue;
    const plain = f.isHtml ? stripHtml(raw) : collapse(raw);
    if (plain.length < 25) continue;

    // Skip if exact match already exists in the Word doc (unedited!)
    if (docEntries.some((d) => d.text === plain || d.text.includes(plain))) continue;

    const fieldTokens = tokenizeWords(plain);
    if (fieldTokens.size < 4) continue;

    let bestDoc: (typeof docEntries)[number] | null = null;
    let bestSim = 0;
    for (const d of docEntries) {
      // Rough length guard to prevent matching tiny headings to huge paragraphs
      const ratio = Math.min(d.text.length, plain.length) / Math.max(d.text.length, plain.length);
      if (ratio < 0.45) continue;
      const sim = jaccardSimilarity(fieldTokens, d.tokens);
      if (sim > bestSim) {
        bestSim = sim;
        bestDoc = d;
      }
    }

    if (bestDoc && bestSim >= 0.55 && bestSim < 0.995 && bestDoc.text !== plain) {
      const ctx = computeContextualDiff(plain, bestDoc.text);
      matched.push({
        id: `ut_${idx++}`,
        original: plain,
        accepted: bestDoc.text,
        ...(ctx ? { diffOriginal: ctx.diffOriginal, diffAccepted: ctx.diffAccepted } : {}),
        authors: ["Untracked edit"],
        path: f.path,
        group: f.group,
        isHtml: f.isHtml,
      });
    }
  }

  return matched;
}
