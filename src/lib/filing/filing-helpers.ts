// ── Existing-Matter Filings — Format Resolver, Party Grammar & Annexure Helper ──
// Single source of truth for all 5 subsequent filing types:
//   1. IA / CM / MA
//   2. Counter-Affidavit / Reply
//   3. Rejoinder Affidavit
//   4. Additional Affidavit
//   5. Written Submissions
// across Supreme Court, Delhi High Court, CAT, and any Custom Court.

import type { Annexure, DraftoProject } from "@/lib/schema";
import {
  annexSeriesForProject,
  formatAnnexureLabel,
  type AnnexureSeriesConfig,
  type AnnexureSeriesStyle,
} from "@/lib/annex-prefix";
import { annexureRowsOf } from "@/lib/wp/facts-mode";
import { annexureNumbering } from "@/lib/annexure-numbering";

export type FilingTypeId = DraftoProject["filing"]["filingType"];

export interface FilingTypeMeta {
  id: FilingTypeId;
  label: string;
  shortLabel: string;
  needsAffidavit: boolean;
  isSwornAffidavitItself: boolean;
  supportsParaWise: boolean;
  supportsPrayers: boolean;
  defaultIncludePrayers: boolean;
  defaultIncludeCourtFee: boolean;
  supportsListOfDates: boolean;
  supportsAuthorities: boolean;
  description: string;
}

export const FILING_TYPES: Record<FilingTypeId, FilingTypeMeta> = {
  ia: {
    id: "ia",
    label: "IA / CM / MA (Application)",
    shortLabel: "IA / Application",
    needsAffidavit: true,
    isSwornAffidavitItself: false,
    supportsParaWise: false,
    supportsPrayers: true,
    defaultIncludePrayers: true,
    defaultIncludeCourtFee: true,
    supportsListOfDates: false,
    supportsAuthorities: false,
    description: "Interlocutory, Civil Misc., or Misc. Application with accompanying Affidavit.",
  },
  counterAffidavit: {
    id: "counterAffidavit",
    label: "Counter-Affidavit / Reply",
    shortLabel: "Counter-Affidavit",
    needsAffidavit: true,
    isSwornAffidavitItself: true,
    supportsParaWise: true,
    supportsPrayers: true,
    defaultIncludePrayers: false,
    defaultIncludeCourtFee: false,
    supportsListOfDates: false,
    supportsAuthorities: false,
    description: "Sworn Counter-Affidavit / Reply with optional Preliminary Submissions & Para-wise Reply.",
  },
  rejoinder: {
    id: "rejoinder",
    label: "Rejoinder Affidavit",
    shortLabel: "Rejoinder",
    needsAffidavit: true,
    isSwornAffidavitItself: true,
    supportsParaWise: true,
    supportsPrayers: true,
    defaultIncludePrayers: false,
    defaultIncludeCourtFee: false,
    supportsListOfDates: false,
    supportsAuthorities: false,
    description: "Sworn Rejoinder Affidavit with optional Preliminary Submissions & Para-wise Rejoinder.",
  },
  additionalAffidavit: {
    id: "additionalAffidavit",
    label: "Additional Affidavit",
    shortLabel: "Additional Affidavit",
    needsAffidavit: true,
    isSwornAffidavitItself: true,
    supportsParaWise: false,
    supportsPrayers: true,
    defaultIncludePrayers: false,
    defaultIncludeCourtFee: false,
    supportsListOfDates: true,
    supportsAuthorities: false,
    description: "Sworn Additional Affidavit placing subsequent events or documents on record.",
  },
  writtenSubmissions: {
    id: "writtenSubmissions",
    label: "Written Submissions",
    shortLabel: "Written Submissions",
    needsAffidavit: false,
    isSwornAffidavitItself: false,
    supportsParaWise: false,
    supportsPrayers: true,
    defaultIncludePrayers: false,
    defaultIncludeCourtFee: false,
    supportsListOfDates: true,
    supportsAuthorities: true,
    description: "Structured Written Submissions with optional List of Dates & Compilation of Authorities.",
  },
};

/** Whether Prayers are currently included for this filing (always true for IA; user-toggled for others). */
export function effectiveIncludePrayers(project?: Partial<DraftoProject>): boolean {
  const fl = (project as any)?.filing;
  const ft = (fl?.filingType || "counterAffidavit") as FilingTypeId;
  if (ft === "ia") return true;
  if (typeof fl?.includePrayers === "boolean") return fl.includePrayers;
  return FILING_TYPES[ft]?.defaultIncludePrayers ?? false;
}

