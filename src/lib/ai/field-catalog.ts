// ── Drafto AI knowledge: the field catalog ───────────────────────────────────
// A curated, safety-bounded map of the form fields the AI assistant is allowed
// to fill. This is deliberately hand-authored rather than auto-derived from the
// Zod schema: it doubles as (a) the human-readable map injected into the LLM
// system prompt and (b) the allow-list + type rules used to validate anything
// the LLM proposes before it can touch the form. The assistant can ONLY target
// paths that appear here, which keeps file attachments, IDs and other delicate
// state out of reach.
//
// Coverage policy: the catalog covers EVERY user-editable field in the Drafto
// project, across all tabs. The only deliberate exclusions are:
//   • advocate.aorName / advocate.aorCode — set once in Settings → User Defaults
//     and auto-filled into every project; the assistant must never touch them.
//   • File attachments (annexure files, receipt files, the appendix file, the
//     pdfMergeItems list) — the assistant identifies documents via the separate
//     "documents" map; it cannot set File objects or disk paths.
//   • Auto-generated list-row `id`s and legacy/compat fields.

import { checklistQueries } from "@/lib/checklist-queries";

export type FieldKind = "text" | "longtext" | "enum" | "date" | "boolean" | "number";

// One column of a list item. A leaf is normally a scalar (text/enum/date/…),
// but when `itemFields` is present the column is itself a nested list of rows
// (e.g. the petitioners inside one common-order party group). `kind` is ignored
// for nested-list leaves.
export interface LeafField {
  key: string; // sub-key within a list item; "" for a top-level scalar
  label: string;
  kind: FieldKind;
  enumValues?: readonly string[];
  description?: string;
  // Present iff this column is a nested list; describes the shape of each sub-row.
  itemFields?: LeafField[];
}

export interface CatalogEntry {
  path: string; // dot-path into the form (the array path itself, for lists)
  tab: string;
  label: string;
  description: string;
  isList: boolean;
  // Scalar entries:
  kind?: FieldKind;
  enumValues?: readonly string[];
  // List entries — the shape of each row:
  itemFields?: LeafField[];
}

const PARTY_FIELDS: LeafField[] = [
  { key: "name", label: "Name", kind: "text" },
  { key: "address", label: "Address", kind: "longtext" },
  {
    key: "positionInEarlierCourt",
    label: "Designation in the court below, WITH the number",
    kind: "text",
    description:
      "The party's exact numbered designation in the court below — e.g. \"Petitioner No. 1\", \"Petitioner No. 2\", \"Respondent No. 3\". Take the number from the source's memo of parties / cause title; the first petitioner is \"Petitioner No. 1\", the second \"Petitioner No. 2\", and so on. Never write just \"Petitioner\" or \"Respondent\" without the number.",
  },
  { key: "isProforma", label: "Proforma Respondent (respondents only)", kind: "boolean" },
  // PIL-only Petitioner particulars (Order XXXVIII Rule 12(1)(d))
  { key: "phone", label: "Phone (PIL petitioner)", kind: "text" },
  { key: "email", label: "Email (PIL petitioner)", kind: "text" },
  { key: "aadhaar", label: "Aadhaar No. (PIL petitioner)", kind: "text" },
  { key: "pan", label: "PAN (PIL petitioner)", kind: "text" },
  { key: "cin", label: "CIN (PIL company petitioner)", kind: "text" },
  { key: "occupation", label: "Occupation (PIL petitioner)", kind: "text" },
  { key: "annualIncome", label: "Annual Income (PIL petitioner)", kind: "text" },
];

// A bare one-column "particulars" list row, reused by Grounds-style tables.
const PARTICULARS_FIELDS: LeafField[] = [{ key: "particulars", label: "Particulars", kind: "longtext" }];

// IA / CM / MA ground row that may carry IA-specific annexures.
const IA_GROUND_FIELDS: LeafField[] = [
  { key: "particulars", label: "Ground paragraph", kind: "longtext" },
  {
    key: "annexures",
    label: "IA Annexures attached to this ground (optional)",
    kind: "longtext",
    itemFields: [
      { key: "title", label: "Annexure description/title", kind: "text" },
      { key: "date", label: "Annexure date (free text)", kind: "text" },
    ],
  },
];

const DEPONENT_ROLES = [
  "Petitioner",
  "Petitioner No. 1",
  "Pairokar of the Petitioner",
  "Pairokar of the Petitioner No. 1",
  "Authorised Representative of the Petitioner",
  "Authorised Representative of Petitioner No. 1",
  "Legal Guardian of the Petitioner",
  "Legal Guardian of Petitioner No. 1",
  "Power of Attorney Holder of the Petitioner",
  "Power of Attorney Holder of Petitioner No. 1",
] as const;

