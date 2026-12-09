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
