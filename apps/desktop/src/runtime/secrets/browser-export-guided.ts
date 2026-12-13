// The guided export (owner 09.12.2026; design cuts 3 and 4 and the one-step addition): for a browser Autark does not read directly
// (every browser on Windows, Firefox everywhere) one click opens that browser (Firefox: on its export page; a Chromium browser
// drops the address, so the panel has copied it), the person clicks Export there – the browser itself asks for its PIN or
// fingerprint, Autark never sees it – and Autark takes the file by itself from Downloads, Documents (where Chrome's save
// dialog starts on Windows) or the Desktop: any CSV, whatever its localized name, that is newer than the click – a plain file (no symlink),
// size checked on the handle it is read from, its first line exactly the chosen browser's export header
// (shared/model/browser-export.ts exportHeaders) – read through the existing parseExport path, handed to the caller's import,
// then deleted – always, also when the import fails (the browser still holds the logins; the file is only a plain-text copy;
// any other file in those folders is never touched). The person never chooses a file. The watch is the operating system's
// folder event (fs.watch, armed before the browser opens, one look at the folders at the start) – no poll loop; the only timers
// are a short settle time (the browser may still be writing) and the overall wait.
// The seams: `folders`, `launch` and `watch` are parameters, so a test, or scripts/browser-export-guided.mjs against a
// throwaway browser (--user-data-dir) and temp folders, drives a real run.
// Owns: opening the browser, the watch, picking the file and deleting it. Never: logs, returns or keeps a value; picks a file for
// the person; imports a file it cannot show is newer than the click.

import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, rmSync, watch as fsWatch, writeSync, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { spawn, spawnDesktopApp } from '../../host/child-process.ts';
import { exportHeaders, opensExportPage, type BrowserKind, type BrowserSource, type ExportedFile, type GuidedOutcome } from '../../shared/model/browser-export.ts';
import { CsvLimitError, MAX_IMPORT_CHARS, parseCsv, parseExport, type ParsedExport } from './import-parse.ts';

/** Browsers name the export in their own language ("Chrome-Passwörter.csv"), so every new CSV is looked at; the header decides. */
const CSV_FILE = /\.csv$/i;
/** How long the file has to stay unchanged before it is taken (the browser may still be writing it). */
export const SETTLE_MS = 400;
/** How long Autark waits for the export before it says so. */
export const WAIT_MS = 10 * 60_000;

export interface GuidedOptions {
  /** The folders the export may be saved to: Downloads first (created when missing), then Documents and the Desktop. */
  folders: readonly string[];
  /** The browser the person chose: only its own export header is taken. */
  browser: BrowserKind;
  /** The moment of the click: only a file written after it is taken. */
  since: number;
  /** Opens the browser. */
  launch: () => Promise<void>;
  /** Stores what the file holds (the caller's importParsed + review); the file is deleted afterwards. */
  take: (parsed: ParsedExport, fileName: string) => Promise<void>;
  /** Says which file was taken, once it is deleted (or could not be) – also when `take` failed; `same` is that file's identity, for "Delete it" when it is kept. */
  taken?: (file: ExportedFile, same: LeftExport) => void;
  /** A password export of this browser that cannot be read (too large, too many logins): it ends the wait and stays. */
  unread?: (path: string, limit?: CsvLimitError) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  settleMs?: number;
  /** Tests inject a fake folder watch. */
  watch?: (dir: string, listener: () => void) => FSWatcher;
}

const watchFolder = (dir: string, listener: () => void): FSWatcher => fsWatch(dir, { persistent: false }, listener);

/** The CSVs in `folders` newer than `since`, newest first (name + age in ms). A symlink or anything but a plain file is no candidate; a folder that cannot be read holds none. */
function candidates(folders: readonly string[], since: number, now: number, until = Infinity): Array<{ file: string; age: number; key: string }> {
  const out: Array<{ file: string; age: number; key: string }> = [];
  for (const dir of new Set(folders)) {
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!CSV_FILE.test(name)) continue;
      try {
        const file = path.join(dir, name);
        const info = lstatSync(file);
        if (info.isFile() && info.mtimeMs >= since && info.mtimeMs <= until) out.push({ file, age: now - info.mtimeMs, key: `${file}:${info.mtimeMs}:${info.size}` });
      } catch { /* gone again */ }
    }
  }
  return out.sort((a, b) => a.age - b.age);
}