const BASE_CATALOG: CatalogEntry[] = [
  // ── Preliminary tab ──
  {
    path: "caseType",
    tab: "Preliminary",
    label: "Case type",
    description: "Whether this is a Civil or Criminal SLP.",
    isList: false,
    kind: "enum",
    enumValues: ["Civil", "Criminal"],
  },
  {
    path: "petitioners",
    tab: "Preliminary",
    label: "Petitioners",
    description: "The party/parties filing the SLP, in order.",
    isList: true,
    itemFields: PARTY_FIELDS,
  },
  {
    path: "respondents",
    tab: "Preliminary",
    label: "Respondents",
    description: "The opposing party/parties, in order.",
    isList: true,
    itemFields: PARTY_FIELDS,
  },
  {
    path: "isCommonOrder",
    tab: "Preliminary",
    label: "Impugned order is a common order",
    description:
      "Set true when the single impugned order disposed of multiple petitions/cases together. When true, fill commonOrderParties with the per-case party groups.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "commonOrderParties",
    tab: "Preliminary",
    label: "Common-order party groups",
    description:
      "Used only when isCommonOrder is true. One group per case that the common order disposed of, each with its own case number and its own petitioners/respondents.",
    isList: true,
    itemFields: [
      { key: "caseNumber", label: "Case number in the court below", kind: "text" },
      { key: "petitioners", label: "Petitioners in this case", kind: "text", itemFields: PARTY_FIELDS },
      { key: "respondents", label: "Respondents in this case", kind: "text", itemFields: PARTY_FIELDS },
    ],
  },
  {
    path: "impugnedOrders",
    tab: "Preliminary",
    label: "Impugned order(s)",
    description: "The order(s) being challenged in this SLP.",
    isList: true,
    itemFields: [
      { key: "type", label: "Order type", kind: "enum", enumValues: ["Final Judgment and Order", "Final Order", "Interim Order"] },
      { key: "date", label: "Date of the order (ISO yyyy-mm-dd)", kind: "date" },
      { key: "caseNumber", label: "Case number in the court below", kind: "text" },
      { key: "court", label: "Court that passed the order", kind: "text" },
      {
        key: "customCourt",
        label: "Custom court name",
        kind: "text",
        description: "A free-text court name, used only when the court isn't one of the standard preset courts.",
      },
      { key: "effect", label: "Effect of the order (one-line gist)", kind: "longtext" },
    ],
  },
  {
    path: "intraCourtAppealStatus",
    tab: "Preliminary",
    label: "Intra-court appeal status",
    description:
      "Whether an intra-court appeal (e.g. Letters Patent Appeal) lies against the impugned order. Use \"no_appeal_lies\" if no such appeal lies, \"appeal_lies_but\" if one lies but is not being pursued (then fill the reason), or leave empty if not applicable.",
    isList: false,
    kind: "enum",
    enumValues: ["", "no_appeal_lies", "appeal_lies_but"],
  },
  {
    path: "intraCourtAppealReason",
    tab: "Preliminary",
    label: "Intra-court appeal reason",
    description: "Explanation, used when intraCourtAppealStatus is \"appeal_lies_but\".",
    isList: false,
    kind: "longtext",
  },
  {
    path: "para1BContent",
    tab: "Preliminary",
    label: "Para 1B contents",
    description: "Optional free-text contents for Para 1B of the petition, added directly below Para 1A. Leave empty if not needed.",
    isList: false,
    kind: "longtext",
  },
  {
    path: "appeal.provision",
    tab: "Preliminary",
    label: "Statutory Appeal provision preset ID (SC Appeal only)",
    description: "Preset ID from appeal-provisions.ts (e.g. 'ibc-62', 'electricity-125', 'consumer-67', 'ngt-22', 'sebi-15z', 'aft-30', 'other'). Use 'other' with appeal.provisionCustom for custom provisions.",
    isList: false,
    kind: "text",
  },
  {
    path: "appeal.provisionCustom",
    tab: "Preliminary",
    label: "Statutory Appeal custom provision text (SC Appeal only)",
    description: "Full statutory provision wording when appeal.provision is 'other' (e.g. 'Section 130E of the Customs Act, 1962').",
    isList: false,
    kind: "text",
  },
  {
    path: "vakalatnamaWithBoardResolution",
    tab: "Preliminary",
    label: "Vakalatnama includes Board Resolution",
    description: "Set true when a Board Resolution is filed along with the Vakalatnama.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "vakalatnamaWithAuthorityLetter",
    tab: "Preliminary",
    label: "Vakalatnama includes Authority Letter",
    description: "Set true when an Authority Letter is filed along with the Vakalatnama.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "splitSynopsisAndLod",
    tab: "Petition",
    label: "Start List of Dates on a fresh page",
    description: "Whether the List of Dates starts on a new page after the Synopsis.",
    isList: false,
    kind: "boolean",
  },
  { path: "advocate.filingPlace", tab: "Preliminary", label: "Filing place", description: "Usually New Delhi.", isList: false, kind: "text" },
  { path: "advocate.filingDate", tab: "Preliminary", label: "Filing date (ISO yyyy-mm-dd)", description: "Date the petition is filed.", isList: false, kind: "date" },
  {
    path: "advocate.wantsDrawnBy",
    tab: "Preliminary",
    label: "Show a \"Drawn by\" advocate",
    description: "Set true when a separate \"Drawn by\" advocate should appear on the petition.",
    isList: false,
    kind: "boolean",
  },
  { path: "advocate.drawnByName", tab: "Preliminary", label: "\"Drawn by\" advocate name", description: "", isList: false, kind: "text" },
  { path: "advocate.drawnByDate", tab: "Preliminary", label: "\"Drawn by\" date (ISO yyyy-mm-dd)", description: "", isList: false, kind: "date" },
  { path: "advocate.drawnByPlace", tab: "Preliminary", label: "\"Drawn by\" place", description: "Usually New Delhi.", isList: false, kind: "text" },
  {
    path: "advocate.wantsSettledBy",
    tab: "Preliminary",
    label: "Show a \"Settled by\" advocate",
    description: "Set true when a separate \"Settled by\" advocate (e.g. a Senior Advocate) should appear on the petition.",
    isList: false,
    kind: "boolean",
  },
  { path: "advocate.settledByName", tab: "Preliminary", label: "\"Settled by\" advocate name", description: "", isList: false, kind: "text" },
  { path: "advocate.settledByDate", tab: "Preliminary", label: "\"Settled by\" date (ISO yyyy-mm-dd)", description: "", isList: false, kind: "date" },
  { path: "advocate.settledByPlace", tab: "Preliminary", label: "\"Settled by\" place", description: "Usually New Delhi.", isList: false, kind: "text" },
  { path: "deponent.name", tab: "Preliminary", label: "Deponent name", description: "Person swearing the affidavit.", isList: false, kind: "text" },
  { path: "deponent.fatherName", tab: "Preliminary", label: "Deponent's father/husband name", description: "", isList: false, kind: "text" },
  { path: "deponent.address", tab: "Preliminary", label: "Deponent address", description: "", isList: false, kind: "longtext" },
  { path: "deponent.location", tab: "Preliminary", label: "Deponent location", description: "The place at which the affidavit is sworn/verified.", isList: false, kind: "text" },
  { path: "deponent.age", tab: "Preliminary", label: "Deponent age", description: "", isList: false, kind: "text" },
  {
    path: "deponent.relationship",
    tab: "Preliminary",
    label: "Deponent relationship",
    description: "Relationship phrasing used in the affidavit.",
    isList: false,
    kind: "enum",
    enumValues: ["son of", "daughter of", "wife of", "husband of"],
  },
  {
    path: "deponent.role",
    tab: "Preliminary",
    label: "Deponent role",
    description: "The deponent's capacity in which the affidavit is sworn.",
    isList: false,
    kind: "enum",
    enumValues: DEPONENT_ROLES,
  },

  // ── Petition tab ──
  {
    path: "synopsis",
    tab: "Petition",
    label: "Synopsis",
    description: "The narrative synopsis of the case.",
    isList: false,
    kind: "longtext",
  },
  {
    path: "listOfDates",
    tab: "Petition",
    label: "List of Dates & Events",
    description: "Chronological table of events. Each row is one event.",
    isList: true,
    itemFields: [
      { key: "date", label: "Date (free text, e.g. 12.03.2021)", kind: "text" },
      { key: "event", label: "Particulars of the event", kind: "longtext" },
      { key: "isHeading", label: "This row is a heading (not an event)", kind: "boolean" },
      { key: "heading", label: "Heading text (heading rows only)", kind: "text" },
      {
        key: "annexures",
        label: "Annexure(s) for this event",
        kind: "longtext",
        description:
          "Annexure(s) tied to this event. Put each annexure's DESCRIPTION here, NOT in the event/particulars text. This describes the annexure only — it does not attach a file (use drafto_attach_file / drafto_attach_annexure_pdf to attach PDFs).",
        itemFields: [
          { key: "title", label: "Annexure description/title", kind: "longtext" },
          { key: "date", label: "Annexure date (free text, e.g. 12.03.2021)", kind: "text" },
          { key: "copyType", label: "Copy type", kind: "enum", enumValues: ["true copy", "typed copy", "true and typed copy", "translated copy", "true and translated copy"] },
          { key: "customText", label: "Extra custom text (optional)", kind: "longtext" },
          { key: "isAdditionalDocument", label: "Additional Document (not before the court below)", kind: "boolean" },
          { key: "isImpugnedOrder", label: "Impugned Order annexure (WP/PIL)", kind: "boolean" },
        ],
      },
    ],
  },
  {
    path: "questionsOfLaw",
    tab: "Petition",
    label: "Questions of Law",
    description: "Substantial questions of law raised. One per row.",
    isList: true,
    itemFields: [{ key: "particulars", label: "Question of law", kind: "longtext" }],
  },
  {
    path: "grounds",
    tab: "Petition",
    label: "Grounds",
    description: "Grounds for the SLP. One per row. A row may instead be a heading that groups the grounds below it — see isHeading.",
    isList: true,
    itemFields: [
      { key: "particulars", label: "Ground", kind: "longtext" },
      {
        key: "isHeading",
        label: "This row is a heading, not a ground",
        kind: "boolean",
        description:
          "A heading groups the grounds that follow it (\"ON LIMITATION\", \"ON MERITS\"). Set true and put the title in `heading`, leaving `particulars` empty. Headings take no letter of their own. Carry any heading rows already in the list through unchanged when rewriting the grounds.",
      },
      { key: "heading", label: "Heading text (heading rows only)", kind: "text" },
    ],
  },
  {
    path: "wantsInterimRelief",
    tab: "Petition",
    label: "Seeks interim relief",
    description: "Whether the petition prays for interim relief. Set true when drafting interim-relief grounds/prayers.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "interimReliefGrounds",
    tab: "Petition",
    label: "Interim Relief — Grounds",
    description: "Grounds for seeking interim relief (prima facie case, balance of convenience, irreparable injury, etc.). One per row.",
    isList: true,
    itemFields: [{ key: "particulars", label: "Ground for interim relief", kind: "longtext" }],
  },
  {
    path: "interimReliefPrayers",
    tab: "Petition",
    label: "Interim Relief — Prayers",
    description: "The interim relief(s) prayed for. One per row.",
    isList: true,
    itemFields: [{ key: "particulars", label: "Interim relief prayer", kind: "longtext" }],
  },
  {
    path: "appeal.prayers",
    tab: "Petition",
    label: "Appeal — Main Prayers",
    description: "Main prayers in a Supreme Court Statutory Appeal (Para 6). One prayer clause per row (a., b., c. ...).",
    isList: true,
    itemFields: [{ key: "particulars", label: "Prayer clause", kind: "longtext" }],
  },
  // Appendix (rendered on the Petition tab)
  {
    path: "wantsAppendix",
    tab: "Petition",
    label: "Include an Appendix",
    description: "Whether the petition includes an Appendix (statutory provisions, judgments, or other material).",
    isList: false,
    kind: "boolean",
  },
  {
    path: "appendixItems",
    tab: "Petition",
    label: "Appendix documents",
    description:
      "The documents attached as an Appendix — statutory provisions, judgments, or anything else. One row per document; each becomes its own Index entry (Appendix-A, Appendix-B …). Uploaded PDFs are attached by the user; only the typed-out text can be filled in here.",
    isList: true,
    itemFields: [
      {
        key: "kind",
        label: "What the document is",
        kind: "enum",
        enumValues: ["provisions", "judgment", "custom"] as const,
      },
      {
        key: "description",
        label: "Description",
        kind: "text",
        description:
          "The Act/Rules for provisions, the case name and citation for a judgment, or a short description for anything else.",
      },
      {
        key: "useManual",
        label: "Typed out rather than uploaded",
        kind: "boolean",
        description:
          "Only for provisions and other material. A judgment is always filed as a copy of the court's document, so it must be uploaded — leave this false for a judgment.",
      },
      { key: "manualEntry", label: "Appendix text (when typed out)", kind: "longtext" },
      { key: "indexTextOverride", label: "Custom Index wording override (optional)", kind: "text" },
    ],
  },
  {
    path: "wp.annexureMode",
    tab: "Petition",
    label: "Annexure storage mode (Appeal / SC WP / DHC WP)",
    description: "Whether annexures are attached to List of Dates ('lod', default) or directly to Facts rows ('facts').",
    isList: false,
    kind: "enum",
    enumValues: ["lod", "facts"],
  },
  {
    path: "wp.facts",
    tab: "Petition",
    label: "Facts narrative HTML (Appeal / SC WP / PIL)",
    description: "Rich-text Facts section HTML (used in SC Appeal, SC Writ Petition, and SC PIL).",
    isList: false,
    kind: "longtext",
  },
  {
    path: "wp.factsRows",
    tab: "Petition",
    label: "Facts Table Rows (Appeal / SC WP / PIL)",
    description: "Facts section stored as structured rows (one paragraph per row in `event`, or heading with `isHeading: true` + `heading`), with optional `annexures`.",
    isList: true,
    itemFields: [
      { key: "event", label: "Fact paragraph text", kind: "longtext" },
      { key: "isHeading", label: "This row is a heading", kind: "boolean" },
      { key: "heading", label: "Heading text", kind: "text" },
      {
        key: "annexures",
        label: "Annexure(s) for this fact paragraph",
        kind: "longtext",
        itemFields: [
          { key: "title", label: "Annexure description/title", kind: "longtext" },
          { key: "date", label: "Annexure date (free text)", kind: "text" },
          { key: "copyType", label: "Copy type", kind: "enum", enumValues: ["true copy", "typed copy", "true and typed copy", "translated copy", "true and translated copy"] },
          { key: "customText", label: "Extra custom text (optional)", kind: "longtext" },
          { key: "isAdditionalDocument", label: "Additional Document", kind: "boolean" },
          { key: "isImpugnedOrder", label: "Impugned Order", kind: "boolean" },
        ],
      },
    ],
  },
  {
    path: "wp.reliefs",
    tab: "Petition",
    label: "Writ Petition Reliefs / Prayers (SC WP / PIL)",
    description: "Main reliefs / prayers for Supreme Court Writ Petition (Article 32) or PIL. One prayer per row.",
    isList: true,
    itemFields: [{ key: "particulars", label: "Relief / Prayer", kind: "longtext" }],
  },
  // Declarations (rendered on the Petition tab)
  {
    path: "declarations.noOtherSLPFiled",
    tab: "Petition",
    label: "Declaration: no other SLP filed",
    description: "Declares that no other SLP/petition has been filed against the impugned order.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "declarations.annexuresTrueCopies",
    tab: "Petition",
    label: "Declaration: annexures are true copies",
    description: "Declares that the annexures are true copies of the documents on the record of the court below.",
    isList: false,
    kind: "boolean",
  },
  // AOR Certificate (rendered on the Petition tab)
  {
    path: "aorCertificate.confinedToPleadings",
    tab: "Petition",
    label: "AoR certificate: confined to pleadings",
    description: "Certifies that the SLP is confined to the pleadings before the court below.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "aorCertificate.annexuresNecessary",
    tab: "Petition",
    label: "AoR certificate: annexures necessary",
    description: "Certifies that the annexures are necessary for the petition.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "aorCertificate.basedOnInstructions",
    tab: "Petition",
    label: "AoR certificate: based on instructions",
    description: "Certifies that the SLP is based on the instructions given by the client.",
    isList: false,
    kind: "boolean",
  },

  // ── Applications (IAs) tab ──
  {
    path: "standardIas.condonationOfDelay.active",
    tab: "Applications",
    label: "IA: Condonation of delay — active",
    description: "Set true to include an application for condonation of delay (when the SLP is time-barred).",
    isList: false,
    kind: "boolean",
  },
  {
    path: "standardIas.condonationOfDelay.delayDays",
    tab: "Applications",
    label: "Condonation of delay — number of days",
    description: "The number of days of delay to be condoned.",
    isList: false,
    kind: "number",
  },
  {
    path: "standardIas.condonationOfDelay.grounds",
    tab: "Applications",
    label: "Condonation of delay — grounds",
    description: "Grounds explaining/justifying the delay. One per row.",
    isList: true,
    itemFields: IA_GROUND_FIELDS,
  },
  {
    path: "standardIas.condonationOfDelayInRefiling.active",
    tab: "Applications",
    label: "IA: Condonation of delay in refiling — active",
    description: "Set true to include an application for condonation of delay in refiling.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "standardIas.condonationOfDelayInRefiling.delayDays",
    tab: "Applications",
    label: "Condonation of delay in refiling — number of days",
    description: "The number of days of delay in refiling to be condoned.",
    isList: false,
    kind: "text",
  },
  {
    path: "standardIas.condonationOfDelayInRefiling.grounds",
    tab: "Applications",
    label: "Condonation of delay in refiling — grounds",
    description: "Grounds explaining/justifying the delay in refiling. One per row.",
    isList: true,
    itemFields: IA_GROUND_FIELDS,
  },
  {
    path: "standardIas.additionalDocuments",
    tab: "Applications",
    label: "IA: Additional documents — active",
    description: "Set true to include an application for permission to file additional documents.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "standardIas.additionalDocumentsGrounds",
    tab: "Applications",
    label: "Additional documents — grounds",
    description: "Grounds for seeking to file additional documents. One per row.",
    isList: true,
    itemFields: PARTICULARS_FIELDS,
  },
  {
    path: "standardIas.exemptionCertifiedCopy.active",
    tab: "Applications",
    label: "IA: Exemption from filing certified copy — active",
    description: "Set true to include an application for exemption from filing the certified copy of the impugned order.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "standardIas.exemptionCertifiedCopy.hasApplied",
    tab: "Applications",
    label: "Certified copy — has been applied for?",
    description: "Whether the certified copy has already been applied for.",
    isList: false,
    kind: "enum",
    enumValues: ["yes", "no"],
  },
  {
    path: "standardIas.exemptionCertifiedCopy.receiptDate",
    tab: "Applications",
    label: "Certified copy — application receipt date (ISO yyyy-mm-dd)",
    description: "Date on the receipt for applying for the certified copy (used when hasApplied is \"yes\").",
    isList: false,
    kind: "date",
  },
  {
    path: "standardIas.exemptionCertifiedCopy.reasonForNotApplying",
    tab: "Applications",
    label: "Certified copy — reason for not applying",
    description: "Reason the certified copy was not applied for (used when hasApplied is \"no\").",
    isList: false,
    kind: "longtext",
  },
  {
    path: "standardIas.exemptionOfficialTranslation.active",
    tab: "Applications",
    label: "IA: Exemption from filing official translation — active",
    description: "Set true to include an application for exemption from filing the official translation of vernacular documents.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "standardIas.exemptionOfficialTranslation.userReason",
    tab: "Applications",
    label: "Official translation exemption — reason (optional)",
    description: "Optional user-entered reason for not obtaining the official translation; inserted into the application's second paragraph. (The list of translated annexures is filled automatically.)",
    isList: false,
    kind: "longtext",
  },
  {
    path: "standardIas.exemptionFromSurrendering.active",
    tab: "Applications",
    label: "IA: Exemption from surrendering — active",
    description: "Set true to include an application for exemption from surrendering (in criminal matters involving conviction).",
    isList: false,
    kind: "boolean",
  },
  {
    path: "standardIas.exemptionFromSurrendering.grounds",
    tab: "Applications",
    label: "Exemption from surrendering — grounds",
    description: "Grounds for seeking exemption from surrendering. One per row.",
    isList: true,
    itemFields: IA_GROUND_FIELDS,
  },
  {
    path: "standardIas.suspensionOfSentence.active",
    tab: "Applications",
    label: "IA: Suspension of sentence — active",
    description: "Set true to include an application for suspension of sentence (in criminal appeals).",
    isList: false,
    kind: "boolean",
  },
  {
    path: "standardIas.suspensionOfSentence.grounds",
    tab: "Applications",
    label: "Suspension of sentence — grounds",
    description: "Grounds for seeking suspension of sentence. One per row.",
    isList: true,
    itemFields: IA_GROUND_FIELDS,
  },
  {
    path: "pil.injuryToPublic",
    tab: "Petition",
    label: "Nature of injury to the public (PIL)",
    description: "For Writ Petition (PIL) only: nature of injury caused or likely to be caused to the public.",
    isList: false,
    kind: "longtext",
  },
  {
    path: "customIas",
    tab: "Applications",
    label: "Custom applications (IAs)",
    description: "Bespoke interlocutory applications beyond the standard ones. Each has a title, a para2 continuation, its own grounds, and its own prayers.",
    isList: true,
    itemFields: [
      { key: "title", label: "Application title (e.g. \"Application for ...\")", kind: "text" },
      { key: "para2", label: "Continuation of Para 2 (\"The present application is being filed by the Petitioner ...\")", kind: "longtext" },
      { key: "grounds", label: "Grounds", kind: "longtext", itemFields: IA_GROUND_FIELDS },
      { key: "prayers", label: "Prayers", kind: "longtext", itemFields: PARTICULARS_FIELDS },
    ],
  },
  {
    path: "ias",
    tab: "Applications",
    label: "Other applications (name + prayer)",
    description: "Simple additional applications listed by name and prayer.",
    isList: true,
    itemFields: [
      { key: "name", label: "Application name", kind: "text" },
      { key: "prayer", label: "Prayer", kind: "longtext" },
    ],
  },

  // ── Listing Proforma tab ──
  { path: "listingProforma.general.petitionerPhone", tab: "Listing Proforma", label: "Petitioner phone", description: "", isList: false, kind: "text" },
  { path: "listingProforma.general.petitionerEmail", tab: "Listing Proforma", label: "Petitioner email", description: "", isList: false, kind: "text" },
  { path: "listingProforma.general.respondentPhone", tab: "Listing Proforma", label: "Respondent phone", description: "", isList: false, kind: "text" },
  { path: "listingProforma.general.respondentEmail", tab: "Listing Proforma", label: "Respondent email", description: "", isList: false, kind: "text" },
  { path: "listingProforma.general.mainCategory", tab: "Listing Proforma", label: "Main category", description: "Subject-matter category.", isList: false, kind: "text" },
  { path: "listingProforma.general.subCategory", tab: "Listing Proforma", label: "Sub-category", description: "", isList: false, kind: "text" },
  {
    path: "listingProforma.general.specialCategory",
    tab: "Listing Proforma",
    label: "Special category",
    description: "Special listing category, if any.",
    isList: false,
    kind: "enum",
    enumValues: ["N.A.", "Death Penalty", "Habeas Corpus", "Demolition of Property", "Eviction", "Bail or Anticipatory Bail"],
  },
  { path: "listingProforma.general.notToListBefore", tab: "Listing Proforma", label: "Not to be listed before", description: "Any Bench/Judge before whom the matter should not be listed (else N.A.).", isList: false, kind: "text" },
  { path: "listingProforma.general.judgesPassedImpugned", tab: "Listing Proforma", label: "Judge(s) who passed the impugned order", description: "", isList: false, kind: "text" },
  { path: "listingProforma.general.similarDisposed", tab: "Listing Proforma", label: "Similar matters disposed of", description: "Particulars of similar/identical matters already disposed of (else N.A.).", isList: false, kind: "text" },
  { path: "listingProforma.general.similarPending", tab: "Listing Proforma", label: "Similar matters pending", description: "Particulars of similar/identical matters pending (else N.A.).", isList: false, kind: "text" },
  { path: "listingProforma.general.litigationOnSamePoint", tab: "Listing Proforma", label: "Litigation on the same point", description: "Any other litigation on the same point of law (else N.A.).", isList: false, kind: "text" },
  {
    path: "listingProforma.legalProvisions",
    tab: "Listing Proforma",
    label: "Legal provisions involved",
    description: "The Acts/Rules and sections involved in the matter. One per row.",
    isList: true,
    itemFields: [
      { key: "type", label: "Type", kind: "enum", enumValues: ["Central Act", "Central Rule", "State Act", "State Rule"] },
      { key: "act", label: "Act / Rule name", kind: "text" },
      { key: "section", label: "Section / Rule number", kind: "text" },
    ],
  },
  {
    path: "listingProforma.specialCategories.surrenderStatus",
    tab: "Listing Proforma",
    label: "Surrender status",
    description: "In criminal matters, whether the petitioner has surrendered.",
    isList: false,
    kind: "enum",
    enumValues: ["N.A.", "Has Surrendered", "Has Not Surrendered"],
  },
  { path: "listingProforma.specialCategories.firNoAndDate", tab: "Listing Proforma", label: "FIR number and date", description: "Else N.A.", isList: false, kind: "text" },
  { path: "listingProforma.specialCategories.policeStation", tab: "Listing Proforma", label: "Police station", description: "Else N.A.", isList: false, kind: "text" },
  { path: "listingProforma.specialCategories.sentenceAwarded", tab: "Listing Proforma", label: "Sentence awarded", description: "Else N.A.", isList: false, kind: "text" },
  { path: "listingProforma.specialCategories.sentenceUndergone", tab: "Listing Proforma", label: "Sentence undergone", description: "Else N.A.", isList: false, kind: "text" },
  { path: "listingProforma.specialCategories.taxEffect", tab: "Listing Proforma", label: "Tax effect", description: "Else N.A.", isList: false, kind: "text" },
  { path: "listingProforma.specialCategories.vehicleNo", tab: "Listing Proforma", label: "Vehicle number", description: "Else N.A.", isList: false, kind: "text" },
  { path: "listingProforma.specialCategories.landAcqS4", tab: "Listing Proforma", label: "Land acquisition — Section 4 notification date", description: "Else N.A.", isList: false, kind: "text" },
  { path: "listingProforma.specialCategories.landAcqS6", tab: "Listing Proforma", label: "Land acquisition — Section 6 declaration date", description: "Else N.A.", isList: false, kind: "text" },
  { path: "listingProforma.specialCategories.landAcqS17", tab: "Listing Proforma", label: "Land acquisition — Section 17 (urgency) date", description: "Else N.A.", isList: false, kind: "text" },
  { path: "listingProforma.specialCategories.petitionerCategories.senior", tab: "Listing Proforma", label: "Petitioner is a senior citizen", description: "", isList: false, kind: "boolean" },
  { path: "listingProforma.specialCategories.petitionerCategories.scst", tab: "Listing Proforma", label: "Petitioner is SC/ST", description: "", isList: false, kind: "boolean" },
  { path: "listingProforma.specialCategories.petitionerCategories.woman", tab: "Listing Proforma", label: "Petitioner is a woman", description: "", isList: false, kind: "boolean" },
  { path: "listingProforma.specialCategories.petitionerCategories.disabled", tab: "Listing Proforma", label: "Petitioner is disabled", description: "", isList: false, kind: "boolean" },
  { path: "listingProforma.specialCategories.petitionerCategories.legalaid", tab: "Listing Proforma", label: "Petitioner is on legal aid", description: "", isList: false, kind: "boolean" },
  { path: "listingProforma.specialCategories.petitionerCategories.custody", tab: "Listing Proforma", label: "Petitioner is in custody", description: "", isList: false, kind: "boolean" },
  {
    path: "listingProforma.specialCategories.earlierCaseSameParties",
    tab: "Listing Proforma",
    label: "Earlier case between the same parties",
    description: "Whether there is an earlier case between the same parties.",
    isList: false,
    kind: "enum",
    enumValues: ["Yes", "No"],
  },
  { path: "listingProforma.specialCategories.firAndCaseParticulars", tab: "Listing Proforma", label: "FIR and case particulars", description: "Else N.A.", isList: false, kind: "longtext" },
  { path: "listingProforma.specialCategories.bailApplicationHistory", tab: "Listing Proforma", label: "Bail application history", description: "Else N.A.", isList: false, kind: "longtext" },
];

