// ── Unified Court Format Config & Custom Court Presets ───────────────────────
// Bridges Delhi HC Writ Petition (built-in preset) and Custom Court (user-
// defined court, jurisdiction, document type, salutation, forum noun, party
// nouns, annexure series, and application label) so both share one clean,
// battle-tested DOCX and PDF generation engine with zero code duplication.

import type { DraftoProject } from "@/lib/schema";
import { annexSeriesForProject, type AnnexureSeriesConfig, type AnnexureSeriesStyle } from "@/lib/annex-prefix";

export interface CustomCourtFormValues {
  courtName: string;
  jurisdiction: string;
  documentType: string;
  caseNumberPlaceholder: string;
  provisionSubtitle: string;
  salutationHonorific: "Hon'ble" | "Ld." | "custom";
  salutationHonorificCustom: string;
  forumNoun: "Court" | "Tribunal" | "Commission" | "Authority" | "Ombudsman" | "Bench" | "Arbitral Tribunal" | "custom";
  forumNounCustom: string;
  petitionerNoun: "Petitioner" | "Appellant" | "Applicant" | "Plaintiff" | "Complainant" | "Claimant" | "custom";
  petitionerNounCustom: string;
  respondentNoun: "Respondent" | "Defendant" | "Opposite Party" | "Non-Applicant" | "custom";
  respondentNounCustom: string;
  annexureSeries: AnnexureSeriesStyle;
  annexureCustomPrefix: string;
  applicationTerm: "IA" | "CM" | "MA" | "custom";
  applicationTermCustom: string;
  includeNoticeOfMotion: boolean;
  includeUrgencyApplication: boolean;
  includeSalutationBlock: boolean;
  salutationLines: string;
}

export interface ResolvedCourtFormat {
  isCustom: boolean;
  /** Formal court header line (without duplicate "IN THE ") */
  courtHeaderLine: string;
  /** Raw court name without "IN THE " */
  courtName: string;
  /** Optional jurisdiction line — empty string means OMITTED from header */
  jurisdiction: string;
  /** Document / petition type (e.g. "Writ Petition (Civil)", "Company Petition") */
  documentType: string;
  /** Optional statutory provision line (e.g. "Under Article 226 of the Constitution of India") */
  provisionSubtitle: string;
  /** Case number line (e.g. "WRIT PETITION (CIVIL) NO. ______ OF 2026") */
  caseNumberLine: string;
  /** Honorific (e.g. "Hon’ble", "Ld.") */
  honorific: string;
  /** Forum noun (e.g. "Court", "Tribunal", "Commission", "Authority", "Ombudsman") */
  forumNoun: string;
  /** Combined phrase (e.g. "Hon’ble Court", "Ld. Tribunal", "Hon’ble Commission") */
  courtPhrase: string;
  /** Singular/plural party nouns */
  party1: string;
  party1Plural: string;
  party2: string;
  party2Plural: string;
  /** Application terminology ("IA" | "CM" | "MA" | custom) */
  appShort: string;
  appNoPrefix: string;
  appTitleWord: string;
  appPluralLabel: string;
  /** Annexure numbering configuration */
  annexureSeries: AnnexureSeriesConfig;
  /** Front-matter flags */
  includeNoticeOfMotion: boolean;
  includeUrgencyApplication: boolean;
  includeIndexDisclosures: boolean;
  includeSalutationBlock: boolean;
  salutationLines: string[];
}

function pluralizeNoun(noun: string): string {
  const n = (noun || "").trim();
  if (!n) return "Petitioners";
  if (/party$/i.test(n)) return n.replace(/party$/i, (m) => (m[0] === "P" ? "Parties" : "parties"));
  if (/authority$/i.test(n)) return n.replace(/authority$/i, (m) => (m[0] === "A" ? "Authorities" : "authorities"));
  if (/s$/i.test(n)) return n;
  return `${n}s`;
}