/** One file's identity: the path and which file it named when it was looked at. */
export interface LeftExport { path: string; dev: number; ino: number; /** Autark took this file itself and could not delete it: the same device and inode is enough. */ ours?: true }

/** The password exports written since `since` that are still there – what a cancelled or timed-out export may have left (which files, never content). */
export function leftExports(folders: readonly string[], since: number, until = Infinity): LeftExport[] {
  return candidates(folders, since, Date.now(), until).flatMap(({ file }) => {
    try {
      const read = readExport(file);
      return read ? [{ path: file, dev: read.dev, ino: read.ino }] : [];
    } catch { return []; } // gone or unreadable: not named
  }).slice(0, 10);
}

/**
 * The plain-text passwords are overwritten with zeros (and synced to disk) before the file goes (best effort: a locked file is only
 * deleted). The path is opened anew, so the handle is checked: only the file that was looked at, with no second name (a hard link
 * would zero the other name's file too), is written to – anything else is only unlinked by the caller. O_NOFOLLOW is 0 on Windows.
 */
function overwrite(file: string, size: number, dev: number, ino: number): void {
  try {
    const fd = openSync(file, constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const own = fstatSync(fd);
      if (!own.isFile() || own.dev !== dev || own.ino !== ino || own.nlink !== 1) return;
      for (let at = 0; at < size; at += 65536) writeSync(fd, Buffer.alloc(Math.min(65536, size - at)), 0, Math.min(65536, size - at), at);
      fsyncSync(fd);
    } finally { closeSync(fd); }
  } catch { /* read-only or locked: the delete below still tries */ }
}

/** Windows keeps a shortcut to every file that was opened or saved by a dialog in %APPDATA%\Microsoft\Windows\Recent, named like the file (names only, no content); the deleted export's goes too. */
export function forgetRecent(file: string, recent = process.platform === 'win32' && process.env.APPDATA ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Recent') : undefined): void {
  if (!recent) return;
  try { rmSync(path.join(recent, `${path.basename(file)}.lnk`), { force: true }); } catch { /* not there, or locked: only a name is in it */ }
}

/** Deletes the file only while the path still names the file that was looked at; true when it is that file and could not be deleted. */
function removeSame({ path: file, dev, ino }: LeftExport): boolean {
  try {
    const now = lstatSync(file);
    if (now.isFile() && now.dev === dev && now.ino === ino) {
      overwrite(file, now.size, dev, ino);
      try { rmSync(file, { force: true, maxRetries: 5, retryDelay: 200 }); } catch { return true; } // Defender may hold a new file for a moment; still locked or read-only: the person is told
      forgetRecent(file);
    }
  } catch { /* already gone */ }
  return false;
}

/**
 * The person's "Delete it": of the files `named` to them, deletes those that still pass every check (leftExports) – or, for a file
 * Autark itself took (`ours`: its first line was checked then, and the wipe may have changed it), those that are still the same
 * file by device and inode; `left` are the others that are still there.
 */
export function deleteLeftExports(folders: readonly string[], since: number, named: readonly LeftExport[], until = Infinity): { deleted: string[]; left: string[] } {
  const still = leftExports(folders, since, until);
  const deleted: string[] = [];
  const left: string[] = [];
  for (const one of named) {
    if ((one.ours || still.some((now) => now.path === one.path && now.dev === one.dev && now.ino === one.ino)) && !removeSame(one)) deleted.push(one.path);
    else if (existsSync(one.path)) left.push(one.path);
  }
  return { deleted, left };
}

/**
 * Opens the browser and waits for the export. Resolves with how it ended: 'imported' (the file was taken and deleted),
 * 'unreadable' (the export arrived and cannot be read; `unread` names it), 'cancelled' (the signal) or 'timeout'. A launch that fails rejects before anything is watched for long.
 */
