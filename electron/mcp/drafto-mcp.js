#!/usr/bin/env node
// ── Drafto Local MCP Server (stdio JSON-RPC 2.0) ─────────────────────────────
// Zero-dependency standalone Node.js MCP server. Spawned by Claude Desktop,
// Google Antigravity, Claude Code CLI, Cursor, or any standard MCP host.
//
// Communicates strictly over stdin/stdout (newline-delimited JSON-RPC 2.0).
// NEVER write anything except JSON-RPC messages to stdout; use stderr for logs.
//
// Talks to the live running Drafto Electron desktop app over localhost
// (127.0.0.1:<port>) authenticated with a per-session 256-bit Bearer token
// discovered from ~/.drafto/mcp-bridge.json.

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const readline = require("readline");

const SERVER_NAME = "drafto";
const SERVER_VERSION = "3.1.3";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"];
const BRIDGE_FILE = path.join(os.homedir(), ".drafto", "mcp-bridge.json");

const SERVER_INSTRUCTIONS = [
  "You are connected to Drafto, a desktop legal drafting application for Indian courts: Supreme Court (SLP, Statutory Appeal, Art. 32 Writ Petition, PIL), Delhi High Court (Writ Petition), CAT (Original Application), Custom Court / Tribunal / Commission / Arbitral Forum (.custom), and Subsequent Filings in an Existing Matter (.filing — IA/CM/MA, Counter-Affidavit, Rejoinder, Additional Affidavit, Written Submissions).",
  "Workflow rules:",
  "1. Always call `drafto_get_status` first to see whether a project is open, its courtType, and which sections are already filled.",
  "2. Always call `drafto_get_schema_and_instructions` before calling `drafto_update_fields` or `drafto_append_list_rows` so you use Drafto's exact field paths, row column names, HTML formatting tags, and court-specific drafting conventions.",
  "3. When drafting Grounds, Questions of Law, Synopsis, Applications, Counter-Affidavits, Rejoinders, or Written Submissions based on an existing matter, call `drafto_read_petition` first so your citations, dates, party designations, and Annexure labels (P-1 / A-1 / R-1 / R2-1 / RJ-1 / Annexure-1 / Annexure-A / custom) match verbatim.",
  "4. For Subsequent Filings (Counter-Affidavit, Rejoinder, Additional Affidavit, Written Submissions), remember that Prayers (`filing.includePrayers`) and Court Fee (`filing.includeCourtFee`) default to FALSE — only enable them when the user asks or the filing genuinely requires them (for IA/CM/MA they default to TRUE).",
  "5. Never invent facts, dates, case numbers, or party names not present in the user's case files or the open petition.",
  "6. Write drafted legal text directly into Drafto fields via `drafto_update_fields` or `drafto_append_list_rows` instead of pasting long drafts in chat. Keep chat replies concise summaries of what you populated in Drafto.",
].join("\n");

// ── Tool Definitions ─────────────────────────────────────────────────────────

