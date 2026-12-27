// Opening things on a phone over ADB: a link, an app by its package, an entry of the phone's own list – and that list (adb-shortcuts.ts
// has its commands). AdbPhone carries the three as its own.
// Owns: the start, and the look at the phone before and after it. Never: runs adb itself, or places a call.

import { WorkforceError } from '../../shared/errors.ts';
import { shQuote } from './adb-args.ts';
import type { ExecResult } from './adb-exec.ts';
import { answered, LIST, listOf, openShortcuts, parseApps, parseShortcuts, startError, startOf, type Shortcut } from './adb-shortcuts.ts';
import type { AdbRun } from './connect.ts';
import type { PhoneEntries, PhoneEntry, PhoneOpened, PhoneOpenTarget, PhoneState, PhoneStepOptions } from './driver.ts';
import { phoneLink } from './link.ts';
import { decode } from './maintenance.ts';
import { lockLine } from './wait.ts';

/** An entry that is not in front yet gets this long to come up, and a settings page as long again to show that it stays. */
const LOOK_MS = 500;
const LOOKS = 3;
/** Over ADB an app opens by its package; the name under its icon works through the Autark app. */
const OPEN_BY_NAME_ADB = 'Over ADB I open an app by its package (phone.apps lists them); the name under its icon works on a phone with the Autark app.';

export interface AdbOpenDeps {
  pick(serial?: string): Promise<string>;
  admit(step?: PhoneStepOptions, device?: string): void;
  run: AdbRun;
  input(device: string, args: string[], step?: PhoneStepOptions): Promise<ExecResult>;
  state(device: string, step?: PhoneStepOptions): Promise<PhoneState>;
  wait(ms: number): Promise<void>;
  /** After a failed command: throws when the link to the phone went; else the caller says what failed. */
  cut(device: string): Promise<void>;
}

export class AdbOpen {
  private readonly deps: AdbOpenDeps;
  constructor(deps: AdbOpenDeps) { this.deps = deps; }

