import type { DraftoProject } from "./schema";
import { annexureModeOf } from "./wp/facts-mode";
import { effectiveIncludePrayers } from "./filing/filing-helpers";

// Find & Replace operates on the form data model (the single source of truth),
// so it reaches every tab whether or not it is currently on screen. Each
// searchable leaf is described by its react-hook-form path, the scope group it
// belongs to (for selective find/replace), and whether its value is rich-text
// HTML (so matching/replacement only touches visible text, never tags).

export interface FieldDescriptor {
  path: string;
  group: SearchGroup;
  isHtml: boolean;
}

export const SEARCH_GROUPS = [
  'Basic Details',
  'Synopsis',
  'List of Dates',
  'Facts',
  'Questions of Law',
  'Grounds',
  'Main Prayers',
  'Interim Relief',
  'Appendix',
  'IAs',
  'Listing Proforma',
] as const;
export type SearchGroup = typeof SEARCH_GROUPS[number];

export interface FindOptions {
  caseSensitive: boolean;
}

// Build the list of searchable fields from a snapshot of the form values. Array
// lengths come from the snapshot so newly added rows are included.
export function buildSearchableFields(values: DraftoProject): FieldDescriptor[] {
  const fields: FieldDescriptor[] = [];
  const push = (path: string, group: SearchGroup, isHtml = false) => fields.push({ path, group, isHtml });
  const pushStringLeaves = (obj: Record<string, unknown> | undefined, prefix: string, group: SearchGroup) => {
    if (!obj) return;
    Object.keys(obj).forEach((k) => {
      if (typeof obj[k] === 'string') push(`${prefix}.${k}`, group);
    });
  };

  const ct = (values as any)?.courtType ?? 'SLP';
  const isAppealCt = ct === 'Appeal';
  const isSlpCt = ct === 'SLP';
  const isSlpFam = isSlpCt || isAppealCt;
  const isScWp = ct === 'WritPetitionSC' || ct === 'WritPetitionPIL';
  const isPilCt = ct === 'WritPetitionPIL';
  const isDhcWp = ct === 'WritPetitionDHC';
  const isCustomCt = ct === 'CustomCourt';
  const isWpLike = isDhcWp || isCustomCt;
  const isFilingCt = ct === 'ExistingMatterFiling';
  const isCatOa = ct === 'OriginalApplicationCAT';

  // ── Basic Details (plain text & preliminary HTML) ──
  const partyTextKeys = ['name', 'address', 'positionInEarlierCourt', 'fatherName', 'through', 'occupation', 'aadhaar', 'pan', 'cin', 'email', 'phone'];
  const parties = (arr: any[] | undefined, prefix: string) =>
    (arr ?? []).forEach((_, i) => {
      partyTextKeys.forEach((k) => push(`${prefix}.${i}.${k}`, 'Basic Details'));
    });
  parties(values.petitioners, 'petitioners');
  parties(values.respondents, 'respondents');

  if (isSlpFam) {
    (values.commonOrderParties ?? []).forEach((g, gi) => {
      push(`commonOrderParties.${gi}.caseNumber`, 'Basic Details');
      parties(g.petitioners, `commonOrderParties.${gi}.petitioners`);
      parties(g.respondents, `commonOrderParties.${gi}.respondents`);
    });
    (values.impugnedOrders ?? []).forEach((_, i) => {
      push(`impugnedOrders.${i}.caseNumber`, 'Basic Details');
      push(`impugnedOrders.${i}.court`, 'Basic Details');
      push(`impugnedOrders.${i}.customCourt`, 'Basic Details');
      push(`impugnedOrders.${i}.effect`, 'Basic Details');
    });
    push('intraCourtAppealReason', 'Basic Details');
    push('para1BContent', 'Basic Details', false);
    if (isAppealCt) {
      push('appeal.provisionCustom', 'Basic Details');
    }
  }

  if (isPilCt) {
    const pil = (values as any).pil;
    if (pil) {
      Object.keys(pil).forEach((k) => {
        if (typeof pil[k] === 'string') {
          push(`pil.${k}`, 'Basic Details', k === 'injuryToPublic');
        }
      });
    }
  }

  if (isSlpFam || isScWp) {
    ['aorName', 'aorCode', 'filingPlace', 'drawnByName', 'drawnByPlace', 'settledByName', 'settledByPlace']
      .forEach((k) => push(`advocate.${k}`, 'Basic Details'));
  } else {
    push('advocate.filingPlace', 'Basic Details');
  }

  if (isWpLike) {
    ['name', 'firm', 'address', 'enrolmentNo', 'email', 'phone'].forEach((k) => push(`wp.advocate.${k}`, 'Basic Details'));
    if (isDhcWp) {
      push('wp.urgencyGrounds', 'Basic Details', true);
      pushStringLeaves((values as any).wp?.indexDisclosures, 'wp.indexDisclosures', 'Basic Details');
    }
    if (isCustomCt) {
      pushStringLeaves((values as any).customCourt, 'customCourt', 'Basic Details');
    }
  }

  if (isFilingCt) {
    ['aorName', 'aorCode', 'filingPlace', 'drawnByName', 'drawnByPlace', 'settledByName', 'settledByPlace']
      .forEach((k) => push(`advocate.${k}`, 'Basic Details'));
    ['name', 'firm', 'address', 'enrolmentNo', 'email', 'phone'].forEach((k) => push(`wp.advocate.${k}`, 'Basic Details'));
    ['mainCaseNumber', 'mainCaseJurisdiction', 'mainCourtName', 'mainDocumentType', 'filingPartyCustomLabel', 'replyingToLabel', 'iaTitle', 'iaProvision', 'iaPara1Custom', 'iaPara2', 'exemptOtUserReason']
      .forEach((k) => push(`filing.${k}`, 'Basic Details'));
  }

  if (isCatOa) {
    ['name', 'firm', 'address', 'enrolmentNo', 'email', 'phone'].forEach((k) => push(`oa.advocate.${k}`, 'Basic Details'));
    ['jurisdictionPostedNote', 'jurisdictionCauseNote', 'limitationCustom', 'limitationNote', 'postalOrders']
      .forEach((k) => push(`oa.${k}`, 'Basic Details'));
  }

  ['name', 'fatherName', 'address', 'location', 'age'].forEach((k) => push(`deponent.${k}`, 'Basic Details'));

  // ── Synopsis (HTML) ──
  if (!isFilingCt) {
    push('synopsis', 'Synopsis', true);
  }

  // ── List of Dates ──
  const activeAnnexMode = isSlpCt ? 'lod' : annexureModeOf(values);
  if (!isFilingCt || (values as any)?.filing?.includeListOfDates) {
    (values.listOfDates ?? []).forEach((row, i) => {
      push(`listOfDates.${i}.date`, 'List of Dates');
      push(`listOfDates.${i}.event`, 'List of Dates', true);
      if (activeAnnexMode === 'lod' || isFilingCt) {
        (row.annexures ?? []).forEach((_, j) => {
          push(`listOfDates.${i}.annexures.${j}.title`, 'List of Dates');
          push(`listOfDates.${i}.annexures.${j}.customText`, 'List of Dates');
        });
      }
    });
  }

  // ── Existing-Matter Filing body, para-wise reply/rejoinder, prayers, authorities ──
  if (isFilingCt) {
    const fl = (values as any).filing || {};
    (fl.bodyRows ?? []).forEach((row: any, i: number) => {
      if (row?.isHeading) push(`filing.bodyRows.${i}.heading`, 'Facts');
      else push(`filing.bodyRows.${i}.event`, 'Facts', true);
      (row?.annexures ?? []).forEach((_: any, j: number) => {
        push(`filing.bodyRows.${i}.annexures.${j}.title`, 'Facts');
        push(`filing.bodyRows.${i}.annexures.${j}.customText`, 'Facts');
      });
    });
    (fl.paraWiseRows ?? []).forEach((row: any, i: number) => {
      push(`filing.paraWiseRows.${i}.date`, 'Grounds');
      if (row?.isHeading) push(`filing.paraWiseRows.${i}.heading`, 'Grounds');
      else push(`filing.paraWiseRows.${i}.event`, 'Grounds', true);
      (row?.annexures ?? []).forEach((_: any, j: number) => {
        push(`filing.paraWiseRows.${i}.annexures.${j}.title`, 'Grounds');
        push(`filing.paraWiseRows.${i}.annexures.${j}.customText`, 'Grounds');
      });
    });
    if (effectiveIncludePrayers(values)) {
      (fl.prayers ?? []).forEach((row: any, i: number) => {
        push(`filing.prayers.${i}.particulars`, 'Main Prayers', true);
      });
    }
    (fl.authorities ?? []).forEach((_: any, i: number) => {
      push(`filing.authorities.${i}.citation`, 'Appendix');
      push(`filing.authorities.${i}.proposition`, 'Appendix');
    });
  }

  // ── Facts (Appeal, SC WP/PIL, DHC WP, Custom Court, CAT OA) ──
  if (isAppealCt || isScWp || isWpLike) {
    const fRows = (values as any).wp?.factsRows ?? [];
    if (fRows.length === 0) {
      push('wp.facts', 'Facts', true);
    }
    fRows.forEach((row: any, i: number) => {
      if (row?.isHeading) push(`wp.factsRows.${i}.heading`, 'Facts');
      else push(`wp.factsRows.${i}.event`, 'Facts', true);
      if (activeAnnexMode === 'facts') {
        (row?.annexures ?? []).forEach((_: any, j: number) => {
          push(`wp.factsRows.${i}.annexures.${j}.title`, 'Facts');
          push(`wp.factsRows.${i}.annexures.${j}.customText`, 'Facts');
        });
      }
    });
  }
  if (isCatOa) {
    const fRows = (values as any).oa?.factsRows ?? [];
    if (fRows.length === 0) {
      push('oa.facts', 'Facts', true);
    }
    fRows.forEach((row: any, i: number) => {
      if (row?.isHeading) push(`oa.factsRows.${i}.heading`, 'Facts');
      else push(`oa.factsRows.${i}.event`, 'Facts', true);
      if (activeAnnexMode === 'facts') {
        (row?.annexures ?? []).forEach((_: any, j: number) => {
          push(`oa.factsRows.${i}.annexures.${j}.title`, 'Facts');
          push(`oa.factsRows.${i}.annexures.${j}.customText`, 'Facts');
        });
      }
    });
  }

  // ── Questions of Law / Grounds / Main Prayers / Interim Relief ──
  if (isSlpFam) {
    (values.questionsOfLaw ?? []).forEach((_, i) => push(`questionsOfLaw.${i}.particulars`, 'Questions of Law', true));
  }
  if (!isFilingCt) {
    (values.grounds ?? []).forEach((row, i) => {
      // A grounds heading keeps its text in its own plain-text field.
      if ((row as any)?.isHeading) push(`grounds.${i}.heading`, 'Grounds');
      else push(`grounds.${i}.particulars`, 'Grounds', true);
    });
  }
  if (isAppealCt) {
    ((values as any).appeal?.prayers ?? []).forEach((row: any, i: number) => {
      if (row?.isHeading) push(`appeal.prayers.${i}.heading`, 'Main Prayers');
      else push(`appeal.prayers.${i}.particulars`, 'Main Prayers', true);
    });
  }
  if (isScWp || isWpLike) {
    ((values as any).wp?.reliefs ?? []).forEach((row: any, i: number) => {
      if (row?.isHeading) push(`wp.reliefs.${i}.heading`, 'Main Prayers');
      else push(`wp.reliefs.${i}.particulars`, 'Main Prayers', true);
    });
  }
  if (isCatOa) {
    ((values as any).oa?.reliefs ?? []).forEach((row: any, i: number) => {
      if (row?.isHeading) push(`oa.reliefs.${i}.heading`, 'Main Prayers');
      else push(`oa.reliefs.${i}.particulars`, 'Main Prayers', true);
    });
    ((values as any).oa?.interimReliefs ?? []).forEach((_: any, i: number) =>
      push(`oa.interimReliefs.${i}.particulars`, 'Interim Relief', true)
    );
  }
  if (isSlpCt) {
    (values.interimReliefGrounds ?? []).forEach((_, i) => push(`interimReliefGrounds.${i}.particulars`, 'Interim Relief', true));
    (values.interimReliefPrayers ?? []).forEach((_, i) => push(`interimReliefPrayers.${i}.particulars`, 'Interim Relief', true));
  }
  if (isDhcWp) {
    ((values as any).wp?.interimReliefs ?? []).forEach((_: any, i: number) =>
      push(`wp.interimReliefs.${i}.particulars`, 'Interim Relief', true)
    );
  }

  // ── Appendix (SC documents) ──
  if (isSlpFam || isScWp) {
    (values.appendixItems ?? []).forEach((_, i) => {
      push(`appendixItems.${i}.description`, 'Appendix');
      push(`appendixItems.${i}.manualEntry`, 'Appendix', true);
      push(`appendixItems.${i}.indexTextOverride`, 'Appendix');
    });
  }

  // ── Applications (IAs / CMs / MAs) ──
  if (isSlpFam || isScWp) {
    const si = values.standardIas;
    if (si?.condonationOfDelay?.active) {
      (si.condonationOfDelay.grounds ?? []).forEach((_, i) => push(`standardIas.condonationOfDelay.grounds.${i}.particulars`, 'IAs', true));
    }
    if (si?.condonationOfDelayInRefiling?.active) {
      (si.condonationOfDelayInRefiling.grounds ?? []).forEach((_, i) => push(`standardIas.condonationOfDelayInRefiling.grounds.${i}.particulars`, 'IAs', true));
    }
    if (si?.additionalDocuments) {
      (si.additionalDocumentsGrounds ?? []).forEach((_, i) => push(`standardIas.additionalDocumentsGrounds.${i}.particulars`, 'IAs', true));
    }
    if (si?.exemptionFromSurrendering?.active) {
      (si.exemptionFromSurrendering.grounds ?? []).forEach((_, i) => push(`standardIas.exemptionFromSurrendering.grounds.${i}.particulars`, 'IAs', true));
    }
    if ((si as any)?.suspensionOfSentence?.active) {
      ((si as any).suspensionOfSentence.grounds ?? []).forEach((_: any, i: number) =>
        push(`standardIas.suspensionOfSentence.grounds.${i}.particulars`, 'IAs', true)
      );
    }
    if (si?.exemptionCertifiedCopy?.active) {
      push('standardIas.exemptionCertifiedCopy.reasonForNotApplying', 'IAs');
    }
    if (si?.exemptionOfficialTranslation?.active) {
      push('standardIas.exemptionOfficialTranslation.userReason', 'IAs');
    }
    (values.customIas ?? []).forEach((ia: any, i: number) => {
      push(`customIas.${i}.title`, 'IAs');
      push(`customIas.${i}.para2`, 'IAs', false);
      (ia.grounds ?? []).forEach((g: any, j: number) => {
        push(`customIas.${i}.grounds.${j}.particulars`, 'IAs', true);
        (g?.annexures ?? []).forEach((_: any, k: number) => {
          push(`customIas.${i}.grounds.${j}.annexures.${k}.title`, 'IAs');
          push(`customIas.${i}.grounds.${j}.annexures.${k}.customText`, 'IAs');
        });
      });
      (ia.prayers ?? []).forEach((_: any, j: number) => push(`customIas.${i}.prayers.${j}.particulars`, 'IAs', true));
    });
    (values.ias ?? []).forEach((_, i) => {
      push(`ias.${i}.name`, 'IAs');
      push(`ias.${i}.prayer`, 'IAs');
    });
  }

  if (isWpLike) {
    const wpCms = (values as any).wp?.cms || {};
    (['stay', 'lengthySynopsis', 'exemptionCopies'] as const).forEach((k) => {
      const cm = wpCms[k];
      if (!cm || !cm.active) return;
      push(`wp.cms.${k}.title`, 'IAs');
      (cm.body ?? []).forEach((_: any, i: number) => push(`wp.cms.${k}.body.${i}.particulars`, 'IAs', true));
      (cm.prayers ?? []).forEach((_: any, i: number) => push(`wp.cms.${k}.prayers.${i}.particulars`, 'IAs', true));
    });
    ((values as any).wp?.customCms ?? []).forEach((cm: any, i: number) => {
      push(`wp.customCms.${i}.title`, 'IAs');
      push(`wp.customCms.${i}.para2`, 'IAs', false);
      (cm.grounds ?? []).forEach((g: any, j: number) => {
        push(`wp.customCms.${i}.grounds.${j}.particulars`, 'IAs', true);
        (g?.annexures ?? []).forEach((_: any, k: number) => {
          push(`wp.customCms.${i}.grounds.${j}.annexures.${k}.title`, 'IAs');
          push(`wp.customCms.${i}.grounds.${j}.annexures.${k}.customText`, 'IAs');
        });
      });
      (cm.prayers ?? []).forEach((_: any, j: number) => push(`wp.customCms.${i}.prayers.${j}.particulars`, 'IAs', true));
    });
  }

  if (isCatOa) {
    ((values as any).oa?.mas ?? []).forEach((ma: any, i: number) => {
      push(`oa.mas.${i}.provision`, 'IAs');
      push(`oa.mas.${i}.firstPrayer`, 'IAs', false);
      push(`oa.mas.${i}.annexureList`, 'IAs');
      (ma.body ?? []).forEach((row: any, j: number) => {
        push(`oa.mas.${i}.body.${j}.particulars`, 'IAs', true);
        (row?.annexures ?? []).forEach((_: any, k: number) => {
          push(`oa.mas.${i}.body.${j}.annexures.${k}.title`, 'IAs');
          push(`oa.mas.${i}.body.${j}.annexures.${k}.customText`, 'IAs');
        });
      });
    });
  }

  // ── Listing Proforma (Supreme Court only) ──
  if (isSlpFam || isScWp) {
    const lp = values.listingProforma;
    pushStringLeaves(lp?.general as any, 'listingProforma.general', 'Listing Proforma');
    (lp?.legalProvisions ?? []).forEach((_, i) => {
      push(`listingProforma.legalProvisions.${i}.act`, 'Listing Proforma');
      push(`listingProforma.legalProvisions.${i}.section`, 'Listing Proforma');
    });
    pushStringLeaves(lp?.specialCategories as any, 'listingProforma.specialCategories', 'Listing Proforma');
  }

  return fields;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// `$` is special in String.replace replacement strings; double it to insert literally.
function escapeReplacement(s: string): string {
  return s.replace(/\$/g, '$$$$');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00A0/g, '&nbsp;');
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, '\u00A0')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/gi, '&');
}

