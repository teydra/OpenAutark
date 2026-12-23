// Host for the headless runtime (worker PCs, the CLI, end-to-end tests): no Electron.
// Owns: file-key secret encryption (AES-256-GCM, key file 0600 in the data dir), opening
// URLs/paths with the OS opener (never via a shell), and inert notification/idle answers; 2.1.87: power is the clock
// watch of host-node-power.ts ('resume' after a pause or a clock step). 2.1.101 (23.12.2026): on a phone the app keeps that
// key in Android's own key store and hands it in (`key`); it is then in no file here.
// Never: pretends to have a screen – `capture` is absent, so computer use reports
// "unavailable" honestly on a headless host; B-080: nor `install` – app.install and system.install say so there. Nor does
// it write a key that was handed in, or delete a key file that holds another one.

import { startupOwnership } from '../host/company-ownership.ts';
import { spawnDesktopApp } from '../host/child-process.ts';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Host } from './host.ts';
import { createPowerWatch, type PowerWatch } from './host-node-power.ts';

const KEY_FILE = 'runtime.key';

/** The key in the folder's key file; undefined without one, or where the file holds no key. */
function fileKey(dataDir: string): Buffer | undefined {
  const file = path.join(dataDir, KEY_FILE);
  if (!existsSync(file)) return undefined;
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
  return key.length === 32 ? key : undefined;
}

function loadKey(dataDir: string, given?: Buffer): Buffer {
  const kept = fileKey(dataDir);
  // What is stored here opens with the kept key alone: going on with another would lose it.
  if (given && kept && !kept.equals(given)) throw new Error('The secrets in this folder were stored with another key than the one handed in. Nothing was changed.');
  if (kept) return kept;
  // Desktop safeStorage is not a headless key. Never generate a competing file key next to it.
  if (existsSync(path.join(dataDir, 'Local State'))) {
    throw new Error('The desktop app and the headless runtime use different secure storage. Use a separate --data folder for the headless runtime.');
  }
  mkdirSync(dataDir, { recursive: true }); // a fresh --data folder (new worker PC, first run)
  if (given) return given;
  const key = randomBytes(32);
  writeFileSync(path.join(dataDir, KEY_FILE), key.toString('base64'), { mode: 0o600 });
  return key;
}

/**
 * Deletes the key file an earlier start left, once whoever started this runtime holds the same key (cli.ts, after a start
 * that opened the data with it). True when a file went; one that holds anything else stays.
 */
export function dropKeyFile(dataDir: string, key: Buffer): boolean {
  if (!fileKey(dataDir)?.equals(key)) return false;
  rmSync(path.join(dataDir, KEY_FILE));
  return true;
}

/** One fixed program that gets the target as one argument of data – never through a command interpreter. */
export interface OsOpen { file: string; args: string[]; verbatim?: boolean }

const windowsDir = (env: NodeJS.ProcessEnv): string => env.SystemRoot ?? 'C:\\Windows';

/** How to open a web or mail link, as the URL parser writes it; null for anything else. */
export function linkOpener(url: string, platform = process.platform, env = process.env): OsOpen | null {
  let link: URL;
  try { link = new URL(url); } catch { return null; }
  if (link.protocol !== 'http:' && link.protocol !== 'https:' && !(platform !== 'win32' && link.protocol === 'mailto:')) return null;
  const href = link.href.replaceAll(' ', '%20').replaceAll('"', '%22'); // the parser leaves both in a mail address (non-Windows)
  // Windows: not explorer.exe, which cuts a long sign-in address short.
  if (platform === 'win32') {
    const system = path.win32.join(windowsDir(env), 'System32');
    return { file: path.win32.join(system, 'rundll32.exe'), args: [`${path.win32.join(system, 'url.dll')},FileProtocolHandler`, href] };
  }
  return { file: platform === 'darwin' ? 'open' : 'xdg-open', args: [href] };
}

/** How to open a file or folder by its absolute path; null for anything else. */
export function pathOpener(target: string, platform = process.platform, env = process.env): OsOpen | null {
  if (platform !== 'win32') return path.posix.isAbsolute(target) ? { file: platform === 'darwin' ? 'open' : 'xdg-open', args: [target] } : null;
  // Not rundll32, which loses names outside the ANSI code page. Explorer needs backslashes, and its own quotes
  // (it splits at commas); a Windows file name cannot contain a quote.
  if (!path.win32.isAbsolute(target) || target.includes('"')) return null;
  return { file: path.win32.join(windowsDir(env), 'explorer.exe'), args: [`"${path.win32.normalize(target)}"`], verbatim: true };
}

function launch(open: OsOpen | null): void {
  if (!open) return;
  try {
    // spawnDesktopApp: both Windows openers are window programs; hiding them could hide what they open.
    const child = spawnDesktopApp(open.file, open.args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: open.verbatim });
    child.on('error', () => { /* no opener on this machine */ });
    child.unref();
  } catch { /* no opener on this machine */ }
}

export interface NodeHostOptions {
  dataDir: string;
  resourcesDir: string;
  version: string;
  /** Called for notifications (CLI prints them; tests collect them). */
  onNotify?(input: { title: string; body: string }): void;
  /** 2.1.87: started to join a company (`--join`): its agents come with the link, so no Manager of its own is made. */
  start?: 'join';
  /** 2.1.87: the power signal (cli.ts keeps it to pass SIGUSR2 on); default a clock watch of its own. */
  power?: PowerWatch;
  /** 22.12.2026: whoever started this runtime keeps the device awake for it (cli.ts --attended); default nobody does. */
  keepAwake?(reason: string): () => void;
  /** 23.12.2026: whoever started this runtime wakes the device for its next work (cli.ts --attended); default nobody does. */
  nextDue?(at: number | null): void;
  /** 22.12.2026: this PC can never have a screen (cli.ts --phone). */
  noScreen?: true;
  /** 23.12.2026: the 32-byte key of the stored secrets, kept by whoever starts this runtime (cli.ts --key-in); default the key file. */
  key?: Buffer;
}

export function createNodeHost(options: NodeHostOptions): Host {
  using startup = startupOwnership(options.dataDir);
  const key = loadKey(options.dataDir, options.key);
  const power = options.power ?? createPowerWatch();
  return {
    kind: 'node',
    async encrypt(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return new Uint8Array(Buffer.concat([iv, cipher.getAuthTag(), body]));
    },
    async decrypt(data) {
      const buffer = Buffer.from(data);
      const decipher = createDecipheriv('aes-256-gcm', key, buffer.subarray(0, 12));
      decipher.setAuthTag(buffer.subarray(12, 28));
      return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8');
    },
    async notify(input) {
      options.onNotify?.(input);
      return false;
    },
    openExternal: async (url) => { launch(linkOpener(url)); },
    openPath: async (target, reveal) => {
      const shown = reveal ? path.dirname(target) : target;
      if (existsSync(shown)) launch(pathOpener(shown)); // Explorer would open Documents for a path that is not there
    },
    onPower: (listener) => power.onPower(listener),
    idleSeconds: async () => 3600, // nobody sits at a headless runtime
    keepAwake: options.keepAwake ?? (() => () => {}),
    ...(options.keepAwake ? { guestsKeepAwake: true as const } : {}),
    ...(options.nextDue ? { nextDue: options.nextDue } : {}),
    ...(options.noScreen ? { noScreen: true as const } : {}),
    app: { version: options.version, packaged: false, resourcesDir: options.resourcesDir, dataDir: options.dataDir, executable: process.execPath, ...(options.start ? { start: options.start } : {}) },
  };
}
