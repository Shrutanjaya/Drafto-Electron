// Lightweight annexure ordering/labelling for WP — no docx imports, so the
// Facts engine (and tests) can use it without pulling in the document layer.

import type { DraftoProject, Annexure, CustomIa, IaAnnexure } from "@/lib/schema";
import { annexureRowsOf } from "./facts-mode";
import { cleanAnnexureTitle } from "@/lib/annexure-details";
import { formatAnnexureLabel, type AnnexureSeriesConfig } from "@/lib/annex-prefix";

// Ordered annexures with their P-numbers. Impugned-order annexures sort first
// (P-1…), then the remaining annexures in List-of-Dates order. The array form
// is shared with the UI numbering (LoD table / annexure dialog) so on-screen
// P-numbers always match the generated documents.
export function wpAnnexureOrderFromLods(listOfDates: { annexures?: Annexure[] }[]): { annex: Annexure; pNumber: number }[] {
  const all: Annexure[] = (listOfDates || []).flatMap(lod => lod?.annexures || []).filter(Boolean);
  const io = all.filter(a => a?.isImpugnedOrder);
  const rest = all.filter(a => !a?.isImpugnedOrder);
  return [...io, ...rest].map((annex, i) => ({ annex, pNumber: i + 1 }));
}

/**
 * Whether this writ challenges an impugned order.
 *
 * It is not a separate declaration any more — it follows from the record. A
 * writ challenges an order when an annexure is marked as that order, which is
 * the same mark that sorts it to P-1 and that the petition's opening paragraph
 * reads. There is nothing for a stray toggle to contradict.
 *
 * The Stay application counts too, so that a petition where it has already been
 * switched on keeps it — visible, and switchable off — even before the order
 * itself has been annexed.
 */
export function wpIsIoWrit(project: DraftoProject): boolean {
  const marked = annexureRowsOf(project).some(row => (row.annexures || []).some(a => a.isImpugnedOrder));
  return marked || !!project?.wp?.cms?.stay?.active;
}

export function wpAnnexureOrder(project: DraftoProject): { annex: Annexure; pNumber: number }[] {
  // Which table carries the annexures depends on the Facts mode — the List of
  // Dates normally, the Facts table when the two are kept separate.
  return wpAnnexureOrderFromLods(annexureRowsOf(project));
}

export function annexLabel(
  pNumber: number,
  annex: Annexure,
  prefixOrSeries: AnnexureSeriesConfig | string = "P"
): string {
  return formatAnnexureLabel(pNumber, prefixOrSeries, Boolean(annex?.isColly));
}

// ── Custom-CM annexures (A-series) ──────────────────────────────────────────
// Each custom CM's annexures are its own: numbering restarts at A-1 per CM
// (they are annexures to that application, not to the petition), in ground
// order then attachment order — matching the numbers the grounds table shows.

export interface CmAnnexEntry { annex: IaAnnexure; aNumber: number; groundId: string }

export function cmAnnexureOrder(cm: CustomIa): CmAnnexEntry[] {
  const out: CmAnnexEntry[] = [];
  for (const g of cm.grounds || []) {
    for (const annex of g.annexures || []) out.push({ annex, aNumber: out.length + 1, groundId: g.id });
  }
  return out;
}

export function cmAnnexLabel(aNumber: number): string {
  return `Annexure A-${aNumber}`;
}

// Prose sentence appended to the CM ground paragraph ("Annexure A-1 is a true
// copy of … dated ….").
export function cmAnnexBodySentence(aNumber: number, annex: IaAnnexure): string {
  const dated = annex.date ? ` dated ${annex.date}` : "";
  return `${cmAnnexLabel(aNumber)} is a true copy of ${cleanAnnexureTitle(annex.title, annex.date, { stripCopyPrefix: true }) || "[description]"}${dated}.`;
}

// Index/bookmark description (colon style; the bold label is rendered
// separately). Set `includeDate: false` inside tables that already have a
// dedicated Date column (such as the Delhi HC Writ Petition Index).
export function cmAnnexIndexText(annex: IaAnnexure, opts?: { includeDate?: boolean }): string {
  const dated = (opts?.includeDate ?? true) && annex.date ? ` dated ${annex.date}` : "";
  return `A true copy of ${cleanAnnexureTitle(annex.title, annex.date, { stripCopyPrefix: true }) || "[description]"}${dated}.`;
}