// ── Checklist tab ─────────────────────────────────────────────────────────────
// Generated from the canonical 15-point checklist so the labels stay in sync with
// the UI. Display-only lead-in rows (e.g. the PIL preamble) carry no answer field
// and are excluded.
const CHECKLIST_ENTRIES: CatalogEntry[] = [
  ...checklistQueries.filter((q) => !q.header).map((q) => ({
    path: `checklist.${q.name}`,
    tab: "Checklist",
    label: q.label,
    description: "Advocate's checklist answer (Supreme Court Rules compliance).",
    isList: false,
    kind: "enum" as const,
    enumValues: q.options,
  })),
  {
    path: "checklist.declarationVerified",
    tab: "Checklist",
    label: "Advocate's checklist declaration verified",
    description: "Ticks the mandatory AoR attestation checkbox on the Advocate's Checklist.",
    isList: false,
    kind: "boolean" as const,
  },
];

export const FIELD_CATALOG: CatalogEntry[] = [...BASE_CATALOG, ...CHECKLIST_ENTRIES];

// ── Writ Petition (Delhi HC) catalog ─────────────────────────────────────────
// A separate, WP-shaped field map rendered into the system prompt when the
// project is a writ petition. Shares the project's common fields (parties,
// deponent, synopsis, listOfDates, grounds) but describes them in WP terms, and
// adds the wp.* fields. Exclusions mirror the SLP policy: wp.advocate.* is a
// Settings-driven "Filed by" block (like the AoR fields) and file attachments
// stay out of reach.

export type DraftMode =
  | "SLP"
  | "WritPetitionDHC"
  | "OriginalApplicationCAT"
  | "CustomCourt"
  | "ExistingMatterFiling";

