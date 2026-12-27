
import { z } from "zod";

// A constituent document inside a "(Colly)" annexure (Delhi HC writ petitions
// only — colly is not permitted in the Supreme Court). Each constituent gets its
// own nested bookmark in the output PDF, but the colly appears as a single entry
// in the Index and in the Facts section.
export const collyDocumentSchema = z.object({
  id: z.string().default(() => `colly_${Math.random()}`),
  title: z.string().default(""),
  date: z.string().default(""),
  file: z.any().optional(),
  filePath: z.string().optional(), // Absolute path to the PDF file on disk (Electron only)
});

export const annexureSchema = z.object({
  id: z.string().default(() => `annex_${Math.random()}`),
  file: z.any().optional(),
  filePath: z.string().optional(), // Absolute path to the PDF file on disk (Electron only)
  typedOrTranslatedFile: z.any().optional(),
  typedOrTranslatedFilePath: z.string().optional(), // Path for typed/translated file (Electron only)
  isAdditionalDocument: z.boolean().default(false),
  copyType: z.enum([
      "true copy",
      "typed copy",
      "true and typed copy",
      "translated copy",
      "true and translated copy"
    ]).default("true copy"),
  title: z.string().default(""),
  date: z.string().default(""),
  customText: z.string().default(""),
  // ── Delhi HC writ-petition-only fields (ignored by the SLP generator) ──
  // Colly annexure: clubs several documents under one P-number, each bookmarked
  // separately. `isColly` toggles it; `collyDocuments` holds the constituents.
  isColly: z.boolean().default(false),
  collyDocuments: z.array(collyDocumentSchema).default([]),
  // Marks this annexure as an Impugned Order (IO writs): it sorts ahead of the
  // other P-annexures (to P-1…) and is referenced by the auto-generated
  // "quash and set aside" relief.
  isImpugnedOrder: z.boolean().default(false),
});

// One document attached as an Appendix. In the Supreme Court an Appendix may
// reproduce statutory provisions, a judgment, or anything else the petition
// needs on record, and more than one document may be attached: each becomes its
// own Index row (Appendix-A, Appendix-B …) with its own page range.
export const appendixItemSchema = z.object({
  id: z.string().default(() => `apx_${Math.random().toString(36).slice(2, 10)}`),
  kind: z.enum(["provisions", "judgment", "custom"]).default("provisions"),
  // What the document is: the Act/Rules for provisions, the case name/citation
  // for a judgment, or a free description for anything else.
  description: z.string().default(""),
  useManual: z.boolean().default(false),
  manualEntry: z.string().default(""),
  file: z.any().optional(),
  filePath: z.string().optional(), // Absolute path to the PDF on disk (Electron only)
  // Overrides the wording of this document's Index row when the user edits it.
  indexTextOverride: z.string().default(""),
});

export const iaAnnexureSchema = z.object({
  id: z.string().default(() => `ia_annex_${Math.random()}`),
  file: z.any().optional(),
  filePath: z.string().optional(), // Absolute path to the PDF file on disk (Electron only)
  title: z.string().default(""),
  date: z.string().default(""),
});

export const iaSchema = z.object({
  id: z.string().default(() => `ia_${Math.random().toString(36).slice(2, 10)}`),
  name: z.string().default(""),
  prayer: z.string().default(""),
});

export const aamTableItemSchema = z.object({
  id: z.string().default(() => `item_${Math.random()}`),
  particulars: z.string().default(""),
  // ── Grounds headings ──
  // A heading between grounds is stored as a row of the grounds list itself, so
  // it reorders and deletes with everything else. `heading` holds its plain
  // text; `particulars` stays empty. Only the Grounds tables offer these; every
  // other list built on this schema simply never sets them.
  // See lib/grounds-headings.ts.
  isHeading: z.boolean().default(false),
  heading: z.string().default(""),
});

// A CAT Miscellaneous Application (or the Petition for Transfer). Auto MAs
// (delay/joinder) and the PT are inserted/removed by the Applications tab when
// their trigger fires; exemption + custom MAs are user-added. All live in one
// user-orderable array (oa.mas).
export const oaMaSchema = z.object({
  id: z.string().default(() => `oama_${Math.random().toString(36).slice(2, 8)}`),
  kind: z.enum(["delay", "joinder", "exemptCopies", "exemptTranslation", "custom", "pt"]).default("custom"),
  provision: z.string().default(""),     // custom/PT: the "under <provision>" text
  firstPrayer: z.string().default(""),   // custom: the first prayer (2nd is the fixed residuary)
  body: z.array(aamTableItemSchema.extend({ annexures: z.array(iaAnnexureSchema).default([]) })).default([]), // editable middle paragraphs (each may carry annexures)
  annexureList: z.string().default(""),  // exemption MAs: e.g. "A-1, A-3 and A-5"
  delayWithoutPrejudice: z.boolean().default(false),
  numbering: z.enum(["lower-roman", "upper-roman", "lower-alpha", "upper-alpha"]).default("lower-roman"),
  // Signed/executed affidavit for THIS application; when uploaded it replaces
  // the generated clean affidavit in the paper-book.
  signedAffidavit: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
});

export const iaGroundItemSchema = z.object({
  id: z.string().default(() => `ia_ground_${Math.random()}`),
  particulars: z.string().default(""),
  annexures: z.array(iaAnnexureSchema).default([]),
});

