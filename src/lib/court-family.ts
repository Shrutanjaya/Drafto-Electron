/**
 * Court-type families.
 *
 * Some document types are copies of another: the Supreme Court Appeal is the
 * SLP tool with an appeal cover and a Facts section, and the PIL writ petition
 * is the Article 32 writ petition with PIL-specific wording. Shared components
 * (the header's export menu, the PDF dialog, the annexure dialog) branch on the
 * FAMILY rather than on a single court type, so a copied tool inherits every
 * behaviour of its parent automatically and only its deliberate differences
 * have to be written down.
 *
 * Test with these helpers rather than comparing courtType directly. A bare
 * `courtType === "WritPetitionSC"` silently excludes the PIL variant, which is
 * how a copied tool quietly loses half its features.
 */

import type { DraftoProject, LodTableItem, Annexure } from "@/lib/schema";
import { newBlankProject } from "@/lib/project-defaults";
import { factsRowsFromLod } from "@/lib/wp/facts-mode";
import { annexSeriesForProject } from "@/lib/annex-prefix";

export type ProjectCourtType = DraftoProject["courtType"];

/** The Supreme Court Article 32 writ petition and its PIL variant. */
export function isScWpFamily(courtType?: ProjectCourtType | string): boolean {
  return courtType === "WritPetitionSC" || courtType === "WritPetitionPIL";
}

/** The special leave petition and the statutory appeal copied from it. */
export function isSlpFamily(courtType?: ProjectCourtType | string): boolean {
  return courtType === "SLP" || courtType === "Appeal";
}

/** The statutory appeal specifically — where it differs from the SLP. */
export function isAppeal(courtType?: ProjectCourtType | string): boolean {
  return courtType === "Appeal";
}

/**
 * The letter an annexure label carries: the statutory appeal uses the A-series
 * ("Annexure A-1"), every other Supreme Court document the P-series. Only the
 * letter differs — the NUMBERING rules are untouched, so an appeal still sorts
 * additional documents last and keeps the impugned order out of the series.
 */
export function annexurePrefix(courtType?: ProjectCourtType | string): string {
  return isAppeal(courtType) || courtType === "OriginalApplicationCAT" ? "A" : "P";
}

/** The PIL writ specifically — where it differs from the Article 32 writ. */
export function isPil(courtType?: ProjectCourtType | string): boolean {
  return courtType === "WritPetitionPIL";
}

/** Custom court & custom document type (reuses HC-WP engine without Index Disclosures). */
export function isCustomCourt(courtType?: ProjectCourtType | string): boolean {
  return courtType === "CustomCourt";
}

/** Subsequent filing in an existing matter (IA, Counter-Affidavit, Rejoinder, Addl. Affidavit, Written Submissions). */
export function isExistingFiling(courtType?: ProjectCourtType | string): boolean {
  return courtType === "ExistingMatterFiling";
}

/** Delhi HC Writ Petition OR Custom Court — both share the WP engine. */
export function isWpLikeFamily(courtType?: ProjectCourtType | string): boolean {
  return courtType === "WritPetitionDHC" || courtType === "CustomCourt";
}

export type CourtForumId = "SC" | "DHC" | "CAT" | "Custom" | "Filing";

export interface DocumentTypeOption {
  type: ProjectCourtType;
  label: string;
  badge: string;
  description: string;
  forumId: CourtForumId;
  forumName: string;
  extension: "drafto" | "scappeal" | "scwp" | "scpil" | "dhcwp" | "catoa" | "custom" | "filing";
}

