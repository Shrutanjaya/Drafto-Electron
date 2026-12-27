/// <reference types="vite/client" />
// Single source of truth: both LICENSE_TEXT and TERMS_TEXT are imported
// verbatim from the root LICENSE.txt and TERMS.txt bundled with the installer
// so pre-install and in-app legal terms can never drift out of sync.
import licenseRaw from "../../LICENSE.txt?raw";
import termsRaw from "../../TERMS.txt?raw";

export const LICENSE_TEXT = licenseRaw.trim();
export const TERMS_TEXT = termsRaw.trim();