/** Whether Court Fee slot is included in Index / PDF Paperbook (defaults to true for IA, false for others). */
export function effectiveIncludeCourtFee(project?: Partial<DraftoProject>): boolean {
  const fl = (project as any)?.filing;
  const ft = (fl?.filingType || "counterAffidavit") as FilingTypeId;
  if (typeof fl?.includeCourtFee === "boolean") return fl.includeCourtFee;
  return FILING_TYPES[ft]?.defaultIncludeCourtFee ?? false;
}

export interface ResolvedFilingFormat {
  filingType: FilingTypeId;
  meta: FilingTypeMeta;
  forumPreset: "SC" | "DHC" | "CAT" | "Custom";
  isSc: boolean;
  courtHeaderLine: string;
  courtName: string;
  /** Optional — omitted completely from DOCX header when blank */
  jurisdiction: string;
  mainCaseLine: string;
  mainDocumentType: string;
  courtPhrase: string;
  forumNoun: string;
  party1: string;
  party1Plural: string;
  party2: string;
  party2Plural: string;
  filingSide: "petitioner" | "respondent";
  filingPartyLabel: string;
  filingPartyIsPlural: boolean;
  opposingPartyLabel: string;
  appShort: string;
  appNoPrefix: string;
  appTitleWord: string;
  annexureSeries: AnnexureSeriesConfig;
  mainTitle: string;
  mainDocxFileName: string;
  needsDeponent: boolean;
}

function pluralize(noun: string): string {
  const n = (noun || "").trim();
  if (!n) return "Petitioners";
  if (/party$/i.test(n)) return n.replace(/party$/i, (m) => (m[0] === "P" ? "Parties" : "parties"));
  if (/authority$/i.test(n)) return n.replace(/authority$/i, (m) => (m[0] === "A" ? "Authorities" : "authorities"));
  if (/s$/i.test(n)) return n;
  return `${n}s`;
}

function formatInThe(name: string): string {
  const t = (name || "").trim();
  if (!t) return "";
  if (/^(?:in|before)\s+the\s+/i.test(t)) return t.toUpperCase();
  return `IN THE ${t.toUpperCase()}`;
}