export function draftModeFor(courtType?: string): DraftMode {
  if (courtType === "WritPetitionDHC") return "WritPetitionDHC";
  if (courtType === "OriginalApplicationCAT") return "OriginalApplicationCAT";
  if (courtType === "CustomCourt") return "CustomCourt";
  if (courtType === "ExistingMatterFiling") return "ExistingMatterFiling";
  return "SLP";
}

const WP_PARTY_FIELDS: LeafField[] = [
  { key: "name", label: "Name", kind: "text" },
  {
    key: "through",
    label: "\"Through\" service designation (optional)",
    kind: "text",
    description:
      "Shown under the name in the Memo of Parties for parties served through an officer/counsel — e.g. \"Through the Secretary, Ministry of Finance\", \"Through its Standing Counsel\". Leave empty for natural persons.",
  },
  { key: "address", label: "Address", kind: "longtext" },
  { key: "isProforma", label: "Proforma Respondent (respondents only)", kind: "boolean" },
];

const WP_RELIEF_DESCRIPTION =
  "The reliefs prayed for — the single source of truth: the FULL list (residuary included) prints as the lettered reliefs block at the top of the petition, inline in Para 1, AND as the final PRAYERS paragraph. One relief per row, plain prose, NO numbering/lettering (Drafto letters them), but YOU supply each relief's punctuation — \"; and\" after intermediate reliefs, a full stop after the last. The LAST row must be the residuary prayer (\"Pass any such other order(s) as this Hon'ble Court may deem fit…\"). In an Impugned-Order writ, the FIRST relief should seek to quash and set aside the impugned order (cite its annexure, e.g. \"[Annexure P-1]\").";

export const WP_FIELD_CATALOG: CatalogEntry[] = [
  // ── Preliminary tab ──
  {
    path: "caseType",
    tab: "Preliminary",
    label: "Petition type",
    description: "Whether this is a Writ Petition (Civil) or Writ Petition (Criminal).",
    isList: false,
    kind: "enum",
    enumValues: ["Civil", "Criminal"],
  },
  {
    path: "petitioners",
    tab: "Preliminary",
    label: "Petitioners",
    description: "The party/parties filing the writ petition, in order.",
    isList: true,
    itemFields: WP_PARTY_FIELDS,
  },
  {
    path: "respondents",
    tab: "Preliminary",
    label: "Respondents",
    description: "The authorities/parties against whom the writ is sought, in order (government respondents usually carry a \"through\" designation).",
    isList: true,
    itemFields: WP_PARTY_FIELDS,
  },
  {
    path: "wp.articleBasis",
    tab: "Preliminary",
    label: "Constitutional basis",
    description: "The Article(s) of the Constitution under which the writ petition is filed. Use 227 (alone) only for pure supervisory challenges to court/tribunal orders; 226 read with 227 is the safe default when an order is challenged.",
    isList: false,
    kind: "enum",
    enumValues: ["226", "227", "226 read with 227"],
  },
  {
    path: "wp.listingDate",
    tab: "Preliminary",
    label: "Listing date (ISO yyyy-mm-dd)",
    description: "The date the Notice of Motion says the matter is \"likely to be listed on\". Only fill when the user provides it.",
    isList: false,
    kind: "date",
  },
  { path: "advocate.filingPlace", tab: "Preliminary", label: "Filing place", description: "Usually New Delhi.", isList: false, kind: "text" },
  { path: "advocate.filingDate", tab: "Preliminary", label: "Filing date (ISO yyyy-mm-dd)", description: "Date the petition is filed.", isList: false, kind: "date" },
  {
    path: "wp.drawnOnDate",
    tab: "Preliminary",
    label: "Drawn on date (ISO yyyy-mm-dd)",
    description: "Optional. When set, \"Drawn on\" appears above \"Filed on\" in the petition body's Filed-by block only. Fill only when the user provides it.",
    isList: false,
    kind: "date",
  },
  { path: "deponent.name", tab: "Preliminary", label: "Deponent name", description: "Person swearing the affidavit. Defaults to the first Petitioner if left blank.", isList: false, kind: "text" },
  { path: "deponent.fatherName", tab: "Preliminary", label: "Deponent's father/spouse name", description: "", isList: false, kind: "text" },
  { path: "deponent.address", tab: "Preliminary", label: "Deponent address", description: "", isList: false, kind: "longtext" },
  { path: "deponent.age", tab: "Preliminary", label: "Deponent age", description: "", isList: false, kind: "text" },
  {
    path: "deponent.relationship",
    tab: "Preliminary",
    label: "Deponent relationship",
    description: "Relationship phrasing used in the affidavit.",
    isList: false,
    kind: "enum",
    enumValues: ["son of", "daughter of", "wife of", "husband of"],
  },
  {
    path: "deponent.role",
    tab: "Preliminary",
    label: "Deponent capacity",
    description: "The capacity in which the affidavit is sworn — pick a representative capacity (e.g. Authorised Representative) for company/organisation petitioners.",
    isList: false,
    kind: "enum",
    enumValues: DEPONENT_ROLES,
  },
  { path: "vakalatnamaWithBoardResolution", tab: "Preliminary", label: "Vakalatnama includes Board Resolution", description: "", isList: false, kind: "boolean" },
  { path: "vakalatnamaWithAuthorityLetter", tab: "Preliminary", label: "Vakalatnama includes Authority Letter", description: "", isList: false, kind: "boolean" },
  // Delhi HC Practice Direction Disclosures (Note (i)-(ix) beneath Index)
  { path: "wp.indexDisclosures.mainLawPoint", tab: "Preliminary", label: "Index Disclosure (i): Main law point involved", description: "", isList: false, kind: "text" },
  { path: "wp.indexDisclosures.lawPointPageAndPara", tab: "Preliminary", label: "Index Disclosure (i): Page & para reference", description: "", isList: false, kind: "text" },
  { path: "wp.indexDisclosures.relevantStatutes", tab: "Preliminary", label: "Index Disclosure (ii): Relevant statutes & rules", description: "", isList: false, kind: "text" },
  { path: "wp.indexDisclosures.previousCaseDetails", tab: "Preliminary", label: "Index Disclosure (iii): Previous case details", description: "", isList: false, kind: "text" },
  { path: "wp.indexDisclosures.caveatReceived", tab: "Preliminary", label: "Index Disclosure (iv): Caveat received?", description: "", isList: false, kind: "boolean" },
  { path: "wp.indexDisclosures.caveatDetails", tab: "Preliminary", label: "Index Disclosure (iv): Caveat details", description: "", isList: false, kind: "text" },
  { path: "wp.indexDisclosures.hasAlternativeRemedy", tab: "Preliminary", label: "Index Disclosure (v): Alternative remedy exists?", description: "", isList: false, kind: "boolean" },
  { path: "wp.indexDisclosures.alternativeRemedyDetails", tab: "Preliminary", label: "Index Disclosure (v): Alternative remedy explanation", description: "", isList: false, kind: "text" },
  { path: "wp.indexDisclosures.constitutionalValidityChallenged", tab: "Preliminary", label: "Index Disclosure (vi): Constitutional validity challenged?", description: "", isList: false, kind: "boolean" },
  { path: "wp.indexDisclosures.constitutionalValidityDetails", tab: "Preliminary", label: "Index Disclosure (vi): Constitutional validity details", description: "", isList: false, kind: "text" },
  { path: "wp.indexDisclosures.copySuppliedToOfficialRespondents", tab: "Preliminary", label: "Index Disclosure (vii): Advance copy supplied?", description: "", isList: false, kind: "boolean" },
  { path: "wp.indexDisclosures.copySuppliedDetails", tab: "Preliminary", label: "Index Disclosure (vii): Advance service details", description: "", isList: false, kind: "text" },
  { path: "wp.indexDisclosures.mpMlaInvolved", tab: "Preliminary", label: "Index Disclosure (viii): Sitting/former MP/MLA involved?", description: "", isList: false, kind: "boolean" },
  { path: "wp.indexDisclosures.mpMlaDetails", tab: "Preliminary", label: "Index Disclosure (viii): MP/MLA details", description: "", isList: false, kind: "text" },
  { path: "wp.indexDisclosures.hardAndSoftCopySame", tab: "Preliminary", label: "Index Disclosure (ix): Hard & soft copy same", description: "", isList: false, kind: "boolean" },
  { path: "wp.annexureMode", tab: "Petition", label: "Annexure storage mode ('lod' or 'facts')", description: "", isList: false, kind: "enum", enumValues: ["lod", "facts"] },

  // ── Petition tab ──
  {
    path: "synopsis",
    tab: "Petition",
    label: "Synopsis",
    description: "The narrative synopsis of the case.",
    isList: false,
    kind: "longtext",
  },
  {
    path: "listOfDates",
    tab: "Petition",
    label: "List of Dates & Events",
    description:
      "Chronological table of events. Each row is one event. IMPORTANT (WP): the printed List of Dates carries date + particulars ONLY — annexure sentences appear in the FACTS section instead. Attach each annexure's details to its row's annexure entry; never describe an annexure in the Particulars text.",
    isList: true,
    itemFields: [
      { key: "date", label: "Date (free text, e.g. 12.03.2021)", kind: "text" },
      { key: "event", label: "Particulars of the event", kind: "longtext" },
      { key: "isHeading", label: "This row is a heading", kind: "boolean" },
      { key: "heading", label: "Heading text", kind: "text" },
      {
        key: "annexures",
        label: "Annexure(s) for this event",
        kind: "longtext",
        description:
          "Annexure(s) tied to this event. Put each annexure's DESCRIPTION here, NOT in the event/particulars text. This describes the annexure only — it does not attach a file (use drafto_attach_file to attach PDFs).",
        itemFields: [
          { key: "title", label: "Annexure description/title", kind: "longtext" },
          { key: "date", label: "Annexure date (free text, e.g. 12.03.2021)", kind: "text" },
          { key: "copyType", label: "Copy type", kind: "enum", enumValues: ["true copy", "typed copy", "true and typed copy", "translated copy", "true and translated copy"] },
          { key: "customText", label: "Extra custom text (optional)", kind: "longtext" },
          { key: "isColly", label: "Colly annexure (multiple constituent documents under one P-number)", kind: "boolean" },
          {
            key: "collyDocuments",
            label: "Constituent documents of a Colly annexure",
            kind: "longtext",
            itemFields: [
              { key: "title", label: "Document title", kind: "text" },
              { key: "date", label: "Document date", kind: "text" },
            ],
          },
          {
            key: "isImpugnedOrder",
            label: "This annexure IS the impugned order",
            kind: "boolean",
            description:
              "Marks the order the writ challenges. It sorts to Annexure P-1, the opening paragraph refers to it, and the Stay application becomes available — this mark is what makes the petition an impugned-order writ, so there is nothing else to set.",
          },
        ],
      },
    ],
  },
  {
    path: "wp.reliefs",
    tab: "Petition",
    label: "Reliefs",
    description: WP_RELIEF_DESCRIPTION,
    isList: true,
    itemFields: [{ key: "particulars", label: "Relief", kind: "longtext" }],
  },
  {
    path: "wp.facts",
    tab: "Petition",
    label: "Facts",
    description:
      "The FACTS section of the petition body — an HTML ordered list (<ol><li>…</li></ol>), ONE <li> per List-of-Dates row, each a flowing prose paragraph (\"On 12.03.2021, the Petitioner …\"). Annexure sentences live HERE (\"Annexure P-2 is a true copy of … dated ….\") — keep each annexure sentence with the paragraph for its event, in the annexure's P-number order. EXCEPTION: the impugned order's own sentence prints in Para 1 automatically — do NOT write it in Facts (the other annexures still cite their real P-numbers, P-2 onwards).",
    isList: false,
    kind: "longtext",
  },
  {
    path: "wp.factsRows",
    tab: "Petition",
    label: "Facts Table Rows",
    description: "Facts section stored as individual paragraph rows (one paragraph per row in `event`, or a section heading with `isHeading: true` and `heading`), plus optional `annexures` attached to that paragraph.",
    isList: true,
    itemFields: [
      { key: "event", label: "Fact paragraph text", kind: "longtext" },
      { key: "isHeading", label: "This row is a heading", kind: "boolean" },
      { key: "heading", label: "Heading text", kind: "text" },
      {
        key: "annexures",
        label: "Annexure(s) for this fact paragraph",
        kind: "longtext",
        itemFields: [
          { key: "title", label: "Annexure description/title", kind: "longtext" },
          { key: "date", label: "Annexure date (free text)", kind: "text" },
          { key: "copyType", label: "Copy type", kind: "enum", enumValues: ["true copy", "typed copy", "true and typed copy", "translated copy", "true and translated copy"] },
          { key: "customText", label: "Extra custom text (optional)", kind: "longtext" },
          { key: "isAdditionalDocument", label: "Additional Document", kind: "boolean" },
          { key: "isImpugnedOrder", label: "Impugned Order", kind: "boolean" },
        ],
      },
    ],
  },
  {
    path: "grounds",
    tab: "Petition",
    label: "Grounds",
    description: "Grounds of the writ petition. One per row, no numbering (Drafto letters them automatically). A row may instead be a heading that groups the grounds below it — see isHeading.",
    isList: true,
    itemFields: [
      { key: "particulars", label: "Ground", kind: "longtext" },
      {
        key: "isHeading",
        label: "This row is a heading, not a ground",
        kind: "boolean",
        description:
          "A heading groups the grounds that follow it (\"ON LIMITATION\", \"ON MERITS\"). Set true and put the title in `heading`, leaving `particulars` empty. Headings take no letter of their own. Carry any heading rows already in the list through unchanged when rewriting the grounds.",
      },
      { key: "heading", label: "Heading text (heading rows only)", kind: "text" },
    ],
  },
  {
    path: "wp.splitSynopsisAndLod",
    tab: "Petition",
    label: "Start List of Dates on a fresh page",
    description: "Layout preference; only set if the user asks.",
    isList: false,
    kind: "boolean",
  },

  // ── Applications (CMs) tab ──
  {
    path: "wp.cms.stay.active",
    tab: "Applications",
    label: "CM: Stay of the impugned order — active",
    description: "Set true to include a CM seeking stay of the impugned order (impugned-order writs only).",
    isList: false,
    kind: "boolean",
  },
  {
    path: "wp.cms.stay.title",
    tab: "Applications",
    label: "Stay CM — title override",
    description: "Optional override of the standard application title. Leave empty for the default.",
    isList: false,
    kind: "text",
  },
  {
    path: "wp.cms.stay.body",
    tab: "Applications",
    label: "Stay CM — body paragraphs",
    description: "The application's middle paragraphs (the opening writ-petition reference, good-faith closing and prayer lead-in are added automatically). One per row.",
    isList: true,
    itemFields: PARTICULARS_FIELDS,
  },
  {
    path: "wp.cms.stay.prayers",
    tab: "Applications",
    label: "Stay CM — prayers",
    description: "The application's prayers, one per row, no lettering. Keep the residuary prayer last.",
    isList: true,
    itemFields: PARTICULARS_FIELDS,
  },
  {
    path: "wp.cms.lengthySynopsis.active",
    tab: "Applications",
    label: "CM: Lengthy synopsis — active",
    description: "Set true to include a CM seeking permission to file a lengthy Synopsis and List of Dates.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "wp.cms.lengthySynopsis.title",
    tab: "Applications",
    label: "Lengthy-synopsis CM — title override",
    description: "Optional override of the standard application title. Leave empty for the default.",
    isList: false,
    kind: "text",
  },
  {
    path: "wp.cms.lengthySynopsis.body",
    tab: "Applications",
    label: "Lengthy-synopsis CM — body paragraphs",
    description: "The application's middle paragraphs. One per row.",
    isList: true,
    itemFields: PARTICULARS_FIELDS,
  },
  {
    path: "wp.cms.lengthySynopsis.prayers",
    tab: "Applications",
    label: "Lengthy-synopsis CM — prayers",
    description: "The application's prayers, one per row. Keep the residuary prayer last.",
    isList: true,
    itemFields: PARTICULARS_FIELDS,
  },
  {
    path: "wp.cms.exemptionCopies.active",
    tab: "Applications",
    label: "CM: Exemption from filing certified/legible copies — active",
    description: "Set true to include a CM for exemption from filing certified / legible / true-typed copies of the annexures.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "wp.cms.exemptionCopies.title",
    tab: "Applications",
    label: "Exemption CM — title override",
    description: "Optional override of the standard application title. Leave empty for the default.",
    isList: false,
    kind: "text",
  },
  {
    path: "wp.cms.exemptionCopies.body",
    tab: "Applications",
    label: "Exemption CM — body paragraphs",
    description: "The application's middle paragraphs. One per row.",
    isList: true,
    itemFields: PARTICULARS_FIELDS,
  },
  {
    path: "wp.cms.exemptionCopies.prayers",
    tab: "Applications",
    label: "Exemption CM — prayers",
    description: "The application's prayers, one per row. Keep the residuary prayer last.",
    isList: true,
    itemFields: PARTICULARS_FIELDS,
  },
  {
    path: "wp.customCms",
    tab: "Applications",
    label: "Custom applications (CMs)",
    description: "Bespoke CM applications beyond the three standard ones. Each has a title, a \"praying that…\" paragraph, its own grounds, and its own prayers.",
    isList: true,
    itemFields: [
      { key: "title", label: "Application title (e.g. \"Application under Section 151 CPC for ...\")", kind: "text" },
      { key: "para2", label: "\"This application is being filed praying that…\" paragraph", kind: "longtext" },
      { key: "grounds", label: "Grounds", kind: "longtext", itemFields: IA_GROUND_FIELDS },
      { key: "prayers", label: "Prayers", kind: "longtext", itemFields: PARTICULARS_FIELDS },
    ],
  },
];