export async function runGuidedExport(options: GuidedOptions): Promise<GuidedOutcome> {
  const { folders, since, signal } = options;
  const settle = options.settleMs ?? SETTLE_MS;
  mkdirSync(folders[0], { recursive: true });
  return new Promise<GuidedOutcome>((resolve, reject) => {
    const tried = new Set<string>();
    let running = false;
    let again = false;
    let ended = false;
    let timer: NodeJS.Timeout | undefined;
    const watchers = [...new Set(folders)].filter((dir) => existsSync(dir)).map((dir) => (options.watch ?? watchFolder)(dir, () => scan()));
    const wait = setTimeout(() => end('timeout'), options.timeoutMs ?? WAIT_MS);
    const end = (outcome: GuidedOutcome | Error) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      clearTimeout(wait);
      for (const watcher of watchers) watcher.close();
      signal?.removeEventListener('abort', onAbort);
      if (outcome instanceof Error) reject(outcome); else resolve(outcome);
    };
    const onAbort = () => end('cancelled');
    signal?.addEventListener('abort', onAbort, { once: true });
    for (const watcher of watchers) watcher.on('error', () => { /* the folder went: the overall wait ends it */ });

    const scan = () => {
      if (ended) return;
      if (running) { again = true; return; }
      running = true;
      void (async () => {
        try {
          do {
            again = false;
            const found = candidates(folders, since, Date.now()).filter((one) => !tried.has(one.key));
            const young = found.find((one) => one.age < settle);
            if (young) { clearTimeout(timer); timer = setTimeout(scan, settle - young.age + 20); }
            let unread = false;
            for (const one of found.filter((entry) => entry.age >= settle)) {
              tried.add(one.key);
              const got = await takeFile(one.file, options.browser, options.take, options.taken);
              if (got === 'taken') { end('imported'); return; }
              if (got !== 'other') {
                options.unread?.(one.file, got === 'unreadable' ? undefined : got);
                unread = true;
              }
            }
            if (unread && !ended) { end('unreadable'); return; } // a good one beside it can still be taken
          } while (again && !ended);
        } catch (error) { end(error instanceof Error ? error : new Error('The export could not be imported.')); } finally { running = false; }
      })();
    };

    options.launch().then(scan, (error: unknown) => end(error instanceof Error ? error : new Error('The browser could not be opened.')));
  });
}

/** Enough of a file for its first line, when the whole of it is too large to read. */
const HEAD_BYTES = 4096;

/**
 * A plain file – no symlink – whose first line is the chosen browser's own export header (any browser's when none is named), else
 * undefined (and the file is left alone). `text` is missing when the export is too large to read (MAX_IMPORT_CHARS): it is still a
 * password file, so it is named like any other. Size and first line are read on the one open handle.
 */
function readExport(file: string, browser?: BrowserKind): { text?: string; dev: number; ino: number } | undefined {
  const before = lstatSync(file);
  if (!before.isFile() || before.isSymbolicLink()) return undefined;
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); // a link swapped in after the check does not open
  try {
    const own = fstatSync(fd);
    if (!own.isFile() || own.dev !== before.dev || own.ino !== before.ino) return undefined;
    const whole = own.size <= MAX_IMPORT_CHARS;
    const buffer = Buffer.alloc(whole ? own.size : HEAD_BYTES);
    let read = 0;
    while (read < buffer.length) { const n = readSync(fd, buffer, read, buffer.length - read, read); if (!n) break; read += n; }
    const text = buffer.subarray(0, read).toString('utf8');
    const [header] = parseCsv(text, 1);
    const wanted = browser ? exportHeaders(browser) : [...exportHeaders('chrome'), ...exportHeaders('firefox')]; // no browser named: a file the person chose, or one left behind – any browser's export
    if (!header || !wanted.some((columns) => columns.length === header.length && columns.every((name, at) => header[at] === name))) return undefined;
    const complete = whole && read === own.size && fstatSync(fd).size === own.size;
    return { ...(complete ? { text } : {}), dev: own.dev, ino: own.ino };
  } finally { closeSync(fd); }
}