export const ALL_DOCUMENT_TYPES: DocumentTypeOption[] = [
  {
    type: "SLP",
    label: "Special Leave Petition (SLP)",
    badge: "Article 136",
    description: "Petition for special leave to appeal against judgments/orders of High Courts or Tribunals.",
    forumId: "SC",
    forumName: "Supreme Court of India",
    extension: "drafto",
  },
  {
    type: "Appeal",
    label: "Statutory Appeal",
    badge: "Civil / Criminal Appeal",
    description: "Direct statutory appeal before the Supreme Court under specialized Central Acts (A-series annexures).",
    forumId: "SC",
    forumName: "Supreme Court of India",
    extension: "scappeal",
  },
  {
    type: "WritPetitionSC",
    label: "Writ Petition (Civil/Criminal)",
    badge: "Article 32",
    description: "Writ petition under Article 32 of the Constitution of India for enforcement of Fundamental Rights.",
    forumId: "SC",
    forumName: "Supreme Court of India",
    extension: "scwp",
  },
  {
    type: "WritPetitionPIL",
    label: "Writ Petition (PIL)",
    badge: "Public Interest Litigation",
    description: "Public Interest Litigation writ petition under Article 32 with Order XXXVIII Rule 12 declarations.",
    forumId: "SC",
    forumName: "Supreme Court of India",
    extension: "scpil",
  },
  {
    type: "WritPetitionDHC",
    label: "Writ Petition (Delhi High Court)",
    badge: "Article 226/227",
    description: "Writ petition under Article 226/227 of the Constitution before the High Court of Delhi.",
    forumId: "DHC",
    forumName: "High Court of Delhi",
    extension: "dhcwp",
  },
  {
    type: "OriginalApplicationCAT",
    label: "Original Application (CAT)",
    badge: "Section 19",
    description: "Original Application before the Central Administrative Tribunal under Section 19 of AT Act, 1985.",
    forumId: "CAT",
    forumName: "Central Administrative Tribunal",
    extension: "catoa",
  },
  {
    type: "CustomCourt",
    label: "Custom Court / Petition",
    badge: "Any Court or Tribunal",
    description: "Specify any High Court, Tribunal, Commission, or Authority, custom petition type, salutation, and annexure series.",
    forumId: "Custom",
    forumName: "Custom Court / Forum",
    extension: "custom",
  },
  {
    type: "ExistingMatterFiling",
    label: "Filing in an Existing Matter",
    badge: "IA · Counter · Rejoinder · WS",
    description: "Draft an IA, Counter-Affidavit, Rejoinder, Additional Affidavit, or Written Submissions in an ongoing matter.",
    forumId: "Filing",
    forumName: "Existing Matter Filing",
    extension: "filing",
  },
];

export function getForumForCourtType(courtType?: ProjectCourtType | string): CourtForumId {
  if (courtType === "WritPetitionDHC") return "DHC";
  if (courtType === "OriginalApplicationCAT") return "CAT";
  if (courtType === "CustomCourt") return "Custom";
  if (courtType === "ExistingMatterFiling") return "Filing";
  return "SC";
}

export function getForumName(courtType?: ProjectCourtType | string): string {
  const forum = getForumForCourtType(courtType);
  if (forum === "DHC") return "High Court of Delhi";
  if (forum === "CAT") return "Central Administrative Tribunal";
  if (forum === "Custom") return "Custom Court / Forum";
  if (forum === "Filing") return "Existing Matter Filing";
  return "Supreme Court of India";
}

export function getDocumentTypeOption(courtType?: ProjectCourtType | string): DocumentTypeOption {
  const ct = courtType ?? "SLP";
  const found = ALL_DOCUMENT_TYPES.find((d) => d.type === ct);
  return found ?? ALL_DOCUMENT_TYPES[0];
}

export function getSameCourtDocumentTypes(courtType?: ProjectCourtType | string): DocumentTypeOption[] {
  const currentCt = courtType ?? "SLP";
  const forum = getForumForCourtType(currentCt);
  return ALL_DOCUMENT_TYPES.filter((d) => d.forumId === forum && d.type !== currentCt);
}

/**
 * Converts a project between document types of the SAME court.
 * Preserves List of Dates, Annexures, Parties, Grounds, Advocate, Listing Proforma,
 * and bridges synopsis <-> wp.facts gracefully.
 */