// ── Original Application (CAT) catalog ───────────────────────────────────────
// The Tribunal's own field map. Shares the project's common fields (parties,
// deponent, synopsis, listOfDates, grounds) but names them in CAT terms —
// Applicants rather than Petitioners — and adds the oa.* fields. Exclusions
// mirror the SLP and WP policy: oa.advocate.* is the Settings-driven "Filed by"
// block, oa.numbering.* is presentation, and file attachments stay out of reach.

const OA_PARTY_FIELDS: LeafField[] = [
  { key: "name", label: "Name", kind: "text" },
  {
    key: "through",
    label: "\"Through\" service designation (optional)",
    kind: "text",
    description:
      "Shown under the name in the Memo of Parties for parties served through an officer — e.g. \"Through the Secretary, Ministry of Defence\". Leave empty for natural persons.",
  },
  { key: "address", label: "Address", kind: "longtext" },
  { key: "isProforma", label: "Proforma Respondent (respondents only)", kind: "boolean" },
  { key: "relationship", label: "Relationship (e.g. son of / daughter of / wife of — Applicants)", kind: "text" },
  { key: "fatherName", label: "Father's / Husband's Name (Applicants)", kind: "text" },
  { key: "age", label: "Age (Applicants)", kind: "text" },
];

export const OA_FIELD_CATALOG: CatalogEntry[] = [
  // ── Preliminary ──
  {
    path: "petitioners",
    tab: "Preliminary",
    label: "Applicants",
    description: "The party/parties filing the Original Application, in order. (Stored as \"petitioners\" internally; they are the Applicants.)",
    isList: true,
    itemFields: OA_PARTY_FIELDS,
  },
  {
    path: "respondents",
    tab: "Preliminary",
    label: "Respondents",
    description: "The Union/State authorities against whom relief is sought, in order. Government respondents usually carry a \"through\" designation.",
    isList: true,
    itemFields: OA_PARTY_FIELDS,
  },
  {
    path: "oa.legalAid",
    tab: "Preliminary",
    label: "Legal aid case",
    description: "True when the OA is filed through the Delhi State Legal Services Authority; prints a banner on the first page.",
    isList: false,
    kind: "boolean",
  },
  { path: "oa.authorityLetters", tab: "Preliminary", label: "Multi-applicant authority letters", description: "Applicants 2+ authorise Applicant No. 1.", isList: false, kind: "boolean" },
  { path: "oa.separateLastPages", tab: "Preliminary", label: "Separate last page per Applicant", description: "", isList: false, kind: "boolean" },
  { path: "oa.separateVakalatnamas", tab: "Preliminary", label: "Separate Vakalatnama per Applicant", description: "", isList: false, kind: "boolean" },
  { path: "vakalatnamaWithBoardResolution", tab: "Preliminary", label: "Vakalatnama includes Board Resolution", description: "", isList: false, kind: "boolean" },
  { path: "vakalatnamaWithAuthorityLetter", tab: "Preliminary", label: "Vakalatnama includes Authority Letter", description: "", isList: false, kind: "boolean" },
  { path: "oa.annexureMode", tab: "Application", label: "Annexure storage mode ('lod' or 'facts')", description: "", isList: false, kind: "enum", enumValues: ["lod", "facts"] },
  { path: "oa.splitSynopsisAndLod", tab: "Application", label: "Start List of Dates on a fresh page", description: "", isList: false, kind: "boolean" },
  { path: "advocate.filingPlace", tab: "Preliminary", label: "Filing place", description: "Usually New Delhi.", isList: false, kind: "text" },
  { path: "advocate.filingDate", tab: "Preliminary", label: "Filing date (ISO yyyy-mm-dd)", description: "Date the OA is filed.", isList: false, kind: "date" },
  { path: "deponent.name", tab: "Preliminary", label: "Deponent name", description: "Person swearing the affidavit. Defaults to the first Applicant if blank.", isList: false, kind: "text" },
  { path: "deponent.fatherName", tab: "Preliminary", label: "Deponent's father/spouse name", description: "", isList: false, kind: "text" },
  { path: "deponent.address", tab: "Preliminary", label: "Deponent address", description: "", isList: false, kind: "longtext" },
  { path: "deponent.age", tab: "Preliminary", label: "Deponent age", description: "", isList: false, kind: "text" },

  // ── Application ──
  {
    path: "oa.jurisdictionCause",
    tab: "Application",
    label: "Jurisdiction — cause of action arose here",
    description: "Para 2. Asserts that the cause of action arose within the Bench's territorial jurisdiction. The usual basis; ticked by default.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "oa.jurisdictionCauseNote",
    tab: "Application",
    label: "Jurisdiction — cause of action rider",
    description: "Optional sentence appended to the cause-of-action declaration, e.g. where precisely the cause arose.",
    isList: false,
    kind: "longtext",
  },
  {
    path: "oa.jurisdictionPosted",
    tab: "Application",
    label: "Jurisdiction — Applicant posted here",
    description: "Para 2. Asserts that the Applicant is posted, for the time being, within the Bench's jurisdiction.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "oa.jurisdictionPostedNote",
    tab: "Application",
    label: "Jurisdiction — posting rider",
    description: "Optional sentence appended to the posting declaration, e.g. the station of posting.",
    isList: false,
    kind: "longtext",
  },
  {
    path: "oa.limitation",
    tab: "Application",
    label: "Limitation position",
    description:
      "Para 3. \"noDelay\" = filed within time. \"delay\" = beyond time, with the number of days and a condonation application. \"abundantCaution\" = no delay admitted, but condonation sought without prejudice.",
    isList: false,
    kind: "enum",
    enumValues: ["noDelay", "delay", "abundantCaution"],
  },
  {
    path: "oa.delayDays",
    tab: "Application",
    label: "Days of delay",
    description: "Number of days of delay, as text. Only meaningful when the limitation position is \"delay\".",
    isList: false,
    kind: "text",
  },
  {
    path: "oa.limitationNote",
    tab: "Application",
    label: "Limitation explanation",
    description: "The explanation for the delay, or any rider on the limitation position.",
    isList: false,
    kind: "longtext",
  },
  {
    path: "synopsis",
    tab: "Application",
    label: "Synopsis",
    description: "The narrative synopsis of the case.",
    isList: false,
    kind: "longtext",
  },
  {
    path: "listOfDates",
    tab: "Application",
    label: "List of Dates & Events",
    description: "Chronological table of events, with annexures attached to the relevant rows. The Facts (Para 4) are generated from these rows, so this is the spine of the OA.",
    isList: true,
    itemFields: [
      { key: "date", label: "Date (free text, e.g. 12.03.2021)", kind: "text" },
      { key: "event", label: "Particulars of the event", kind: "longtext" },
      { key: "isHeading", label: "This row is a heading", kind: "boolean" },
      { key: "heading", label: "Heading text", kind: "text" },
      {
        key: "annexures",
        label: "Annexure(s) for this event",
        kind: "longtext",
        description:
          "Annexure(s) tied to this event. Put each annexure's DESCRIPTION here, NOT in the event text. Describes the annexure only — it does not attach a file (use drafto_attach_file to attach PDFs).",
        itemFields: [
          { key: "title", label: "Annexure description/title", kind: "longtext" },
          { key: "date", label: "Annexure date (free text)", kind: "text" },
          { key: "copyType", label: "Copy type", kind: "enum", enumValues: ["true copy", "typed copy", "true and typed copy", "translated copy", "true and translated copy"] },
          { key: "customText", label: "Extra custom text (optional)", kind: "longtext" },
          { key: "isImpugnedOrder", label: "Impugned Order annexure", kind: "boolean" },
        ],
      },
    ],
  },
  {
    path: "oa.facts",
    tab: "Application",
    label: "Facts (Para 4)",
    description:
      "The facts narration, as an HTML ordered list (<ol><li>…</li></ol>) — one <li> per numbered sub-paragraph. Normally transposed from the List of Dates; draft it directly only when asked.",
    isList: false,
    kind: "longtext",
  },
  {
    path: "oa.factsRows",
    tab: "Application",
    label: "Facts Table Rows (Para 4)",
    description: "Facts section stored as individual paragraph rows (one paragraph per row in `event`, or a section heading with `isHeading: true` and `heading`), plus optional `annexures` attached to that paragraph.",
    isList: true,
    itemFields: [
      { key: "event", label: "Fact paragraph text", kind: "longtext" },
      { key: "isHeading", label: "This row is a heading", kind: "boolean" },
      { key: "heading", label: "Heading text", kind: "text" },
      {
        key: "annexures",
        label: "Annexure(s) for this fact paragraph",
        kind: "longtext",
        itemFields: [
          { key: "title", label: "Annexure description/title", kind: "longtext" },
          { key: "date", label: "Annexure date (free text)", kind: "text" },
          { key: "copyType", label: "Copy type", kind: "enum", enumValues: ["true copy", "typed copy", "true and typed copy", "translated copy", "true and translated copy"] },
          { key: "customText", label: "Extra custom text (optional)", kind: "longtext" },
        ],
      },
    ],
  },
  {
    path: "grounds",
    tab: "Application",
    label: "Grounds (Para 5)",
    description: "Grounds on which the relief is sought. One per row, no numbering — Drafto numbers them. A row may instead be a heading that groups the grounds below it — see isHeading.",
    isList: true,
    itemFields: [
      { key: "particulars", label: "Ground", kind: "longtext" },
      {
        key: "isHeading",
        label: "This row is a heading, not a ground",
        kind: "boolean",
        description:
          "A heading groups the grounds that follow it (\"ON LIMITATION\", \"ON MERITS\"). Set true and put the title in `heading`, leaving `particulars` empty. Headings take no number of their own. Carry any heading rows already in the list through unchanged when rewriting the grounds.",
      },
      { key: "heading", label: "Heading text (heading rows only)", kind: "text" },
    ],
  },
  {
    path: "oa.reliefs",
    tab: "Application",
    label: "Reliefs (Paras 1 and 8)",
    description:
      "The reliefs sought — the single source of truth, printed both in Para 1 and as the Para 8 prayer. One relief per row, plain prose, NO numbering (Drafto letters them). Supply each relief's own punctuation. The fixed residuary prayer is added automatically, so do NOT include it.",
    isList: true,
    itemFields: [{ key: "particulars", label: "Relief", kind: "longtext" }],
  },
  {
    path: "oa.interimNil",
    tab: "Application",
    label: "No interim relief sought",
    description: "Para 9. True (the default) prints NIL. Set false when interim relief is sought, and fill the interim reliefs.",
    isList: false,
    kind: "boolean",
  },
  {
    path: "oa.interimReliefs",
    tab: "Application",
    label: "Interim reliefs (Para 9)",
    description: "Interim reliefs sought, one per row, no numbering. Only meaningful when \"No interim relief sought\" is false.",
    isList: true,
    itemFields: [{ key: "particulars", label: "Interim relief", kind: "longtext" }],
  },
  {
    path: "oa.postalOrders",
    tab: "Application",
    label: "Postal orders for the application fee (Para 11)",
    description: "Free text describing the postal orders enclosed towards the application fee.",
    isList: false,
    kind: "text",
  },

  // ── Applications (MAs / Petition for Transfer) ──
  {
    path: "oa.mas",
    tab: "Applications",
    label: "Miscellaneous Applications",
    description:
      "Applications filed with the OA (condonation of delay, joinder, exemption from copies/translation, Petition for Transfer, and custom MAs).",
    isList: true,
    itemFields: [
      { key: "kind", label: "Application kind", kind: "enum", enumValues: ["delay", "joinder", "exemptCopies", "exemptTranslation", "custom", "pt"] },
      { key: "provision", label: "Provision text ('under <provision>') for custom/PT", kind: "text" },
      { key: "firstPrayer", label: "First prayer text (custom MAs)", kind: "longtext" },
      { key: "annexureList", label: "Annexure list (exemption MAs, e.g. 'A-1, A-3')", kind: "text" },
      { key: "delayWithoutPrejudice", label: "Delay condonation without prejudice", kind: "boolean" },
      { key: "numbering", label: "Paragraph numbering style", kind: "enum", enumValues: ["lower-roman", "upper-roman", "lower-alpha", "upper-alpha"] },
      {
        key: "body",
        label: "Editable middle paragraphs (with optional annexures)",
        kind: "longtext",
        itemFields: IA_GROUND_FIELDS,
      },
    ],
  },
];

