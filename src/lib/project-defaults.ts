import { draftoProjectSchema, aamTableItemSchema, lodTableItemSchema, type DraftoProject } from "@/lib/schema";
import { getSettings } from "@/components/dialogs/settings-dialog";
import { getWpFiledBy } from "@/lib/wp/wp-settings";
import { getOaFiledBy } from "@/lib/oa/oa-settings";
import { isScWpFamily, isAppeal, isCustomCourt, isExistingFiling } from "@/lib/court-family";
import { annexSeriesForProject } from "@/lib/annex-prefix";
import { annexureRowsOf } from "@/lib/wp/facts-mode";
import { resolveCourtFormat } from "@/lib/custom-court/court-format";

// A fresh blank project with the user's Settings → User Defaults pre-applied
// (currently AoR name/code). Used for the launch project and for "New Project".
// `courtType` selects the document type (SLP vs Delhi HC writ petition vs Custom
// Court vs Existing-Matter Filing); defaults to "SLP" so existing call sites and
// saved projects are unaffected.
export function newBlankProject(courtType: DraftoProject["courtType"] = "SLP"): DraftoProject {
  const project = draftoProjectSchema.parse({});
  project.courtType = courtType;
  try {
    const s = getSettings();
    if (s.defaultAorName) project.advocate.aorName = s.defaultAorName;
    if (s.defaultAorCode) project.advocate.aorCode = s.defaultAorCode;
    // Supreme Court Writ Petitions pre-seed Article 32 and checklist defaults.
    if (isScWpFamily(courtType)) {
      project.listingProforma.legalProvisions = [
        { id: `lp_${Date.now()}`, type: "Central Act", act: "Constitution of India, 1950", section: "Article 32" } as any
      ];
      project.checklist.q1_form28 = "NA";
      project.checklist.q3_papersArranged = "NA";
      project.standardIas.exemptionCertifiedCopy.active = false;
      project.standardIas.exemptionFromSurrendering.active = false;
      project.splitSynopsisAndLod = false;
    }
    // A statutory appeal is not in Form 28 and is not arranged under Order XXI,
    // so checklist points 1 and 3 start as "NA" — the same two the writ
    // petition answers that way, for the same reason.
    if (isAppeal(courtType)) {
      project.checklist.q1_form28 = "NA";
      project.checklist.q3_papersArranged = "NA";
      project.appeal.prayers = [
        {
          id: `item_${Date.now()}_1`,
          particulars: "Allow the present Appeal and set aside the Impugned Order; and",
          isHeading: false,
          heading: "",
        },
        {
          id: `item_${Date.now()}_2`,
          particulars: "Pass any such other or further order(s) as this Hon'ble Court may deem fit in the facts and circumstances of this case.",
          isHeading: false,
          heading: "",
        },
      ];
    }
    if (isCustomCourt(courtType)) {
      project.customCourt.includeNoticeOfMotion = false;
      project.customCourt.includeUrgencyApplication = false;
      project.customCourt.applicationTerm = "IA";
      project.customCourt.annexureSeries = "P";
    }
    if (isExistingFiling(courtType)) {
      project.filing.bodyRows = [lodTableItemSchema.parse({})];
      project.filing.paraWiseRows = [lodTableItemSchema.parse({ date: "Para 1" })];
      project.filing.includePrayers = false;
      project.filing.includeCourtFee = false;
      project.filing.prayers = [];
    }
    // Pre-fill advocate details from court settings defaults
    project.wp.advocate = { ...project.wp.advocate, ...getWpFiledBy() };
    project.oa.advocate = { ...project.oa.advocate, ...getOaFiledBy() };
    // Pre-fill default Facts mode from settings
    if (s.wpFactsFromLod !== undefined) {
      project.wp.annexureMode = s.wpFactsFromLod ? "lod" : "facts";
    }
    if (s.oaFactsFromLod !== undefined) {
      project.oa.annexureMode = s.oaFactsFromLod ? "lod" : "facts";
    }
  } catch {
    /* settings unavailable (e.g. SSR) — return the plain blank project */
  }
  return project;
}

export type ExistingFilingType = DraftoProject["filing"]["filingType"];

export interface NewFilingCloneOptions {
  filingType: ExistingFilingType;
  filingSide: "petitioner" | "respondent";
  filingPartyMode: "sole" | "all" | "specific" | "custom";
  filingPartyNumber?: number;
  filingPartyCustomLabel?: string;
  mainCaseNumber?: string;
  continueAnnexures?: boolean;
}