const TOOLS = [
  {
    name: "drafto_get_status",
    description:
      "Inspect the currently running Drafto window: whether a project is open in the workspace or on the Welcome Hub, project name & file path, courtType (SLP, Appeal, WritPetitionSC, WritPetitionPIL, WritPetitionDHC, OriginalApplicationCAT, CustomCourt, ExistingMatterFiling), caseType, Custom Court / Existing-Matter Filing summary, read-only status, and a compact count of every populated section.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "drafto_get_schema_and_instructions",
    description:
      "Retrieve Drafto's exact allowed field paths, column schemas, HTML formatting rules, and court-specific legal drafting rules for the currently open project (including CustomCourt and ExistingMatterFiling). Always call this before writing to Drafto fields.",
    inputSchema: {
      type: "object",
      properties: {
        section: {
          type: "string",
          description:
            "Optional filter to return a smaller schema slice: 'all' (default), 'preliminary', 'parties', 'impugned', 'lod', 'synopsis', 'facts', 'qol', 'grounds', 'reliefs', 'interim', 'applications', 'proforma', 'checklist', 'customcourt', 'filing', 'case', 'draft'.",
        },
        includeDraftingRules: {
          type: "boolean",
          description:
            "Include Drafto's full court-specific legal drafting & formatting instructions (default true). Set false for a compact field-path reference only.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "drafto_read_petition",
    description:
      "Read the current contents of the open project in Drafto, along with the live chronological Annexure Map (exact Annexure labels like P-1, A-1, R-1, R2-1, RJ-1, Annexure-1, Annexure-A, or custom prefix with titles and dates). Use `sections` to read only the parts you need.",
    inputSchema: {
      type: "object",
      properties: {
        sections: {
          type: "array",
          items: {
            type: "string",
            enum: [
              "all",
              "meta",
              "parties",
              "impugned",
              "lod",
              "synopsis",
              "facts",
              "qol",
              "grounds",
              "reliefs",
              "interim",
              "applications",
              "proforma",
              "checklist",
              "annexures",
              "appendix",
              "uploads",
              "customCourt",
              "filing",
            ],
          },
          description:
            "Which sections of the open project to return. Defaults to ['meta', 'parties', 'impugned', 'annexures', 'lod', 'synopsis'] (or ['meta', 'parties', 'filing', 'annexures'] for ExistingMatterFiling). Pass ['all'] for everything.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "drafto_update_fields",
    description:
      "Populate or replace one or more fields/tables in the live open Drafto project (including CustomCourt `customCourt.*` and ExistingMatterFiling `filing.*` fields). Every operation is validated against Drafto's field catalog, sanitized, and applied live with an automatic Undo snapshot (Ctrl+Z reverts it). For list fields, `items` replaces the full table; use `drafto_append_list_rows` to append without replacing.",
    inputSchema: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description:
            "Short 1-sentence human-readable summary shown in Drafto's notification toast (e.g., 'Drafted Counter-Affidavit preliminary objections and para-wise reply').",
        },
        operations: {
          type: "array",
          description:
            "Array of Drafto field operations. Scalar fields use { path, value }; list fields use { path, items }.",
          items: {
            type: "object",
            properties: {
              path: {
                type: "string",
                description:
                  "Exact dot-path from drafto_get_schema_and_instructions (e.g., 'synopsis', 'listOfDates', 'grounds', 'questionsOfLaw', 'petitioners', 'respondents', 'wp.reliefs', 'wp.factsRows', 'oa.reliefs', 'customCourt.courtName', 'filing.bodyRows', 'filing.paraWiseRows', 'filing.prayers', 'filing.authorities', 'filing.includePrayers', 'filing.includeCourtFee').",
              },
              value: {
                description:
                  "Value for a scalar field (string, HTML string for rich longtext, boolean, number, or yyyy-mm-dd ISO date).",
              },
              items: {
                type: "array",
                description: "Full array of row objects for a list field.",
                items: { type: "object" },
              },
            },
            required: ["path"],
          },
          minItems: 1,
        },
      },
      required: ["operations"],
      additionalProperties: false,
    },
  },
  {
    name: "drafto_append_list_rows",
    description:
      "Append one or more new rows to an existing list/table in the open Drafto project (such as 'listOfDates', 'grounds', 'questionsOfLaw', 'petitioners', 'respondents', 'wp.reliefs', 'wp.factsRows', 'oa.reliefs', 'oa.factsRows', 'filing.bodyRows', 'filing.paraWiseRows', 'filing.prayers', 'filing.authorities') without overwriting existing rows. Creates an automatic Undo snapshot.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Exact list field path (e.g., 'listOfDates', 'grounds', 'filing.bodyRows', 'filing.paraWiseRows', 'filing.authorities').",
        },
        items: {
          type: "array",
          description: "Row objects to append, matching the column schema from drafto_get_schema_and_instructions.",
          items: { type: "object" },
          minItems: 1,
        },
        summary: {
          type: "string",
          description: "Optional short summary shown in Drafto's toast notification.",
        },
      },
      required: ["path", "items"],
      additionalProperties: false,
    },
  },
  {
    name: "drafto_attach_annexure_pdf",
    description:
      "Link an existing local PDF file on disk to an annexure entry (main copy OR companion typed/translated copy) in the open project's List of Dates, Facts table, or Existing-Matter Filing body/para-wise table. Matched by annexureId, annexureTitle, or 0-based rowIndex.",
    inputSchema: {
      type: "object",
      properties: {
        filePath: {
          type: "string",
          description: "Absolute path to an existing .pdf file on the user's computer.",
        },
        slot: {
          type: "string",
          enum: ["main", "typedOrTranslated"],
          description:
            "Which PDF slot on the annexure to attach to: 'main' (default — filePath) or 'typedOrTranslated' (companion typed/translated copy — typedOrTranslatedFilePath).",
        },
        source: {
          type: "string",
          enum: ["auto", "listOfDates", "wp.factsRows", "oa.factsRows", "filing.bodyRows", "filing.paraWiseRows"],
          description:
            "Which annexure table to target (default 'auto' — uses the active annexureMode table, or searches across filing.bodyRows / filing.paraWiseRows / listOfDates for ExistingMatterFiling).",
        },
        annexureId: {
          type: "string",
          description: "Exact annexure `id` from `drafto_read_petition` annexureMap (most reliable selector).",
        },
        rowIndex: {
          type: "integer",
          description: "0-based index of the List of Dates / Facts / Filing row to attach to (optional if matching by annexureId or annexureTitle).",
        },
        annexureIndex: {
          type: "integer",
          description: "0-based index of the annexure inside that row (defaults to 0, or creates a new annexure if createIfMissing is true).",
        },
        annexureTitle: {
          type: "string",
          description:
            "Title of the annexure to match (case-insensitive substring match across rows when rowIndex/annexureId omitted, or title to use when creating a new annexure).",
        },
        annexureDate: {
          type: "string",
          description: "Optional date string (e.g., '15.03.2025') when creating a new annexure.",
        },
        copyType: {
          type: "string",
          description: "Optional copy type (e.g., 'true copy', 'true and typed copy', 'true and translated copy').",
        },
        createIfMissing: {
          type: "boolean",
          description: "If true and rowIndex has no matching annexure, append a new annexure entry to that row.",
        },
      },
      required: ["filePath"],
      additionalProperties: false,
    },
  },
  {
    name: "drafto_attach_file",
    description:
      "Unified PDF attachment tool for ANY upload slot in Drafto: annexure main PDF, annexure typed/translated copy PDF, Colly constituent PDF, Appendix PDF, IA/CM/MA ground annexure PDF, Certified-Copy Exemption receipt PDF, signed CM/MA affidavit PDF, WP/Custom Court/CAT uploads, Existing-Matter Filing uploads (signedMain, signedAffidavit, otSignedAffidavit, proofOfService, courtFee, signedVakalatnama), Written Submissions Compilation of Authorities judgment PDFs (`filingAuthority`), or SC Paperbook merge slots.",
    inputSchema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          enum: [
            "annexure",
            "annexureTypedOrTranslated",
            "collyDocument",
            "appendix",
            "iaAnnexure",
            "certifiedCopyReceipt",
            "signedAffidavit",
            "wpUpload",
            "oaUpload",
            "filingUpload",
            "filingAuthority",
            "pdfMergeItem",
          ],
          description: "Which Drafto file slot to attach the PDF to.",
        },
        filePath: {
          type: "string",
          description: "Absolute path to an existing .pdf file on disk.",
        },
        source: {
          type: "string",
          enum: ["auto", "listOfDates", "wp.factsRows", "oa.factsRows", "filing.bodyRows", "filing.paraWiseRows"],
          description: "For target='annexure'|'annexureTypedOrTranslated'|'collyDocument': table source (default 'auto').",
        },
        annexureId: {
          type: "string",
          description: "For annexure/collyDocument: exact annexure id from annexureMap.",
        },
        rowIndex: {
          type: "integer",
          description: "0-based row index (for annexure, collyDocument, appendix, filingAuthority, or iaAnnexure ground row).",
        },
        annexureIndex: {
          type: "integer",
          description: "0-based annexure index within the row (or collyDocument index for collyDocument).",
        },
        title: {
          type: "string",
          description: "Title/citation to match (or set when creating a new annexure/appendix/colly/filingAuthority entry).",
        },
        date: {
          type: "string",
          description: "Optional date string when creating a new annexure/colly/IA annexure entry.",
        },
        copyType: {
          type: "string",
          description: "Optional copyType for annexure creation.",
        },
        appendixKind: {
          type: "string",
          enum: ["provisions", "judgment", "custom"],
          description: "For target='appendix' when createIfMissing=true (default 'custom').",
        },
        iaScope: {
          type: "string",
          enum: [
            "condonationOfDelay",
            "condonationOfDelayInRefiling",
            "exemptionFromSurrendering",
            "suspensionOfSentence",
            "customIa",
            "wpCustomCm",
            "oaMa",
            "wpStay",
            "wpLengthySynopsis",
            "wpExemptionCopies",
          ],
          description: "For target='iaAnnexure' or 'signedAffidavit': identifies which IA/CM/MA to attach to.",
        },
        iaIndex: {
          type: "integer",
          description: "0-based index into customIas / wp.customCms / oa.mas (for iaAnnexure or signedAffidavit).",
        },
        uploadKey: {
          type: "string",
          enum: [
            "courtFee",
            "proofOfService",
            "signedAffidavit",
            "signedLastPage",
            "signedVakalatnama",
            "signedMain",
            "otSignedAffidavit",
          ],
          description:
            "For target='wpUpload', 'oaUpload', or 'filingUpload': which upload slot to populate. (filingUpload accepts signedMain, signedAffidavit, otSignedAffidavit, proofOfService, courtFee, signedVakalatnama.)",
        },
        mergeItemId: {
          type: "string",
          description:
            "For target='pdfMergeItem': exact Paperbook slot ID (e.g. 'slpAffidavit', 'vakalatnama', 'impugnedOrder_<id>', 'custodyCertificate', 'firDetails', 'proofOfService', 'memoOfParties').",
        },
        mergeItemLabel: {
          type: "string",
          description: "Optional display label if creating a new pdfMergeItem entry.",
        },
        createIfMissing: {
          type: "boolean",
          description: "If true, creates the annexure/appendix/colly/filingAuthority/IA-annexure entry if it does not yet exist.",
        },
      },
      required: ["target", "filePath"],
      additionalProperties: false,
    },
  },
  {
    name: "drafto_patch_list_row",
    description:
      "Surgically update, insert, or delete a SINGLE row in any Drafto list table (such as 'listOfDates', 'grounds', 'questionsOfLaw', 'petitioners', 'respondents', 'appeal.prayers', 'wp.reliefs', 'wp.factsRows', 'oa.reliefs', 'oa.factsRows', 'appendixItems', 'customIas', 'wp.customCms', 'oa.mas', 'filing.bodyRows', 'filing.paraWiseRows', 'filing.prayers', 'filing.authorities') without re-sending the entire table. Preserves existing row IDs and attached PDFs.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Exact list field path (e.g., 'listOfDates', 'grounds', 'filing.bodyRows', 'filing.paraWiseRows', 'filing.authorities').",
        },
        action: {
          type: "string",
          enum: ["update", "insert", "delete"],
          description: "Operation on the row: 'update' merges `data` into the matched row; 'insert' inserts `data` at `index` (or end); 'delete' removes the matched row.",
        },
        index: {
          type: "integer",
          description: "0-based row index (optional if `rowId` is provided for update/delete).",
        },
        rowId: {
          type: "string",
          description: "Exact row `id` from `drafto_read_petition` (alternative to `index`).",
        },
        data: {
          type: "object",
          description: "Fields to merge (for 'update') or full row object (for 'insert').",
        },
        summary: {
          type: "string",
          description: "Optional short summary shown in Drafto's toast notification.",
        },
      },
      required: ["path", "action"],
      additionalProperties: false,
    },
  },
  {
    name: "drafto_sync_facts_from_lod",
    description:
      "Regenerate the Facts narrative (wp.facts for SC Appeal / SC WP / DHC WP / Custom Court, or oa.facts for CAT OA) directly from the open petition's List of Dates using Drafto's built-in transposition engine with automatic Annexure sentences. Creates an Undo snapshot.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "drafto_save_project",
    description:
      "Immediately save the open project to disk (atomic write + rolling backup), equivalent to pressing Ctrl+S in Drafto.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "drafto_list_projects",
    description:
      "List recent Drafto projects and saved project files (.drafto, .dhcwp, .catoa, .scwp, .scpil, .scappeal, .custom, .filing) in the user's Drafto save folder.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          description: "Maximum number of projects to return (default 25).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "drafto_open_project",
    description:
      "Open an existing Drafto project file on disk in the live Drafto window so you can read and edit it. Use `drafto_list_projects` first to discover exact paths.",
    inputSchema: {
      type: "object",
      properties: {
        filePath: {
          type: "string",
          description: "Absolute path to the .drafto / .dhcwp / .catoa / .scwp / .scpil / .scappeal / .custom / .filing file.",
        },
      },
      required: ["filePath"],
      additionalProperties: false,
    },
  },
  {
    name: "drafto_new_petition",
    description:
      "Create a brand-new blank draft in the live Drafto window for a specific court/document type (including CustomCourt and ExistingMatterFiling).",
    inputSchema: {
      type: "object",
      properties: {
        courtType: {
          type: "string",
          enum: [
            "SLP",
            "Appeal",
            "WritPetitionSC",
            "WritPetitionPIL",
            "WritPetitionDHC",
            "OriginalApplicationCAT",
            "CustomCourt",
            "ExistingMatterFiling",
          ],
          description:
            "Court & document type: SLP, Appeal, WritPetitionSC, WritPetitionPIL, WritPetitionDHC, OriginalApplicationCAT, CustomCourt (any custom High Court / Tribunal / Commission / Arbitral Forum), or ExistingMatterFiling (blank IA / Counter-Affidavit / Rejoinder / Additional Affidavit / Written Submissions).",
        },
      },
      required: ["courtType"],
      additionalProperties: false,
    },
  },
  {
    name: "drafto_new_filing",
    description:
      "Create a brand-new subsequent filing (.filing — IA/CM/MA, Counter-Affidavit, Rejoinder, Additional Affidavit, or Written Submissions) cloned directly from the currently open Drafto matter. Carries over court/forum, parties, advocate/AoR details, and smart annexure series (R- for sole Respondent, R1-/R2- for specific Respondent, RJ- for Rejoinder, or continuing annexure numbering). Leaves the original project file untouched.",
    inputSchema: {
      type: "object",
      properties: {
        filingType: {
          type: "string",
          enum: ["ia", "counterAffidavit", "rejoinder", "additionalAffidavit", "writtenSubmissions"],
          description: "Type of subsequent filing to create.",
        },
        filingSide: {
          type: "string",
          enum: ["petitioner", "respondent"],
          description: "Which side is filing (defaults to 'respondent' for counterAffidavit, 'petitioner' for others).",
        },
        filingPartyMode: {
          type: "string",
          enum: ["sole", "all", "specific", "custom"],
          description: "Scope of filing party (e.g. 'sole' -> Annexure R-1; 'specific' with filingPartyNumber=2 -> Annexure R2-1).",
        },
        filingPartyNumber: {
          type: "integer",
          description: "1-based party number when filingPartyMode is 'specific' (e.g. 2 for Respondent No. 2).",
        },
        filingPartyCustomLabel: {
          type: "string",
          description: "Custom filing party label when filingPartyMode is 'custom'.",
        },
        mainCaseNumber: {
          type: "string",
          description: "Optional existing pending case number (e.g. 'SLP (C) No. 12345 of 2026').",
        },
        continueAnnexures: {
          type: "boolean",
          description: "If true, continues the source draft's annexure series & next number (e.g. Annexure A-46 after 45 existing annexures).",
        },
      },
      required: ["filingType"],
      additionalProperties: false,
    },
  },
  {
    name: "drafto_fork_project",
    description:
      "Fork the currently open Drafto draft to a different court/document type (e.g. forking an SC Appeal or DHC WP to CustomCourt, or DHC WP to SLP). Transfers Parties, List of Dates, Facts, Grounds, Reliefs, Advocate, and Deponent into a fresh unsaved draft while leaving the original file on disk untouched.",
    inputSchema: {
      type: "object",
      properties: {
        targetCourtType: {
          type: "string",
          enum: [
            "SLP",
            "Appeal",
            "WritPetitionSC",
            "WritPetitionPIL",
            "WritPetitionDHC",
            "OriginalApplicationCAT",
            "CustomCourt",
          ],
          description: "Target court/document type for the forked draft.",
        },
      },
      required: ["targetCourtType"],
      additionalProperties: false,
    },
  },
];