export function sanitizeFilingFileName(raw: string, fallback = "Filing"): string {
  const clean = (raw || "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return clean.slice(0, 72) || fallback;
}

/**
 * Computes the customary Indian litigation annexure series for an existing-matter filing:
 * - Sole Respondent (or joint all-respondents) -> Annexure R-1, R-2…
 * - Specific Respondent No. N in multi-respondent matter -> Annexure R1-1, R2-1…
 * - Rejoinder -> Annexure RJ-1, RJ-2…
 * - IA -> Annexure A-1, A-2…
 * - Petitioner-side Additional Affidavit / Written Submissions -> Annexure P-1, P-2…
 */
export function recommendedAnnexureSeriesForFiling(opts: {
  filingType: FilingTypeId;
  filingSide: "petitioner" | "respondent";
  filingPartyMode: "sole" | "all" | "specific" | "custom";
  filingPartyNumber?: number;
  respondentCount?: number;
  sourceSeriesStyle?: AnnexureSeriesStyle;
}): { style: AnnexureSeriesStyle; respondentNo: number } {
  const rNo = Math.max(1, Number(opts.filingPartyNumber || 1));
  if (opts.filingSide === "respondent") {
    if (opts.filingPartyMode === "specific") {
      return { style: "R-num", respondentNo: rNo };
    }
    return { style: "R", respondentNo: 1 };
  }
  if (opts.filingType === "rejoinder") {
    return { style: "RJ", respondentNo: 1 };
  }
  if (opts.filingType === "ia") {
    return { style: "A", respondentNo: 1 };
  }
  return { style: opts.sourceSeriesStyle || "P", respondentNo: 1 };
}

export function resolveFilingFormat(project: Partial<DraftoProject>): ResolvedFilingFormat {
  const fl = ((project as any)?.filing || {}) as Partial<DraftoProject["filing"]>;
  const filingType: FilingTypeId = fl.filingType || "counterAffidavit";
  const meta = FILING_TYPES[filingType] || FILING_TYPES.counterAffidavit;
  const forumPreset = fl.forumPreset || "SC";
  const isCrim = project?.caseType === "Criminal";
  const year = new Date().getFullYear();

  let courtName = "";
  let courtHeaderLine = "";
  let jurisdiction = "";
  let courtPhrase = "Hon’ble Court";
  let forumNoun = "Court";
  let defaultP1 = "Petitioner";
  let defaultP2 = "Respondent";
  let defaultAppShort: "IA" | "CM" | "MA" = "IA";

  if (forumPreset === "SC") {
    courtName = "Supreme Court of India";
    courtHeaderLine = "IN THE SUPREME COURT OF INDIA";
    jurisdiction =
      fl.mainCaseJurisdiction !== undefined && fl.mainCaseJurisdiction !== ""
        ? fl.mainCaseJurisdiction.trim()
        : isCrim
          ? "CRIMINAL APPELLATE JURISDICTION"
          : "CIVIL APPELLATE JURISDICTION";
    courtPhrase = "Hon’ble Court";
    forumNoun = "Court";
    defaultAppShort = "IA";
  } else if (forumPreset === "DHC") {
    courtName = "High Court of Delhi at New Delhi";
    courtHeaderLine = "IN THE HIGH COURT OF DELHI AT NEW DELHI";
    jurisdiction =
      fl.mainCaseJurisdiction !== undefined && fl.mainCaseJurisdiction !== ""
        ? fl.mainCaseJurisdiction.trim()
        : isCrim
          ? "CRIMINAL WRIT JURISDICTION"
          : "EXTRAORDINARY CIVIL WRIT JURISDICTION";
    courtPhrase = "Hon’ble Court";
    forumNoun = "Court";
    defaultAppShort = "CM";
  } else if (forumPreset === "CAT") {
    courtName = (fl.mainCourtName || "").trim() || "Central Administrative Tribunal, Principal Bench, New Delhi";
    courtHeaderLine = formatInThe(courtName);
    jurisdiction = (fl.mainCaseJurisdiction || "").trim();
    courtPhrase = "Hon’ble Tribunal";
    forumNoun = "Tribunal";
    defaultP1 = "Applicant";
    defaultAppShort = "MA";
  } else {
    courtName = (fl.mainCourtName || "").trim();
    courtHeaderLine = formatInThe(courtName);
    jurisdiction = (fl.mainCaseJurisdiction || "").trim();
    const rawHon =
      fl.salutationHonorific === "custom"
        ? (fl.salutationHonorificCustom || "").trim()
        : (fl.salutationHonorific || "Hon'ble");
    const honorific = rawHon.replace("'", "’");
    forumNoun =
      fl.forumNoun === "custom"
        ? (fl.forumNounCustom || "").trim() || "Court"
        : (fl.forumNoun || "Court");
    courtPhrase = honorific ? `${honorific} ${forumNoun}` : forumNoun;
    defaultAppShort = "IA";
  }

  const party1 = (fl.petitionerNoun || "").trim() || defaultP1;
  const party1Plural = pluralize(party1);
  const party2 = (fl.respondentNoun || "").trim() || defaultP2;
  const party2Plural = pluralize(party2);

  const appShort =
    fl.applicationTerm === "custom"
      ? (fl.applicationTermCustom || "").trim() || defaultAppShort
      : (fl.applicationTerm || defaultAppShort);

  const appNoPrefix =
    appShort === "IA"
      ? "I.A."
      : appShort === "CM"
        ? "C.M. Appl."
        : appShort === "MA"
          ? "M.A."
          : appShort;

  const appTitleWord =
    appShort === "IA"
      ? "Interlocutory Application"
      : appShort === "CM"
        ? "Civil Miscellaneous Application"
        : appShort === "MA"
          ? "Miscellaneous Application"
          : "Application";

  const filingSide: "petitioner" | "respondent" = fl.filingSide || "respondent";
  const mode = fl.filingPartyMode || "sole";
  const partyNum = Math.max(1, Number(fl.filingPartyNumber || 1));
  const petCount = (project?.petitioners || []).filter((p) => p?.name?.trim()).length;
  const resCount = (project?.respondents || []).filter((r) => r?.name?.trim()).length;
  const ownCount = filingSide === "petitioner" ? petCount : resCount;
  const oppCount = filingSide === "petitioner" ? resCount : petCount;
  const ownSing = filingSide === "petitioner" ? party1 : party2;
  const ownPlur = filingSide === "petitioner" ? party1Plural : party2Plural;
  const oppSing = filingSide === "petitioner" ? party2 : party1;
  const oppPlur = filingSide === "petitioner" ? party2Plural : party1Plural;

  let filingPartyLabel = ownSing;
  let filingPartyIsPlural = false;
  if (mode === "custom" && (fl.filingPartyCustomLabel || "").trim()) {
    filingPartyLabel = fl.filingPartyCustomLabel!.trim();
    filingPartyIsPlural = /\b(?:nos\.|and|&)\b/i.test(filingPartyLabel) || /s$/i.test(filingPartyLabel);
  } else if (mode === "specific") {
    filingPartyLabel = `${ownSing} No. ${partyNum}`;
    filingPartyIsPlural = false;
  } else if (mode === "all") {
    const plural = ownCount > 1;
    filingPartyLabel = plural ? ownPlur : ownSing;
    filingPartyIsPlural = plural;
  } else {
    filingPartyLabel = ownSing;
    filingPartyIsPlural = false;
  }

  const opposingPartyLabel = oppCount > 1 ? oppPlur : oppSing;

  const mainDocumentType =
    (fl.mainDocumentType || "").trim() ||
    (forumPreset === "SC"
      ? "Special Leave Petition"
      : forumPreset === "DHC"
        ? "Writ Petition"
        : forumPreset === "CAT"
          ? "Original Application"
          : "Petition");

  const mainCaseLine =
    (fl.mainCaseNumber || "").trim() ||
    `${mainDocumentType.toUpperCase()} NO. ______ OF ${year}`;

  const replyingTo = (fl.replyingToLabel || "").trim();

  let mainTitle = "";
  let mainDocxFileName = "";
  switch (filingType) {
    case "ia": {
      const customIaTitle = (fl.iaTitle || "").trim();
      const prov = (fl.iaProvision || "").trim();
      mainTitle = customIaTitle || `${appTitleWord}${prov ? ` under ${prov}` : ""}`;
      mainDocxFileName = `${sanitizeFilingFileName(appShort, "IA")} - ${sanitizeFilingFileName(mainTitle, "Application")}.docx`;
      break;
    }
    case "counterAffidavit":
      mainTitle = `Counter-Affidavit on behalf of the ${filingPartyLabel}`;
      mainDocxFileName = `Counter-Affidavit (${sanitizeFilingFileName(filingPartyLabel)}).docx`;
      break;
    case "rejoinder":
      mainTitle = replyingTo
        ? `Rejoinder Affidavit on behalf of the ${filingPartyLabel} to the Counter-Affidavit filed by ${replyingTo}`
        : `Rejoinder Affidavit on behalf of the ${filingPartyLabel}`;
      mainDocxFileName = `Rejoinder Affidavit (${sanitizeFilingFileName(filingPartyLabel)}).docx`;
      break;
    case "additionalAffidavit":
      mainTitle = `Additional Affidavit on behalf of the ${filingPartyLabel}`;
      mainDocxFileName = `Additional Affidavit (${sanitizeFilingFileName(filingPartyLabel)}).docx`;
      break;
    case "writtenSubmissions":
      mainTitle = `Written Submissions on behalf of the ${filingPartyLabel}`;
      mainDocxFileName = `Written Submissions (${sanitizeFilingFileName(filingPartyLabel)}).docx`;
      break;
  }

  return {
    filingType,
    meta,
    forumPreset,
    isSc: forumPreset === "SC",
    courtHeaderLine,
    courtName,
    jurisdiction,
    mainCaseLine,
    mainDocumentType,
    courtPhrase,
    forumNoun,
    party1,
    party1Plural,
    party2,
    party2Plural,
    filingSide,
    filingPartyLabel,
    filingPartyIsPlural,
    opposingPartyLabel,
    appShort,
    appNoPrefix,
    appTitleWord,
    annexureSeries: annexSeriesForProject(project),
    mainTitle,
    mainDocxFileName,
    needsDeponent: meta.needsAffidavit,
  };
}

export interface FilingAnnexureEntry {
  annex: Annexure;
  ordinal: number;
  label: string;
}

/**
 * Returns every annexure across all active sections of an Existing-Matter Filing
 * in one continuous sequence (bodyRows -> paraWiseRows -> listOfDates).
 */
export function filingAnnexureOrder(project: DraftoProject): FilingAnnexureEntry[] {
  const series = annexSeriesForProject(project);
  const rows = annexureRowsOf(project);
  const numMap = annexureNumbering(rows, "ExistingMatterFiling");
  const out: FilingAnnexureEntry[] = [];
  for (const row of rows) {
    for (const annex of row?.annexures || []) {
      if (!annex?.id) continue;
      const ordinal = numMap.get(annex.id);
      if (ordinal !== undefined) {
        out.push({
          annex,
          ordinal,
          label: formatAnnexureLabel(ordinal, series, Boolean(annex.isColly)),
        });
      }
    }
  }
  return out;
}

/** Returns all translated annexures in the filing (triggers Exemption from Official Translation IA). */
export function filingTranslatedAnnexures(project: DraftoProject): FilingAnnexureEntry[] {
  return filingAnnexureOrder(project).filter(
    (e) =>
      e.annex.copyType === "translated copy" ||
      e.annex.copyType === "true and translated copy"
  );
}

export function formatLabelList(labels: string[]): string {
  if (labels.length === 0) return "";
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}
