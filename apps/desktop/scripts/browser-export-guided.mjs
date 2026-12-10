// Drives the guided browser export for real against a THROWAWAY browser profile and temp Downloads (and Documents) folders (owner
// 09.12.2026, "Find browser passwords"; for a run on Windows later – nobody's own profile is touched):
//   node scripts/browser-export-guided.mjs --browser chrome --user-data-dir <temp dir> --downloads <temp dir> [--documents <dir>] [--exe <browser exe>] [--wait 600]
// Chrome's save dialog on Windows starts in Documents: pass that folder as --documents when the run saves there (only a new
// CSV with the browser's export header is touched).
// It points the browser's download folder at --downloads (a fresh profile's Preferences), opens the browser with
// --user-data-dir (a Chromium browser drops chrome:// on its command line – type the printed address), and waits (secrets/browser-export-guided.ts runGuidedExport – the same code the app runs) for the
// exported CSV: you click Export passwords in that window (and give the PIN/fingerprint the browser asks for). The CSV is read
// and deleted as in the app; the result is counts only – `{ outcome, rows, logins, deleted }` – never a value.
// Owns: this script. Never: prints, logs or keeps a value; reads a real profile or the real Downloads or Documents folder.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { exportAddress, exportInstruction, opensExportPage } from '../src/shared/model/browser-export.ts';
import { launchCommand, runGuidedExport } from '../src/runtime/secrets/browser-export-guided.ts';

const { values } = parseArgs({ options: {
  browser: { type: 'string', default: 'chrome' }, 'user-data-dir': { type: 'string' }, downloads: { type: 'string' }, documents: { type: 'string' }, exe: { type: 'string' }, wait: { type: 'string', default: '600' },
} });
const userDataDir = values['user-data-dir'];
const downloads = values.downloads;
if (!userDataDir || !downloads) { console.error('Needs --user-data-dir and --downloads (both throwaway folders).'); process.exit(2); }
for (const dir of [userDataDir, downloads, ...(values.documents ? [values.documents] : [])]) {
  if (path.resolve(dir) === path.resolve(process.env.HOME ?? process.env.USERPROFILE ?? '/') || /[\\/](Downloads|Documents|Dokumente|Google[\\/]Chrome|google-chrome)$/i.test(dir) && !/tmp|temp/i.test(dir)) {
    console.error(`Refusing ${dir}: use a temp folder, not a real home, profile, Downloads or Documents folder.`); process.exit(2);
  }
}
mkdirSync(downloads, { recursive: true });
if (values.browser !== 'firefox') { // a fresh Chromium profile: its download folder is the temp one, no "save as" dialog
  const prefs = path.join(userDataDir, 'Default', 'Preferences');
  mkdirSync(path.dirname(prefs), { recursive: true });
  const known = existsSync(prefs) ? JSON.parse(readFileSync(prefs, 'utf8')) : {};
  writeFileSync(prefs, JSON.stringify({ ...known, download: { ...known.download, default_directory: downloads, prompt_for_download: false } }));
}
const counts = { rows: 0, logins: 0 };
const page = exportAddress(values.browser);
const outcome = await runGuidedExport({
  folders: [downloads, ...(values.documents ? [values.documents] : [])], browser: values.browser, since: Date.now(), timeoutMs: Number(values.wait) * 1000,
  launch: async () => {
    const { file, args } = launchCommand(values.browser, page, process.platform, userDataDir);
    const exe = values.exe ?? file;
    const child = process.platform === 'win32' && !values.exe
      ? spawn(file, args, { detached: true, stdio: 'ignore' })
      : spawn(exe, values.exe ? [`--user-data-dir=${userDataDir}`, '--no-first-run', ...(opensExportPage(values.browser) ? [page] : [])] : args, { detached: true, stdio: 'ignore' });
    child.unref();
    console.error(`${exportInstruction(values.browser)} Page: ${page}. Waiting ${values.wait} s.`);
  },
  take: async (parsed) => { counts.rows = parsed.items.length + parsed.skipped; counts.logins = parsed.items.length; },
});
console.log(JSON.stringify({ outcome, ...counts, deleted: outcome === 'imported' }));