// ── MCP Prompts (Guided Legal Workflows) ─────────────────────────────────────

const PROMPTS = [
  {
    name: "draft_grounds_and_qol",
    description:
      "Read the open Drafto petition's List of Dates & Synopsis and draft crisp Grounds (and Questions of Law for SC) directly into Drafto.",
    arguments: [
      {
        name: "focus",
        description: "Optional legal angle or specific points to emphasize.",
        required: false,
      },
    ],
  },
  {
    name: "draft_from_brief",
    description:
      "Read attached case files / impugned order and populate Parties, Impugned Order, List of Dates, Synopsis, Questions of Law, Grounds, and Reliefs directly in Drafto.",
    arguments: [
      {
        name: "instructions",
        description: "Optional special drafting instructions from the advocate.",
        required: false,
      },
    ],
  },
  {
    name: "import_verbatim_draft",
    description:
      "Transcribe an existing Word/PDF petition draft verbatim into the open Drafto project while preserving bold/italic/underline, lists, headings, and annexures.",
    arguments: [],
  },
  {
    name: "draft_subsequent_filing",
    description:
      "Clone the open matter into a Counter-Affidavit, Rejoinder, IA/CM/MA, Additional Affidavit, or Written Submissions and draft its contents directly in Drafto.",
    arguments: [
      {
        name: "filingType",
        description: "ia, counterAffidavit, rejoinder, additionalAffidavit, or writtenSubmissions",
        required: true,
      },
      {
        name: "instructions",
        description: "Optional drafting instructions (e.g. para-wise vs standard, Respondent No. 2, include authorities).",
        required: false,
      },
    ],
  },
];

