// Where each browser exports its passwords, and the browsers Autark can take them from (owner 09.12.2026, "Find browser
// passwords"; design 09.12.2026): the one copy of the export pages – the band's right-click menu (ui/settings/
// secret-groups.ts) lists them and the guided export (runtime/secrets/browser-export-guided.ts) opens them – and the
// shape of one found browser (BrowserSource) that the runtime lists and the panel (BrowserImportPanel.tsx) shows.
// Owns: these constants and shapes. Never: holds, reads or names a password.

/** The browsers (and families) the import knows. */
export type BrowserKind = 'chrome' | 'chromium' | 'brave' | 'edge' | 'vivaldi' | 'opera' | 'firefox';

/** Where each browser or manager exports its passwords (an export goes in with Choose file…, a drop or the guided Export…). */
export const EXPORT_SOURCES: ReadonlyArray<[string, string]> = [
  ['Chrome, Brave, Opera, Vivaldi', 'chrome://password-manager/settings › Export passwords'],
  ['Edge', 'edge://settings/autofill/passwords › ⋯ next to Passwords › Export passwords'],
  ['Firefox', 'about:logins › ⋯ › Export passwords'],
  ['Safari', 'File › Export › Passwords'],
  ['Password managers', 'Bitwarden, 1Password, KeePass, LastPass, Dashlane, Proton Pass, NordPass: export as CSV (Bitwarden also JSON)'],
];

const addressOf = (row: number): string => /^[a-z]+:\S+/.exec(EXPORT_SOURCES[row][1])![0];

/** The address of the page where a browser exports its passwords (EXPORT_SOURCES: Edge and Firefox have their own, the Chromium rest share one). */
export function exportAddress(browser: BrowserKind): string {
  return addressOf(browser === 'edge' ? 1 : browser === 'firefox' ? 2 : 0);
}

/**
 * Whether the browser opens an export address given on its command line: Firefox does; the Chromium family drops chrome://
 * and edge:// addresses there (a New Tab appears – real Windows run, and Chrome 159 on Linux, 10.12.2026), so for those the
 * panel copies the address and says where to paste it.
 */
export const opensExportPage = (browser: BrowserKind): boolean => browser === 'firefox';

/** The one line the panel shows after Export… opened the browser – what to do there; `copied`: the page's address is on the clipboard (else the line names it). Edge has Export in the ⋯ menu next to "Passwords" (Edge 158, 10.12.2026). */
export function exportInstruction(browser: BrowserKind, copied = false): string {
  if (opensExportPage(browser)) return 'In the window that opened, click ⋯ › Export logins and save the file where the dialog suggests – Autark does the rest. It may ask for your PIN or password.';
  const click = browser === 'edge' ? '⋯ next to Passwords › Export passwords' : 'Export passwords';
  return copied ? `Paste this in the address bar (Ctrl+V, Enter), then click ${click}.` : `Type ${exportAddress(browser)} in the address bar (Enter), then click ${click}.`;
}

/**
 * The exact first line a browser's own password export starts with, as the column names (a file with anything else is not
 * taken – and never deleted – by the guided export). Chrome and the Chromium family: name,url,username,password and an
 * optional note column; Firefox: its logins.csv columns. Checked after unquoting, case as written.
 */
export function exportHeaders(browser: BrowserKind): string[][] {
  if (browser === 'firefox') return [['url', 'username', 'password', 'httpRealm', 'formActionOrigin', 'guid', 'timeCreated', 'timeLastUsed', 'timePasswordChanged']];
  return [['name', 'url', 'username', 'password'], ['name', 'url', 'username', 'password', 'note']];
}

/** One browser (or one profile of a Chromium browser) the person can take passwords from. */
export interface BrowserSource {
  /** Stable: "chrome:Profile 1" for a profile that is read directly, "firefox" for a guided one. */
  id: string;
  browser: BrowserKind;
  /** As the person knows it: "Chrome", "Chrome (Work)", "Firefox". */
  label: string;
  /** direct: read from the browser's own files here; guided: the browser exports a file and Autark takes it from Downloads, Documents or the Desktop. */
  method: 'direct' | 'guided';
  /** guided: the page Export… opens. */
  page?: string;
}

/** What the guided export came to (secrets.browserExport): the import's results, or why none. */
export type GuidedOutcome = 'imported' | 'cancelled' | 'timeout';

/** The exported file Autark took: where it was; `kept`: it could not be deleted and is still there. */
export interface ExportedFile { path: string; kept: boolean }

/** The words for an exported file that could not be deleted. */
export const keptLine = (file: string): string => `The exported file is still at ${file} – delete it, it holds passwords as plain text.`;

/** The answer of secrets.browserExport: how it ended, the import's summary and the file it came from, and – when no import happened – the password CSVs still in Downloads, Documents or the Desktop (their paths). */
export interface GuidedResult<Summary = unknown> { outcome: GuidedOutcome; result?: Summary; file?: ExportedFile; left?: string[] }