// ── Custom Court / Petition catalog ──────────────────────────────────────────
// Uses the WP layout without Delhi HC Index Disclosures, adds full `customCourt.*`
// configuration (court name, optional jurisdiction, document type, salutation,
// forum/party nouns, annexure series, application term), and allows free-text
// `deponent.role` for any party/authorised-signatory designation.

const CUSTOM_COURT_ONLY_ENTRIES: CatalogEntry[] = [
  {
    path: "customCourt.courtName",
    tab: "Preliminary",
    label: "Court / Forum Name",
    description: "Exact court, tribunal, commission, authority, or arbitral forum name printed in the header (e.g. \"High Court of Judicature at Bombay\", \"National Company Law Tribunal, Principal Bench, New Delhi\").",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.jurisdiction",
    tab: "Preliminary",
    label: "Jurisdiction Line (optional)",
    description: "Optional jurisdiction subtitle (e.g. \"Civil Extraordinary Writ Jurisdiction\"). Leave empty to OMIT the jurisdiction line completely from headers.",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.documentType",
    tab: "Preliminary",
    label: "Petition / Document Type",
    description: "Document type name (e.g. \"Writ Petition (Civil)\", \"Company Petition (IB)\", \"Consumer Complaint\", \"Statement of Claim\").",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.provisionSubtitle",
    tab: "Preliminary",
    label: "Statutory Provision Subtitle (optional)",
    description: "Optional statutory provision shown below the petition title (e.g. \"Under Section 9 of the Insolvency and Bankruptcy Code, 2016\").",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.caseNumberPlaceholder",
    tab: "Preliminary",
    label: "Case Number Format (optional)",
    description: "Optional custom case number format (e.g. \"C.C. No. ______ of 2026\"). Leave blank for auto \"<DOCUMENT TYPE> NO. ______ OF <YEAR>\".",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.salutationHonorific",
    tab: "Preliminary",
    label: "Court Salutation Honorific",
    description: "Honorific used before the forum noun (\"Hon'ble\", \"Ld.\", or \"custom\").",
    isList: false,
    kind: "enum",
    enumValues: ["Hon'ble", "Ld.", "custom"],
  },
  {
    path: "customCourt.salutationHonorificCustom",
    tab: "Preliminary",
    label: "Custom Salutation Honorific",
    description: "Used when salutationHonorific is \"custom\".",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.forumNoun",
    tab: "Preliminary",
    label: "Forum Noun",
    description: "Noun used throughout pleadings & prayers (e.g. \"Court\", \"Tribunal\", \"Commission\", \"Authority\", \"Ombudsman\", \"Bench\", \"Arbitral Tribunal\", or \"custom\").",
    isList: false,
    kind: "enum",
    enumValues: ["Court", "Tribunal", "Commission", "Authority", "Ombudsman", "Bench", "Arbitral Tribunal", "custom"],
  },
  {
    path: "customCourt.forumNounCustom",
    tab: "Preliminary",
    label: "Custom Forum Noun",
    description: "Used when forumNoun is \"custom\".",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.petitionerNoun",
    tab: "Preliminary",
    label: "Side 1 Designation (Filing Party)",
    description: "Party 1 noun (\"Petitioner\", \"Appellant\", \"Applicant\", \"Plaintiff\", \"Complainant\", \"Claimant\", or \"custom\").",
    isList: false,
    kind: "enum",
    enumValues: ["Petitioner", "Appellant", "Applicant", "Plaintiff", "Complainant", "Claimant", "custom"],
  },
  {
    path: "customCourt.petitionerNounCustom",
    tab: "Preliminary",
    label: "Custom Side 1 Designation",
    description: "Used when petitionerNoun is \"custom\".",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.respondentNoun",
    tab: "Preliminary",
    label: "Side 2 Designation (Opposing Party)",
    description: "Party 2 noun (\"Respondent\", \"Defendant\", \"Opposite Party\", \"Non-Applicant\", or \"custom\").",
    isList: false,
    kind: "enum",
    enumValues: ["Respondent", "Defendant", "Opposite Party", "Non-Applicant", "custom"],
  },
  {
    path: "customCourt.respondentNounCustom",
    tab: "Preliminary",
    label: "Custom Side 2 Designation",
    description: "Used when respondentNoun is \"custom\".",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.annexureSeries",
    tab: "Preliminary",
    label: "Annexure Series Style",
    description: "How annexures are labelled across the draft: P (P-1), A (A-1), R (R-1), R-num, RJ, numeric (Annexure-1), alpha (Annexure-A), or custom.",
    isList: false,
    kind: "enum",
    enumValues: ["P", "A", "R", "R-num", "RJ", "numeric", "alpha", "custom"],
  },
  {
    path: "customCourt.annexureCustomPrefix",
    tab: "Preliminary",
    label: "Custom Annexure Prefix",
    description: "Used when annexureSeries is \"custom\" (e.g. \"C\", \"Ex. CW-1/\").",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.applicationTerm",
    tab: "Preliminary",
    label: "Application Short Term",
    description: "Short term for interim applications: \"IA\" (default), \"CM\", \"MA\", or \"custom\".",
    isList: false,
    kind: "enum",
    enumValues: ["IA", "CM", "MA", "custom"],
  },
  {
    path: "customCourt.applicationTermCustom",
    tab: "Preliminary",
    label: "Custom Application Term",
    description: "Used when applicationTerm is \"custom\" (e.g. \"Misc. Appl.\").",
    isList: false,
    kind: "text",
  },
  {
    path: "customCourt.includeNoticeOfMotion",
    tab: "Preliminary",
    label: "Include Notice of Motion",
    description: "Include a Notice of Motion front-matter document (default false for Custom Court).",
    isList: false,
    kind: "boolean",
  },
  {
    path: "customCourt.includeUrgencyApplication",
    tab: "Preliminary",
    label: "Include Urgency Application",
    description: "Include an Urgency Application front-matter document (default false for Custom Court).",
    isList: false,
    kind: "boolean",
  },
  {
    path: "customCourt.includeSalutationBlock",
    tab: "Preliminary",
    label: "Include Salutation Block",
    description: "Print a formal \"To The Hon'ble...\" salutation block inside the petition (default false).",
    isList: false,
    kind: "boolean",
  },
  {
    path: "customCourt.salutationLines",
    tab: "Preliminary",
    label: "Salutation Block Lines",
    description: "Multi-line salutation text (newline-separated) printed when includeSalutationBlock is true.",
    isList: false,
    kind: "longtext",
  },
];