function formatInTheCourt(name: string): string {
  const trimmed = (name || "").trim();
  if (!trimmed) return "";
  if (/^in\s+the\s+/i.test(trimmed) || /^before\s+the\s+/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return `IN THE ${trimmed.toUpperCase()}`;
}

export function resolveCourtFormat(project: Partial<DraftoProject>): ResolvedCourtFormat {
  const year = new Date().getFullYear();

  if (project?.courtType !== "CustomCourt") {
    // Built-in Delhi High Court Writ Petition preset
    const isCrim = project?.caseType === "Criminal";
    const article = (project as any)?.wp?.articleBasis || "226";
    return {
      isCustom: false,
      courtHeaderLine: "IN THE HIGH COURT OF DELHI AT NEW DELHI",
      courtName: "High Court of Delhi at New Delhi",
      jurisdiction: isCrim ? "CRIMINAL WRIT JURISDICTION" : "EXTRAORDINARY CIVIL WRIT JURISDICTION",
      documentType: isCrim ? "Writ Petition (Criminal)" : "Writ Petition (Civil)",
      provisionSubtitle: `Under Article ${article} of the Constitution of India`,
      caseNumberLine: isCrim
        ? `W.P. (CRL.) NO. ______ OF ${year}`
        : `W.P. (C) NO. ______ OF ${year}`,
      honorific: "Hon’ble",
      forumNoun: "Court",
      courtPhrase: "Hon’ble Court",
      party1: "Petitioner",
      party1Plural: "Petitioners",
      party2: "Respondent",
      party2Plural: "Respondents",
      appShort: isCrim ? "Crl. M.A." : "CM",
      appNoPrefix: isCrim ? "Crl. M.A." : "CM Appl.",
      appTitleWord: isCrim ? "Criminal Miscellaneous Application" : "Civil Miscellaneous Application",
      appPluralLabel: isCrim ? "Crl. M.A.s" : "CMs",
      annexureSeries: { style: "P", startNumber: 1 },
      includeNoticeOfMotion: true,
      includeUrgencyApplication: true,
      includeIndexDisclosures: true,
      includeSalutationBlock: true,
      salutationLines: [
        "To",
        "The Hon’ble Chief Justice of the Delhi High Court",
        "And His Companion Justices of the Hon’ble High Court of Delhi",
      ],
    };
  }

  const cc = ((project as any)?.customCourt || {}) as Partial<CustomCourtFormValues>;
  const courtName = (cc.courtName || "").trim();
  const jurisdiction = (cc.jurisdiction || "").trim();
  const documentType = (cc.documentType || "").trim() || "Petition";
  const provisionSubtitle = (cc.provisionSubtitle || "").trim();

  const rawHon =
    cc.salutationHonorific === "custom"
      ? (cc.salutationHonorificCustom || "").trim()
      : (cc.salutationHonorific || "Hon'ble");
  const honorific = rawHon.replace("'", "’");

  const forumNoun =
    cc.forumNoun === "custom"
      ? (cc.forumNounCustom || "").trim() || "Court"
      : (cc.forumNoun || "Court");

  const courtPhrase = honorific ? `${honorific} ${forumNoun}` : forumNoun;

  const party1 =
    cc.petitionerNoun === "custom"
      ? (cc.petitionerNounCustom || "").trim() || "Petitioner"
      : (cc.petitionerNoun || "Petitioner");
  const party2 =
    cc.respondentNoun === "custom"
      ? (cc.respondentNounCustom || "").trim() || "Respondent"
      : (cc.respondentNoun || "Respondent");

  const appShort =
    cc.applicationTerm === "custom"
      ? (cc.applicationTermCustom || "").trim() || "IA"
      : (cc.applicationTerm || "IA");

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

  const appPluralLabel = appShort.endsWith("s") ? appShort : `${appShort}s`;

  const customPlaceholder = (cc.caseNumberPlaceholder || "").trim();
  const caseNumberLine = customPlaceholder
    ? (/^(?:no\.?\b|#)/i.test(customPlaceholder)
        ? `${documentType.toUpperCase()} ${customPlaceholder.toUpperCase()}`
        : customPlaceholder.toUpperCase())
    : `${documentType.toUpperCase()} NO. ______ OF ${year}`;

  const salLines = (cc.salutationLines || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return {
    isCustom: true,
    courtHeaderLine: formatInTheCourt(courtName),
    courtName,
    jurisdiction,
    documentType,
    provisionSubtitle,
    caseNumberLine,
    honorific,
    forumNoun,
    courtPhrase,
    party1,
    party1Plural: pluralizeNoun(party1),
    party2,
    party2Plural: pluralizeNoun(party2),
    appShort,
    appNoPrefix,
    appTitleWord,
    appPluralLabel,
    annexureSeries: annexSeriesForProject(project),
    includeNoticeOfMotion: Boolean(cc.includeNoticeOfMotion),
    includeUrgencyApplication: Boolean(cc.includeUrgencyApplication),
    includeIndexDisclosures: false,
    includeSalutationBlock: Boolean(cc.includeSalutationBlock) && salLines.length > 0,
    salutationLines: salLines,
  };
}

// ── Saved Custom Court Presets (localStorage) ────────────────────────────────

export interface CustomCourtPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  config: Partial<CustomCourtFormValues>;
}

const PRESETS_KEY = "drafto-custom-court-presets";

export const STARTER_COURT_PRESETS: CustomCourtPreset[] = [
  {
    id: "starter-hc-writ",
    name: "High Court — Writ Petition",
    builtIn: true,
    config: {
      courtName: "High Court of Judicature at Allahabad",
      jurisdiction: "Civil Extraordinary Writ Jurisdiction",
      documentType: "Civil Misc. Writ Petition",
      provisionSubtitle: "Under Article 226 of the Constitution of India",
      salutationHonorific: "Hon'ble",
      forumNoun: "Court",
      petitionerNoun: "Petitioner",
      respondentNoun: "Respondent",
      annexureSeries: "numeric",
      applicationTerm: "IA",
      includeNoticeOfMotion: false,
      includeUrgencyApplication: false,
    },
  },
  {
    id: "starter-nclt",
    name: "NCLT — Company Petition",
    builtIn: true,
    config: {
      courtName: "National Company Law Tribunal, New Delhi Bench",
      jurisdiction: "",
      documentType: "Company Petition (IB)",
      provisionSubtitle: "Under Section 7 of the Insolvency and Bankruptcy Code, 2016",
      salutationHonorific: "Hon'ble",
      forumNoun: "Tribunal",
      petitionerNoun: "Applicant",
      respondentNoun: "Respondent",
      annexureSeries: "A",
      applicationTerm: "IA",
      includeNoticeOfMotion: false,
      includeUrgencyApplication: false,
    },
  },
  {
    id: "starter-ncdrc",
    name: "NCDRC — Consumer Complaint",
    builtIn: true,
    config: {
      courtName: "National Consumer Disputes Redressal Commission, New Delhi",
      jurisdiction: "Original Jurisdiction",
      documentType: "Consumer Complaint",
      provisionSubtitle: "Under Section 58(1)(a)(i) of the Consumer Protection Act, 2019",
      salutationHonorific: "Hon'ble",
      forumNoun: "Commission",
      petitionerNoun: "Complainant",
      respondentNoun: "Opposite Party",
      annexureSeries: "custom",
      annexureCustomPrefix: "C",
      applicationTerm: "IA",
      includeNoticeOfMotion: false,
      includeUrgencyApplication: false,
    },
  },
  {
    id: "starter-arbitral",
    name: "Arbitral Tribunal — Statement of Claim",
    builtIn: true,
    config: {
      courtName: "Arbitral Tribunal",
      jurisdiction: "",
      documentType: "Statement of Claim",
      provisionSubtitle: "Under Section 23 of the Arbitration and Conciliation Act, 1996",
      salutationHonorific: "Ld.",
      forumNoun: "Arbitral Tribunal",
      petitionerNoun: "Claimant",
      respondentNoun: "Respondent",
      annexureSeries: "custom",
      annexureCustomPrefix: "C",
      applicationTerm: "IA",
      includeNoticeOfMotion: false,
      includeUrgencyApplication: false,
    },
  },
];

export function loadUserCourtPresets(): CustomCourtPreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveUserCourtPreset(name: string, config: Partial<CustomCourtFormValues>): CustomCourtPreset[] {
  const trimmed = name.trim();
  if (!trimmed || typeof window === "undefined") return loadUserCourtPresets();
  const existing = loadUserCourtPresets();
  const idx = existing.findIndex((p) => p.name.toLowerCase() === trimmed.toLowerCase());
  const entry: CustomCourtPreset = {
    id: idx >= 0 ? existing[idx].id : `preset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    config: { ...config },
  };
  const next = idx >= 0
    ? existing.map((p, i) => (i === idx ? entry : p))
    : [entry, ...existing];
  try {
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
  } catch { /* ignore quota */ }
  return next;
}

export function deleteUserCourtPreset(id: string): CustomCourtPreset[] {
  if (typeof window === "undefined") return [];
  const next = loadUserCourtPresets().filter((p) => p.id !== id);
  try {
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}