function makeRegex(query: string, caseSensitive: boolean): RegExp {
  return new RegExp(escapeRegExp(query), caseSensitive ? 'g' : 'gi');
}

// Split HTML so tags and text alternate; decode entities before running `fn`
// and re-encode only when changed, so replacing `;`, `&`, or `amp` never
// corrupts `&amp;` / `&nbsp;` entities while literal `&` searches still work.
function mapHtmlText(html: string, fn: (text: string) => string): string {
  return html
    .split(/(<[^>]+>)/)
    .map(seg => {
      if (!seg || /^<[^>]+>$/.test(seg)) return seg;
      const decoded = decodeHtmlEntities(seg);
      const next = fn(decoded);
      return next === decoded ? seg : escapeHtml(next);
    })
    .join('');
}

function countIn(text: string, re: RegExp): number {
  if (!text) return 0;
  const m = text.match(re);
  return m ? m.length : 0;
}

export function countValue(value: string, isHtml: boolean, query: string, opts: FindOptions): number {
  if (!query || !value) return 0;
  const re = makeRegex(query, opts.caseSensitive);
  if (!isHtml) return countIn(value, re);
  let count = 0;
  mapHtmlText(value, seg => { count += countIn(seg, makeRegex(query, opts.caseSensitive)); return seg; });
  return count;
}