export const vaadiTableItemSchema = z.object({
  id: z.string().default(() => `vaadi_${Math.random()}`),
  name: z.string().default(""),
  address: z.string().default(""),
  positionInEarlierCourt: z.string().default(""),
  isProforma: z.boolean().default(false),
  // CAT: each Applicant signs their own last page / vakalatnama / affidavit, so
  // each needs their own deponent particulars. Ignored by SLP and WP.
  relationship: z.string().default(""),
  fatherName: z.string().default(""),
  age: z.string().default(""),
  // Service designation shown in the WP Memo of Parties (e.g. "Through its
  // Standing Counsel", "Through the Secretary, Ministry of …"). SLP ignores it.
  through: z.string().default(""),
  // ── PIL-only particulars ──
  // Order XXXVIII Rule 12(1)(d) requires a PIL petitioner to disclose these.
  // They are collected in Preliminary → Memo of Parties and printed as the
  // particulars table in Para 2 of the petition. Every other tool ignores them.
  phone: z.string().default(""),
  aadhaar: z.string().default(""),
  occupation: z.string().default(""),
  annualIncome: z.string().default(""),
  pan: z.string().default(""),
  cin: z.string().default(""),
  email: z.string().default(""),
});

export const lodTableItemSchema = z.object({
  id: z.string().default(() => `item_${Math.random()}`),
  date: z.string().default(""),
  event: z.string().default(""), // 'event' is the 'Particulars' field
  annexures: z.array(annexureSchema).default([]),
  isHeading: z.boolean().default(false),
  heading: z.string().default(""),
});

const safeZodDate = (arg: unknown) => {
  if (arg instanceof Date) return Number.isNaN(arg.getTime()) ? undefined : arg;
  if (typeof arg === "string") {
    const cleaned = arg.replace(/<[^>]*>/g, "").trim();
    if (!cleaned) return undefined;
    const d = new Date(cleaned);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  return undefined;
};

export const impugnedOrderSchema = z.object({
  id: z.string().default(() => `io_${Math.random()}`),
  type: z.enum(["Final Judgment and Order", "Final Order", "Interim Order"]).default("Final Judgment and Order"),
  date: z.preprocess(safeZodDate, z.date().default(() => new Date())),
  caseNumber: z.string().default(""),
  court: z.string().default(""),
  customCourt: z.string().default(""),
  effect: z.string().default(""),
});

export const commonOrderPartyGroupSchema = z.object({
  id: z.string().default(() => `copg_${Math.random()}`),
  caseNumber: z.string().default(""),
  petitioners: z.array(vaadiTableItemSchema).default(() => [vaadiTableItemSchema.parse({})]),
  respondents: z.array(vaadiTableItemSchema).default(() => [vaadiTableItemSchema.parse({})]),
});
export type CommonOrderPartyGroup = z.infer<typeof commonOrderPartyGroupSchema>;

export const legalProvisionSchema = z.object({
  id: z.string().default(() => `lp_${Math.random()}`),
  type: z.enum(['Central Act', 'Central Rule', 'State Act', 'State Rule']).default('Central Act'),
  act: z.string().default(''),
  section: z.string().default(''),
});

export const customIaSchema = z.object({
    id: z.string().default(() => `custom_ia_${Math.random()}`),
    // Writ-petition CMs only: every CM in the High Court needs its own
    // affidavit, and a signed one replaces the generated clean copy. The SLP's
    // custom IAs never set this.
    signedAffidavit: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
    title: z.string().default("Application for"),
    // Para 2 free text, appended after "The present application is being filed
    // by the Petitioner(s)" in both the preview and the generated docx.
    para2: z.string().default(""),
    grounds: z.array(iaGroundItemSchema).default(() => [iaGroundItemSchema.parse({})]),
    prayers: z.array(aamTableItemSchema).default(() => [
        aamTableItemSchema.parse({}),
        aamTableItemSchema.parse({ particulars: "Pass any such other/further order(s) as this Hon'ble Court may deem fit in the facts and circumstances of this case." })
    ]),
});

// PDF Generation Dialog state
export const pdfMergeItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  useSystem: z.boolean(),
  userFile: z.any().nullable().optional(), // File object (can be null or undefined)
  userFilePath: z.string().nullable().optional(), // Path to file for save/load (Electron only, can be null)
});

const yesNoSchema = z.enum(["Yes", "No"]).default("Yes");
const yesNoNaSchema = z.enum(["Yes", "No", "NA"]).default("NA");