export function convertProjectCourtType(
  project: DraftoProject,
  targetCourtType: ProjectCourtType
): DraftoProject {
  const currentCourtType = project.courtType ?? "SLP";
  if (currentCourtType === targetCourtType) return project;

  const currentForum = getForumForCourtType(currentCourtType);
  const targetForum = getForumForCourtType(targetCourtType);
  if (currentForum !== targetForum) {
    throw new Error(`Cannot convert project across different courts (${currentForum} to ${targetForum}).`);
  }

  // Preserve File objects and deep structure cleanly
  let next: DraftoProject;
  try {
    next = typeof structuredClone === "function" ? structuredClone(project) : JSON.parse(JSON.stringify(project));
  } catch {
    next = { ...project };
  }
  next.courtType = targetCourtType;

  // Case 1: Between WritPetitionSC and WritPetitionPIL
  // 100% identical data structures; PIL disclosures remain stored in the schema.
  if (isScWpFamily(currentCourtType) && isScWpFamily(targetCourtType)) {
    return next;
  }

  // Case 2: Between SLP and Appeal
  // Data structures are shared; annexure prefix updates automatically. If converting
  // from a Facts-mode Appeal to SLP (which keeps all annexures on List of Dates),
  // carry Facts-mode annexures back onto listOfDates.
  if (isSlpFamily(currentCourtType) && isSlpFamily(targetCourtType)) {
    if (targetCourtType === "Appeal") {
      next.appeal = {
        provision: next.appeal?.provision || "",
        provisionCustom: next.appeal?.provisionCustom || "",
        prayers: Array.isArray(next.appeal?.prayers) ? next.appeal.prayers : [],
      };
    } else if (targetCourtType === "SLP" && next.wp?.annexureMode === "facts") {
      const fRows = next.wp.factsRows || [];
      if (fRows.some((r) => (r.annexures || []).length > 0)) {
        next.listOfDates = mergeFactsAnnexuresIntoDates(next.listOfDates || [], fRows);
      }
      next.wp.annexureMode = "lod";
    }
    return next;
  }

  // Case 3: Cross-family conversion within Supreme Court (SLP/Appeal <-> SC WP/PIL)
  if (isScWpFamily(targetCourtType)) {
    next.wp = next.wp || ({} as any);
    // Bridge synopsis -> wp.facts if wp.facts is empty
    if (!next.wp.facts && next.synopsis) {
      next.wp.facts = next.synopsis;
    }
    // Initialize standard WP reliefs if not set
    if (!next.wp.reliefs || next.wp.reliefs.length === 0) {
      next.wp.reliefs = [
        { id: `item_${Math.random()}`, particulars: "", isHeading: false, heading: "" },
        { id: `item_${Math.random()}`, particulars: "Pass any such other order(s) as this Hon'ble Court may deem fit in the facts and circumstances of this case.", isHeading: false, heading: "" },
      ];
    }
  } else if (isSlpFamily(targetCourtType)) {
    // Bridge wp.facts -> synopsis if synopsis is empty
    if (!next.synopsis && next.wp?.facts) {
      next.synopsis = next.wp.facts;
    }
    if (targetCourtType === "Appeal") {
      next.appeal = {
        provision: next.appeal?.provision || "",
        provisionCustom: next.appeal?.provisionCustom || "",
        prayers: Array.isArray(next.appeal?.prayers) ? next.appeal.prayers : [],
      };
    } else if (targetCourtType === "SLP" && next.wp?.annexureMode === "facts") {
      // SLP uses List of Dates as its single annexure source; carry Facts-mode annexures back onto listOfDates
      const fRows = next.wp.factsRows || [];
      if (fRows.some((r) => (r.annexures || []).length > 0)) {
        next.listOfDates = mergeFactsAnnexuresIntoDates(next.listOfDates || [], fRows);
      }
      next.wp.annexureMode = "lod";
    }
  }

  return next;
}

/**
 * Returns document types for DIFFERENT courts from the given courtType.
 * E.g. If current is Delhi HC, returns Supreme Court and CAT options.
 */
