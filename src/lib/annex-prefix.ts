// ── Universal Annexure Series & Labelling Engine ─────────────────────────────
// Single source of truth for how annexures are labelled across every court
// tool, Custom Court, and Existing-Matter Filing (live badges, inline cards,
// Facts sentences, Index tables, PDF stamps, and PDF bookmarks).

export type AnnexureSeriesStyle =
  | "P"        // Annexure P-1, P-2
  | "A"        // Annexure A-1, A-2
  | "R"        // Annexure R-1, R-2 (sole respondent)
  | "R-num"    // Annexure R1-1, R2-1 (respondent no. N in multi-respondent matters)
  | "RJ"       // Annexure RJ-1, RJ-2 (rejoinder)
  | "numeric"  // Annexure-1, Annexure-2
  | "alpha"    // Annexure-A, Annexure-B, ..., Annexure-Z, Annexure-AA
  | "custom";  // Custom prefix (e.g. "C-", "P/", "Ex. PW-1/")

export interface AnnexureSeriesConfig {
  style: AnnexureSeriesStyle;
  /** Used when style === "custom" (e.g. "C", "P/", "Ex. PW-1/") */
  customPrefix?: string;
  /** Used when style === "R-num" (e.g. 2 -> "R2-1") */
  respondentNo?: number;
  /** Starting number (1-based, default 1; e.g. 46 -> "Annexure A-46") */
  startNumber?: number;
}

/** 1 -> "A", 2 -> "B", ..., 26 -> "Z", 27 -> "AA" */
export function numberToAlpha(n: number): string {
  let num = Math.max(1, Math.floor(n));
  let out = "";
  while (num > 0) {
    const rem = (num - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    num = Math.floor((num - 1) / 26);
  }
  return out;
}

/**
 * Legacy simple prefix helper (kept for 100% backward compatibility).
 * Supreme Court SLP / WP / Delhi HC WP use "P"; Appeal and CAT OA use "A".
 */
export function annexPrefixFor(courtType?: string): string {
  return courtType === "OriginalApplicationCAT" || courtType === "Appeal" ? "A" : "P";
}

/**
 * Resolves the active AnnexureSeriesConfig for any DraftoProject (including
 * Custom Court and Existing-Matter Filings).
 */
export function annexSeriesForProject(project?: {
  courtType?: string;
  customCourt?: {
    annexureSeries?: string;
    annexureCustomPrefix?: string;
  };
  filing?: {
    annexureSeries?: string;
    annexureCustomPrefix?: string;
    annexureRespondentNo?: number;
    annexureStartNumber?: number;
  };
}): AnnexureSeriesConfig {
  const ct = project?.courtType;
  if (ct === "CustomCourt") {
    const cc = project?.customCourt;
    const style = (cc?.annexureSeries as AnnexureSeriesStyle) || "P";
    return {
      style,
      customPrefix: cc?.annexureCustomPrefix || "",
      startNumber: 1,
    };
  }
  if (ct === "ExistingMatterFiling") {
    const fl = project?.filing;
    const style = (fl?.annexureSeries as AnnexureSeriesStyle) || "A";
    return {
      style,
      customPrefix: fl?.annexureCustomPrefix || "",
      respondentNo: Math.max(1, Number(fl?.annexureRespondentNo || 1)),
      startNumber: Math.max(1, Number(fl?.annexureStartNumber || 1)),
    };
  }
  return {
    style: annexPrefixFor(ct) === "A" ? "A" : "P",
    startNumber: 1,
  };
}

function normalizeConfig(configOrPrefix?: AnnexureSeriesConfig | string): AnnexureSeriesConfig {
  if (!configOrPrefix) return { style: "P", startNumber: 1 };
  if (typeof configOrPrefix === "string") {
    if (configOrPrefix === "A") return { style: "A", startNumber: 1 };
    if (configOrPrefix === "P") return { style: "P", startNumber: 1 };
    if (configOrPrefix === "R") return { style: "R", startNumber: 1 };
    if (configOrPrefix === "RJ") return { style: "RJ", startNumber: 1 };
    return { style: "custom", customPrefix: configOrPrefix, startNumber: 1 };
  }
  return configOrPrefix;
}

/**
 * Compact tag without the word "Annexure" — e.g. "P-1", "A-2", "R-1", "R2-1",
 * "RJ-1", "1", "A", "C-1". Useful for compact UI pills and badges.
 */
export function formatAnnexureShortTag(
  ordinal1Based: number,
  configOrPrefix?: AnnexureSeriesConfig | string
): string {
  const cfg = normalizeConfig(configOrPrefix);
  const start = Math.max(1, Number(cfg.startNumber || 1));
  const num = ordinal1Based + (start - 1);

  switch (cfg.style) {
    case "P":
      return `P-${num}`;
    case "A":
      return `A-${num}`;
    case "R":
      return `R-${num}`;
    case "R-num": {
      const rNo = Math.max(1, Number(cfg.respondentNo || 1));
      return `R${rNo}-${num}`;
    }
    case "RJ":
      return `RJ-${num}`;
    case "numeric":
      return `${num}`;
    case "alpha":
      return numberToAlpha(num);
    case "custom": {
      const raw = (cfg.customPrefix || "").trim();
      if (!raw) return `${num}`;
      // Strip leading "Annexure " if the user typed it inside the prefix
      const cleaned = raw.replace(/^annexure[\s-]*/i, "");
      if (!cleaned) return `${num}`;
      if (/[-/.:\s]$/.test(cleaned)) return `${cleaned}${num}`;
      return `${cleaned}-${num}`;
    }
    default:
      return `P-${num}`;
  }
}

/**
 * Full formal annexure label — e.g.:
 *   "Annexure P-1", "Annexure A-2", "Annexure R-1", "Annexure R2-1",
 *   "Annexure RJ-1", "Annexure-1", "Annexure-A", "Ex. PW-1/1",
 *   with optional " (Colly)".
 */
export function formatAnnexureLabel(
  ordinal1Based: number,
  configOrPrefix?: AnnexureSeriesConfig | string,
  isColly = false
): string {
  const cfg = normalizeConfig(configOrPrefix);
  const start = Math.max(1, Number(cfg.startNumber || 1));
  const num = ordinal1Based + (start - 1);
  const collySuffix = isColly ? " (Colly)" : "";

  let base: string;
  switch (cfg.style) {
    case "numeric":
      base = `Annexure-${num}`;
      break;
    case "alpha":
      base = `Annexure-${numberToAlpha(num)}`;
      break;
    case "custom": {
      const raw = (cfg.customPrefix || "").trim();
      if (!raw) {
        base = `Annexure-${num}`;
      } else if (/^(?:ex\.|exhibit\b|annexure\b)/i.test(raw)) {
        // User supplied a full custom stem like "Ex. PW-1/" or "Exhibit C-"
        base = /[-/.:\s]$/.test(raw) ? `${raw}${num}` : `${raw}-${num}`;
      } else {
        base = /[-/.:\s]$/.test(raw) ? `Annexure ${raw}${num}` : `Annexure ${raw}-${num}`;
      }
      break;
    }
    default:
      base = `Annexure ${formatAnnexureShortTag(ordinal1Based, cfg)}`;
      break;
  }

  return `${base}${collySuffix}`;
}