export const draftoProjectSchema = z.object({
  // Stable per-draft identifier used to scope local caches (e.g. Briefing Note page cache)
  projectId: z.string().default(() => `proj_${Math.random().toString(36).slice(2, 10)}`),
  // Basic Tab
  petitioners: z.array(vaadiTableItemSchema).default(() => [vaadiTableItemSchema.parse({})]),
  respondents: z.array(vaadiTableItemSchema).default(() => [vaadiTableItemSchema.parse({})]),
  caseType: z.enum(["Civil", "Criminal"]).default("Civil"),
  // Top-level document-type discriminator. Existing saved projects predate this
  // field, so it defaults to "SLP" — they parse and behave exactly as before.
  // "Appeal" selects the Supreme Court statutory-appeal interface (an SLP with
  // an Appeal cover, a Facts section and A-series annexures).
  // "WritPetitionDHC" selects the Delhi High Court writ-petition interface.
  // "WritPetitionSC" selects the Supreme Court writ-petition interface.
  // "WritPetitionPIL" selects the Supreme Court PIL writ-petition interface.
  courtType: z.enum([
    "SLP",
    "Appeal",
    "WritPetitionSC",
    "WritPetitionPIL",
    "WritPetitionDHC",
    "OriginalApplicationCAT",
    "CustomCourt",
    "ExistingMatterFiling",
  ]).default("SLP"),
  isCommonOrder: z.boolean().default(false),
  commonOrderParties: z.array(commonOrderPartyGroupSchema).default([]),
  impugnedOrders: z.array(impugnedOrderSchema).default(() => [impugnedOrderSchema.parse({})]),
  intraCourtAppealStatus: z.enum(["", "no_appeal_lies", "appeal_lies_but"]).default(""),
  intraCourtAppealReason: z.string().default(""),
  para1BContent: z.string().default(""),
  vakalatnamaWithBoardResolution: z.boolean().default(false),
  vakalatnamaWithAuthorityLetter: z.boolean().default(false),
  vakalatnamaBoardResolution: z.any().optional(),
  vakalatnamaAuthorityLetter: z.any().optional(),
  splitSynopsisAndLod: z.boolean().default(true),

  // ── Writ Petition (PIL) ─────────────────────────────────────────────────
  // Active only when courtType === "WritPetitionPIL". The petitioner's own
  // particulars live on each party row; this holds the one free-text
  // disclosure that is not per-party.
  pil: z.object({
    injuryToPublic: z.string().default(""),
  }).default({}),

  // ── Appeal (Supreme Court) ──────────────────────────────────────────────
  // Active only when courtType === "Appeal". The statutory provision the appeal
  // is filed under, chosen in Preliminary → Impugned Order(s). `provision` holds
  // the id of a preset from src/lib/appeal/appeal-provisions.ts, or "other";
  // `provisionCustom` holds what the user typed when they chose "Other".
  // appealProvisionText() resolves the pair into the wording printed on the
  // cover page, in the Index and in Para 1.
  appeal: z.object({
    provision: z.string().default(""),
    provisionCustom: z.string().default(""),
    prayers: z.array(aamTableItemSchema).default(() => []),
  }).default({}),

  advocate: z.object({
    aorName: z.string().default(""),
    aorCode: z.string().default(""),
    filingDate: z.preprocess((arg) => {
      if (arg instanceof Date) return Number.isNaN(arg.getTime()) ? undefined : arg;
      if (typeof arg === "string") {
        const cleaned = arg.replace(/<[^>]*>/g, "").trim();
        if (!cleaned) return undefined;
        const d = new Date(cleaned);
        return Number.isNaN(d.getTime()) ? undefined : d;
      }
      return undefined;
    }, z.date()).default(() => new Date()),
    filingPlace: z.string().default("New Delhi"),
    wantsDrawnBy: z.boolean().default(false),
    drawnByName: z.string().default(""),
    drawnByDate: z.preprocess((arg) => {
      if (arg instanceof Date) return Number.isNaN(arg.getTime()) ? undefined : arg;
      if (typeof arg === "string") {
        const cleaned = arg.replace(/<[^>]*>/g, "").trim();
        if (!cleaned) return undefined;
        const d = new Date(cleaned);
        return Number.isNaN(d.getTime()) ? undefined : d;
      }
      return undefined;
    }, z.date()).default(() => new Date()),
    drawnByPlace: z.string().default("New Delhi"),
    wantsSettledBy: z.boolean().default(false),
    settledByName: z.string().default(""),
    settledByDate: z.preprocess((arg) => {
      if (arg instanceof Date) return Number.isNaN(arg.getTime()) ? undefined : arg;
      if (typeof arg === "string") {
        const cleaned = arg.replace(/<[^>]*>/g, "").trim();
        if (!cleaned) return undefined;
        const d = new Date(cleaned);
        return Number.isNaN(d.getTime()) ? undefined : d;
      }
      return undefined;
    }, z.date()).default(() => new Date()),
    settledByPlace: z.string().default("New Delhi"),
  }).default({}),
  
  deponent: z.object({
    name: z.string().default(""),
    relationship: z.preprocess(
      (arg) => (typeof arg === "string" && ["son of", "daughter of", "wife of", "husband of"].includes(arg.trim()) ? arg.trim() : "son of"),
      z.enum(["son of", "daughter of", "wife of", "husband of"])
    ).default("son of"),
    fatherName: z.string().default(""),
    address: z.string().default(""),
    location: z.string().default(""),
    age: z.string().default(""),
    // Free-text string so SC Appeal ("Appellant"), SLP ("Authorised Representative of the Petitioner No. 1"),
    // Custom Court ("Claimant"), and Existing-Matter Filings ("Respondent No. 2" / "Under Secretary") all reopen cleanly!
    role: z.string().default("Petitioner"),
  }).default({}),


  // The SLP Tab
  synopsis: z.string().default("").describe("Synopsis"),
  listOfDates: z.array(lodTableItemSchema).default(() => Array(10).fill(null).map(() => lodTableItemSchema.parse({}))).describe("List of Dates & Events"),
  questionsOfLaw: z.array(aamTableItemSchema).default(() => Array(10).fill(null).map(() => aamTableItemSchema.parse({}))).describe("Questions of Law"),
  grounds: z.array(aamTableItemSchema).default(() => Array(10).fill(null).map(() => aamTableItemSchema.parse({}))).describe("Grounds"),
  // How headings inside the Grounds are numbered and formatted. One choice for
  // the whole section, shared by all three tools (they share `grounds`).
  groundsHeadingStyle: z.object({
    numbering: z.enum(["upper-roman", "lower-roman", "upper-alpha", "lower-alpha", "decimal"]).optional(),
    bold: z.boolean().optional(),
    italics: z.boolean().optional(),
    underline: z.boolean().optional(),
    smallCaps: z.boolean().optional(),
    allCaps: z.boolean().optional(),
  }).default({}),
  factsHeadingStyle: z.object({
    numbering: z.enum(["upper-roman", "lower-roman", "upper-alpha", "lower-alpha", "decimal"]).optional(),
    bold: z.boolean().optional(),
    italics: z.boolean().optional(),
    underline: z.boolean().optional(),
    smallCaps: z.boolean().optional(),
    allCaps: z.boolean().optional(),
  }).default({}),
  
  // Interim Relief
  wantsInterimRelief: z.boolean().default(false),
  interimReliefGrounds: z.array(aamTableItemSchema).default(() => [
      aamTableItemSchema.parse({ particulars: "The Petitioner(s) have a strong prima facie case for the grounds mentioned above." }),
      aamTableItemSchema.parse({ particulars: "The balance of convenience is in favour of the Petitioner(s). No inconvenience would be caused to the Respondent(s) if the interim reliefs were granted, whereas huge inconvenience and injury would be caused to the Petitioner(s) if the interim relief prayed for were not granted." }),
      aamTableItemSchema.parse({ particulars: "Irreparable injury would be caused to the Petitioner(s) if the interim relief prayed for were not granted." })
  ]),
  interimReliefPrayers: z.array(aamTableItemSchema).default(() => [
      aamTableItemSchema.parse({ particulars: "" }),
      aamTableItemSchema.parse({ particulars: "Pass any such other or further order(s) as this Hon'ble Court may deem fit in the facts and circumstances of this case." })
  ]),
  
  // Appendix
  wantsAppendix: z.boolean().default(false),
  appendixItems: z.array(appendixItemSchema).default([]),
  // ── Legacy single-Appendix fields ──
  // Kept so projects saved before the multi-document Appendix still open; they
  // are folded into appendixItems on first read (see lib/appendix.ts) and are
  // never written again.
  appendixManualEntry: z.string().default(""),
  appendixDescription: z.string().default(""),
  useManualAppendix: z.boolean().default(false),
  appendixFile: z.any().optional(),
  appendixFilePath: z.string().optional(),

  // Declarations
  declarations: z.object({
      noOtherSLPFiled: z.boolean().default(true),
      annexuresTrueCopies: z.boolean().default(true),
  }).default({}),
  
  // AOR Certificate
  aorCertificate: z.object({
    confinedToPleadings: z.boolean().default(true),
    annexuresNecessary: z.boolean().default(true),
    basedOnInstructions: z.boolean().default(true),
  }).default({}),

  // IAs Tab
  standardIas: z.object({
    condonationOfDelay: z.object({
      active: z.boolean().default(false),
      delayDays: z.number().default(0),
      grounds: z.array(iaGroundItemSchema).default(() => [iaGroundItemSchema.parse({})]),
    }).default({}),
    condonationOfDelayInRefiling: z.object({
      active: z.boolean().default(false),
      delayDays: z.union([z.number(), z.string()]).default(""),
      grounds: z.array(iaGroundItemSchema).default(() => [iaGroundItemSchema.parse({})]),
    }).default({}),
    additionalDocuments: z.boolean().default(false),
    additionalDocumentsGrounds: z.array(aamTableItemSchema).default(() => [aamTableItemSchema.parse({})]),
    exemptionCertifiedCopy: z.object({
        active: z.boolean().default(true),
        hasApplied: z.enum(["yes", "no"]).default("yes"),
        receiptFile: z.any().optional(),
        receiptFilePath: z.string().optional(),
        receiptDate: z.preprocess(safeZodDate, z.date().optional()),
        reasonForNotApplying: z.string().default(""),
    }).default({}),
    exemptionOfficialTranslation: z.object({
      active: z.boolean().default(false),
      reason: z.string().default(""),       // auto: the list of translated annexures (e.g. "Annexure P-3")
      userReason: z.string().default(""),   // optional user-entered reason for not obtaining official translations
    }).default({}),
    exemptionFromSurrendering: z.object({
      active: z.boolean().default(false),
      grounds: z.array(iaGroundItemSchema).default(() => [iaGroundItemSchema.parse({})]),
    }).default({}),
    // Criminal appeals only: suspension of the sentence pending the appeal,
    // under S.389 CrPC. Never offered for a civil appeal or for an SLP.
    suspensionOfSentence: z.object({
      active: z.boolean().default(false),
      grounds: z.array(iaGroundItemSchema).default(() => [iaGroundItemSchema.parse({})]),
    }).default({}),
  }).default({}),
  customIas: z.array(customIaSchema).default([]),
  ias: z.array(iaSchema).default([]),

  // Listing Proforma Tab
  listingProforma: z.object({
      general: z.object({
        petitionerPhone: z.string().default(''),
        petitionerEmail: z.string().default(''),
        respondentPhone: z.string().default(''),
        respondentEmail: z.string().default(''),
        mainCategory: z.string().default(''),
        subCategory: z.string().default(''),
        specialCategory: z.enum(["N.A.", "Death Penalty", "Habeas Corpus", "Demolition of Property", "Eviction", "Bail or Anticipatory Bail"]).default('N.A.'),
        notToListBefore: z.string().default('N.A.'),
        judgesPassedImpugned: z.string().default(''),
        similarDisposed: z.string().default('None'),
        similarPending: z.string().default('None'),
        litigationOnSamePoint: z.string().default('None'),
      }).default({}),
      legalProvisions: z.array(legalProvisionSchema).default([]),
      specialCategories: z.object({
        surrenderStatus: z.enum(["N.A.", "Has Surrendered", "Has Not Surrendered"]).default('N.A.'),
        firNoAndDate: z.string().default('N.A.'),
        policeStation: z.string().default('N.A.'),
        sentenceAwarded: z.string().default('N.A.'),
        sentenceUndergone: z.string().default('N.A.'),
        taxEffect: z.string().default('N.A.'),
        vehicleNo: z.string().default('N.A.'),
        landAcqS4: z.string().default('N.A.'),
        landAcqS6: z.string().default('N.A.'),
        landAcqS17: z.string().default('N.A.'),
        petitionerCategories: z.object({
          senior: z.boolean().default(false),
          scst: z.boolean().default(false),
          woman: z.boolean().default(false),
          disabled: z.boolean().default(false),
          legalaid: z.boolean().default(false),
          custody: z.boolean().default(false),
        }).default({}),
        earlierCaseSameParties: z.enum(["Yes", "No"]).default("No"),
        firAndCaseParticulars: z.string().default('N.A.'),
        bailApplicationHistory: z.string().default('N.A.'),
      }).default({}),
  }).default({}),

  // Advocate's Checklist (15-point, per the revised requirement). Point 13 (PIL)
  // has answerable sub-parts (a)–(e); its lead-in row (q13_pil) is display-only and
  // carries no answer, so it is not a field here. declarationVerified backs the
  // attestation checkbox shown at the top of the checklist.
  checklist: z.object({
    q1_form28: yesNoNaSchema,
    q2_orderXV: yesNoSchema,
    q3_papersArranged: yesNoNaSchema,
    q4_lod: yesNoSchema,
    q5_numbering: yesNoSchema,
    q6_paperBooks: yesNoSchema,
    q7_particularsUniform: yesNoSchema,
    q8_certificate: yesNoNaSchema,
    q9_annexuresTrueCopies: yesNoSchema,
    q10_annexuresSeparate: yesNoSchema,
    q11_secondAppeal: yesNoNaSchema,
    q12_proforma: yesNoSchema,
    q13_a: yesNoNaSchema,
    q13_b: yesNoNaSchema,
    q13_c: yesNoNaSchema,
    q13_d: yesNoNaSchema,
    q13_e: yesNoNaSchema,
    q14_aft: yesNoNaSchema,
    q15_paperbooksCured: yesNoSchema,
    declarationVerified: z.boolean().default(false),
  }).default({}),

  // ── Writ Petition (Delhi High Court) ────────────────────────────────────────
  // All WP-specific data lives here so the SLP shape is untouched. Active only
  // when courtType === "WritPetitionDHC". Reuses the shared petitioners /
  // respondents / deponent / synopsis / listOfDates / grounds fields above.
  // CAT Original Application. Parties reuse the shared petitioners/respondents
  // arrays (relabelled "Applicant(s)"); Facts reuse listOfDates→Facts; Grounds
  // reuse the shared `grounds`; verification reuses the shared `deponent`;
  // impugned-order annexure sentences reuse the shared annexure system.
  // Bench comes from Settings (oaBench). MAs/PT/signing options land in later
  // stages.
  oa: z.object({
    legalAid: z.boolean().default(false),
    // Para 1 / Para 8 reliefs — single source of truth (the fixed residuary
    // "Pass such other/further orders…" is appended automatically in the doc,
    // so it is NOT stored here).
    reliefs: z.array(aamTableItemSchema).default(() => [aamTableItemSchema.parse({})]),
    // Para 2 Jurisdiction — either/both declarations (each with optional custom
    // rider); when neither is set the Section-25 sentence prints and a Petition
    // for Transfer is triggered.
    jurisdictionPosted: z.boolean().default(false),
    jurisdictionPostedNote: z.string().default(""),
    // Ticked by default: the cause of action arising within the Tribunal's
    // jurisdiction is the usual basis, so a new OA starts with it asserted.
    jurisdictionCause: z.boolean().default(true),
    jurisdictionCauseNote: z.string().default(""),
    // Para 3 Limitation
    // Para 3 Limitation. "abundantCaution" = no delay asserted, but a
    // condonation application is filed without prejudice. "custom" is legacy.
    limitation: z.enum(["noDelay", "delay", "abundantCaution", "custom"]).default("noDelay"),
    delayDays: z.string().default(""),
    limitationNote: z.string().default(""),
    limitationCustom: z.string().default(""),
    // Para 4 Facts (transposed from the List of Dates, then hand-editable)
    facts: z.string().default(""),
    // Facts as their own annexure-bearing table, used when the user has turned
    // OFF "reproduce the List of Dates in the Facts". Same row shape as the
    // List of Dates — the date column simply is not shown — so the table, the
    // annexure dialog and the annexure numbering all work unchanged.
    factsRows: z.array(lodTableItemSchema).default([]),
    annexureMode: z.enum(["lod", "facts"]).default("lod"),
    factsEdited: z.boolean().default(false),
    factsLodIds: z.array(z.string()).default([]),
    factsLodFingerprint: z.string().default(""),
    // Para 9 Interim Relief (NIL by default)
    interimNil: z.boolean().default(true),
    interimReliefs: z.array(aamTableItemSchema).default(() => [aamTableItemSchema.parse({})]),
    // Para 11 postal orders for the Application Fee (custom; blank allowed)
    postalOrders: z.string().default(""),
    // Per-section sub-paragraph label styles. "decimal-sub" = 4.1/4.2 (parent
    // para number + index); others are lettered/roman.
    numbering: z.object({
      facts: z.enum(["decimal-sub", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"]).default("decimal-sub"),
      grounds: z.enum(["decimal-sub", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"]).default("decimal-sub"),
      prayer: z.enum(["lower-roman", "upper-roman", "lower-alpha", "upper-alpha"]).default("lower-roman"),
      interim: z.enum(["lower-roman", "upper-roman", "lower-alpha", "upper-alpha"]).default("lower-roman"),
    }).default({}),
    // "Filed by" advocate block (mirrors the WP Filed-by shape).
    advocate: z.object({
      name: z.string().default(""),
      firm: z.string().default(""),
      address: z.string().default(""),
      enrolmentNo: z.string().default(""),
      email: z.string().default(""),
      phone: z.string().default(""),
    }).default({}),
    // Multi-applicant signing. All default ON and only apply when there is more
    // than one Applicant. (signingMode/authorizedApplicant are the superseded
    // predecessors of `authorityLetters`, retained so older projects still parse.)
    authorityLetters: z.boolean().default(true),      // Applicants 2+ authorise Applicant No. 1
    separateLastPages: z.boolean().default(true),     // one last page each
    separateVakalatnamas: z.boolean().default(true),  // one vakalatnama each
    signingMode: z.enum(["each", "authority"]).default("each"),
    authorizedApplicant: z.number().int().min(1).default(1),
    // Miscellaneous Applications + Petition for Transfer (user-ordered).
    mas: z.array(oaMaSchema).default([]),
    // Filing documents and signed/executed copies merged into the paper-book.
    uploads: z.object({
      courtFee: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      proofOfService: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      signedLastPage: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      signedVakalatnama: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
    }).default({}),
    splitSynopsisAndLod: z.boolean().default(true),
  }).default({}),

  wp: z.object({
    // Jurisdiction basis printed in the cause title and the petition body.
    articleBasis: z.enum(["226", "227", "226 read with 227"]).default("226 read with 227"),
    // Date the Notice of Motion says the matter is "likely to be listed on".
    // Deliberately no default: an unnoticed wrong date is worse than a visible
    // blank (the pre-flight check flags it before PDF generation).
    listingDate: z.preprocess((arg) => {
      if (typeof arg == "string" || arg instanceof Date) return new Date(arg);
    }, z.date().optional()),
    // Optional "Drawn on" date. When set, it appears above "Filed on" in the
    // Filed-by block of the petition body ONLY (not the other components).
    drawnOnDate: z.preprocess((arg) => {
      if (typeof arg == "string" || arg instanceof Date) return new Date(arg);
    }, z.date().optional()),
    // Whether the writ challenges an impugned order is NOT stored: it follows
    // from an annexure being marked isImpugnedOrder (see wpIsIoWrit in
    // lib/wp/wp-annexures.ts). A stored flag could contradict the record, and
    // did — it hid the marking control while the marking still applied.
    // Reliefs — single source of truth (lettered list), all user-authored
    // (including any quash relief; residuary prayer last). The full list prints
    // in the top reliefs block, Para 1 (inline) and the final Prayers.
    reliefs: z.array(aamTableItemSchema).default(() => [
      aamTableItemSchema.parse({}),
      aamTableItemSchema.parse({ particulars: "Pass any such other order(s) as this Hon'ble Court may deem fit in the facts and circumstances of this case." }),
    ]),
    // Facts section: transposed from the List of Dates by the AI assistant, then
    // hand-editable. `factsEdited` suppresses auto-regeneration once touched.
    facts: z.string().default(""),
    // Facts as their own annexure-bearing table, used when the user has turned
    // OFF "reproduce the List of Dates in the Facts". Same row shape as the
    // List of Dates — the date column simply is not shown — so the table, the
    // annexure dialog and the annexure numbering all work unchanged.
    factsRows: z.array(lodTableItemSchema).default([]),
    annexureMode: z.enum(["lod", "facts"]).default("lod"),
    factsEdited: z.boolean().default(false),
    // Per-section sub-paragraph numbering styles.
    numbering: z.object({
      facts: z.enum(["decimal", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"]).default("lower-alpha"),
      grounds: z.enum(["decimal", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"]).default("lower-alpha"),
      prayers: z.enum(["lower-alpha", "upper-alpha", "lower-roman", "upper-roman"]).default("lower-alpha"),
    }).default({}),
    // Transposition bookkeeping: LoD row ids already carried into Facts (drives
    // the append-only "add new rows" action) and a fingerprint of the LoD at the
    // last (re)generation (drives the staleness warning in the pre-flight check).
    factsLodIds: z.array(z.string()).default([]),
    factsLodFingerprint: z.string().default(""),
    // Assembly order of the reorderable front-matter components (Index stays
    // first, everything from the Synopsis & LoD onwards is fixed).
    frontMatterOrder: z.array(z.enum(["notice", "urgency", "memo"])).default(() => ["notice", "urgency", "memo"]),
    // Optionally split Synopsis and List of Dates onto separate pages.
    splitSynopsisAndLod: z.boolean().default(false),
    // "Filed by" advocate block (the High Court has no Advocate-on-Record).
    advocate: z.object({
      name: z.string().default(""),
      firm: z.string().default(""),
      address: z.string().default(""),
      enrolmentNo: z.string().default(""),
      email: z.string().default(""),
      phone: z.string().default(""),
    }).default({}),
    // Mandatory Practice Direction Disclosures (No. 201/Rules/DHC dated 15.09.2026)
    // printed as Note (i)–(ix) beneath the opening sheet Index.
    indexDisclosures: z.object({
      // (i) Main law point involved mentioning the page and paragraph of the petition
      mainLawPoint: z.string().default(""),
      lawPointPageAndPara: z.string().default(""),
      // (ii) Relevant Statute and Rules
      relevantStatutes: z.string().default("Constitution of India, Article 226"),
      // (iii) Any previous case involving the same point/challenging the same order
      previousCaseDetails: z.string().default("None"),
      // (iv) That no notice of caveat has been received by the petitioners as required U/S 148-A of CPC
      caveatReceived: z.boolean().default(false),
      caveatDetails: z.string().default(""),
      // (v) Whether there is any alternative remedy, if yes, whether the petitioner has availed the same
      hasAlternativeRemedy: z.boolean().default(false),
      alternativeRemedyDetails: z.string().default("The Petitioner has no efficacious alternative statutory remedy available under law."),
      // (vi) Whether constitutional validity of Act/Rule/Notification has been challenged
      constitutionalValidityChallenged: z.boolean().default(false),
      constitutionalValidityDetails: z.string().default(""),
      // (vii) A copy has been supplied to the official respondents
      copySuppliedToOfficialRespondents: z.boolean().default(true),
      copySuppliedDetails: z.string().default("Yes, advance copy has been served upon the official respondents."),
      // (viii) Whether any sitting/former MP/MLA is involved in the case or not
      mpMlaInvolved: z.boolean().default(false),
      mpMlaDetails: z.string().default(""),
      // (ix) The hard copy and soft copy are the same
      hardAndSoftCopySame: z.boolean().default(true),
    }).default({}),
    // CM applications: three standard (each toggleable) + custom (A-series
    // annexures, reusing the SLP custom-IA shape).
    cms: z.object({
      // Each standard CM follows the SLP-IA pattern: frozen opening + closing +
      // prayer lead-in are generated; only the middle `body` paras and `prayers`
      // are editable (pre-seeded). The user can edit them and insert paras in the
      // middle. The last prayer is the residuary placeholder.
      stay: z.object({
        active: z.boolean().default(false), // IO writs: stay of the impugned order
        // Signed/executed affidavit for THIS application; when uploaded it
        // replaces the generated clean affidavit in the paper-book.
        signedAffidavit: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
        // Optional title override; empty = the standard title in wp-actions.ts.
        title: z.string().default(""),
        body: z.array(aamTableItemSchema).default(() => [
          aamTableItemSchema.parse({ particulars: "The Petitioner has a strong prima facie case and the balance of convenience lies in favour of the Petitioner. Irreparable injury would be caused to the Petitioner if the operation of the Impugned Order is not stayed during the pendency of the writ petition." }),
        ]),
        prayers: z.array(aamTableItemSchema).default(() => [
          aamTableItemSchema.parse({ particulars: "Stay the operation of the Impugned Order during the pendency of the present writ petition; and" }),
          aamTableItemSchema.parse({ particulars: "Pass any such other order(s) as this Hon’ble Court may deem fit in the facts and circumstances of this case." }),
        ]),
      }).default({}),
      lengthySynopsis: z.object({
        active: z.boolean().default(false),
        // Signed/executed affidavit for THIS application; when uploaded it
        // replaces the generated clean affidavit in the paper-book.
        signedAffidavit: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
        // Optional title override; empty = the standard title in wp-actions.ts.
        title: z.string().default(""),
        body: z.array(aamTableItemSchema).default(() => [
          aamTableItemSchema.parse({ particulars: "Only those facts essential to the present Petition have been detailed in the Synopsis and List of Dates, which are nonetheless lengthy in view of the complex and intricate set of facts and circumstances of the present case." }),
        ]),
        prayers: z.array(aamTableItemSchema).default(() => [
          aamTableItemSchema.parse({ particulars: "Permit the Petitioner to file a lengthy Synopsis and List of Dates and exempt the Petitioner from complying with the applicable rules pertaining to filing a brief Synopsis and List of Dates; and" }),
          aamTableItemSchema.parse({ particulars: "Pass any such other order(s) as this Hon’ble Court may deem fit in the facts and circumstances of this case." }),
        ]),
      }).default({}),
      exemptionCopies: z.object({
        active: z.boolean().default(false),
        // Signed/executed affidavit for THIS application; when uploaded it
        // replaces the generated clean affidavit in the paper-book.
        signedAffidavit: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
        // Optional title override; empty = the standard title in wp-actions.ts.
        title: z.string().default(""),
        body: z.array(aamTableItemSchema).default(() => [
          aamTableItemSchema.parse({ particulars: "The annexures to the writ petition are being filed on an urgent basis; some may not be legible or clear, or available as certified or true typed copies with the prescribed margins and spacing. The Petitioner undertakes to furnish clear/typed copies of the same if so directed by this Hon’ble Court." }),
        ]),
        prayers: z.array(aamTableItemSchema).default(() => [
          aamTableItemSchema.parse({ particulars: "Exempt the Petitioner from filing legible/clear copies, certified copies or true typed copies of the annexures to the writ petition; and" }),
          aamTableItemSchema.parse({ particulars: "Pass any such other order(s) as this Hon’ble Court may deem fit in the facts and circumstances of this case." }),
        ]),
      }).default({}),
    }).default({}),
    customCms: z.array(customIaSchema).default([]),
    // Per-project Petitioner signature PNG (data URL + intrinsic dimensions),
    // embedded above "PETITIONER / THROUGH" on Index, Memo of Parties, and Writ Petition.
    petitionerSignaturePng: z.string().optional().default(""),
    petitionerSignatureW: z.number().optional().default(0),
    petitionerSignatureH: z.number().optional().default(0),
    // Upload-only filing documents, merged into the paper-book at PDF time.
    // signedAffidavit / signedVakalatnama, when present, replace the generated
    // clean versions (the client signs/notarises and uploads the PDF).
    uploads: z.object({
      courtFee: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      proofOfService: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      signedAffidavit: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      signedVakalatnama: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
    }).default({}),
  }).default({}),

  // ── Custom Court & Document Type ────────────────────────────────────────
  // Active when courtType === "CustomCourt". Shares the HC-WP drafting data
  // (wp.factsRows, wp.reliefs, wp.cms, wp.customCms, wp.advocate, wp.uploads,
  // wp.petitionerSignaturePng) without Index Disclosures, with IAs instead of CMs.
  customCourt: z.object({
    courtName: z.string().default(""),
    jurisdiction: z.string().default(""),
    documentType: z.string().default("Writ Petition"),
    caseNumberPlaceholder: z.string().default(""),
    provisionSubtitle: z.string().default(""),
    salutationHonorific: z.enum(["Hon'ble", "Ld.", "custom"]).default("Hon'ble"),
    salutationHonorificCustom: z.string().default(""),
    forumNoun: z.enum(["Court", "Tribunal", "Commission", "Authority", "Ombudsman", "Bench", "Arbitral Tribunal", "custom"]).default("Court"),
    forumNounCustom: z.string().default(""),
    petitionerNoun: z.enum(["Petitioner", "Appellant", "Applicant", "Plaintiff", "Complainant", "Claimant", "custom"]).default("Petitioner"),
    petitionerNounCustom: z.string().default(""),
    respondentNoun: z.enum(["Respondent", "Defendant", "Opposite Party", "Non-Applicant", "custom"]).default("Respondent"),
    respondentNounCustom: z.string().default(""),
    annexureSeries: z.enum(["P", "A", "R", "R-num", "RJ", "numeric", "alpha", "custom"]).default("P"),
    annexureCustomPrefix: z.string().default(""),
    applicationTerm: z.enum(["IA", "CM", "MA", "custom"]).default("IA"),
    applicationTermCustom: z.string().default(""),
    includeNoticeOfMotion: z.boolean().default(false),
    includeUrgencyApplication: z.boolean().default(false),
    includeSalutationBlock: z.boolean().default(false),
    salutationLines: z.string().default(""),
  }).default({}),

  // ── Subsequent Filing in an Existing Matter ─────────────────────────────
  // Active when courtType === "ExistingMatterFiling". Covers IA/CM/MA,
  // Counter-Affidavit, Rejoinder, Additional Affidavit, and Written Submissions
  // across Supreme Court, Delhi HC, CAT, and any Custom Court.
  filing: z.object({
    filingType: z.enum([
      "ia",
      "counterAffidavit",
      "rejoinder",
      "additionalAffidavit",
      "writtenSubmissions",
    ]).default("counterAffidavit"),
    forumPreset: z.enum(["SC", "DHC", "CAT", "Custom"]).default("SC"),
    mainCaseNumber: z.string().default(""),
    mainCaseJurisdiction: z.string().default(""),
    mainCourtName: z.string().default(""),
    mainDocumentType: z.string().default(""),
    // Filing party / side controls cause-title role, grammar, and default R-/R1- annexures
    filingSide: z.enum(["petitioner", "respondent"]).default("respondent"),
    filingPartyMode: z.enum(["sole", "all", "specific", "custom"]).default("sole"),
    filingPartyNumber: z.number().int().min(1).default(1),
    filingPartyCustomLabel: z.string().default(""),
    replyingToLabel: z.string().default(""),
    // Optional short cause-title suffixes ("& Anr." / "& Ors.") when full party list isn't entered
    shortCausePetitionerSuffix: z.enum(["", "& Anr.", "& Ors."]).default(""),
    shortCauseRespondentSuffix: z.enum(["", "& Anr.", "& Ors."]).default(""),
    // Custom court phrase overrides when forumPreset === "Custom"
    salutationHonorific: z.enum(["Hon'ble", "Ld.", "custom"]).default("Hon'ble"),
    salutationHonorificCustom: z.string().default(""),
    forumNoun: z.enum(["Court", "Tribunal", "Commission", "Authority", "Ombudsman", "Bench", "Arbitral Tribunal", "custom"]).default("Court"),
    forumNounCustom: z.string().default(""),
    petitionerNoun: z.string().default("Petitioner"),
    respondentNoun: z.string().default("Respondent"),
    // Annexure numbering (sole Respondent -> R-, multi-respondent -> R1-/R2-, etc.)
    annexureSeries: z.enum(["P", "A", "R", "R-num", "RJ", "numeric", "alpha", "custom"]).default("R"),
    annexureRespondentNo: z.number().int().min(1).default(1),
    annexureCustomPrefix: z.string().default(""),
    annexureStartNumber: z.number().int().min(1).default(1),
    annexureSeriesManuallySet: z.boolean().default(false),
    // IA / CM / MA specific fields
    applicationTerm: z.enum(["IA", "CM", "MA", "custom"]).default("IA"),
    applicationTermCustom: z.string().default(""),
    iaTitle: z.string().default(""),
    iaProvision: z.string().default(""),
    iaPara1Custom: z.string().default(""),
    iaPara2: z.string().default(""),
    // Counter-Affidavit / Rejoinder toggles
    includeStandardBody: z.boolean().default(true),
    includeParaWise: z.boolean().default(true),
    // Optional Prayers block (always on for IA; opt-in for Counter/Rejoinder/Additional Affidavit/Written Submissions)
    includePrayers: z.boolean().optional(),
    // Written Submissions / Additional Affidavit optional sections
    includeListOfDates: z.boolean().default(false),
    includeAuthorities: z.boolean().default(false),
    // Main structured body rows (Standard/Preliminary Submissions, IA Grounds, Averments, Written Submissions)
    // Uses LodTableItem shape so headings + inline annexures + live badges work natively!
    bodyRows: z.array(lodTableItemSchema).default(() => [lodTableItemSchema.parse({})]),
    // Para-wise Reply / Para-wise Rejoinder rows (uses `date` slot as Para Reference e.g. "Para 1", "Ground A")
    paraWiseRows: z.array(lodTableItemSchema).default(() => []),
    // Prayers (for IA; optional for Counter-Affidavit / Rejoinder / Additional Affidavit / Written Submissions)
    prayers: z.array(aamTableItemSchema).default(() => []),
    // Compilation of Authorities (for Written Submissions, with optional PDF per judgment)
    authorities: z.array(z.object({
      id: z.string().default(() => `auth_${Math.random().toString(36).slice(2, 10)}`),
      citation: z.string().default(""),
      proposition: z.string().default(""),
      file: z.any().optional(),
      filePath: z.string().optional(),
    })).default([]),
    // Accompanying auto-triggered Exemption from Official Translation IA
    exemptOtActive: z.boolean().default(false),
    exemptOtUserReason: z.string().default(""),
    // Optional Index / Vakalatnama / Court Fee / Proof of Service / Signed Filing uploads for PDF Paperbook
    includeVakalatnama: z.boolean().default(false),
    includeCourtFee: z.boolean().optional(),
    uploads: z.object({
      signedMain: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      signedAffidavit: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      otSignedAffidavit: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      proofOfService: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      courtFee: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
      signedVakalatnama: collyDocumentSchema.pick({ file: true, filePath: true }).default({}),
    }).default({}),
  }).default({}),

  // PDF Generation Dialog state
  pdfMergeItems: z.array(pdfMergeItemSchema).optional(),

  // Legacy fields to be removed, kept for compatibility during transition
  caseTitle: z.string().default("").optional(),
  impugnedOrderDate: z.date().optional(),
});

export type DraftoProject = z.infer<typeof draftoProjectSchema>;
export type AamTableItem = z.infer<typeof aamTableItemSchema>;
export type IaGroundItem = z.infer<typeof iaGroundItemSchema>;
export type LodTableItem = z.infer<typeof lodTableItemSchema>;
export type Annexure = z.infer<typeof annexureSchema>;
export type IaAnnexure = z.infer<typeof iaAnnexureSchema>;
export type VaadiTableItem = z.infer<typeof vaadiTableItemSchema>;
export type ImpugnedOrder = z.infer<typeof impugnedOrderSchema>;
export type CustomIa = z.infer<typeof customIaSchema>;
export type PdfMergeItem = z.infer<typeof pdfMergeItemSchema>;
    

    

    