export function getDifferentCourtDocumentTypes(courtType?: ProjectCourtType | string): DocumentTypeOption[] {
  const currentCt = courtType ?? "SLP";
  const currentForum = getForumForCourtType(currentCt);
  return ALL_DOCUMENT_TYPES.filter((d) => d.forumId !== currentForum && d.type !== "ExistingMatterFiling");
}

/**
 * Unbundles Colly annexures from Delhi HC into individual top-level annexures,
 * ensuring compliance with Supreme Court Rules and CAT Practice where Colly is forbidden.
 */
export function unbundleCollyAnnexures(listOfDates: LodTableItem[]): LodTableItem[] {
  return (listOfDates || []).map((row) => {
    if (!row.annexures || row.annexures.length === 0) return row;
    const newAnnexures: Annexure[] = [];
    for (const annex of row.annexures) {
      if (annex.isColly && annex.collyDocuments && annex.collyDocuments.length > 0) {
        // Unbundle each constituent document into an individual numbered annexure
        annex.collyDocuments.forEach((cd, idx) => {
          newAnnexures.push({
            id: `annex_${Math.random().toString(36).slice(2, 9)}`,
            file: cd.file,
            filePath: cd.filePath,
            typedOrTranslatedFile: undefined,
            typedOrTranslatedFilePath: undefined,
            isAdditionalDocument: annex.isAdditionalDocument || false,
            copyType: annex.copyType ?? "true copy",
            title: cd.title || (idx === 0 ? annex.title : `Constituent Document ${idx + 1}`),
            date: cd.date || annex.date,
            customText: annex.customText || "",
            isColly: false,
            collyDocuments: [],
            isImpugnedOrder: false,
          });
        });
      } else {
        newAnnexures.push({
          ...annex,
          isColly: false,
          collyDocuments: [],
        });
      }
    }
    return {
      ...row,
      annexures: newAnnexures,
    };
  });
}

/**
 * Merges annexures stored on Facts rows back into List of Dates rows so
 * converting/forking/importing into modes without Facts-table annexures (e.g. SLP)
 * preserves every attached document.
 */
function mergeFactsAnnexuresIntoDates(dates: LodTableItem[], factsRows: LodTableItem[]): LodTableItem[] {
  const out = dates.map((d) => ({ ...d, annexures: [...(d.annexures || [])] }));
  const byId = new Map(out.map((d) => [d.id, d]));

  for (const row of factsRows || []) {
    if (!row.annexures || row.annexures.length === 0) continue;
    const matchKey = (row as any).sourceLodId || row.id;
    const targetRow = matchKey ? byId.get(matchKey) : undefined;
    if (targetRow) {
      const seen = new Set(targetRow.annexures.map((a) => a.id));
      for (const a of row.annexures) {
        if (!seen.has(a.id)) {
          targetRow.annexures.push(a);
          seen.add(a.id);
        }
      }
    } else {
      out.push({
        id: row.id || `lod_${Math.random().toString(36).slice(2, 9)}`,
        date: row.date || "",
        event: row.event || "",
        annexures: [...row.annexures],
      });
    }
  }
  return out;
}

/**
 * Forks an existing project into a brand new draft for a DIFFERENT court.
 * - Does NOT modify or overwrite the source project.
 * - Preserves the neutral factual spine: Parties, Chronological List of Dates,
 *   all attached PDFs & disk paths, Facts rows/mode, and Factual Narrative.
 * - Automatically unbundles Colly annexures if moving to Supreme Court or CAT.
 * - Initializes court-specific pleadings, prayers, and applications cleanly.
 */
