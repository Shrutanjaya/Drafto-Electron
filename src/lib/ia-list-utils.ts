import type { DraftoProject, Annexure } from "@/lib/schema";
import { standardIaList } from "@/lib/ia-list";
import { annexurePrefix, isAppeal, isScWpFamily } from "@/lib/court-family";
import { annexureRowsOf } from "@/lib/wp/facts-mode";
import { getAppealLimitation } from "@/lib/appeal/appeal-provisions";
import { safeParseDate } from "@/lib/docx-helpers";

/**
 * Exact calendar-day difference (dateA - dateB) using local calendar year/month/day
 * converted to UTC midnight, so time-of-day / DST never causes off-by-1 drift
 * between the UI and DOCX generators.
 */
export function calendarDaysBetween(later: Date, earlier: Date): number {
    const utcA = Date.UTC(later.getFullYear(), later.getMonth(), later.getDate());
    const utcB = Date.UTC(earlier.getFullYear(), earlier.getMonth(), earlier.getDate());
    return Math.round((utcA - utcB) / 86_400_000);
}

/**
 * Shared filing-delay calculator used by both the UI (`useCalculatedValues`)
 * and DOCX/PDF generators so they never disagree.
 */
export function computeFilingDelay(params: {
    impugnedOrders?: Array<{ date?: unknown }>;
    filingDate?: unknown;
    courtType?: string;
    caseType?: string;
    appealProvision?: string;
    appealProvisionCustom?: string;
}) {
    const limitation = getAppealLimitation(
        params.courtType,
        params.caseType,
        params.appealProvision,
        params.appealProvisionCustom
    );

    const parsedFiling = safeParseDate(params.filingDate);
    const validOrderDates = (params.impugnedOrders || [])
        .map((o) => safeParseDate(o?.date))
        .filter((d): d is Date => d !== null);

    if (!parsedFiling || validOrderDates.length === 0) {
        return { delay: 0, daysDifference: 0, isBeyondMaxDelay: false, limitation };
    }

    const earliestOrderDate = validOrderDates.reduce((earliest, cur) =>
        cur.getTime() < earliest.getTime() ? cur : earliest
    );

    const diff = calendarDaysBetween(parsedFiling, earliestOrderDate);
    const actualDelay = Math.max(0, diff - limitation.limitationDays);
    const isBeyondMaxDelay =
        limitation.maxCondonableDays != null && actualDelay > limitation.maxCondonableDays;

    return { delay: actualDelay, daysDifference: diff, isBeyondMaxDelay, limitation };
}

/**
 * Purely derives mandatory Supreme Court IA flags (`condonationOfDelay`,
 * `exemptionOfficialTranslation`, `additionalDocuments`) directly from project
 * data so DOCX/PDF exports and the Paperbook Dialog include them even if the
 * user never mounted the Applications tab.
 */
export function syncDerivedStandardIas(projectData: DraftoProject): DraftoProject {
    if (!projectData?.standardIas) return projectData;
    const isScWp = isScWpFamily(projectData.courtType);
    const allAnnexures: Annexure[] = annexureRowsOf(projectData).flatMap((lod) => lod.annexures || []);
    const nonAd = allAnnexures.filter((a) => !a.isAdditionalDocument);
    const ad = allAnnexures.filter((a) => a.isAdditionalDocument);

    const numberingMap = new Map<string, number>();
    let counter = 1;
    nonAd.forEach((a) => numberingMap.set(a.id, counter++));
    ad.forEach((a) => numberingMap.set(a.id, counter++));

    const translatedNums = allAnnexures
        .filter((a) => a.copyType === "translated copy" || a.copyType === "true and translated copy")
        .map((a) => numberingMap.get(a.id))
        .filter((n): n is number => typeof n === "number");

    const hasTranslated = translatedNums.length > 0;
    const hasAdditional = ad.length > 0;
    const translatedReason = formatAnnexureNumbersWithRanges(
        translatedNums,
        annexurePrefix(projectData.courtType)
    );

    const { delay } = isScWp
        ? { delay: 0 }
        : computeFilingDelay({
              impugnedOrders: projectData.impugnedOrders,
              filingDate: projectData.advocate?.filingDate,
              courtType: projectData.courtType,
              caseType: projectData.caseType,
              appealProvision: projectData.appeal?.provision,
              appealProvisionCustom: projectData.appeal?.provisionCustom,
          });

    const si = projectData.standardIas;
    const delayActive = !isScWp && delay > 0;

    return {
        ...projectData,
        standardIas: {
            ...si,
            additionalDocuments: isScWp ? si.additionalDocuments : hasAdditional,
            condonationOfDelay: isScWp
                ? si.condonationOfDelay
                : {
                      ...si.condonationOfDelay,
                      active: delayActive,
                      delayDays: delayActive ? delay : (si.condonationOfDelay?.delayDays ?? 0),
                  },
            exemptionOfficialTranslation: {
                ...si.exemptionOfficialTranslation,
                active: hasTranslated,
                reason: translatedReason || si.exemptionOfficialTranslation?.reason || "",
            },
        },
    };
}

/**
 * Formats a sorted list of annexure numbers, collapsing runs of 3 or more
 * consecutive numbers into compact ranges (e.g. `A-26 to A-35`).
 * Example: `[3, 26, 27, 28, 29, 30]` -> `"Annexures A-3 and A-26 to A-30"`.
 */