export function defaultPrayersForFiling(
  filingType: ExistingFilingType,
  courtPhrase: string,
  docLabel = "Petition",
  appTitleWord = "Application"
) {
  if (filingType === "counterAffidavit") {
    return [
      aamTableItemSchema.parse({
        particulars: `Dismiss the present ${docLabel} as being devoid of any merit; and`,
      }),
      aamTableItemSchema.parse({
        particulars: `Pass any such other or further order(s) as this ${courtPhrase} may deem fit and proper in the facts and circumstances of the case.`,
      }),
    ];
  }
  if (filingType === "rejoinder") {
    return [
      aamTableItemSchema.parse({
        particulars: `Allow the present ${docLabel} in terms of the prayers made therein; and`,
      }),
      aamTableItemSchema.parse({
        particulars: `Pass any such other or further order(s) as this ${courtPhrase} may deem fit and proper in the facts and circumstances of the case.`,
      }),
    ];
  }
  if (filingType === "ia") {
    return [
      aamTableItemSchema.parse({
        particulars: `Allow the present ${appTitleWord}; and`,
      }),
      aamTableItemSchema.parse({
        particulars: `Pass any such other or further order(s) as this ${courtPhrase} may deem fit and proper in the facts and circumstances of the case.`,
      }),
    ];
  }
  if (filingType === "additionalAffidavit") {
    return [
      aamTableItemSchema.parse({
        particulars: "Take the present Additional Affidavit and accompanying documents on record; and",
      }),
      aamTableItemSchema.parse({
        particulars: `Pass any such other or further order(s) as this ${courtPhrase} may deem fit and proper in the facts and circumstances of the case.`,
      }),
    ];
  }
  if (filingType === "writtenSubmissions") {
    return [
      aamTableItemSchema.parse({
        particulars: `Pass appropriate orders in the captioned ${docLabel} in terms of the submissions made hereinabove; and`,
      }),
      aamTableItemSchema.parse({
        particulars: `Pass any such other or further order(s) as this ${courtPhrase} may deem fit and proper in the facts and circumstances of the case.`,
      }),
    ];
  }
  return [];
}

/**
 * Creates a brand-new `.filing` project cloned from any open Drafto project
 * (SC SLP, SC Appeal, SC WP/PIL, Delhi HC WP, CAT OA, Custom Court, or another
 * Existing-Matter Filing). Carries over court/forum, parties, advocate/AoR,
 * case number, and smart annexure numbering (sole Respondent -> R-1, multi-
 * respondent -> R1-1 / R2-1, or continuing Petitioner annexures -> e.g. A-46).
 */