function buildPromptMessages(name, args = {}) {
  if (name === "draft_grounds_and_qol") {
    const focus = args.focus ? `\nAdditional emphasis requested by advocate: ${args.focus}` : "";
    return {
      description: "Draft Grounds (and Questions of Law where applicable) directly into Drafto",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              "Please inspect my open petition in Drafto (`drafto_get_status`), read Drafto's schema & drafting rules (`drafto_get_schema_and_instructions`), and read my current Parties, Impugned Order, List of Dates, Synopsis, and Annexure Map (`drafto_read_petition`). " +
              "Then draft persuasive, court-ready Grounds (and Questions of Law if this is a Supreme Court SLP/Appeal) citing the exact dates and Annexure numbers from my petition, and write them straight into Drafto using `drafto_update_fields`." +
              focus,
          },
        },
      ],
    };
  }
  if (name === "draft_from_brief") {
    const extra = args.instructions ? `\nAdvocate's instructions: ${args.instructions}` : "";
    return {
      description: "Draft a petition from case material directly into Drafto",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              "Using the case documents I have shared in this chat, please populate my open petition in Drafto. " +
              "First call `drafto_get_status` and `drafto_get_schema_and_instructions` so you follow Drafto's exact field paths, formatting rules, and court conventions. " +
              "Extract accurate Parties, Impugned Order details, chronological List of Dates (with annexures), Synopsis, Questions of Law (if SC), Grounds, and Reliefs/Prayers, and apply them directly to Drafto via `drafto_update_fields`. " +
              "Never invent facts or dates; flag any missing particulars in your brief summary." +
              extra,
          },
        },
      ],
    };
  }
  if (name === "import_verbatim_draft") {
    return {
      description: "Import an existing draft verbatim into Drafto",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              "Please reproduce the petition draft I have shared **verbatim** into my open Drafto project without paraphrasing or dropping text. " +
              "Call `drafto_get_status` and `drafto_get_schema_and_instructions` first, preserve bold (`<strong>`), italics (`<em>`), underline (`<u>`), headings, blockquotes, and ordered/unordered lists in Drafto's exact HTML schema, and write every section directly into Drafto using `drafto_update_fields`.",
          },
        },
      ],
    };
  }
  if (name === "draft_subsequent_filing") {
    const ft = args.filingType || "counterAffidavit";
    const extra = args.instructions ? `\nAdditional instructions: ${args.instructions}` : "";
    return {
      description: `Draft a ${ft} in Drafto`,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Please inspect my open Drafto matter (\`drafto_get_status\`), spin up a new \`${ft}\` using \`drafto_new_filing\` (or edit the open filing if already an ExistingMatterFiling), call \`drafto_get_schema_and_instructions\`, and draft the complete filing directly into Drafto using \`drafto_update_fields\`. ` +
              "Remember that Prayers and Court Fee default to OFF for Counter-Affidavits, Rejoinders, Additional Affidavits, and Written Submissions (and ON for IA/CM/MA)." +
              extra,
          },
        },
      ],
    };
  }
  return null;
}