export const CUSTOM_COURT_FIELD_CATALOG: CatalogEntry[] = [
  ...CUSTOM_COURT_ONLY_ENTRIES,
  ...WP_FIELD_CATALOG.filter(
    (e) =>
      !e.path.startsWith("wp.indexDisclosures.") &&
      e.path !== "wp.articleBasis"
  ).map((e) =>
    e.path === "deponent.role"
      ? {
          ...e,
          kind: "text" as const,
          enumValues: undefined,
          description: "Deponent capacity / designation (free text, e.g. \"Petitioner\", \"Claimant\", \"Authorised Signatory\").",
        }
      : e
  ),
];

// ── Existing-Matter Filing catalog ───────────────────────────────────────────
// Covers IA/CM/MA, Counter-Affidavit, Rejoinder, Additional Affidavit, and
// Written Submissions across SC, Delhi HC, CAT, and any Custom Court.

const FILING_ANNEXURE_FIELDS: LeafField[] = [
  { key: "title", label: "Annexure description/title", kind: "longtext" },
  { key: "date", label: "Annexure date (free text, e.g. 12.03.2025)", kind: "text" },
  {
    key: "copyType",
    label: "Copy type",
    kind: "enum",
    enumValues: ["true copy", "typed copy", "true and typed copy", "translated copy", "true and translated copy"],
  },
  { key: "customText", label: "Extra custom text (optional)", kind: "longtext" },
  { key: "isColly", label: "Colly annexure", kind: "boolean" },
  {
    key: "collyDocuments",
    label: "Constituent documents of a Colly annexure",
    kind: "longtext",
    itemFields: [
      { key: "title", label: "Document title", kind: "text" },
      { key: "date", label: "Document date", kind: "text" },
    ],
  },
];

export const FILING_FIELD_CATALOG: CatalogEntry[] = [
  // ── Case & Parties tab ──
  {
    path: "filing.filingType",
    tab: "Case & Parties",
    label: "Filing Type",
    description: "Type of subsequent filing: ia (IA/CM/MA), counterAffidavit, rejoinder, additionalAffidavit, or writtenSubmissions.",
    isList: false,
    kind: "enum",
    enumValues: ["ia", "counterAffidavit", "rejoinder", "additionalAffidavit", "writtenSubmissions"],
  },
  {
    path: "filing.forumPreset",
    tab: "Case & Parties",
    label: "Court / Forum Preset",
    description: "SC (Supreme Court), DHC (Delhi High Court), CAT, or Custom.",
    isList: false,
    kind: "enum",
    enumValues: ["SC", "DHC", "CAT", "Custom"],
  },
  {
    path: "caseType",
    tab: "Case & Parties",
    label: "Case Type",
    description: "Civil or Criminal (controls default SC/DHC jurisdiction line when mainCaseJurisdiction is blank).",
    isList: false,
    kind: "enum",
    enumValues: ["Civil", "Criminal"],
  },
  {
    path: "filing.mainCaseNumber",
    tab: "Case & Parties",
    label: "Existing Main Case Number",
    description: "Exact pending case number (e.g. \"SLP (C) No. 12345 of 2026\", \"W.P. (C) No. 4567/2026\", \"O.A. No. 999 of 2026\").",
    isList: false,
    kind: "text",
  },
  {
    path: "filing.mainCaseJurisdiction",
    tab: "Case & Parties",
    label: "Jurisdiction Line (optional)",
    description: "Jurisdiction line printed below the court name. Leave blank to auto-derive for SC/DHC, or omit completely for CAT/Custom.",
    isList: false,
    kind: "text",
  },
  {
    path: "filing.mainCourtName",
    tab: "Case & Parties",
    label: "Custom Court / CAT Bench Name",
    description: "Court/Tribunal name when forumPreset is Custom or CAT.",
    isList: false,
    kind: "text",
  },
  {
    path: "filing.mainDocumentType",
    tab: "Case & Parties",
    label: "Main Case Document Type",
    description: "Short name of the main proceeding referenced inside boilerplate (e.g. \"Special Leave Petition\", \"Writ Petition\", \"Original Application\", \"Civil Appeal\").",
    isList: false,
    kind: "text",
  },
  {
    path: "filing.filingSide",
    tab: "Case & Parties",
    label: "Filed on Behalf Of (Side)",
    description: "Which side is filing: \"petitioner\" or \"respondent\".",
    isList: false,
    kind: "enum",
    enumValues: ["petitioner", "respondent"],
  },
  {
    path: "filing.filingPartyMode",
    tab: "Case & Parties",
    label: "Filing Party Scope",
    description: "\"sole\" (Sole Respondent / Petitioner), \"all\" (All Respondents / Petitioners), \"specific\" (e.g. Respondent No. 2 — set filingPartyNumber), or \"custom\".",
    isList: false,
    kind: "enum",
    enumValues: ["sole", "all", "specific", "custom"],
  },
  {
    path: "filing.filingPartyNumber",
    tab: "Case & Parties",
    label: "Specific Party Number",
    description: "1-based party number when filingPartyMode is \"specific\" (e.g. 2 for Respondent No. 2).",
    isList: false,
    kind: "number",
  },
  {
    path: "filing.filingPartyCustomLabel",
    tab: "Case & Parties",
    label: "Custom Filing Party Label",
    description: "Used when filingPartyMode is \"custom\" (e.g. \"Respondent Nos. 2 & 3\" or \"Intervenor\").",
    isList: false,
    kind: "text",
  },
  {
    path: "filing.replyingToLabel",
    tab: "Case & Parties",
    label: "Replying to (Rejoinder only, optional)",
    description: "Identifies whose Counter-Affidavit is being answered in a Rejoinder (e.g. \"Respondent No. 1 (Union of India)\").",
    isList: false,
    kind: "text",
  },
  {
    path: "filing.shortCausePetitionerSuffix",
    tab: "Case & Parties",
    label: "Short Cause-Title Suffix (Side 1)",
    description: "Optional \"& Anr.\" or \"& Ors.\" when only the first party is entered.",
    isList: false,
    kind: "enum",
    enumValues: ["", "& Anr.", "& Ors."],
  },
  {
    path: "filing.shortCauseRespondentSuffix",
    tab: "Case & Parties",
    label: "Short Cause-Title Suffix (Side 2)",
    description: "Optional \"& Anr.\" or \"& Ors.\" when only the first opposing party is entered.",
    isList: false,
    kind: "enum",
    enumValues: ["", "& Anr.", "& Ors."],
  },
  {
    path: "filing.salutationHonorific",
    tab: "Case & Parties",
    label: "Court Salutation Honorific (Custom forum)",
    description: "\"Hon'ble\", \"Ld.\", or \"custom\".",
    isList: false,
    kind: "enum",
    enumValues: ["Hon'ble", "Ld.", "custom"],
  },
  { path: "filing.salutationHonorificCustom", tab: "Case & Parties", label: "Custom Salutation Honorific", description: "", isList: false, kind: "text" },
  {
    path: "filing.forumNoun",
    tab: "Case & Parties",
    label: "Forum Noun (Custom forum)",
    description: "\"Court\", \"Tribunal\", \"Commission\", \"Authority\", \"Ombudsman\", \"Bench\", \"Arbitral Tribunal\", or \"custom\".",
    isList: false,
    kind: "enum",
    enumValues: ["Court", "Tribunal", "Commission", "Authority", "Ombudsman", "Bench", "Arbitral Tribunal", "custom"],
  },
  { path: "filing.forumNounCustom", tab: "Case & Parties", label: "Custom Forum Noun", description: "", isList: false, kind: "text" },
  { path: "filing.petitionerNoun", tab: "Case & Parties", label: "Side 1 Noun", description: "e.g. Petitioner, Appellant, Applicant, Claimant.", isList: false, kind: "text" },
  { path: "filing.respondentNoun", tab: "Case & Parties", label: "Side 2 Noun", description: "e.g. Respondent, Opposite Party, Defendant.", isList: false, kind: "text" },
  {
    path: "filing.annexureSeries",
    tab: "Case & Parties",
    label: "Annexure Series",
    description: "R (sole Respondent: R-1), R-num (specific Respondent: R2-1 — set annexureRespondentNo), RJ (Rejoinder), A (IA / CAT / Appeal), P (SLP / WP), numeric, alpha, or custom.",
    isList: false,
    kind: "enum",
    enumValues: ["P", "A", "R", "R-num", "RJ", "numeric", "alpha", "custom"],
  },
  { path: "filing.annexureRespondentNo", tab: "Case & Parties", label: "Annexure Respondent No. (for R-num)", description: "e.g. 2 produces Annexure R2-1, R2-2.", isList: false, kind: "number" },
  { path: "filing.annexureCustomPrefix", tab: "Case & Parties", label: "Custom Annexure Prefix", description: "", isList: false, kind: "text" },
  { path: "filing.annexureStartNumber", tab: "Case & Parties", label: "Starting Annexure Number", description: "1-based start number (e.g. 46 to continue from Annexure A-46).", isList: false, kind: "number" },
  { path: "filing.annexureSeriesManuallySet", tab: "Case & Parties", label: "Lock Annexure Series", description: "Set true to prevent side switches from overwriting your chosen annexureSeries.", isList: false, kind: "boolean" },
  {
    path: "filing.applicationTerm",
    tab: "Case & Parties",
    label: "Application Short Term (for IA / OT IA)",
    description: "\"IA\" (SC / Custom), \"CM\" (DHC), \"MA\" (CAT), or \"custom\".",
    isList: false,
    kind: "enum",
    enumValues: ["IA", "CM", "MA", "custom"],
  },
  { path: "filing.applicationTermCustom", tab: "Case & Parties", label: "Custom Application Term", description: "", isList: false, kind: "text" },
  { path: "filing.includeStandardBody", tab: "Case & Parties", label: "Include Standard / Preliminary Submissions", description: "For Counter-Affidavit and Rejoinder (default true).", isList: false, kind: "boolean" },
  { path: "filing.includeParaWise", tab: "Case & Parties", label: "Include Para-wise Reply / Rejoinder", description: "For Counter-Affidavit and Rejoinder.", isList: false, kind: "boolean" },
  {
    path: "filing.includePrayers",
    tab: "Case & Parties",
    label: "Include Prayers Section",
    description: "Always true for IA. Defaults to FALSE for Counter-Affidavit, Rejoinder, Additional Affidavit, and Written Submissions — set true ONLY if prayers are needed.",
    isList: false,
    kind: "boolean",
  },
  { path: "filing.includeListOfDates", tab: "Case & Parties", label: "Include List of Dates", description: "Optional for Additional Affidavit and Written Submissions (default false).", isList: false, kind: "boolean" },
  { path: "filing.includeAuthorities", tab: "Case & Parties", label: "Include Compilation of Authorities", description: "Optional for Written Submissions (default false).", isList: false, kind: "boolean" },
  { path: "filing.includeVakalatnama", tab: "Case & Parties", label: "Include Vakalatnama", description: "Include Vakalatnama in Index and PDF Paperbook (e.g. Respondent entering appearance).", isList: false, kind: "boolean" },
  {
    path: "filing.includeCourtFee",
    tab: "Case & Parties",
    label: "Include Court Fee",
    description: "Defaults to TRUE for IA and FALSE for Counter-Affidavit, Rejoinder, Additional Affidavit, and Written Submissions.",
    isList: false,
    kind: "boolean",
  },
  { path: "petitioners", tab: "Case & Parties", label: "Petitioners / Side 1 Parties", description: "Main case Side 1 parties.", isList: true, itemFields: WP_PARTY_FIELDS },
  { path: "respondents", tab: "Case & Parties", label: "Respondents / Side 2 Parties", description: "Main case Side 2 parties.", isList: true, itemFields: WP_PARTY_FIELDS },
  { path: "advocate.filingPlace", tab: "Case & Parties", label: "Filing Place", description: "Usually New Delhi.", isList: false, kind: "text" },
  { path: "advocate.filingDate", tab: "Case & Parties", label: "Filing Date (ISO yyyy-mm-dd)", description: "", isList: false, kind: "date" },
  { path: "deponent.name", tab: "Case & Parties", label: "Deponent Name", description: "Person swearing the Affidavit (not used for Written Submissions).", isList: false, kind: "text" },
  { path: "deponent.fatherName", tab: "Case & Parties", label: "Deponent Father's / Spouse's Name", description: "", isList: false, kind: "text" },
  { path: "deponent.age", tab: "Case & Parties", label: "Deponent Age", description: "", isList: false, kind: "text" },
  { path: "deponent.address", tab: "Case & Parties", label: "Deponent Address", description: "", isList: false, kind: "longtext" },
  { path: "deponent.location", tab: "Case & Parties", label: "Deponent Presently At (optional)", description: "", isList: false, kind: "text" },
  { path: "deponent.relationship", tab: "Case & Parties", label: "Deponent Relationship", description: "", isList: false, kind: "enum", enumValues: ["son of", "daughter of", "wife of", "husband of"] },
  { path: "deponent.role", tab: "Case & Parties", label: "Deponent Capacity / Designation", description: "Free text capacity, e.g. \"Respondent No. 1\", \"Authorised Signatory\", \"Under Secretary\".", isList: false, kind: "text" },
  { path: "vakalatnamaWithBoardResolution", tab: "Case & Parties", label: "Vakalatnama includes Board Resolution", description: "", isList: false, kind: "boolean" },
  { path: "vakalatnamaWithAuthorityLetter", tab: "Case & Parties", label: "Vakalatnama includes Authority Letter", description: "", isList: false, kind: "boolean" },

  // ── Draft tab ──
  { path: "filing.iaTitle", tab: "Draft", label: "IA / CM / MA Title", description: "Application title (only when filingType === 'ia').", isList: false, kind: "text" },
  { path: "filing.iaProvision", tab: "Draft", label: "IA Statutory Provision (optional)", description: "e.g. \"Section 151 CPC\" or \"Order LV Rule 6 SCR\".", isList: false, kind: "text" },
  { path: "filing.iaPara1Custom", tab: "Draft", label: "IA Para 1 Override (optional)", description: "Leave blank to use Drafto's automatic Para 1 referencing the pending main case.", isList: false, kind: "longtext" },
  { path: "filing.iaPara2", tab: "Draft", label: "IA Para 2 — Purpose (optional)", description: "Short statement of what the IA prays for.", isList: false, kind: "longtext" },
  {
    path: "filing.bodyRows",
    tab: "Draft",
    label: "Main Body Paragraphs (Standard / Preliminary Submissions / IA Grounds / Averments / Written Submissions)",
    description:
      "Structured paragraphs (one paragraph per row in `event`, or a section heading with `isHeading: true` and `heading`). Supports inline `annexures` attached to any row — Drafto numbers annexures automatically across bodyRows -> paraWiseRows -> listOfDates.",
    isList: true,
    itemFields: [
      { key: "event", label: "Paragraph text (HTML)", kind: "longtext" },
      { key: "isHeading", label: "This row is a section heading", kind: "boolean" },
      { key: "heading", label: "Heading text (heading rows only)", kind: "text" },
      { key: "annexures", label: "Annexure(s) attached to this paragraph", kind: "longtext", itemFields: FILING_ANNEXURE_FIELDS },
    ],
  },
  {
    path: "filing.paraWiseRows",
    tab: "Draft",
    label: "Para-wise Reply / Para-wise Rejoinder Rows",
    description:
      "Active for Counter-Affidavit and Rejoinder when `filing.includeParaWise` is true. Put the paragraph/ground reference in `date` (e.g. \"Para 1\", \"Paras 2-4\", \"Ground A\") and the response in `event`. Supports headings and inline `annexures`.",
    isList: true,
    itemFields: [
      { key: "date", label: "Para Reference (e.g. \"Para 1\", \"Paras 2-4\", \"Ground A\")", kind: "text" },
      { key: "event", label: "Reply / Rejoinder text (HTML)", kind: "longtext" },
      { key: "isHeading", label: "This row is a section heading", kind: "boolean" },
      { key: "heading", label: "Heading text (heading rows only)", kind: "text" },
      { key: "annexures", label: "Annexure(s) attached to this para response", kind: "longtext", itemFields: FILING_ANNEXURE_FIELDS },
    ],
  },
  {
    path: "filing.prayers",
    tab: "Draft",
    label: "Prayers",
    description:
      "Lettered prayers printed at the end of an IA, or at the end of Counter-Affidavit / Rejoinder / Additional Affidavit / Written Submissions ONLY when `filing.includePrayers` is true. One prayer per row, no lettering.",
    isList: true,
    itemFields: PARTICULARS_FIELDS,
  },
  {
    path: "listOfDates",
    tab: "Draft",
    label: "List of Dates (Additional Affidavit / Written Submissions)",
    description: "Optional chronological List of Dates rendered when `filing.includeListOfDates` is true. Shares continuous annexure numbering with bodyRows.",
    isList: true,
    itemFields: [
      { key: "date", label: "Date (free text)", kind: "text" },
      { key: "event", label: "Event / Particulars (HTML)", kind: "longtext" },
      { key: "isHeading", label: "Heading row", kind: "boolean" },
      { key: "heading", label: "Heading text", kind: "text" },
      { key: "annexures", label: "Annexure(s) for this date", kind: "longtext", itemFields: FILING_ANNEXURE_FIELDS },
    ],
  },
  {
    path: "filing.authorities",
    tab: "Draft",
    label: "Compilation of Authorities (Written Submissions)",
    description: "Judgments relied upon when `filing.includeAuthorities` is true. Use `drafto_attach_file` with target='filingAuthority' to attach PDFs.",
    isList: true,
    itemFields: [
      { key: "citation", label: "Case Name & Citation (e.g. Maneka Gandhi v. Union of India, (1978) 1 SCC 248)", kind: "text" },
      { key: "proposition", label: "Proposition / Relevant Paras", kind: "longtext" },
    ],
  },
  { path: "filing.exemptOtActive", tab: "Draft", label: "Include Exemption from Official Translation IA", description: "Auto-triggered whenever any annexure is marked as a translated copy; can also be toggled manually.", isList: false, kind: "boolean" },
  { path: "filing.exemptOtUserReason", tab: "Draft", label: "Reason for Not Obtaining Official Translation (optional)", description: "", isList: false, kind: "longtext" },
];