/** A refused export stays in place. Only the CSV limit has a specific, value-free explanation. */
export type TakeResult = 'taken' | 'other' | 'unreadable' | CsvLimitError;

/**
 * One candidate file: when it is an export of the chosen browser and can be read, `take` imports it and the file is deleted
 * afterwards, whatever the import does – only the file that passed readExport, and only while the path still names that same
 * file. Any other file stays untouched.
 */
async function takeFile(file: string, browser: BrowserKind | undefined, take: GuidedOptions['take'], taken: GuidedOptions['taken']): Promise<TakeResult> {
  let read: ReturnType<typeof readExport>;
  try { read = readExport(file, browser); } catch { return 'other'; }
  if (!read) return 'other';
  if (read.text === undefined) return 'unreadable';
  let parsed: ParsedExport;
  try { parsed = parseExport(read.text, path.basename(file)); }
  catch (error) { return error instanceof CsvLimitError ? error : 'unreadable'; }
  try {
    await take(parsed, path.basename(file));
  } finally {
    const same: LeftExport = { path: file, dev: read.dev, ino: read.ino, ours: true };
    const kept = removeSame(same); // before the optional call: `taken?.()` would skip its arguments
    taken?.({ path: file, kept }, same);
  }
  return 'taken';
}

/** The person's own choice (the file dialog) or a file an export left behind: taken when its first line is a browser's password export header, whatever its name and age, imported by `take` and deleted like any export; else it is left alone and the answer says why. */
export const takeExportedFile = (file: string, take: GuidedOptions['take'], taken?: GuidedOptions['taken']): Promise<TakeResult> => takeFile(file, undefined, take, taken);

/** The command that opens `browser` on this OS – with `url` where the browser takes it (opensExportPage); a user-data folder, when given, for a throwaway profile. */
export function launchCommand(browser: BrowserKind, url: string, platform: NodeJS.Platform, userDataDir?: string): { file: string; args: string[] } {
  const profile = userDataDir && browser !== 'firefox' ? [`--user-data-dir=${userDataDir}`] : userDataDir ? ['-profile', userDataDir, '-no-remote'] : [];
  const page = opensExportPage(browser) ? [url] : [];
  if (platform === 'darwin') {
    const app: Record<BrowserKind, string> = { chrome: 'Google Chrome', chromium: 'Chromium', brave: 'Brave Browser', edge: 'Microsoft Edge', vivaldi: 'Vivaldi', opera: 'Opera', firefox: 'Firefox' };
    return { file: 'open', args: ['-n', '-a', app[browser], '--args', ...profile, ...page] };
  }
  if (platform === 'win32') {
    const exe: Record<BrowserKind, string> = { chrome: 'chrome', chromium: 'chromium', brave: 'brave', edge: 'msedge', vivaldi: 'vivaldi', opera: 'opera', firefox: 'firefox' };
    return { file: 'cmd.exe', args: ['/c', 'start', '', exe[browser], ...profile, ...page] };
  }
  const bin: Record<BrowserKind, string> = { chrome: 'google-chrome', chromium: 'chromium', brave: 'brave-browser', edge: 'microsoft-edge', vivaldi: 'vivaldi', opera: 'opera', firefox: 'firefox' };
  return { file: bin[browser], args: [...profile, ...page] };
}

/** Opens a source's real browser (on its export page where it takes one); rejects in plain words when it cannot be started. */
export function launchBrowser(source: BrowserSource, platform: NodeJS.Platform = process.platform, userDataDir?: string): Promise<void> {
  const { file, args } = launchCommand(source.browser, source.page!, platform, userDataDir);
  return new Promise((resolve, reject) => {
    const child = (platform === 'win32' ? spawn : spawnDesktopApp)(file, args, { detached: true, stdio: 'ignore' }); // Windows: cmd.exe, no console window
    child.once('error', () => reject(new Error(`${source.label} could not be opened. Open ${source.page} in it yourself, export there and choose the file with Choose file….`)));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