export function forkProjectToCourt(
  source: DraftoProject,
  targetCourtType: ProjectCourtType
): DraftoProject {
  const targetForum = getForumForCourtType(targetCourtType);
  const sourceForum = getForumForCourtType(source.courtType);

  // Initialize a fresh blank project of the target court type
  const target = newBlankProject(targetCourtType);
  target.projectId = `proj_${Math.random().toString(36).slice(2, 10)}`;

  // Deeply clone source to avoid mutating any references or File objects
  let cleanSource: DraftoProject;
  try {
    cleanSource = typeof structuredClone === "function" ? structuredClone(source) : JSON.parse(JSON.stringify(source));
  } catch {
    cleanSource = { ...source };
  }

  // 1. Parties: Petitioners & Respondents
  if (cleanSource.petitioners && cleanSource.petitioners.length > 0) {
    const validPets = cleanSource.petitioners.filter((p) => p.name?.trim());
    if (validPets.length > 0) {
      target.petitioners = validPets.map((p) => ({ ...p, id: `vaadi_${Math.random().toString(36).slice(2, 9)}` }));
    }
  }
  if (cleanSource.respondents && cleanSource.respondents.length > 0) {
    const validResps = cleanSource.respondents.filter((r) => r.name?.trim());
    if (validResps.length > 0) {
      target.respondents = validResps.map((r) => ({ ...r, id: `vaadi_${Math.random().toString(36).slice(2, 9)}` }));
    }
  }

  // 2. Case Type
  target.caseType = cleanSource.caseType || "Civil";

  // 3. Chronology / List of Dates & Facts rows
  const shouldUnbundle = (targetForum === "SC" || targetForum === "CAT") && sourceForum === "DHC";
  let dates = cleanSource.listOfDates ? [...cleanSource.listOfDates] : [];
  if (shouldUnbundle) {
    dates = unbundleCollyAnnexures(dates);
  }

  const rawSourceFactsRows: LodTableItem[] =
    cleanSource.courtType === "OriginalApplicationCAT"
      ? (cleanSource.oa?.factsRows || [])
      : (cleanSource.wp?.factsRows || []);
  const sourceMode =
    cleanSource.courtType === "OriginalApplicationCAT"
      ? cleanSource.oa?.annexureMode
      : cleanSource.wp?.annexureMode;
  const sourceFactsRows = shouldUnbundle
    ? unbundleCollyAnnexures(rawSourceFactsRows)
    : rawSourceFactsRows;

  const targetSupportsFactsTable =
    targetCourtType === "Appeal" ||
    isScWpFamily(targetCourtType) ||
    targetCourtType === "WritPetitionDHC" ||
    targetCourtType === "CustomCourt" ||
    targetCourtType === "OriginalApplicationCAT";

  if (targetCourtType === "SLP" && sourceMode === "facts" && sourceFactsRows.some((r) => (r.annexures || []).length > 0)) {
    dates = mergeFactsAnnexuresIntoDates(dates, sourceFactsRows);
  }
  if (dates.length > 0) {
    target.listOfDates = dates;
  }

  // 4. Factual Narrative / Synopsis / Facts Table
  const narrative =
    cleanSource.synopsis ||
    cleanSource.wp?.facts ||
    cleanSource.oa?.facts ||
    "";

  if (narrative) {
    target.synopsis = narrative;
  }
  if (targetCourtType === "OriginalApplicationCAT") {
    target.oa = target.oa || ({} as any);
    if (narrative) target.oa.facts = narrative;
    if (sourceFactsRows.length > 0) {
      target.oa.factsRows = sourceFactsRows;
      if (sourceMode === "facts") target.oa.annexureMode = "facts";
    } else if (dates.length > 0) {
      target.oa.factsRows = factsRowsFromLod(target);
    }
  } else if (targetSupportsFactsTable) {
    target.wp = target.wp || ({} as any);
    if (narrative) target.wp.facts = narrative;
    if (sourceFactsRows.length > 0) {
      target.wp.factsRows = sourceFactsRows;
      if (sourceMode === "facts") target.wp.annexureMode = "facts";
    } else if (dates.length > 0) {
      target.wp.factsRows = factsRowsFromLod(target);
    }
  }

  // 5. Grounds (preserved with headings intact across all courts)
  if (cleanSource.grounds && cleanSource.grounds.length > 0) {
    const validGrounds = cleanSource.grounds.filter(
      (g) => g?.particulars?.trim() || g?.heading?.trim()
    );
    if (validGrounds.length > 0) {
      target.grounds = validGrounds.map((g) => ({
        ...g,
        id: `item_${Math.random().toString(36).slice(2, 9)}`,
      }));
    }
  }

  // 6. Reliefs / Prayers (carry over from Appeal / SC WP / DHC WP / CAT OA / CustomCourt)
  const rawSourceReliefs =
    cleanSource.courtType === "Appeal"
      ? (cleanSource.appeal?.prayers || [])
      : cleanSource.courtType === "OriginalApplicationCAT"
        ? (cleanSource.oa?.reliefs || [])
        : (cleanSource.wp?.reliefs || []);
  const validSourceReliefs = rawSourceReliefs.filter(
    (r) => String(r?.particulars || "").replace(/<[^>]+>/g, "").trim() || String(r?.heading || "").trim()
  );
  if (validSourceReliefs.length > 0) {
    const clonedReliefs = validSourceReliefs.map((r) => ({
      ...r,
      id: `item_${Math.random().toString(36).slice(2, 9)}`,
    }));
    if (targetCourtType === "OriginalApplicationCAT") {
      target.oa = target.oa || ({} as any);
      target.oa.reliefs = clonedReliefs;
    } else if (targetCourtType === "Appeal") {
      target.appeal = target.appeal || ({} as any);
      target.appeal.prayers = clonedReliefs;
    } else if (
      isScWpFamily(targetCourtType) ||
      targetCourtType === "WritPetitionDHC" ||
      targetCourtType === "CustomCourt"
    ) {
      target.wp = target.wp || ({} as any);
      target.wp.reliefs = clonedReliefs;
    }
  }

  // 7. Deponent & Advocate details (bridge SC AoR / DHC Advocate / CAT Advocate cleanly)
  if (cleanSource.deponent) {
    const sd = cleanSource.deponent;
    if (sd.name?.trim() || sd.fatherName?.trim() || sd.address?.trim()) {
      target.deponent = { ...target.deponent, ...sd };
    }
  }
  if (cleanSource.advocate) {
    target.advocate = { ...target.advocate, ...cleanSource.advocate };
  }
  const srcAdvObj =
    cleanSource.courtType === "OriginalApplicationCAT"
      ? cleanSource.oa?.advocate
      : cleanSource.wp?.advocate;
  const bridgedAdv = {
    name: srcAdvObj?.name?.trim() || cleanSource.advocate?.aorName?.trim() || "",
    firm: srcAdvObj?.firm?.trim() || "",
    address: srcAdvObj?.address?.trim() || "",
    enrolmentNo: srcAdvObj?.enrolmentNo?.trim() || (cleanSource.advocate?.aorCode?.trim() ? `AoR Code: ${cleanSource.advocate.aorCode.trim()}` : ""),
    email: srcAdvObj?.email?.trim() || cleanSource.listingProforma?.general?.petitionerEmail?.trim() || "",
    phone: srcAdvObj?.phone?.trim() || cleanSource.listingProforma?.general?.petitionerPhone?.trim() || "",
  };
  if (targetCourtType === "OriginalApplicationCAT") {
    target.oa = target.oa || ({} as any);
    target.oa.advocate = {
      name: bridgedAdv.name || target.oa.advocate?.name || "",
      firm: bridgedAdv.firm || target.oa.advocate?.firm || "",
      address: bridgedAdv.address || target.oa.advocate?.address || "",
      enrolmentNo: bridgedAdv.enrolmentNo || target.oa.advocate?.enrolmentNo || "",
      email: bridgedAdv.email || target.oa.advocate?.email || "",
      phone: bridgedAdv.phone || target.oa.advocate?.phone || "",
    };
  } else if (targetCourtType === "WritPetitionDHC" || targetCourtType === "CustomCourt") {
    target.wp = target.wp || ({} as any);
    target.wp.advocate = {
      name: bridgedAdv.name || target.wp.advocate?.name || "",
      firm: bridgedAdv.firm || target.wp.advocate?.firm || "",
      address: bridgedAdv.address || target.wp.advocate?.address || "",
      enrolmentNo: bridgedAdv.enrolmentNo || target.wp.advocate?.enrolmentNo || "",
      email: bridgedAdv.email || target.wp.advocate?.email || "",
      phone: bridgedAdv.phone || target.wp.advocate?.phone || "",
    };
    if (cleanSource.wp?.petitionerSignaturePng) {
      target.wp.petitionerSignaturePng = cleanSource.wp.petitionerSignaturePng;
      target.wp.petitionerSignatureW = cleanSource.wp.petitionerSignatureW || 0;
      target.wp.petitionerSignatureH = cleanSource.wp.petitionerSignatureH || 0;
    }
  }
  if ((isSlpFamily(targetCourtType) || isScWpFamily(targetCourtType)) && !target.advocate.aorName && bridgedAdv.name) {
    target.advocate.aorName = bridgedAdv.name;
  }

  // 8. Smart Custom Court defaults when forking into CustomCourt
  if (targetCourtType === "CustomCourt") {
    const srcSeries = annexSeriesForProject(cleanSource);
    target.customCourt.annexureSeries = srcSeries.style;
    target.customCourt.annexureCustomPrefix = srcSeries.customPrefix || "";
    if (cleanSource.courtType === "Appeal") {
      target.customCourt.petitionerNoun = "Appellant";
      target.customCourt.documentType = cleanSource.caseType === "Criminal" ? "Criminal Appeal" : "Civil Appeal";
    } else if (cleanSource.courtType === "OriginalApplicationCAT") {
      target.customCourt.petitionerNoun = "Applicant";
      target.customCourt.documentType = "Original Application";
    } else {
      target.customCourt.petitionerNoun = "Petitioner";
      target.customCourt.documentType = cleanSource.caseType === "Criminal" ? "Writ Petition (Criminal)" : "Writ Petition (Civil)";
    }
  }

  // 9. Impugned Order slot — only for SLP and Statutory Appeal where challenged orders live
  if (isSlpFamily(targetCourtType)) {
    target.impugnedOrders = [
      {
        id: `io_${Math.random().toString(36).slice(2, 9)}`,
        type: "Final Judgment and Order",
        date: new Date(),
        caseNumber: "",
        court: sourceForum === "DHC" ? "High Court of Delhi" : sourceForum === "CAT" ? "Central Administrative Tribunal" : "",
        customCourt: "",
        effect: "",
      },
    ];
  }

  return target;
}

