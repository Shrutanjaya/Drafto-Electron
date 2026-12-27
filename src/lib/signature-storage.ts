/**
 * Central reader/writer for advocate/AoR signature PNGs stored outside
 * `localStorage["drafto-settings"]` so settings stay tiny (~6 KB) while every
 * DOCX generator, PDF stamper, and Settings UI reads the exact same source of truth.
 *
 * Scoped per signed-in user UID (and cleared on sign-out) so handwritten
 * advocate/AoR signatures NEVER leak across accounts on a shared chamber PC.
 */
export const SIG_STORAGE_KEYS = {
  aorSignaturePng: "drafto-sig-aor",
  scWpAorSignaturePng: "drafto-sig-scwp",
  wpSignaturePng: "drafto-sig-wp",
  oaSignaturePng: "drafto-sig-oa",
} as const;

export type SigKey = keyof typeof SIG_STORAGE_KEYS;
export const SAME_AS_AOR_SENTINEL = "__SAME_AS_AOR__";

const ACTIVE_UID_KEY = "drafto-sig-active-uid";
let activeUidMemory: string | null = null;

function getScopedStorageKey(key: SigKey): string {
  const base = SIG_STORAGE_KEYS[key];
  const uid =
    activeUidMemory ||
    (typeof window !== "undefined" ? window.localStorage.getItem(ACTIVE_UID_KEY) : null);
  return uid ? `${base}:${uid}` : base;
}

/**
 * Bind signature storage to the currently authenticated user's UID.
 * On first sign-in after upgrade, migrates any legacy unscoped keys into this
 * UID's namespace and removes the global unscoped keys so a different advocate
 * signing in later on the same machine never inherits them.
 */
export function setActiveSignatureUid(uid: string | null): void {
  activeUidMemory = uid || null;
  if (typeof window === "undefined") return;
  try {
    if (!uid) {
      window.localStorage.removeItem(ACTIVE_UID_KEY);
      return;
    }
    window.localStorage.setItem(ACTIVE_UID_KEY, uid);
    for (const k of Object.keys(SIG_STORAGE_KEYS) as SigKey[]) {
      const legacyBase = SIG_STORAGE_KEYS[k];
      const scopedKey = `${legacyBase}:${uid}`;
      const legacyVal = window.localStorage.getItem(legacyBase);
      if (legacyVal !== null) {
        if (window.localStorage.getItem(scopedKey) === null) {
          window.localStorage.setItem(scopedKey, legacyVal);
        }
        window.localStorage.removeItem(legacyBase);
      }
    }
  } catch {
    /* ignore */
  }
}

/**
 * Clears active UID binding, scoped keys for the signing-out user, and any
 * legacy/inline signature entries so another user on a shared chamber computer
 * can never inadvertently stamp a previous user's signature.
 */
export function clearSignaturesOnSignOut(): void {
  const prevUid =
    activeUidMemory ||
    (typeof window !== "undefined" ? window.localStorage.getItem(ACTIVE_UID_KEY) : null);
  activeUidMemory = null;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ACTIVE_UID_KEY);
    for (const k of Object.keys(SIG_STORAGE_KEYS) as SigKey[]) {
      const base = SIG_STORAGE_KEYS[k];
      window.localStorage.removeItem(base);
      if (prevUid) window.localStorage.removeItem(`${base}:${prevUid}`);
    }
    const raw = window.localStorage.getItem("drafto-settings");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        let touched = false;
        for (const k of Object.keys(SIG_STORAGE_KEYS)) {
          if (k in parsed && parsed[k]) {
            parsed[k] = "";
            touched = true;
          }
        }
        if (touched) {
          window.localStorage.setItem("drafto-settings", JSON.stringify(parsed));
        }
      }
    }
  } catch {
    /* ignore */
  }
}

export function readStoredSignature(key: SigKey, legacyInline?: unknown): string {
  if (typeof window === "undefined") return "";
  try {
    const scopedKey = getScopedStorageKey(key);
    let val = window.localStorage.getItem(scopedKey);
    if (val === SAME_AS_AOR_SENTINEL) {
      val = window.localStorage.getItem(getScopedStorageKey("aorSignaturePng")) || "";
    }
    if (val !== null) return val;
    // Only fall back to legacy unscoped key when no UID is active (e.g. unauth dev mode)
    if (!activeUidMemory && !window.localStorage.getItem(ACTIVE_UID_KEY)) {
      const legacy = window.localStorage.getItem(SIG_STORAGE_KEYS[key]);
      if (legacy === SAME_AS_AOR_SENTINEL) {
        return window.localStorage.getItem(SIG_STORAGE_KEYS.aorSignaturePng) || "";
      }
      if (legacy !== null) return legacy;
    }
  } catch {
    /* ignore */
  }
  return typeof legacyInline === "string" ? legacyInline : "";
}

export function writeStoredSignature(key: SigKey, dataUrl: string): void {
  if (typeof window === "undefined") return;
  try {
    const scopedKey = getScopedStorageKey(key);
    if (dataUrl) {
      window.localStorage.setItem(scopedKey, dataUrl);
    } else {
      window.localStorage.removeItem(scopedKey);
    }
  } catch (e) {
    console.warn(`Failed to persist ${key}:`, e);
  }
}