export function catalogFor(mode: DraftMode): CatalogEntry[] {
  if (mode === "WritPetitionDHC") return WP_FIELD_CATALOG;
  if (mode === "OriginalApplicationCAT") return OA_FIELD_CATALOG;
  if (mode === "CustomCourt") return CUSTOM_COURT_FIELD_CATALOG;
  if (mode === "ExistingMatterFiling") return FILING_FIELD_CATALOG;
  return FIELD_CATALOG;
}

// ── Validation map ────────────────────────────────────────────────────────────
// Validation accepts the SUPERSET of all catalogs: shared paths (petitioners,
// listOfDates, …) get their leaf fields merged so an op valid in any mode
// passes. If one mode accepts free text where another uses an enum (e.g.
// deponent.role), validation widens to text so Custom Court / Filings pass.

function mergeLeafFields(a?: LeafField[], b?: LeafField[]): LeafField[] | undefined {
  if (!a) return b;
  if (!b) return a;
  const out = a.map((f) => ({ ...f }));
  for (const f of b) {
    const i = out.findIndex((x) => x.key === f.key);
    if (i < 0) { out.push({ ...f }); continue; }
    const merged = { ...out[i] };
    if (out[i].kind === "text" || f.kind === "text" || out[i].kind === "longtext" || f.kind === "longtext") {
      merged.kind = out[i].kind === "longtext" || f.kind === "longtext" ? "longtext" : "text";
      merged.enumValues = undefined;
    } else if (out[i].enumValues || f.enumValues) {
      merged.enumValues = Array.from(new Set([...(out[i].enumValues ?? []), ...(f.enumValues ?? [])]));
    }
    merged.itemFields = mergeLeafFields(out[i].itemFields, f.itemFields);
    out[i] = merged;
  }
  return out;
}

function buildValidationMap(): Map<string, CatalogEntry> {
  const map = new Map<string, CatalogEntry>(FIELD_CATALOG.map((e) => [e.path, e]));
  for (const e of [...WP_FIELD_CATALOG, ...OA_FIELD_CATALOG, ...CUSTOM_COURT_FIELD_CATALOG, ...FILING_FIELD_CATALOG]) {
    const existing = map.get(e.path);
    if (!existing) { map.set(e.path, e); continue; }
    const widenToText =
      !existing.isList &&
      !e.isList &&
      ((existing.kind === "enum" && (e.kind === "text" || e.kind === "longtext")) ||
        (e.kind === "enum" && (existing.kind === "text" || existing.kind === "longtext")));
    map.set(e.path, {
      ...existing,
      ...(widenToText
        ? { kind: existing.kind === "longtext" || e.kind === "longtext" ? "longtext" : "text", enumValues: undefined }
        : {
            enumValues: existing.enumValues || e.enumValues
              ? Array.from(new Set([...(existing.enumValues ?? []), ...(e.enumValues ?? [])]))
              : undefined,
          }),
      itemFields: mergeLeafFields(existing.itemFields, e.itemFields),
    });
  }
  return map;
}

const CATALOG_BY_PATH = buildValidationMap();

export function getFieldDescriptor(path: string): CatalogEntry | undefined {
  return CATALOG_BY_PATH.get(path);
}

// Group catalog entries by tab, preserving first-seen order — used to render the
// field map in the system prompt.
export function catalogByTab(mode: DraftMode = "SLP"): { tab: string; entries: CatalogEntry[] }[] {
  const order: string[] = [];
  const map = new Map<string, CatalogEntry[]>();
  for (const e of catalogFor(mode)) {
    if (!map.has(e.tab)) {
      map.set(e.tab, []);
      order.push(e.tab);
    }
    map.get(e.tab)!.push(e);
  }
  return order.map((tab) => ({ tab, entries: map.get(tab)! }));
}
