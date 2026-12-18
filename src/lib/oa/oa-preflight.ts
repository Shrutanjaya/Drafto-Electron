// Pre-flight checks run before assembling the CAT Original Application paper-book.
// Pure & DOM-free so it can be unit-tested cleanly.

import type { DraftoProject } from "@/lib/schema";
import { wpAnnexureOrder } from "@/lib/wp/wp-annexures";
import { factsRowsOf } from "@/lib/wp/facts-mode";
import { oaMaAnnexureOrder, oaSigning } from "./oa-actions";
import { hasUsableFile, isRememberedButMissing, fileNameOf } from "@/lib/file-availability";

export interface OaPreflightIssue {
  severity: "error" | "warning";
  message: string;
  target?: string;
}

function htmlHasText(html?: string): boolean {
  return !!(html || "").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim();
}

const hasFile = (entry?: { file?: unknown; filePath?: string } | null): boolean =>
  hasUsableFile(entry);

const missingHereNote = (entry?: { file?: unknown; filePath?: string }): string =>
  isRememberedButMissing(entry)
    ? ` It was attached on another computer (${fileNameOf(entry?.filePath)}); the file is not on this machine.`
    : "";

export function oaPreflight(project: DraftoProject): OaPreflightIssue[] {
  const issues: OaPreflightIssue[] = [];
  const err = (message: string, target?: string) => issues.push({ severity: "error", message, target });
  const warn = (message: string, target?: string) => issues.push({ severity: "warning", message, target });

  // ── Parties ──
  if (!project.petitioners?.some((p) => String(p?.name ?? "").trim())) {
    err("No Applicant name has been entered (Preliminary → Parties).", "memo");
  }
  if (!project.respondents?.some((r) => String(r?.name ?? "").trim())) {
    err("No Respondent name has been entered (Preliminary → Parties).", "memo");
  }

  // ── Synopsis & LoD ──
  if (!htmlHasText(project.synopsis)) warn("The Synopsis is empty.", "synopsis");
  if (!(project.listOfDates || []).some((l) => String(l?.date ?? "").trim() || htmlHasText(l.event))) {
    warn("The List of Dates is empty.", "synopsis");
  }

  // ── Original Application Body ──
  const reliefs = (project.oa?.reliefs || []).filter((r) => htmlHasText(r.particulars));
  if (reliefs.length === 0) {
    err("No reliefs have been entered (Petition → Reliefs) — only the residuary prayer would print.", "oa");
  }
  const hasFactsRows = factsRowsOf(project).some(
    (r) => !r.isHeading && (htmlHasText(r.event) || (r.annexures?.length ?? 0) > 0)
  );
  if (!hasFactsRows && !htmlHasText(project.oa?.facts)) {
    err("The Facts section is empty — placeholder text would print in Para 4. Use “Populate from List of Dates” in Petition → Facts.", "oa");
  }
  if (!(project.grounds || []).some((g) => htmlHasText(g.particulars))) {
    err("No Grounds have been entered — Para 5 (Grounds) would be empty.", "oa");
  }

  // ── MAs & their Annexures ──
  for (const ma of project.oa?.mas || []) {
    for (const e of oaMaAnnexureOrder(ma)) {
      if (!hasFile(e.annex)) {
        err(`${e.label}${e.annex.title ? ` (${e.annex.title})` : ""} has no PDF uploaded — a blank page would be inserted.${missingHereNote(e.annex)}`, `ma_${ma.id}_annex_${e.annex.id}`);
      }
      if (!e.annex.title?.trim()) {
        warn(`${e.label} has no description — “[description]” would print.`, `ma_${ma.id}_annex_${e.annex.id}`);
      }
    }
  }

  // ── Petition Annexures (A-series) ──
  for (const { annex, pNumber } of wpAnnexureOrder(project)) {
    const label = `Annexure A-${pNumber}${annex.isColly ? " (Colly)" : ""}`;
    const title = annex.title?.trim() ? ` (${annex.title.trim()})` : "";
    if (annex.isColly) {
      const docs = annex.collyDocuments || [];
      if (docs.length === 0) {
        err(`${label}${title} has no constituent documents — a blank page would be inserted.`, `annex_${annex.id}`);
      } else {
        docs.forEach((cd, i) => {
          if (!hasFile(cd)) {
            err(`${label}${title}: constituent ${i + 1}${cd.title ? ` (${cd.title})` : ""} has no file — a blank page would be inserted.${missingHereNote(cd)}`, `annex_${annex.id}`);
          }
        });
      }
    } else {
      if (!hasFile(annex)) {
        err(`${label}${title} has no file uploaded — a blank page would be inserted.${missingHereNote(annex)}`, `annex_${annex.id}`);
      }
      if (annex.copyType === "true and typed copy" || annex.copyType === "true and translated copy") {
        const typedEntry = { file: annex.typedOrTranslatedFile, filePath: annex.typedOrTranslatedFilePath };
        if (!hasFile(typedEntry)) {
          const copyKind = annex.copyType === "true and typed copy" ? "Typed Copy" : "Translated Copy";
          warn(`${label}${title} (${copyKind}) has no file uploaded — only the primary copy will be included.${missingHereNote(typedEntry)}`, `annex_${annex.id}`);
        }
      }
    }
    if (!annex.title?.trim()) warn(`${label} has no description — “[description]” would print in the Index.`, `annex_${annex.id}`);
  }

  // ── Multi-applicant Signed Vakalatnama reminder & Filing docs ──
  const sg = oaSigning(project);
  if (sg.authorityLetters && hasFile(project.oa?.uploads?.signedVakalatnama)) {
    warn(
      "Signed Vakalatnama overrides the auto-generated Authority Letters for co-applicants — make sure signed Authority Letters are included in this PDF (or attach them separately below).",
      "vakalatnama"
    );
  }
  if (!hasFile(project.oa?.uploads?.courtFee)) {
    warn("Court Fee receipt not uploaded — a 1-page blank placeholder will be inserted.", "courtFee");
  }
  if (!hasFile(project.oa?.uploads?.proofOfService)) {
    warn("Proof of Service not uploaded — a 1-page blank placeholder will be inserted.", "proofOfService");
  }

  return issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
}
