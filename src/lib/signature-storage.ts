/**
 * Central reader/writer for advocate/AoR signature PNGs stored outside
 * `localStorage["drafto-settings"]` so settings stay tiny (~6 KB) while every
 * DOCX generator, PDF stamper, and Settings UI reads the exact same source of truth.
 */
export const SIG_STORAGE_KEYS = {
  aorSignaturePng: "drafto-sig-aor",
  scWpAorSignaturePng: "drafto-sig-scwp",
  wpSignaturePng: "drafto-sig-wp",
  oaSignaturePng: "drafto-sig-oa",
} as const;

export type SigKey = keyof typeof SIG_STORAGE_KEYS;
export const SAME_AS_AOR_SENTINEL = "__SAME_AS_AOR__";

export function readStoredSignature(key: SigKey, legacyInline?: unknown): string {
  if (typeof window === "undefined") return "";
  try {
    const val = window.localStorage.getItem(SIG_STORAGE_KEYS[key]);
    if (val === SAME_AS_AOR_SENTINEL) {
      return window.localStorage.getItem(SIG_STORAGE_KEYS.aorSignaturePng) || "";
    }
    if (val !== null) return val;
  } catch {
    /* ignore */
  }
  return typeof legacyInline === "string" ? legacyInline : "";
}

export function writeStoredSignature(key: SigKey, dataUrl: string): void {
  if (typeof window === "undefined") return;
  try {
    if (dataUrl) {
      window.localStorage.setItem(SIG_STORAGE_KEYS[key], dataUrl);
    } else {
      window.localStorage.removeItem(SIG_STORAGE_KEYS[key]);
    }
  } catch (e) {
    console.warn(`Failed to persist ${key}:`, e);
  }
}