export function newFilingFromProject(
  source: DraftoProject,
  opts: NewFilingCloneOptions
): DraftoProject {
  const target = newBlankProject("ExistingMatterFiling");
  target.projectId = `proj_${Math.random().toString(36).slice(2, 10)}`;
  target.caseType = source.caseType || "Civil";

  // Clone parties cleanly with fresh IDs
  const validPets = (source.petitioners || []).filter((p) => p?.name?.trim());
  const validResps = (source.respondents || []).filter((r) => r?.name?.trim());
  if (validPets.length > 0) {
    target.petitioners = validPets.map((p) => ({
      ...p,
      id: `vaadi_${Math.random().toString(36).slice(2, 9)}`,
    }));
  }
  if (validResps.length > 0) {
    target.respondents = validResps.map((r) => ({
      ...r,
      id: `vaadi_${Math.random().toString(36).slice(2, 9)}`,
    }));
  }

  // Carry advocate / AoR details & signatures
  if (source.advocate) {
    target.advocate = { ...target.advocate, ...source.advocate };
  }
  if (source.wp?.advocate) {
    target.wp.advocate = { ...target.wp.advocate, ...source.wp.advocate };
  }
  if (source.oa?.advocate && source.courtType === "OriginalApplicationCAT") {
    target.wp.advocate = {
      ...target.wp.advocate,
      name: source.oa.advocate.name || target.wp.advocate.name,
      firm: source.oa.advocate.firm || target.wp.advocate.firm,
      address: source.oa.advocate.address || target.wp.advocate.address,
      enrolmentNo: source.oa.advocate.enrolmentNo || target.wp.advocate.enrolmentNo,
      email: source.oa.advocate.email || target.wp.advocate.email,
      phone: source.oa.advocate.phone || target.wp.advocate.phone,
    };
  }
  if (opts.filingSide === "petitioner" && source.wp?.petitionerSignaturePng) {
    target.wp.petitionerSignaturePng = source.wp.petitionerSignaturePng;
    target.wp.petitionerSignatureW = source.wp.petitionerSignatureW || 0;
    target.wp.petitionerSignatureH = source.wp.petitionerSignatureH || 0;
  }
  // Carry deponent only when filing on the same side (petitioner)
  if (opts.filingSide === "petitioner" && source.affidavit?.deponentName) {
    target.affidavit = { ...target.affidavit, ...source.affidavit };
  }

  const fl = target.filing;
  fl.filingType = opts.filingType;
  fl.filingSide = opts.filingSide;
  fl.filingPartyMode = opts.filingPartyMode;
  fl.filingPartyNumber = Math.max(1, opts.filingPartyNumber || 1);
  fl.filingPartyCustomLabel = opts.filingPartyCustomLabel || "";

  // Map source court -> forum preset & nouns
  const srcCt = source.courtType || "SLP";
  let courtPhrase = "Hon’ble Court";
  let docLabel = "Petition";
  let appTitleWord = "Application";

  if (srcCt === "ExistingMatterFiling") {
    const sf = source.filing;
    fl.forumPreset = sf.forumPreset;
    fl.mainCourtName = sf.mainCourtName;
    fl.mainCaseJurisdiction = sf.mainCaseJurisdiction;
    fl.mainDocumentType = sf.mainDocumentType;
    fl.mainCaseNumber = opts.mainCaseNumber?.trim() || sf.mainCaseNumber;
    fl.petitionerNoun = sf.petitionerNoun || "Petitioner";
    fl.respondentNoun = sf.respondentNoun || "Respondent";
    fl.salutationHonorific = sf.salutationHonorific;
    fl.salutationHonorificCustom = sf.salutationHonorificCustom;
    fl.forumNoun = sf.forumNoun;
    fl.forumNounCustom = sf.forumNounCustom;
    fl.applicationTerm = sf.applicationTerm;
    fl.applicationTermCustom = sf.applicationTermCustom;
    docLabel = sf.mainDocumentType || "Petition";
  } else if (srcCt === "CustomCourt") {
    const fmt = resolveCourtFormat(source);
    fl.forumPreset = "Custom";
    fl.mainCourtName = fmt.courtName;
    fl.mainCaseJurisdiction = fmt.jurisdiction;
    fl.mainDocumentType = fmt.documentType;
    fl.petitionerNoun = fmt.party1;
    fl.respondentNoun = fmt.party2;
    fl.salutationHonorific = source.customCourt?.salutationHonorific || "Hon'ble";
    fl.salutationHonorificCustom = source.customCourt?.salutationHonorificCustom || "";
    fl.forumNoun = source.customCourt?.forumNoun || "Court";
    fl.forumNounCustom = source.customCourt?.forumNounCustom || "";
    fl.applicationTerm = source.customCourt?.applicationTerm || "IA";
    fl.applicationTermCustom = source.customCourt?.applicationTermCustom || "";
    courtPhrase = fmt.courtPhrase;
    docLabel = fmt.documentType || "Petition";
    appTitleWord = fmt.appTitleWord;
  } else if (srcCt === "WritPetitionDHC") {
    const isCrim = source.caseType === "Criminal";
    fl.forumPreset = "DHC";
    fl.mainCourtName = "High Court of Delhi at New Delhi";
    fl.mainCaseJurisdiction = isCrim ? "CRIMINAL WRIT JURISDICTION" : "EXTRAORDINARY CIVIL WRIT JURISDICTION";
    fl.mainDocumentType = isCrim ? "Writ Petition (Criminal)" : "Writ Petition (Civil)";
    fl.petitionerNoun = "Petitioner";
    fl.respondentNoun = "Respondent";
    fl.applicationTerm = "CM";
    docLabel = "Writ Petition";
    appTitleWord = "Civil Miscellaneous Application";
  } else if (srcCt === "OriginalApplicationCAT") {
    fl.forumPreset = "CAT";
    fl.mainCourtName = "Central Administrative Tribunal, Principal Bench, New Delhi";
    fl.mainCaseJurisdiction = "";
    fl.mainDocumentType = "Original Application";
    fl.petitionerNoun = "Applicant";
    fl.respondentNoun = "Respondent";
    fl.forumNoun = "Tribunal";
    fl.applicationTerm = "MA";
    courtPhrase = "Hon’ble Tribunal";
    docLabel = "Original Application";
    appTitleWord = "Miscellaneous Application";
  } else {
    // SC SLP / Appeal / SC WP / SC PIL
    const isCrim = source.caseType === "Criminal";
    fl.forumPreset = "SC";
    fl.mainCourtName = "Supreme Court of India";
    fl.mainCaseJurisdiction =
      srcCt === "WritPetitionSC" || srcCt === "WritPetitionPIL"
        ? (isCrim ? "CRIMINAL ORIGINAL JURISDICTION" : "CIVIL ORIGINAL JURISDICTION")
        : (isCrim ? "CRIMINAL APPELLATE JURISDICTION" : "CIVIL APPELLATE JURISDICTION");
    fl.mainDocumentType =
      srcCt === "Appeal"
        ? (isCrim ? "Criminal Appeal" : "Civil Appeal")
        : srcCt === "WritPetitionSC" || srcCt === "WritPetitionPIL"
          ? (isCrim ? "Writ Petition (Criminal)" : "Writ Petition (Civil)")
          : (isCrim ? "Special Leave Petition (Criminal)" : "Special Leave Petition (Civil)");
    fl.petitionerNoun = srcCt === "Appeal" ? "Appellant" : "Petitioner";
    fl.respondentNoun = "Respondent";
    fl.applicationTerm = "IA";
    docLabel = srcCt === "Appeal" ? "Appeal" : srcCt === "SLP" ? "Special Leave Petition" : "Writ Petition";
    appTitleWord = "Application";
  }

  if (opts.mainCaseNumber !== undefined && opts.mainCaseNumber.trim()) {
    fl.mainCaseNumber = opts.mainCaseNumber.trim();
  }

  // Smart Annexure Series & Starting Number
  const sourceAnnexRows = annexureRowsOf(source);
  const existingAnnexCount = sourceAnnexRows.reduce((acc, r) => acc + (r?.annexures?.length || 0), 0);
  const sourceSeries = annexSeriesForProject(source);

  if (opts.continueAnnexures && existingAnnexCount > 0) {
    fl.annexureSeries = sourceSeries.style;
    fl.annexureCustomPrefix = sourceSeries.customPrefix || "";
    fl.annexureRespondentNo = sourceSeries.respondentNo || 1;
    fl.annexureStartNumber = (sourceSeries.startNumber || 1) + existingAnnexCount;
  } else if (opts.filingType === "counterAffidavit" || opts.filingSide === "respondent") {
    const multiResp = validResps.length > 1 || opts.filingPartyMode === "specific";
    if (opts.filingPartyMode === "specific" && multiResp) {
      fl.annexureSeries = "R-num";
      fl.annexureRespondentNo = Math.max(1, opts.filingPartyNumber || 1);
    } else {
      fl.annexureSeries = "R";
      fl.annexureRespondentNo = 1;
    }
    fl.annexureStartNumber = 1;
  } else if (opts.filingType === "rejoinder") {
    fl.annexureSeries = "RJ";
    fl.annexureStartNumber = 1;
  } else if (opts.filingType === "ia") {
    fl.annexureSeries = "A";
    fl.annexureStartNumber = 1;
  } else {
    fl.annexureSeries = sourceSeries.style;
    fl.annexureCustomPrefix = sourceSeries.customPrefix || "";
    fl.annexureStartNumber = 1;
  }

  // Tailored section visibility & starter rows per filing type
  fl.includeStandardBody = true;
  fl.includeParaWise = opts.filingType === "counterAffidavit" || opts.filingType === "rejoinder";
  fl.includePrayers = opts.filingType === "ia";
  fl.includeCourtFee = opts.filingType === "ia";
  fl.includeListOfDates = false;
  fl.includeAuthorities = false;
  fl.includeVakalatnama = opts.filingSide === "respondent" && opts.filingType === "counterAffidavit";
  fl.bodyRows = [lodTableItemSchema.parse({})];
  fl.paraWiseRows = fl.includeParaWise ? [lodTableItemSchema.parse({ date: "Para 1" })] : [];
  fl.prayers = fl.includePrayers
    ? defaultPrayersForFiling(opts.filingType, courtPhrase, docLabel, appTitleWord)
    : [];

  return target;
}
