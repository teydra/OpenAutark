// The guided export (owner 09.12.2026; design cuts 3 and 4 and the one-step addition): for a browser Autark does not read directly
// (every browser on Windows, Firefox everywhere) one click opens that browser's own export page, the person clicks Export
// there – the browser itself asks for its PIN or fingerprint, Autark never sees it – and Autark takes the file from Downloads
// by itself: only a password CSV that is newer than the click – a plain file (no symlink), size checked on the handle it is
// read from, its first line exactly the chosen browser's export header (shared/model/browser-export.ts exportHeaders) – read
// through the existing parseExport path, handed to the
// caller's import, then deleted – always, also when the import fails (the browser still holds the logins; the file is only
// a plain-text copy; any other file in Downloads is never touched). The person never chooses a file. The watch is the operating system's folder event (fs.watch, armed
// before the page opens, one look at the folder at the start) – no poll loop; the only timers are a short settle time (the
// browser may still be writing) and the overall wait.
// The seams: `downloads`, `launch` and `watch` are parameters, so a test, or scripts/browser-export-guided.mjs against a
// throwaway browser (--user-data-dir) and a temp Downloads folder, drives a real run.
// Owns: opening the page, the watch, picking the file and deleting it. Never: logs, returns or keeps a value; picks a file for
// the person; imports a file it cannot show is newer than the click.

import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, rmSync, watch as fsWatch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { spawn, spawnDesktopApp } from '../../host/child-process.ts';
import { exportHeaders, type BrowserKind, type BrowserSource, type GuidedOutcome } from '../../shared/model/browser-export.ts';
import { MAX_IMPORT_CHARS, parseCsv, parseExport, type ParsedExport } from './import-parse.ts';

/** A browser's export files are named like "Chrome Passwords.csv", "Edge Passwords.csv" or Firefox's "logins.csv". */
export const EXPORT_FILE = /(passwords?|logins?)[^/\\]*\.csv$/i;
/** How long the file has to stay unchanged before it is taken (the browser may still be writing it). */
export const SETTLE_MS = 400;
/** How long Autark waits for the export before it says so. */
export const WAIT_MS = 10 * 60_000;

export interface GuidedOptions {
  /** The folder the browser saves to (the person's Downloads). */
  downloads: string;
  /** The browser the person chose: only its own export header is taken. */
  browser: BrowserKind;
  /** The moment of the click: only a file written after it is taken. */
  since: number;
  /** Opens the browser's export page. */
  launch: () => Promise<void>;
  /** Stores what the file holds (the caller's importParsed + review); the file is deleted afterwards. */
  take: (parsed: ParsedExport, fileName: string) => Promise<void>;
  signal?: AbortSignal;
  timeoutMs?: number;
  settleMs?: number;
  /** Tests inject a fake folder watch. */
  watch?: (dir: string, listener: () => void) => FSWatcher;
}

const watchFolder = (dir: string, listener: () => void): FSWatcher => fsWatch(dir, { persistent: false }, listener);

/** The CSVs in `dir` that look like a password export and are newer than `since`, newest first (name + age in ms). A symlink or anything but a plain file is no candidate. */
function candidates(dir: string, since: number, now: number): Array<{ file: string; age: number; key: string }> {
  const out: Array<{ file: string; age: number; key: string }> = [];
  for (const name of readdirSync(dir)) {
    if (!EXPORT_FILE.test(name)) continue;
    try {
      const file = path.join(dir, name);
      const info = lstatSync(file);
      if (info.isFile() && info.mtimeMs >= since) out.push({ file, age: now - info.mtimeMs, key: `${file}:${info.mtimeMs}:${info.size}` });
    } catch { /* gone again */ }
  }
  return out.sort((a, b) => a.age - b.age);
}

/** The names of the password CSVs written since `since` that are still in `dir` – what a cancelled or timed-out export may have left (names only). */
export function leftExports(dir: string, since: number): string[] {
  try { return candidates(dir, since, Date.now()).map((one) => path.basename(one.file)).slice(0, 10); } catch { return []; }
}

/**
 * Opens the page and waits for the export. Resolves with how it ended: 'imported' (the file was taken and deleted),
 * 'cancelled' (the signal) or 'timeout'. A launch that fails rejects before anything is watched for long.
 */