export function formatAnnexureNumbersWithRanges(nums: number[], prefix: string): string {
    const clean = Array.from(new Set(nums.filter((n) => typeof n === "number" && Number.isFinite(n)))).sort(
        (a, b) => a - b
    );
    if (clean.length === 0) return "";
    const p = (prefix || "P").replace(/-+$/, "");

    if (clean.length === 1) {
        return `Annexure ${p}-${clean[0]}`;
    }

    const parts: string[] = [];
    let i = 0;
    while (i < clean.length) {
        let j = i;
        while (j + 1 < clean.length && clean[j + 1] === clean[j] + 1) {
            j++;
        }
        const runLen = j - i + 1;
        if (runLen >= 3) {
            parts.push(`${p}-${clean[i]} to ${p}-${clean[j]}`);
        } else {
            for (let k = i; k <= j; k++) {
                parts.push(`${p}-${clean[k]}`);
            }
        }
        i = j + 1;
    }

    if (parts.length === 1) {
        return `Annexures ${parts[0]}`;
    }
    const last = parts.pop()!;
    return `Annexures ${parts.join(", ")} and ${last}`;
}

export const getIaList = (rawProjectData: DraftoProject) => {
    const projectData = syncDerivedStandardIas(rawProjectData);
    const ias: {prefix: string, title: string, id: string}[] = [];
    const year = new Date().getFullYear();
    const iaPrefix = projectData.caseType === 'Civil' ? `IA ____/${year}` : `Crl. MP ___/${year}`;
    
    const allAnnexures: Annexure[] = annexureRowsOf(projectData).flatMap(lod => lod.annexures || []);
    
    // Additional Documents IA comes first for P-annexure continuity
    if (projectData.standardIas.additionalDocuments) {
        const title = standardIaList.find(i => i.id === 'additionalDocuments')?.title || "";
        ias.push({ prefix: iaPrefix, title, id: 'additionalDocuments' });
    }
    if (projectData.standardIas.condonationOfDelay.active) {
        const delayDays = projectData.standardIas.condonationOfDelay.delayDays > 0 ? projectData.standardIas.condonationOfDelay.delayDays : "__";
        const title = `Application for condonation of delay of ${delayDays} days in filing the ${isAppeal(projectData.courtType) ? 'Appeal' : 'SLP'}`;
        ias.push({ prefix: iaPrefix, title, id: 'condonationOfDelay' });
    }
    if (projectData.standardIas.condonationOfDelayInRefiling?.active) {
        const rawDays = projectData.standardIas.condonationOfDelayInRefiling.delayDays;
        const cleaned = (rawDays !== undefined && rawDays !== null && String(rawDays).trim() !== "" && String(rawDays).trim() !== "0")
            ? String(rawDays).trim().replace(/\s*days?$/i, "").trim()
            : "__";
        const delayDays = cleaned || "__";
        const title = `Application for condonation of delay of ${delayDays} days in refiling the ${isAppeal(projectData.courtType) ? 'Appeal' : 'SLP'}`;
        ias.push({ prefix: iaPrefix, title, id: 'condonationOfDelayInRefiling' });
    }
    if (projectData.standardIas.exemptionCertifiedCopy.active) {
        const title = standardIaList.find(i => i.id === 'exemptionCertifiedCopy')?.title || "";
        ias.push({ prefix: iaPrefix, title, id: 'exemptionCertifiedCopy' });
    }
    if (projectData.standardIas.exemptionOfficialTranslation.active) {
        const annexureNumberingMap = new Map<string, number>();
        let pCounter = 1;
        allAnnexures.filter(annex => !annex.isAdditionalDocument).forEach(annex => annexureNumberingMap.set(annex.id, pCounter++));
        allAnnexures.filter(annex => annex.isAdditionalDocument).forEach(annex => annexureNumberingMap.set(annex.id, pCounter++));
        
        const translatedNums = allAnnexures
          .filter(annex => annex.copyType === 'translated copy' || annex.copyType === 'true and translated copy')
          .map(annex => annexureNumberingMap.get(annex.id))
          .filter((n): n is number => typeof n === 'number');
        
        const annexureList = formatAnnexureNumbersWithRanges(translatedNums, annexurePrefix(projectData.courtType));
        
        const title = `Application for exemption from filing Official Translation(s) of ${annexureList || projectData.standardIas.exemptionOfficialTranslation.reason || 'Annexures'}`;
        ias.push({ prefix: iaPrefix, title, id: 'exemptionOfficialTranslation' });
    }
    if (projectData.standardIas.exemptionFromSurrendering.active) {
        const title = standardIaList.find(i => i.id === 'exemptionFromSurrendering')?.title || "";
        ias.push({ prefix: iaPrefix, title, id: 'exemptionFromSurrendering' });
    }
    // Criminal appeals only.
    if (isAppeal(projectData.courtType) && projectData.caseType === 'Criminal' && projectData.standardIas.suspensionOfSentence?.active) {
        const title = standardIaList.find(i => i.id === 'suspensionOfSentence')?.title || "";
        ias.push({ prefix: iaPrefix, title, id: 'suspensionOfSentence' });
    }
    projectData.customIas.forEach(ia => {
        ias.push({ prefix: iaPrefix, title: ia.title, id: ia.id });
    });
    return ias;
}
