// The packaged helper sees the key bytes; Node receives only a status.
// macOS keeps its legacy password window alive even after the helper dies (3.4.43, 21.4.63).
// So the 2-minute timer only explains what to do. Wait for macOS to finish before Quit or Try again.
// Owns: launching the signed migration helper, interpreting its status and the box after a refusal. Never sees a password.
import { spawn, spawnSync } from '../host/child-process.ts';
import path from 'node:path';
import { appBundleOf, RELEASE_SIGNING_REQUIREMENT } from './updates/mac-self-update.ts';

export const COPY_HELP_AFTER_MS = 120_000;
export type CopyResult = 'copied' | 'conflict' | 'busy' | 'failed';
export type CopyHelper = () => Promise<CopyResult>;

/** Only trust a Developer ID app. This preflight has no interactive request. */
export function prepareMacKeyringCopy(appRoot: string, executable: string): CopyHelper | undefined {
  const bundle = appBundleOf(executable);
  if (!bundle || path.basename(appRoot) !== 'app.asar') return;
  const signature = spawnSync('/usr/bin/codesign', ['--verify', '--strict',
    '--test-requirement', '=' + RELEASE_SIGNING_REQUIREMENT, bundle],
    { stdio: 'ignore', killSignal: 'SIGKILL', timeout: 15_000 });
  if (signature.status !== 0) return;
  const helper = path.join(path.dirname(appRoot), 'app.asar.unpacked', 'resources', 'computer', 'darwin', 'autark-mac-helper');
  return () => new Promise(resolve => {
    // No timeout, kill, or replacement request. A macOS password window belongs to the OS, not to this subprocess.
    const copy = spawn(helper, ['--copy-autark-keyring'], { stdio: 'ignore' });
    copy.once('error', () => resolve('failed'));
    copy.once('close', status => resolve(status === 0 ? 'copied' :
      status === 3 ? 'busy' : status === 4 ? 'conflict' : 'failed'));
  });
}

export const WAITING_BOX = {
  title: 'Autark',
  message: 'macOS is waiting for Keychain access',
  detail: 'In the macOS password window, click Allow to continue or Don’t Allow to cancel. To quit Autark, click Don’t Allow first.'
    + '\n\nmacOS may ask twice. Autark won’t open a second request while this one is still waiting.',
} as const;

interface PendingCopy {
  copy: CopyHelper;
  explain(): void;
  watch(onQuit: () => void, onOpen: () => void): () => void;
  acceptCopy(): boolean;
  later?(show: () => void): () => void;
}

const explainLater = (show: () => void) => {
  const timer = setTimeout(show, COPY_HELP_AFTER_MS);
  return () => clearTimeout(timer);
};

/** A slow request stays live. Quit or reopening can show the same guide but cannot replace the request.
 *  Reopening before the guide is due shows nothing: macOS sends 'activate' on the first launch too (signed Mac 10.12.2026). */
export async function awaitMacKeyringCopy(start: PendingCopy): Promise<'migrated' | 'quit' | Exclude<CopyResult, 'copied'>> {
  let quit = false;
  let due = false;
  const explain = () => { due = true; start.explain(); };
  const stopWatching = start.watch(() => { quit = true; explain(); }, () => { if (due) start.explain(); });
  const cancel = (start.later ?? explainLater)(explain);
  let result: CopyResult;
  try { result = await start.copy(); } catch { result = 'failed'; } finally {
    cancel();
    stopWatching();
  }
  // An Allow can complete while Quit is pending. Commit the exact copy, but the user's quit still wins.
  const migrated = result === 'copied' && start.acceptCopy();
  return quit ? 'quit' : migrated ? 'migrated' : result === 'copied' ? 'failed' : result;
}

interface Area { x: number; y: number; width: number; height: number }

/**
 * Where the waiting guide goes on the main screen's work area: centred across, its top at 55 % down. macOS puts its
 * password window centred in the upper part (real Mac, 10.12.2026: top ~20 %, bottom ~41 % of the screen), and a guide
 * centred on the screen sat right under it, unreadable. Below it, the person reads the guide next to the prompt.
 */
export function guideOrigin(area: Area, width: number, height: number): { x: number; y: number } {
  const x = area.x + Math.round((area.width - width) / 2);
  const y = area.y + Math.min(Math.round(area.height * 0.55), Math.max(0, area.height - height));
  return { x, y };
}

/** After macOS has finished unsuccessfully; button 0 is the default, Escape is Quit. */
export const DENIED_BOX = {
  title: 'Autark needs Keychain access',
  message: 'Autark could not get its storage key from Keychain.',
  detail: 'Your data and original key were not changed.\n\n'
    + 'Click Try again. macOS may ask twice for your Mac password. Click Allow to continue, or Don’t Allow to cancel.\n\n'
    + 'Do not delete anything from Keychain.',
  buttons: ['Try again', 'Quit Autark'],
  defaultId: 0,
  cancelId: 1,
} as const;