export async function runGuidedExport(options: GuidedOptions): Promise<GuidedOutcome> {
  const { downloads, since, signal } = options;
  const settle = options.settleMs ?? SETTLE_MS;
  mkdirSync(downloads, { recursive: true });
  return new Promise<GuidedOutcome>((resolve, reject) => {
    const tried = new Set<string>();
    let running = false;
    let again = false;
    let ended = false;
    let timer: NodeJS.Timeout | undefined;
    const watcher = (options.watch ?? watchFolder)(downloads, () => scan());
    const wait = setTimeout(() => end('timeout'), options.timeoutMs ?? WAIT_MS);
    const end = (outcome: GuidedOutcome | Error) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      clearTimeout(wait);
      watcher.close();
      signal?.removeEventListener('abort', onAbort);
      if (outcome instanceof Error) reject(outcome); else resolve(outcome);
    };
    const onAbort = () => end('cancelled');
    signal?.addEventListener('abort', onAbort, { once: true });
    watcher.on('error', () => { /* the folder went: the overall wait ends it */ });

    const scan = () => {
      if (ended) return;
      if (running) { again = true; return; }
      running = true;
      void (async () => {
        try {
          do {
            again = false;
            const found = candidates(downloads, since, Date.now()).filter((one) => !tried.has(one.key));
            const young = found.find((one) => one.age < settle);
            if (young) { clearTimeout(timer); timer = setTimeout(scan, settle - young.age + 20); }
            for (const one of found.filter((entry) => entry.age >= settle)) {
              tried.add(one.key);
              if (await takeFile(one.file, options.browser, options.take)) { end('imported'); return; }
            }
          } while (again && !ended);
        } catch (error) { end(error instanceof Error ? error : new Error('The export could not be imported.')); } finally { running = false; }
      })();
    };

    options.launch().then(scan, (error: unknown) => end(error instanceof Error ? error : new Error('The browser could not be opened.')));
  });
}

/** The file's text when it passes every check, else undefined (and the file is left alone): a plain file – no symlink –, of a sane size, whose first line is the chosen browser's own export header. The size is checked on the open handle the text is read from. */
function readExport(file: string, browser: BrowserKind): { text: string; dev: number; ino: number } | undefined {
  const before = lstatSync(file);
  if (!before.isFile() || before.isSymbolicLink()) return undefined;
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); // a link swapped in after the check does not open
  try {
    const own = fstatSync(fd);
    if (!own.isFile() || own.size > MAX_IMPORT_CHARS || own.dev !== before.dev || own.ino !== before.ino) return undefined;
    const buffer = Buffer.alloc(own.size);
    let read = 0;
    while (read < buffer.length) { const n = readSync(fd, buffer, read, buffer.length - read, read); if (!n) break; read += n; }
    const text = buffer.subarray(0, read).toString('utf8');
    const [header] = parseCsv(text, 1);
    const wanted = exportHeaders(browser);
    if (!header || !wanted.some((columns) => columns.length === header.length && columns.every((name, at) => header[at] === name))) return undefined;
    return { text, dev: own.dev, ino: own.ino };
  } finally { closeSync(fd); }
}

/**
 * One candidate file: false when it is no export of the chosen browser (it stays untouched – it is not ours); otherwise `take`
 * imports it and the file is deleted afterwards, whatever the import does – only the file that passed readExport, and only
 * while the path still names that same file.
 */
async function takeFile(file: string, browser: BrowserKind, take: GuidedOptions['take']): Promise<boolean> {
  let read: ReturnType<typeof readExport>;
  try { read = readExport(file, browser); } catch { return false; }
  if (!read) return false;
  let parsed: ParsedExport;
  try { parsed = parseExport(read.text, path.basename(file)); } catch { return false; }
  try {
    await take(parsed, path.basename(file));
  } finally {
    try { const now = lstatSync(file); if (now.isFile() && now.dev === read.dev && now.ino === read.ino) rmSync(file, { force: true }); } catch { /* already gone */ }
  }
  return true;
}

/** The command that opens `url` in `browser` on this OS (a user-data folder, when given, for a throwaway profile). */
export function launchCommand(browser: BrowserKind, url: string, platform: NodeJS.Platform, userDataDir?: string): { file: string; args: string[] } {
  const profile = userDataDir && browser !== 'firefox' ? [`--user-data-dir=${userDataDir}`] : userDataDir ? ['-profile', userDataDir, '-no-remote'] : [];
  if (platform === 'darwin') {
    const app: Record<BrowserKind, string> = { chrome: 'Google Chrome', chromium: 'Chromium', brave: 'Brave Browser', edge: 'Microsoft Edge', vivaldi: 'Vivaldi', opera: 'Opera', firefox: 'Firefox' };
    return { file: 'open', args: ['-n', '-a', app[browser], '--args', ...profile, url] };
  }
  if (platform === 'win32') {
    const exe: Record<BrowserKind, string> = { chrome: 'chrome', chromium: 'chromium', brave: 'brave', edge: 'msedge', vivaldi: 'vivaldi', opera: 'opera', firefox: 'firefox' };
    return { file: 'cmd.exe', args: ['/c', 'start', '', exe[browser], ...profile, url] };
  }
  const bin: Record<BrowserKind, string> = { chrome: 'google-chrome', chromium: 'chromium', brave: 'brave-browser', edge: 'microsoft-edge', vivaldi: 'vivaldi', opera: 'opera', firefox: 'firefox' };
  return { file: bin[browser], args: [...profile, url] };
}

/** Opens a source's export page with the real browser; rejects in plain words when it cannot be started. */
export function launchBrowser(source: BrowserSource, platform: NodeJS.Platform = process.platform, userDataDir?: string): Promise<void> {
  const { file, args } = launchCommand(source.browser, source.page!, platform, userDataDir);
  return new Promise((resolve, reject) => {
    const child = (platform === 'win32' ? spawn : spawnDesktopApp)(file, args, { detached: true, stdio: 'ignore' }); // Windows: cmd.exe, no console window
    child.once('error', () => reject(new Error(`${source.label} could not be opened. Open ${source.page} in it yourself, export there and choose the file with Choose file….`)));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
