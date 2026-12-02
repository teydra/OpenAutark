// Owns: Autark's own dialog before Windows is asked about the desktop broker (what it is, "Set up now" or "Later"), the
// handle of the window Windows' prompt is raised over, the answer file every company of this Windows user shares
// (<Local AppData>\AutarkDesktopBroker\setup-answer.json: one broker per PC), and the wiring into BrokerSetupControl.
// Never: runs the setup or asks Windows itself (broker-setup.ts), or takes a dialog that closed with its window as an
// answer.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { MessageBoxOptions } from 'electron';
import { BrokerSetupControl, type BrokerAnswer, type BrokerConsent, type BrokerMemory, type BrokerSetupDeps } from './broker-setup.ts';

// 02.12.2026 (0.3.28): the dialog says that Windows asks next, what for, and that it can be skipped (Mika's customer test:
// two unexplained prompts named Windows PowerShell); after an update with an older broker running it says "Update".
const PURPOSE = 'which lets agents in Trust AI mode operate the lock screen and Windows prompts';
export const BROKER_DIALOG: MessageBoxOptions = {
  type: 'info',
  title: 'Autark',
  message: 'Set up the desktop broker?',
  detail: `Windows will ask once for permission to install the desktop broker, ${PURPOSE}. You can skip this and set it up later in Settings › General.`,
  buttons: ['Set up now', 'Later'],
  defaultId: 0,
  cancelId: 1,
  noLink: true,
};
export const BROKER_UPDATE_DIALOG: MessageBoxOptions = {
  ...BROKER_DIALOG,
  message: 'Update the desktop broker?',
  detail: `Windows will ask once for permission to update the desktop broker, ${PURPOSE}. You can skip this and update it later in Settings › General.`,
  buttons: ['Update now', 'Later'],
};

/** The BrowserWindow the dialog stands on. */
export interface HandleWindow {
  getNativeWindowHandle(): Buffer;
  isDestroyed(): boolean;
}
/** The app window (window.ts MainWindow): show() brings it up and creates it when it was closed. */
export interface ConsentWindow<W extends HandleWindow> {
  show(): void;
  readonly browserWindow: W | null;
}
export interface MessageBoxes<W> {
  showMessageBox(parent: W, box: MessageBoxOptions): Promise<{ response: number }>;
}

/** The native window handle as the decimal number install.ps1 -OwnerWindow reads (a HANDLE: 8 bytes on 64-bit Windows).
 *  Read signed: a sign-extended handle then still fits the script's [long]. */
export function windowHandle(handle: Buffer): string {
  return (handle.length >= 8 ? handle.readBigInt64LE(0) : BigInt(handle.readUInt32LE(0))).toString();
}

export async function askForBroker<W extends HandleWindow>(app: ConsentWindow<W> | null, dialog: MessageBoxes<W>, older = false): Promise<BrokerConsent> {
  app?.show();
  const parent = app?.browserWindow;
  if (!parent) return { setUp: false, unanswered: true };
  const { response } = await dialog.showMessageBox(parent, older ? BROKER_UPDATE_DIALOG : BROKER_DIALOG);
  if (parent.isDestroyed()) return { setUp: false, unanswered: true }; // quit or closed under the dialog
  return response === 0 ? { setUp: true, owner: windowHandle(parent.getNativeWindowHandle()) } : { setUp: false };
}

const ANSWERS = new Set<unknown>(['later', 'asked', 'declined', 'unanswered', 'failed']);

/** The answer on disk; without a Local AppData, or when it cannot be written, this run of the app still remembers it. */
export function brokerMemory(localAppData: string | undefined, log?: (line: string) => void): BrokerMemory {
  const file = localAppData ? path.join(localAppData, 'AutarkDesktopBroker', 'setup-answer.json') : undefined;
  let held: BrokerAnswer | undefined;
  return {
    read() {
      if (file) {
        try {
          const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<BrokerAnswer> | null;
          if (typeof saved?.build === 'string' && ANSWERS.has(saved.answer)) return saved as BrokerAnswer;
        } catch { /* never asked here, or unreadable: this run's answer */ }
      }
      return held;
    },
    write(answer) {
      held = answer;
      if (!file) return;
      try {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(answer));
      } catch (error) { log?.(`desktop broker answer not saved: ${(error as Error).message}`); }
    },
  };
}

export interface DesktopBrokerDeps<W extends HandleWindow> extends Omit<BrokerSetupDeps, 'consent' | 'memory'> {
  localAppData: string | undefined;
  window(): ConsentWindow<W> | null;
  dialog: MessageBoxes<W>;
}

export function desktopBroker<W extends HandleWindow>({ localAppData, window, dialog, ...setup }: DesktopBrokerDeps<W>): BrokerSetupControl {
  return new BrokerSetupControl({ ...setup, memory: brokerMemory(localAppData, setup.log), consent: (older) => askForBroker(window(), dialog, older) });
}
