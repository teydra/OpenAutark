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

/**
 * The browsers' own words for the clicks the panel names (real runs 11.12.2026: Chrome 159 – German: the row "Passwörter exportieren"
 * with the button "Datei herunterladen"; Firefox 162 – ⋯ › "Export Passwords…", then the note's "Continue with export"). The app's
 * own text is English; the browser is in the person's language, so with a German one the quoted words are the German ones – a
 * button the person cannot find is where they were lost. Edge keeps its menu path. Only words that were seen are listed.
 */
const WORDS = {
  en: { row: 'Export passwords', button: 'Download file', menu: 'Export Passwords…', go: 'Continue with export' },
  de: { row: 'Passwörter exportieren', button: 'Datei herunterladen', menu: 'Passwörter exportieren…', go: '' },
};

/**
 * The one line the panel shows after Export… opened the browser – what to do there; `copied`: the page's address is on the clipboard
 * (else the line names it); `german`: the browser is in German. The file may be saved anywhere (the export is found by what is in it).
 * Edge has Export in the ⋯ menu next to "Passwords" (Edge 158, 10.12.2026).
 */
export function exportInstruction(browser: BrowserKind, copied = false, german = false): string {
  const words = WORDS[german ? 'de' : 'en'];
  if (opensExportPage(browser)) return `In the window that opened, click ⋯ › "${words.menu}"${words.go ? ` › "${words.go}"` : ''} and save the file anywhere – Autark finds it. It may ask for your PIN or password.`;
  const click = browser === 'edge' ? '⋯ next to Passwords › Export passwords' : `"${words.button}" next to "${words.row}"`;
  const open = copied ? 'Paste this in the address bar (Ctrl+V, Enter)' : `Type ${exportAddress(browser)} in the address bar (Enter)`;
  return `${open}, then click ${click} (your computer may ask for its password) and save the file anywhere – Autark finds it.`;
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
  /** How many logins it holds, counted without opening any password; absent when that needs an export (Windows Chrome keeps its file locked). */
  logins?: number;
}

/** What the guided export came to (secrets.browserExport): the import's results, or why none. */
export type GuidedOutcome = 'imported' | 'cancelled' | 'timeout';

/** A folder that is copied to a cloud (runtime/secrets/cloud-folder.ts): a file deleted there stays in the cloud's bin. */
export type CloudName = 'OneDrive' | 'iCloud';

/** What to do about the cloud's copy of a file that is deleted here. */
export const deletedCloudLine = (cloud: CloudName): string => (cloud === 'OneDrive'
  ? 'It was in OneDrive: also empty the OneDrive recycle bin online.'
  : 'It was in iCloud Drive: also remove it from Recently Deleted on iCloud.com.');

/** The same while the file is still there. */
export const keptCloudLine = (cloud: CloudName): string => (cloud === 'OneDrive'
  ? 'It is in OneDrive: after you delete it, also empty the OneDrive recycle bin online.'
  : 'It is in iCloud Drive: after you delete it, also remove it from Recently Deleted on iCloud.com.');

/** The exported file Autark took: where it was; `kept`: it could not be deleted and is still there; `cloud`: it was in a cloud folder. */
export interface ExportedFile { path: string; kept: boolean; cloud?: CloudName }

/** The words for an exported file that could not be deleted. */
export const keptLine = (file: string, cloud?: CloudName): string => `The exported file is still at ${file} – delete it, it holds passwords as plain text.${cloud ? ` ${keptCloudLine(cloud)}` : ''}`;

/** The answer of secrets.browserExport: how it ended, the import's summary and the file it came from, and – when no import happened – the password CSVs still in Downloads, Documents or the Desktop (their paths; `cloud`: one is in a cloud folder). */
export interface GuidedResult<Summary = unknown> { outcome: GuidedOutcome; result?: Summary; file?: ExportedFile; left?: string[]; cloud?: CloudName }

/** The answer of secrets.browserLeft: the password export files an export that did not end cleanly left behind, and the cloud folder one is in. */
export interface LeftFiles { left: string[]; cloud?: CloudName }

/** The answer of secrets.browserDeleteLeft: the left files that are gone, those still there, and the cloud folder they were in. */
export interface DeletedLeft { deleted: string[]; left: string[]; cloud?: CloudName }