export interface ImportDataOptions {
  importDates: boolean;
  datesMode: "replace" | "append";
  importParties: boolean;
  importFacts: boolean;
  importGrounds: boolean;
}

/**
 * Merges selected data slices from a source project into the target project.
 * Supports Append/Replace for List of Dates, Facts-mode annexures, and automatic Colly unbundling.
 */
export function importProjectData(
  target: DraftoProject,
  source: DraftoProject,
  options: ImportDataOptions
): DraftoProject {
  let next: DraftoProject;
  try {
    next = typeof structuredClone === "function" ? structuredClone(target) : JSON.parse(JSON.stringify(target));
  } catch {
    next = { ...target };
  }

  const targetForum = getForumForCourtType(next.courtType);
  const sourceForum = getForumForCourtType(source.courtType);
  const shouldUnbundle = (targetForum === "SC" || targetForum === "CAT") && sourceForum === "DHC";

  const rawSourceFactsRows: LodTableItem[] =
    source.courtType === "OriginalApplicationCAT"
      ? (source.oa?.factsRows || [])
      : (source.wp?.factsRows || []);
  const sourceMode =
    source.courtType === "OriginalApplicationCAT"
      ? source.oa?.annexureMode
      : source.wp?.annexureMode;
  const sourceFactsRows = shouldUnbundle
    ? unbundleCollyAnnexures(rawSourceFactsRows)
    : rawSourceFactsRows;

  // 1. List of Dates & Events
  if (options.importDates && ((source.listOfDates && source.listOfDates.length > 0) || (sourceMode === "facts" && sourceFactsRows.some((r) => (r.annexures || []).length > 0)))) {
    const sourceDates = source.listOfDates || [];
    const populated = sourceDates.filter(
      (d) => d.date?.trim() || d.event?.trim() || (d.annexures && d.annexures.length > 0)
    );
    const toImport = populated.length > 0 ? populated : sourceDates;

    // Unbundle Colly if moving into Supreme Court or CAT
    let processedDates = shouldUnbundle ? unbundleCollyAnnexures(toImport) : toImport;

    // Carry Facts-mode annexures onto imported LoD rows when target is SLP or facts aren't imported separately
    if (sourceMode === "facts" && (!options.importFacts || next.courtType === "SLP")) {
      processedDates = mergeFactsAnnexuresIntoDates(processedDates, sourceFactsRows);
    }

    if (options.datesMode === "append") {
      const existingNonEmpty = (next.listOfDates || []).filter(
        (d) => d.date?.trim() || d.event?.trim() || (d.annexures && d.annexures.length > 0)
      );
      next.listOfDates = [...existingNonEmpty, ...processedDates];
    } else {
      next.listOfDates = processedDates;
    }
  }

  // 2. Parties
  if (options.importParties) {
    if (source.petitioners && source.petitioners.length > 0) {
      const validPets = source.petitioners.filter((p) => p.name?.trim());
      if (validPets.length > 0) {
        next.petitioners = validPets.map((p) => ({
          ...p,
          id: `vaadi_${Math.random().toString(36).slice(2, 9)}`,
        }));
      }
    }
    if (source.respondents && source.respondents.length > 0) {
      const validResps = source.respondents.filter((r) => r.name?.trim());
      if (validResps.length > 0) {
        next.respondents = validResps.map((r) => ({
          ...r,
          id: `vaadi_${Math.random().toString(36).slice(2, 9)}`,
        }));
      }
    }
  }

  // 3. Factual Narrative / Synopsis & Facts Table
  if (options.importFacts) {
    const narrative =
      source.synopsis ||
      source.wp?.facts ||
      source.oa?.facts ||
      "";
    if (narrative) {
      next.synopsis = narrative;
    }
    if (next.courtType === "OriginalApplicationCAT") {
      next.oa = next.oa || ({} as any);
      if (narrative) next.oa.facts = narrative;
      if (sourceFactsRows.length > 0) {
        next.oa.factsRows = sourceFactsRows;
        if (sourceMode === "facts") next.oa.annexureMode = "facts";
      }
    } else if (
      next.courtType === "Appeal" ||
      isScWpFamily(next.courtType) ||
      next.courtType === "WritPetitionDHC" ||
      next.courtType === "CustomCourt"
    ) {
      next.wp = next.wp || ({} as any);
      if (narrative) next.wp.facts = narrative;
      if (sourceFactsRows.length > 0) {
        next.wp.factsRows = sourceFactsRows;
        if (sourceMode === "facts") next.wp.annexureMode = "facts";
      }
    } else if (sourceMode === "facts" && sourceFactsRows.some((r) => (r.annexures || []).length > 0)) {
      next.listOfDates = mergeFactsAnnexuresIntoDates(next.listOfDates || [], sourceFactsRows);
    }
  }

  // 4. Grounds (if requested)
  if (options.importGrounds && source.grounds && source.grounds.length > 0) {
    const validGrounds = source.grounds.filter((g) => g.particulars?.trim() || g.heading?.trim());
    if (validGrounds.length > 0) {
      next.grounds = validGrounds.map((g) => ({
        ...g,
        id: `item_${Math.random().toString(36).slice(2, 9)}`,
      }));
    }
  }

  return next;
}