/** Where the page's buttons navigate; the window stops the navigation and reads the button's index from the path. */
const PICK_URL = 'https://autark.invalid/pick/';

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * DENIED_BOX as a page for an ordinary window. The real-Mac check of 09.12.2026: a native box – app-modal or as a sheet –
 * makes AppKit answer the quit Apple Event (Dock › Quit, osascript, logout) with "cancelled" without asking the app, so
 * 'before-quit' never came; an ordinary window keeps every quit reaching the app. Enter is Try again, Escape is Quit.
 */
function recoveryPage(message: string, detail: string, actions = ''): string {
  const paragraphs = detail.split('\n\n').map(line => `<p>${escapeHtml(line)}</p>`).join('');
  return '<!doctype html><html><head><meta charset="utf-8"><title>Autark</title><style>'
    + ':root{color-scheme:light dark}body{font:13px -apple-system,system-ui,sans-serif;margin:0;padding:20px 24px;line-height:1.4;background:Canvas;color:CanvasText}'
    + 'h1{font-size:15px;margin:0 0 6px}p{margin:0 0 10px}.buttons{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}'
    + 'button{font:inherit;padding:4px 14px;border-radius:6px}button.main{background:#0a64d8;color:#fff;border:1px solid #0a64d8}'
    + `</style></head><body><h1>${escapeHtml(message)}</h1>${paragraphs}${actions}</body></html>`;
}

export function waitingPage(): string {
  return recoveryPage(WAITING_BOX.message, WAITING_BOX.detail);
}

export function deniedPage(reason: 'failed' | 'busy' = 'failed'): string {
  const button = (index: number) =>
    `<button${index === DENIED_BOX.defaultId ? ' class="main" autofocus' : ''} onclick="location.href='${PICK_URL}${index}'">${escapeHtml(DENIED_BOX.buttons[index]!)}</button>`;
  const detail = reason === 'busy'
    ? 'Another Autark window is already waiting for macOS. Finish that request, then open Autark again.'
    : DENIED_BOX.detail;
  return recoveryPage(DENIED_BOX.message, detail,
    `<div class="buttons">${button(DENIED_BOX.cancelId)}${reason === 'busy' ? '' : button(DENIED_BOX.defaultId)}</div>`
    + `<script>addEventListener('keydown',e=>{if(e.key==='Escape')location.href='${PICK_URL}${DENIED_BOX.cancelId}'})</script>`);
}

/** The part of an Electron BrowserWindow the page needs (tests pass a fake). */
export interface DeniedWindow {
  loadURL(url: string): Promise<void>;
  once(event: 'ready-to-show', listener: () => void): void;
  on(event: 'closed', listener: () => void): void;
  show(): void;
  webContents: { on(event: 'will-navigate', listener: (event: { preventDefault(): void }, url: string) => void): void };
}

/** Shows deniedPage in the window; the index of the button clicked – closing the window counts as Quit. */
export function askInWindow(window: DeniedWindow, reason?: 'failed' | 'busy'): Promise<number> {
  return new Promise(resolve => {
    window.webContents.on('will-navigate', (event, url) => {
      event.preventDefault(); // the page never leaves; any other address is no answer
      if (!url.startsWith(PICK_URL)) return;
      const index = Number(url.slice(PICK_URL.length));
      resolve(reason !== 'busy' && index === DENIED_BOX.defaultId ? DENIED_BOX.defaultId : DENIED_BOX.cancelId);
    });
    window.on('closed', () => resolve(DENIED_BOX.cancelId));
    window.once('ready-to-show', () => window.show()); // no empty white window before the page is drawn
    window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(deniedPage(reason))).catch(() => resolve(DENIED_BOX.cancelId));
  });
}

/** What the box needs from Electron (main/index.ts passes app and dialog; tests pass fakes). */
export interface DeniedStart {
  whenReady(): Promise<unknown>;
  /** Shows DENIED_BOX; the index of the button clicked. */
  ask(): Promise<number>;
  /** The run state's quit mark (a later launcher start does not bring the app back by itself). */
  markQuit(): void;
  relaunch(): void;
  exit(code: number): void;
  /** A quit from the menu, the Dock or another app (Electron's 'before-quit'). */
  onQuit(listener: () => void): void;
}

/** The start after a refused copy: one box, then the process ends – whatever fails on the way. */
export async function keychainDenied(start: DeniedStart): Promise<'again' | 'quit'> {
  let ended: 'again' | 'quit' | undefined;
  const end = (how: 'again' | 'quit'): 'again' | 'quit' => {
    if (ended) return ended;
    ended = how;
    try { start.markQuit(); } catch { /* a full disk must not keep the app open */ }
    if (how === 'again') {
      try { start.relaunch(); } catch { /* the person starts it again by hand */ }
    }
    start.exit(0); // exit, not quit: nothing else runs that could veto or wait, and no window keeps the process
    return how;
  };
  start.onQuit(() => { end('quit'); });
  try {
    await start.whenReady();
    return end((await start.ask()) === DENIED_BOX.defaultId ? 'again' : 'quit');
  } catch {
    return end('quit');
  }
}
