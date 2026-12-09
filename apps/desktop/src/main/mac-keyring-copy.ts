// The packaged helper sees the key bytes; Node receives only a status.
// 09.12.2026 (3.4.43): when the copy is refused or its deadline passes, the start shows one recovery box whose buttons
// always end the process – Try again starts the app anew (the marker is still there, so the copy runs again with the
// original item untouched), Quit Autark and a quit from the menu or the Dock end it – and nothing else starts: no
// storage, no window, no new key.
// Owns: launching the signed migration helper, interpreting its status and the box after a refusal. Never sees a password.
import { spawnSync } from '../host/child-process.ts';
import path from 'node:path';
import { appBundleOf, RELEASE_SIGNING_REQUIREMENT } from './updates/mac-self-update.ts';

/** Both macOS prompts of the helper must be answered within this time; the box says so. */
export const COPY_DEADLINE_MS = 120_000;

export function copyMacKeyring(appRoot: string, executable: string): 'copied' | 'unavailable' | 'denied' {
  const bundle = appBundleOf(executable);
  if (!bundle || path.basename(appRoot) !== 'app.asar') return 'unavailable';
  const options = { stdio: 'ignore' as const, killSignal: 'SIGKILL' as const };
  // Only install an access rule for the stable Developer ID identity, never an ad-hoc build.
  const signature = spawnSync('/usr/bin/codesign', ['--verify', '--strict',
    '--test-requirement', '=' + RELEASE_SIGNING_REQUIREMENT, bundle], { ...options, timeout: 15_000 });
  if (signature.status !== 0) return 'unavailable';
  const helper = path.join(path.dirname(appRoot), 'app.asar.unpacked', 'resources', 'computer', 'darwin', 'autark-mac-helper');
  const copy = spawnSync(helper, ['--copy-autark-keyring'], { ...options, timeout: COPY_DEADLINE_MS });
  if (copy.error && (copy.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') return 'denied';
  return copy.status === 0 ? 'copied' : copy.status === 2 ? 'denied' : 'unavailable';
}

/** The recovery box after a refused or timed-out copy; button 0 is the default, Escape is Quit. */
export const DENIED_BOX = {
  title: 'Autark needs Keychain access',
  message: 'Autark could not get its storage key from Keychain.',
  detail: 'Nothing was changed: your data and your key are as before.\n\n'
    + `Click Try again. macOS then asks twice for your Mac password. Type it and click Allow both times, within ${COPY_DEADLINE_MS / 60_000} minutes.\n\n`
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
export function deniedPage(): string {
  const paragraphs = DENIED_BOX.detail.split('\n\n').map(line => `<p>${escapeHtml(line)}</p>`).join('');
  const button = (index: number) =>
    `<button${index === DENIED_BOX.defaultId ? ' class="main" autofocus' : ''} onclick="location.href='${PICK_URL}${index}'">${escapeHtml(DENIED_BOX.buttons[index]!)}</button>`;
  return '<!doctype html><html><head><meta charset="utf-8"><title>Autark</title><style>'
    + ':root{color-scheme:light dark}body{font:13px -apple-system,system-ui,sans-serif;margin:0;padding:20px 24px;background:Canvas;color:CanvasText}'
    + 'h1{font-size:15px;margin:0 0 6px}p{margin:0 0 10px;line-height:1.4}.buttons{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}'
    + 'button{font:inherit;padding:4px 14px;border-radius:6px}button.main{background:#0a64d8;color:#fff;border:1px solid #0a64d8}'
    + `</style></head><body><h1>${escapeHtml(DENIED_BOX.message)}</h1>${paragraphs}`
    + `<div class="buttons">${button(DENIED_BOX.cancelId)}${button(DENIED_BOX.defaultId)}</div>`
    + `<script>addEventListener('keydown',e=>{if(e.key==='Escape')location.href='${PICK_URL}${DENIED_BOX.cancelId}'})</script>`
    + '</body></html>';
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
export function askInWindow(window: DeniedWindow): Promise<number> {
  return new Promise(resolve => {
    window.webContents.on('will-navigate', (event, url) => {
      event.preventDefault(); // the page never leaves; any other address is no answer
      if (!url.startsWith(PICK_URL)) return;
      const index = Number(url.slice(PICK_URL.length));
      resolve(index === DENIED_BOX.defaultId ? DENIED_BOX.defaultId : DENIED_BOX.cancelId);
    });
    window.on('closed', () => resolve(DENIED_BOX.cancelId));
    window.once('ready-to-show', () => window.show()); // no empty white window before the page is drawn
    window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(deniedPage())).catch(() => resolve(DENIED_BOX.cancelId));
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