// ── Local HTTP Bridge Client ─────────────────────────────────────────────────

function readBridgeInfo() {
  try {
    if (!fs.existsSync(BRIDGE_FILE)) return null;
    const raw = fs.readFileSync(BRIDGE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.port || !parsed.token) return null;
    return parsed;
  } catch {
    return null;
  }
}

function callDraftoBridge(tool, args) {
  return new Promise((resolve) => {
    const bridge = readBridgeInfo();
    if (!bridge) {
      return resolve({
        ok: false,
        error:
          "Drafto desktop app is not currently running (no active bridge file found at ~/.drafto/mcp-bridge.json). Please open Drafto on your computer and try again.",
      });
    }

    const body = JSON.stringify({ tool, args: args || {} });
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: Number(bridge.port),
        path: "/mcp/tool",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body, "utf8"),
          Authorization: `Bearer ${bridge.token}`,
        },
        timeout: 65000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          try {
            const data = JSON.parse(raw);
            resolve(data);
          } catch {
            resolve({
              ok: false,
              error: `Unexpected response from Drafto bridge (HTTP ${res.statusCode}): ${raw.slice(0, 300)}`,
            });
          }
        });
      }
    );

    req.on("timeout", () => {
      req.destroy();
      resolve({
        ok: false,
        error: "Timed out waiting for Drafto to respond (65s). Check that the Drafto window is responsive.",
      });
    });

    req.on("error", (err) => {
      if (err && (err.code === "ECONNREFUSED" || err.code === "ECONNRESET")) {
        resolve({
          ok: false,
          error:
            "Drafto desktop app does not appear to be running (connection refused on local bridge). Please launch Drafto and try again.",
        });
      } else {
        resolve({ ok: false, error: `Bridge connection error: ${err.message}` });
      }
    });

    req.write(body);
    req.end();
  });
}