export function replaceValue(value: string, isHtml: boolean, query: string, replacement: string, opts: FindOptions): string {
  if (!query || !value) return value;
  const repl = escapeReplacement(replacement);
  if (!isHtml) return value.replace(makeRegex(query, opts.caseSensitive), repl);
  return mapHtmlText(value, seg => seg.replace(makeRegex(query, opts.caseSensitive), repl));
}

// Replace only the n-th (0-based) match within a single value. Used by the
// "Replace" (current match) button. The replace callback returns literal text,
// so no `$` escaping is needed; HTML entities are encoded by mapHtmlText.
export function replaceNth(value: string, isHtml: boolean, query: string, replacement: string, opts: FindOptions, n: number): string {
  if (!query || !value) return value;
  if (!isHtml) {
    let k = 0;
    return value.replace(makeRegex(query, opts.caseSensitive), m => (k++ === n ? replacement : m));
  }
  let k = 0;
  return mapHtmlText(value, seg => seg.replace(makeRegex(query, opts.caseSensitive), m => (k++ === n ? replacement : m)));
}

function getByPath(obj: any, path: string): unknown {
  return path.split('.').reduce<any>((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

export interface MatchResult {
  total: number;
  perGroup: Partial<Record<SearchGroup, number>>;
}

export function countMatches(
  values: DraftoProject,
  query: string,
  opts: FindOptions,
  groups: Set<string> | null,
): MatchResult {
  const result: MatchResult = { total: 0, perGroup: {} };
  if (!query) return result;
  for (const f of buildSearchableFields(values)) {
    if (groups && !groups.has(f.group)) continue;
    const v = getByPath(values, f.path);
    if (typeof v !== 'string') continue;
    const c = countValue(v, f.isHtml, query, opts);
    if (c > 0) {
      result.total += c;
      result.perGroup[f.group] = (result.perGroup[f.group] ?? 0) + c;
    }
  }
  return result;
}

// Which top-level workspace tab and (for the Petition tab) which section a group
// lives in — used to reveal a match before highlighting it.
export const GROUP_TO_TAB: Record<SearchGroup, string> = {
  'Basic Details': 'basic',
  'Synopsis': 'slp',
  'List of Dates': 'slp',
  'Facts': 'slp',
  'Questions of Law': 'slp',
  'Grounds': 'slp',
  'Main Prayers': 'slp',
  'Interim Relief': 'slp',
  'Appendix': 'slp',
  'IAs': 'ias',
  'Listing Proforma': 'proforma',
};

export const GROUP_TO_SLP_SECTION: Partial<Record<SearchGroup, string>> = {
  'Synopsis': 'synopsis',
  'List of Dates': 'listOfDates',
  'Facts': 'facts',
  'Questions of Law': 'questionsOfLaw',
  'Grounds': 'grounds',
  'Main Prayers': 'reliefs',
  'Interim Relief': 'interimRelief',
  'Appendix': 'appendix',
};

export interface NavMatch {
  path: string;
  group: SearchGroup;
  isHtml: boolean;
  occurrence: number; // 0-based index of this match within its field
}

export function resolveRevealRoute(
  courtType: string | undefined,
  match: Pick<NavMatch, 'group' | 'path'>,
  values?: DraftoProject
): { tab: string; section?: string; subSection?: string } {
  const { group, path } = match;
  if (courtType === 'ExistingMatterFiling') {
    if (group === 'Basic Details') {
      if (path.startsWith('filing.iaTitle') || path.startsWith('filing.iaProvision') || path.startsWith('filing.iaPara')) {
        return { tab: 'draft', section: 'body' };
      }
      if (path.startsWith('filing.exemptOt')) {
        return { tab: 'draft', section: 'otIa' };
      }
      const subSection = path.startsWith('petitioners.') || path.startsWith('respondents.')
        ? 'parties'
        : path.startsWith('wp.advocate.') || path.startsWith('advocate.')
          ? 'advocate'
          : path.startsWith('deponent.')
            ? 'deponent'
            : 'setup';
      return { tab: 'case', subSection };
    }
    if (group === 'Facts') return { tab: 'draft', section: 'body' };
    if (group === 'Grounds') return { tab: 'draft', section: 'paraWise' };
    if (group === 'Main Prayers') return { tab: 'draft', section: 'prayers' };
    if (group === 'List of Dates') return { tab: 'draft', section: 'listOfDates' };
    if (group === 'Appendix') return { tab: 'draft', section: 'authorities' };
    return { tab: 'draft', section: 'body' };
  }
  if (courtType === 'WritPetitionDHC' || courtType === 'CustomCourt') {
    if (group === 'Basic Details') {
      const subSection = path.startsWith('customCourt.')
        ? 'courtFormat'
        : path.startsWith('wp.indexDisclosures.')
          ? 'disclosures'
          : path.startsWith('wp.advocate.') || path.startsWith('advocate.')
            ? 'advocate'
            : path.startsWith('deponent.')
              ? 'deponent'
              : path.startsWith('wp.urgency')
                ? 'details'
                : 'parties';
      return { tab: 'preliminary', subSection };
    }
    if (group === 'Synopsis') return { tab: 'petition', section: 'synopsis' };
    if (group === 'List of Dates') return { tab: 'petition', section: 'listOfDates' };
    if (group === 'Facts') return { tab: 'petition', section: 'facts' };
    if (group === 'Grounds') return { tab: 'petition', section: 'grounds' };
    if (group === 'Main Prayers' || group === 'Interim Relief') return { tab: 'petition', section: 'reliefs' };
    if (group === 'IAs') {
      let subSection: string | undefined;
      if (path.startsWith('wp.cms.stay.')) subSection = 'stay';
      else if (path.startsWith('wp.cms.lengthySynopsis.')) subSection = 'lengthySynopsis';
      else if (path.startsWith('wp.cms.exemptionCopies.')) subSection = 'exemptionCopies';
      else {
        const customMatch = path.match(/^wp\.customCms\.(\d+)\./);
        if (customMatch) {
          const idx = parseInt(customMatch[1], 10);
          const cid = (values as any)?.wp?.customCms?.[idx]?.id;
          subSection = typeof cid === 'string' && cid ? cid : `custom-${idx}`;
        } else {
          subSection = 'custom';
        }
      }
      return { tab: 'cms', subSection };
    }
  }
  if (courtType === 'OriginalApplicationCAT') {
    if (group === 'Basic Details') {
      if (path === 'oa.postalOrders') return { tab: 'oa', section: 'other' };
      const subSection = path.startsWith('oa.jurisdiction')
        ? 'jurisdiction'
        : path.startsWith('oa.limitation')
          ? 'limitation'
          : path.includes('advocate.')
            ? 'advocate'
            : 'parties';
      return { tab: 'preliminary', subSection };
    }
    if (group === 'Synopsis') return { tab: 'oa', section: 'synopsis' };
    if (group === 'List of Dates') return { tab: 'oa', section: 'listOfDates' };
    if (group === 'Facts') return { tab: 'oa', section: 'facts' };
    if (group === 'Grounds') return { tab: 'oa', section: 'grounds' };
    if (group === 'Main Prayers') return { tab: 'oa', section: 'reliefs' };
    if (group === 'Interim Relief') return { tab: 'oa', section: 'interim' };
    if (group === 'IAs') {
      const maMatch = path.match(/^oa\.mas\.(\d+)\./);
      const maIdx = maMatch ? parseInt(maMatch[1], 10) : -1;
      const maId = maIdx >= 0 ? (values as any)?.oa?.mas?.[maIdx]?.id : undefined;
      return { tab: 'applications', subSection: typeof maId === 'string' ? maId : undefined };
    }
  }
  if (group === 'Basic Details') {
    if (path === 'pil.injuryToPublic') {
      return { tab: 'slp', section: 'facts' };
    }
    const subSection =
      path.startsWith('impugnedOrders.') ||
      path === 'intraCourtAppealReason' ||
      path === 'para1BContent' ||
      path.startsWith('appeal.')
        ? 'impugned'
        : path.startsWith('advocate.')
          ? 'advocates'
          : path.startsWith('deponent.')
            ? 'deponent'
            : 'parties';
    return { tab: GROUP_TO_TAB[group], subSection };
  }
  if (group === 'IAs') {
    let subSection: string | undefined;
    if (path.startsWith('standardIas.exemptionCertifiedCopy.')) subSection = 'cc';
    else if (path.startsWith('standardIas.condonationOfDelay.')) subSection = 'delay';
    else if (path.startsWith('standardIas.condonationOfDelayInRefiling.')) subSection = 'delayRefiling';
    else if (path.startsWith('standardIas.exemptionOfficialTranslation.')) subSection = 'ot';
    else if (path.startsWith('standardIas.additionalDocuments')) subSection = 'ad';
    else if (path.startsWith('standardIas.exemptionFromSurrendering.')) subSection = 'surrender';
    else if (path.startsWith('standardIas.suspensionOfSentence.')) subSection = 'susp';
    else {
      const customMatch = path.match(/^customIas\.(\d+)\./);
      if (customMatch) {
        const idx = parseInt(customMatch[1], 10);
        const cid = values?.customIas?.[idx]?.id;
        if (typeof cid === 'string' && cid) subSection = cid;
      }
    }
    return { tab: 'ias', subSection };
  }
  if (group === 'Listing Proforma') {
    let subSection = 'basicInfo';
    if (path.startsWith('listingProforma.legalProvisions.')) {
      subSection = 'legalProvisions';
    } else if (
      path === 'listingProforma.general.similarDisposed' ||
      path === 'listingProforma.general.similarPending' ||
      path === 'listingProforma.general.litigationOnSamePoint'
    ) {
      subSection = 'linkedMatters';
    } else if (
      path.startsWith('listingProforma.specialCategories.') &&
      !path.startsWith('listingProforma.specialCategories.petitionerCategories.')
    ) {
      subSection = 'optionalCategories';
    }
    return { tab: 'proforma', subSection };
  }
  return {
    tab: GROUP_TO_TAB[group],
    section: GROUP_TO_SLP_SECTION[group],
  };
}

// Ordered, one entry per individual match, in document order. Total length equals
// countMatches().total for the same inputs, so "X of Y" stays consistent.
export function buildMatchList(
  values: DraftoProject,
  query: string,
  opts: FindOptions,
  groups: Set<string> | null,
): NavMatch[] {
  const list: NavMatch[] = [];
  if (!query) return list;
  for (const f of buildSearchableFields(values)) {
    if (groups && !groups.has(f.group)) continue;
    const v = getByPath(values, f.path);
    if (typeof v !== 'string') continue;
    const c = countValue(v, f.isHtml, query, opts);
    for (let k = 0; k < c; k++) list.push({ path: f.path, group: f.group, isHtml: f.isHtml, occurrence: k });
  }
  return list;
}

// Replace every match within scope, writing each changed field back via setValue.
// Returns the number of occurrences replaced.
export function replaceAllInForm(
  values: DraftoProject,
  query: string,
  replacement: string,
  opts: FindOptions,
  groups: Set<string> | null,
  setValue: (path: string, value: string) => void,
): number {
  if (!query) return 0;
  let replaced = 0;
  for (const f of buildSearchableFields(values)) {
    if (groups && !groups.has(f.group)) continue;
    const v = getByPath(values, f.path);
    if (typeof v !== 'string') continue;
    const c = countValue(v, f.isHtml, query, opts);
    if (c > 0) {
      setValue(f.path, replaceValue(v, f.isHtml, query, replacement, opts));
      replaced += c;
    }
  }
  return replaced;
}