  async open(serial: string | undefined, target: PhoneOpenTarget, step?: PhoneStepOptions): Promise<PhoneOpened> {
    const { deps } = this;
    const device = await deps.pick(serial);
    if (target.shortcut) {
      const before = await this.before(device, step);
      const started = await this.startEntry(device, target.shortcut, step);
      if ('refused' in started) throw new WorkforceError('unavailable', started.refused);
      return target.shortcut.kind === 'place' ? this.after(device, target.shortcut.place, before, step) : this.stayed(device, started.package, target.shortcut.kind, before, step);
    }
    if (target.app && !target.url && !target.package) throw new WorkforceError('bad_request', OPEN_BY_NAME_ADB);
    if (target.url) {
      const url = phoneLink(target.url);
      const action = url.startsWith('tel:') ? 'android.intent.action.DIAL' : 'android.intent.action.VIEW'; // never CALL
      const before = await this.before(device, step);
      await deps.input(device, ['am', 'start', '-a', action, '-d', shQuote(url)], step);
      return this.after(device, url, before, step);
    }
    const pkg = target.package?.trim() ?? '';
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg)) throw new WorkforceError('bad_request', 'Give a URL or an app package name like com.whatsapp.');
    const before = await this.before(device, step);
    if (before?.front?.pkg === pkg && !before.locked) return { opened: pkg, already: true };
    deps.admit(step, device);
    const result = await deps.run(['-s', device, 'shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'], { timeoutMs: 20_000, allowFailure: true });
    if (/No activities found|monkey aborted/i.test(`${decode(result.stdout)} ${result.stderr}`)) throw new WorkforceError('not_found', `The app ${pkg} is not installed or has no launcher screen.`);
    if (result.code !== 0) {
      await deps.cut(device);
      throw new WorkforceError('unavailable', `The app ${pkg} could not be opened.`);
    }
    return this.after(device, pkg, before, step);
  }

  /** The phone's list for phone.shortcuts. It only reads. */
  async entries(serial?: string, step?: PhoneStepOptions): Promise<PhoneEntries> {
    const device = await this.deps.pick(serial);
    this.deps.admit(step);
    const apps = parseApps(await this.list(device, LIST.apps));
    const pages = LIST.settings();
    const [settings, shortcuts] = await Promise.all([this.lists(device, pages), this.shortcuts(device, apps).catch(() => ({ items: [], whole: false }))]);
    this.deps.admit(step);
    return listOf(apps, settings, shortcuts.items, apps.length > 0 && answered(pages, settings) && shortcuts.whole);
  }

  /** `whole`: the phone answered every question about them. */
  private async shortcuts(device: string, apps: PhoneEntries['apps']): Promise<{ items: Shortcut[]; whole: boolean }> {
    const dumps = LIST.shortcuts(apps);
    const told = await this.lists(device, dumps);
    let complete = answered(dumps, told);
    const found = parseShortcuts(told, () => { complete = false; });
    const targets = LIST.targets(found);
    const said = await this.lists(device, targets);
    return { items: openShortcuts(found, said), whole: complete && answered(targets, said) };
  }

  /** Starts one listed entry in front of the person, or on the second screen `display`; `refused`: why Android has it not there.
   *  `package`: the app that shows it. */
  async startEntry(serial: string, entry: PhoneEntry, step?: PhoneStepOptions, display?: number): Promise<{ package: string } | { refused: string }> {
    const device = await this.deps.pick(serial);
    const start = await startOf(entry, (command) => this.list(device, command), display);
    if ('refused' in start) return start;
    const error = startError(decode((await this.deps.input(device, [start.command], step)).stdout));
    if (error === undefined) return { package: start.package };
    if (display !== undefined) return { refused: `Android did not start it on a second screen (${error}).` };
    throw new WorkforceError(/does not exist|unable to resolve/i.test(error) ? 'not_found' : 'unavailable', `Android did not open it (${error}).`);
  }

  private async lists(device: string, commands: string[]): Promise<string> {
    return (await Promise.all(commands.map((command) => this.list(device, command)))).join('\n');
  }

  /** It only reads, so a repair of the link may run it again; a start above may not. */
  private async list(device: string, command: string): Promise<string> {
    return decode((await this.deps.run(['-s', device, 'shell', 'sh'], { timeoutMs: 45_000, maxBytes: 16 * 1024 * 1024, again: true, stdin: `{ ${command}\n} </dev/null\nexit\n` })).stdout);
  }

  private async before(device: string, step?: PhoneStepOptions): Promise<PhoneState | undefined> {
    // Older vendor builds may not expose these dump fields. Preserve their existing launch behavior.
    const before = await this.look(device, step);
    // On a locked phone an app starts behind the lock screen, as from a notification there.
    if (before?.biometric && !before.locked) throw new WorkforceError('conflict', `Nothing was opened. ${lockLine(before)}`);
    return before;
  }

  /** After an entry: Android also takes the start of a page that then closes itself (developer options that are off), so it has to be there
   *  at `enough` looks in a row; else the app that is in front instead is named. Between two windows a phone names none for a moment: such
   *  a look decides nothing, and when the last one was so, the answer says that the screen is not known. So it does for a page or shortcut
   *  of the app that was in front already: ADB names the app only, and the page from before looks the same. When the look before the start
   *  named no app, it may have been that one. */
  private async stayed(device: string, opened: string, kind: PhoneEntry['kind'], before: PhoneState | undefined, step?: PhoneStepOptions): Promise<PhoneOpened> {
    const enough = kind === 'settings' ? LOOKS : 1;
    let front: string | undefined;
    for (let look = 0, seen = 0; look < LOOKS + seen; look++) {
      if (look) await this.deps.wait(LOOK_MS);
      const now = await this.look(device, step);
      if (!now) return { opened, stateUnknown: true };
      if (now.locked || now.biometric) return this.after(device, opened, before, step, true);
      front = now.front?.pkg;
      if (front !== undefined) seen = front === opened ? seen + 1 : 0;
      if (seen < enough) continue;
      const told = await this.after(device, opened, before, step, true);
      return told === opened && kind !== 'app' && (before?.front === undefined || before.front.pkg === opened) ? { opened, stateUnknown: true } : told;
    }
    return front === undefined ? { opened, stateUnknown: true } : { opened, front };
  }

  private async after(device: string, opened: string, before: PhoneState | undefined, step?: PhoneStepOptions, checkFront = false): Promise<PhoneOpened> {
    const after = await this.look(device, step);
    if (after?.locked && (before?.locked || !before)) return { opened, behind: true };
    if (after?.biometric) return { opened, biometric: true };
    // A settings page can close itself even after several good samples. The last look counts too.
    if (checkFront && after?.front?.pkg !== opened) return after?.front ? { opened, front: after.front.pkg } : { opened, stateUnknown: true };
    return before && after ? opened : { opened, stateUnknown: true };
  }

  /** undefined: the phone did not say. A stopped run ends here: before the start nothing opens any more, after it nothing is reported. */
  private async look(device: string, step?: PhoneStepOptions): Promise<PhoneState | undefined> {
    const state = await this.deps.state(device, step).catch(() => undefined);
    this.deps.admit(step);
    return state;
  }
}