// ── JSON-RPC 2.0 Stdio Transport ─────────────────────────────────────────────

function sendMessage(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  sendMessage({ jsonrpc: "2.0", id, error: err });
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== "object") return;
  const { id, method, params } = msg;

  // Notifications have no `id` and must not receive a response.
  if (id === undefined || id === null) {
    return;
  }

  try {
    switch (method) {
      case "initialize": {
        const requested = params && params.protocolVersion;
        const negotiated = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
          ? requested
          : SUPPORTED_PROTOCOL_VERSIONS[0];
        sendResult(id, {
          protocolVersion: negotiated,
          capabilities: {
            tools: { listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: {
            name: SERVER_NAME,
            version: SERVER_VERSION,
          },
          instructions: SERVER_INSTRUCTIONS,
        });
        return;
      }

      case "ping": {
        sendResult(id, {});
        return;
      }

      case "tools/list": {
        sendResult(id, { tools: TOOLS });
        return;
      }

      case "tools/call": {
        const toolName = params && params.name;
        const toolArgs = (params && params.arguments) || {};
        if (!toolName || !TOOLS.some((t) => t.name === toolName)) {
          sendError(id, -32602, `Unknown tool: ${toolName}`);
          return;
        }
        const resp = await callDraftoBridge(toolName, toolArgs);
        if (!resp || resp.ok === false) {
          sendResult(id, {
            isError: true,
            content: [
              {
                type: "text",
                text: (resp && resp.error) || "Drafto tool call failed.",
              },
            ],
          });
          return;
        }
        const text =
          typeof resp.text === "string"
            ? resp.text
            : JSON.stringify(resp.data !== undefined ? resp.data : resp, null, 2);
        sendResult(id, {
          content: [{ type: "text", text }],
        });
        return;
      }

      case "prompts/list": {
        sendResult(id, { prompts: PROMPTS });
        return;
      }

      case "prompts/get": {
        const promptName = params && params.name;
        const built = buildPromptMessages(promptName, (params && params.arguments) || {});
        if (!built) {
          sendError(id, -32602, `Unknown prompt: ${promptName}`);
          return;
        }
        sendResult(id, built);
        return;
      }

      case "resources/list": {
        sendResult(id, { resources: [] });
        return;
      }

      case "resources/templates/list": {
        sendResult(id, { resourceTemplates: [] });
        return;
      }

      default: {
        sendError(id, -32601, `Method not found: ${method}`);
        return;
      }
    }
  } catch (err) {
    sendError(id, -32603, `Internal MCP server error: ${err && err.message ? err.message : String(err)}`);
  }
}

// Listen on stdin line-by-line (MCP stdio uses newline-delimited JSON-RPC 2.0)
let inFlight = 0;
let stdinClosed = false;

function maybeExit() {
  if (stdinClosed && inFlight === 0) {
    // Allow stdout buffer to flush completely before exiting
    process.stdout.write("", () => process.exit(0));
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    sendError(null, -32700, `Parse error: ${err.message}`);
    return;
  }
  inFlight++;
  handleRequest(parsed)
    .catch((err) => {
      process.stderr.write(`[drafto-mcp] Unhandled error: ${err && err.stack ? err.stack : err}\n`);
    })
    .finally(() => {
      inFlight--;
      maybeExit();
    });
});

rl.on("close", () => {
  stdinClosed = true;
  maybeExit();
});

process.on("uncaughtException", (err) => {
  process.stderr.write(`[drafto-mcp] uncaughtException: ${err && err.stack ? err.stack : err}\n`);
});
