// The browsers Autark can read saved passwords from, and the shape of one found browser profile (owner 09.12.2026,
// simplified 15.12.2026 – CEO: browser passwords come back as a normal app feature, as simple as technically possible,
// no manual export step. Every browser here is read in place (runtime/secrets/browser-*.ts); Firefox is dropped (its NSS
// key store needs a different decrypt path, out of scope).
// Owns: these constants and shapes. Never: holds, reads or names a password.

/** The browsers (and families) the import knows. */
export type BrowserKind = 'chrome' | 'chromium' | 'brave' | 'edge' | 'vivaldi' | 'opera';

/** The browser as the person knows it. */
const NAMES: Record<BrowserKind, string> = { chrome: 'Chrome', chromium: 'Chromium', brave: 'Brave', edge: 'Edge', vivaldi: 'Vivaldi', opera: 'Opera' };
export const browserName = (browser: BrowserKind): string => NAMES[browser];

/** One browser profile the person can take passwords from, read in place – no export, no file. */
export interface BrowserSource {
  /** Stable: "chrome:Default", "edge:Profile_1". */
  id: string;
  browser: BrowserKind;
  /** As the person knows it: "Chrome", "Chrome (Work)". */
  label: string;
  /** How many logins it holds, counted without opening any password; absent when the count itself failed. */
  logins?: number;
}
