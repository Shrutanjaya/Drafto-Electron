/**
 * Validates chronological ordering of annexures in Supreme Court petitions/appeals.
 *
 * Rule:
 * 1. All main annexures (P-1..P-n / A-1..A-n) must be chronological among each other.
 * 2. All annexures to the Application for Additional Documents must be chronological among each other.
 */

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export interface LegalDateRange {
  start: number;
  end: number;
}

/**
 * Parses Indian legal date strings into a [start, end] UTC millisecond interval.
 * Day-specific dates return [day, day]; month-only dates ("September 2025") return
 * [1st of month, last day of month]; year-only dates ("2025") return [Jan 1, Dec 31].
 * Comparing `next.end < current.start` avoids false positives when a month-only date
 * sits beside a day-specific date in the same month (e.g. "17.09.2025" -> "September 2025").
 */
export function parseLegalDateRange(raw: string): LegalDateRange | null {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s || /^(?:undated|nil|n\/?a|-+|\.+)$/i.test(s)) return null;

  // If a range is given ("15.08.2021 to 20.08.2021" or "15.08.2021 - 20.08.2021"),
  // use the opening date of the document/order.
  if (/\s+(?:to|-)\s+/i.test(s)) {
    const parts = s.split(/\s+(?:to|-)\s+/i);
    if (parts[0]) s = parts[0].trim();
  }

  // Strip ordinal suffixes: 1st, 2nd, 3rd, 15th -> 1, 2, 3, 15
  s = s.replace(/(\d+)(?:st|nd|rd|th)\b/gi, "$1");

  // Format 1: DD.MM.YYYY or DD/MM/YYYY or DD-MM-YYYY or DD.MM.YY
  const dmyMatch = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    let year = parseInt(dmyMatch[3], 10);
    if (year < 100) year += year > 50 ? 1900 : 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const ms = Date.UTC(year, month - 1, day);
      return { start: ms, end: ms };
    }
  }

  // Format 2: DD Month YYYY (e.g. "15 August 2021", "15 Aug, 2021")
  const dmyTextMatch = s.match(/^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{2,4})$/);
  if (dmyTextMatch) {
    const day = parseInt(dmyTextMatch[1], 10);
    const mStr = dmyTextMatch[2].toLowerCase();
    let year = parseInt(dmyTextMatch[3], 10);
    if (year < 100) year += year > 50 ? 1900 : 2000;
    const month = MONTH_MAP[mStr];
    if (month && day >= 1 && day <= 31) {
      const ms = Date.UTC(year, month - 1, day);
      return { start: ms, end: ms };
    }
  }

  // Format 3: Month DD, YYYY (e.g. "August 15, 2021", "Aug 15 2021")
  const mdyTextMatch = s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{2,4})$/);
  if (mdyTextMatch) {
    const mStr = mdyTextMatch[1].toLowerCase();
    const day = parseInt(mdyTextMatch[2], 10);
    let year = parseInt(mdyTextMatch[3], 10);
    if (year < 100) year += year > 50 ? 1900 : 2000;
    const month = MONTH_MAP[mStr];
    if (month && day >= 1 && day <= 31) {
      const ms = Date.UTC(year, month - 1, day);
      return { start: ms, end: ms };
    }
  }

  // Format 4: Month YYYY (e.g. "August 2021", "September 2025", "Aug, 2021")
  const myTextMatch = s.match(/^([A-Za-z]+),?\s+(\d{4})$/);
  if (myTextMatch) {
    const mStr = myTextMatch[1].toLowerCase();
    const year = parseInt(myTextMatch[2], 10);
    const month = MONTH_MAP[mStr];
    if (month) {
      return {
        start: Date.UTC(year, month - 1, 1),
        end: Date.UTC(year, month, 0), // last day of that month
      };
    }
  }

  // Format 5: Year only (e.g. "2021")
  const yearMatch = s.match(/^(\d{4})$/);
  if (yearMatch) {
    const year = parseInt(yearMatch[1], 10);
    return {
      start: Date.UTC(year, 0, 1),
      end: Date.UTC(year, 11, 31),
    };
  }

  // Fallback: standard Date.parse
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) return { start: parsed, end: parsed };

  return null;
}

/**
 * Parses Indian legal date strings into UTC milliseconds for chronological comparison.
 * Returns null if the string is empty, undated, or unparseable.
 */
export function parseLegalDate(raw: string): number | null {
  const r = parseLegalDateRange(raw);
  return r ? r.start : null;
}

export interface AnnexureWithDate {
  id: string;
  title?: string;
  date?: string;
  isAdditionalDocument?: boolean;
}

/**
 * Checks whether annexures within the main petition/appeal and within Additional
 * Documents are each arranged in chronological order.
 * Returns an array of human-readable error messages for any inversions found.
 */
export function checkAnnexureChronology(
  annexures: AnnexureWithDate[],
  annexureNumberingMap: Map<string, number>,
  prefix = "P"
): string[] {
  const errors: string[] = [];
  const cleanPrefix = (prefix || "P").replace(/-+$/, "");

  const checkSequence = (list: AnnexureWithDate[], labelPrefix: string) => {
    const datedItems: { pNum: number; rawDate: string; range: LegalDateRange; title: string }[] = [];

    for (const item of list) {
      const pNum = annexureNumberingMap.get(item.id);
      if (!pNum) continue;
      const range = parseLegalDateRange(item.date || "");
      if (range !== null) {
        datedItems.push({
          pNum,
          rawDate: (item.date || "").trim(),
          range,
          title: (item.title || "").trim(),
        });
      }
    }

    // Sort by assigned annexure number so we validate actual P/A numbering order
    datedItems.sort((a, b) => a.pNum - b.pNum);

    // Check each consecutive pair of dated annexures
    for (let i = 0; i < datedItems.length - 1; i++) {
      const current = datedItems[i];
      const next = datedItems[i + 1];

      // Only flag a true chronological inversion (next's latest possible date is strictly before current's earliest possible date)
      if (next.range.end < current.range.start) {
        const nextLabel = `${labelPrefix} ${cleanPrefix}-${next.pNum}`;
        const curLabel = `${labelPrefix} ${cleanPrefix}-${current.pNum}`;
        errors.push(
          `${nextLabel} (dated ${next.rawDate}) is placed after ${curLabel} (dated ${current.rawDate}), but is chronologically earlier.`
        );
      }
    }
  };

  const nonAdList = annexures.filter((a) => !a.isAdditionalDocument);
  const adList = annexures.filter((a) => a.isAdditionalDocument);

  checkSequence(nonAdList, "Annexure");
  checkSequence(adList, "Additional Document Annexure");

  return errors;
}
