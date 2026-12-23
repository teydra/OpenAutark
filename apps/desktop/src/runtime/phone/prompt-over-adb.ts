// An input recording in Android's own unlock prompt over an app, where Android keeps the Autark app out of it (2.1.74, 22.12.2026).
// On Android 14 to 16 the app sees the prompt's field and its touches count. Android 17 shows an accessibility service the prompt
// without its field and drops its touches; the phone's shell user has both. So for that prompt alone the touches go over the phone's
// ADB link: a helper on the phone (resources/phone-display/PromptInput.java, in the second screen's jar) reads the field and enters
// them on the person's own screen. Everything else stays with the app (input-tools.ts).
//  - Which way is settled before the first touch, and one entry sends its touches once: every wrong pattern counts for Android.
//  - drivers.ts adbLink names the link and refuses where any step would be refused; the app itself is asked right before the touches
//    (`let_through`), so Pause, ✕ and its switch hold here as for a touch of its own, and its bubble lets them through.
//  - The touches go over the helper's stdin and nowhere else. What it answers besides is one of its fixed words; anything else it or
//    adb prints is dropped unread, and the log gets the phone, the Android version, that word and the names of the prompt's views.
// Owns: that choice, the wire to the helper, its one process per entry. Never: a second try, a point, a label or a count in a text,
// an error or the log.

import type { Logger } from '../contracts.ts';
import type { Lease } from '../system/supervisor.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { pendingCalls, type PendingCalls } from '../../shared/flow/pending.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { AdbPhone } from './adb.ts';
import type { AppPhones } from './app-driver.ts';
import type { PhonePromptLink, PhoneStepOptions, PromptEntry, PromptLook, PromptSeen } from './driver.ts';
import type { PhoneAdbLink } from './drivers.ts';
import { promptField, withPatternField, type PromptInput } from './prompt-input.ts';
import { helperFile } from './second-screen-helper.ts';
import { screenNodes } from './input-tools.ts';
import { parseDump, type PhoneNode } from './uiautomator.ts';

/** The first Android whose prompt keeps apps out. */
const KEPT_OUT = 17, KEPT_OUT_SDK = 37;
/** What the helper itself needs (Android 13), for a prompt seen without its field. */
const HELPER_SDK = 33;
/** A look waits for the helper's first start on a slow phone; an entry for its own length and this much more. */
const LOOK_MS = 25_000, ENTER_MS = 15_000;
/** The bubble lets touches through for the entry and the way to it; the phone caps it. */
const THROUGH_MS = 6_000, THROUGH_MAX_MS = 60_000;
/** A line of the helper is one small tree. */
const LINE_MAX = 4 * 1024 * 1024;

const KEPT = 'Android keeps apps out of this prompt.';
const NEEDS_ADB = 'With ADB to this phone (Full access in its Autark app, USB or wireless debugging) I get in; without it the person enters it on the phone.';

/** The helper's words when nothing was touched. */
const BEFORE: Record<string, string> = {
  dark: 'The phone\'s screen is off.',
  turned: 'The screen turned or changed its size just now.',
  gone: 'Android\'s prompt is not there any more, or its field moved.',
  covered: 'Another window lies over Android\'s prompt; if it is Autark\'s bubble, the Autark app on the phone needs its update.',
  dropped: 'Android did not take the touch.',
  seat: 'Another program on the phone holds the screen reader that ADB uses.',
};

type Op = 'look' | 'draw' | 'keys';
interface Look { width: number; height: number; xml?: string }

export interface PromptOverAdbDeps {
  phones: { adbLink?(serial?: string, open?: boolean): Promise<PhoneAdbLink & { why?: string }> };
  app: Pick<AppPhones, 'maintainStep'>;
  adb: Pick<AdbPhone, 'startDisplay'>;
  /** The helper's file, outside the app archive: adb reads it. */
  jar: string;
  log: Logger;
  timers?: Timers;
}

const cancelled = (error: unknown): boolean => error instanceof WorkforceError && error.code === 'cancelled';
/** input-replay.ts reads the end of it: nothing was touched. */
const untouched = (why: unknown): WorkforceError => new WorkforceError('conflict', `${(why instanceof Error ? why.message : String(why)).slice(0, 280)} Nothing was touched.`);
/** The names of a prompt's views, for a phone maker's prompt whose field has another one; no text of it. */
const idsOf = (nodes: readonly PhoneNode[]): string[] => [...new Set(nodes.flatMap((node) => (node.id ? [node.id] : [])))].slice(0, 20);

/** One entry's helper process on the phone behind its JSON lines. */
class Helper {
  private readonly calls: PendingCalls<Op>;
  private readonly lease: Lease;
  private rest = '';
  private closed = false;

  constructor(lease: Lease, phone: string, log: Logger, timers: Timers) {
    this.lease = lease;
    this.calls = pendingCalls<Op>({
      timers,
      timeout: () => new WorkforceError('timeout', 'The phone did not answer over ADB in time.'),
      expired: (_id, op) => { log.warn('prompt helper hung', { phone, op }); this.close(); },
    });
    const { child } = lease;
    child.stdout?.setEncoding?.('utf8');
    child.stdout?.on('data', (chunk: Buffer | string) => this.read(String(chunk)));
    child.stderr?.on('data', () => undefined); // read, so that it never blocks; dropped
    child.stdin?.on('error', () => undefined); // written after its end: the exit below tells it
    void lease.exited.then((code) => {
      if (!this.closed) log.info('prompt helper ended', { phone, code });
      this.close();
    });
  }

  call<T>(op: Op, args: Record<string, unknown>, deadline: number, signal?: AbortSignal): Promise<T> {
    if (this.closed) return Promise.reject(over());
    return this.calls.call<T>((id) => {
      try { this.lease.child.stdin!.write(`${JSON.stringify({ ...args, id, op })}\n`); } catch { throw over(); }
    }, { meta: op, deadline, signal });
  }

  /** The end of its input is its sign: a stroke under way is cancelled, and its process ends. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.calls.close(over());
    try { this.lease.child.stdin?.end(); } catch { /* it is gone already */ }
    void this.lease.releaseAfter(3_000);
  }

  private read(chunk: string): void {
    this.rest += chunk;
    for (let end = this.rest.indexOf('\n'); end >= 0; end = this.rest.indexOf('\n')) {
      const line = this.rest.slice(0, end).trim();
      this.rest = this.rest.slice(end + 1);
      if (line) this.take(line);
    }
    if (this.rest.length > LINE_MAX) { this.rest = ''; this.close(); }
  }

  private take(line: string): void {
    let message: { id?: unknown; error?: unknown; touched?: unknown } | null;
    try { message = JSON.parse(line) as typeof message; } catch { return; } // Android's own words before the helper runs
    if (message === null || typeof message !== 'object' || typeof message.id !== 'number') return;
    if (message.error === undefined) { this.calls.answer(message.id, message); return; }
    const word = /^[a-z]{1,20}$/.exec(String(message.error))?.[0] ?? 'failed';
    this.calls.refuse(message.id, new HelperSaid(word, message.touched !== false));
  }
}

/** The helper refused with one of its words. */
class HelperSaid extends Error {
  readonly word: string;
  readonly touched: boolean;
  constructor(word: string, touched: boolean) { super(word); this.word = word; this.touched = touched; }
}
const over = (): WorkforceError => new WorkforceError('unavailable', 'The phone\'s ADB link ended.');

/** The link into Android's prompt for one entry of a recording; its helper starts with the first look that needs it. */
export function promptOverAdb(deps: PromptOverAdbDeps): NonNullable<PhonePromptLink['overPrompt']> {
  const { phones, app, log } = deps;
  const timers = deps.timers ?? realTimers;
  const jar = helperFile(deps.jar);

  return (serial: string, step?: PhoneStepOptions): PromptEntry => {
    let helper: Helper | undefined;
    /** Said once, it holds for the entry: the way never changes under it. */
    let settled: PromptLook | undefined;
    let done = false, named = false;

    const close = (): void => { done = true; step?.signal?.removeEventListener('abort', close); helper?.close(); };
    step?.signal?.addEventListener('abort', close, { once: true });

    /** The phone's Android version in the app's own words; undefined: it does not say. */
    const android = async (): Promise<number | undefined> => {
      const status = await app.maintainStep(serial, 'status', {}, step).catch((error: unknown) => { if (cancelled(error)) throw error; return undefined; });
      return Number.parseInt(String((status as { androidVersion?: unknown } | undefined)?.androidVersion ?? ''), 10) || undefined;
    };

    /** Starts the helper; a PromptLook instead when this phone goes another way. */
    async function start(seen: PromptSeen): Promise<Helper | PromptLook> {
      const kept = seen === 'sheet', version = await android();
      // Its version decides: a sheet without its field may just be sliding in there.
      if (version !== undefined && version < KEPT_OUT) return { by: 'app', hidden: kept };
      const link = await phones.adbLink?.(serial, true) ?? {}; // throws where any step on this phone would be refused
      if (link.adb === undefined || link.shown === undefined) {
        // Seen with its field, or of an unknown version: the app may still get through, as before.
        return seen === 'field' || (!kept && version === undefined) ? { by: 'app', hidden: true } : { by: 'nobody', why: `${KEPT} ${link.why ?? NEEDS_ADB}` };
      }
      const { sdk, lease } = await deps.adb.startDisplay(link.adb, await jar(), kept ? HELPER_SDK : KEPT_OUT_SDK, step, 'PromptInput');
      if (!lease) return { by: 'app', hidden: sdk === 0 };
      log.info('prompt over adb', { phone: link.adb, sdk });
      const started = new Helper(lease, link.adb, log, timers);
      if (done) { started.close(); throw new WorkforceError('cancelled', 'The phone step was stopped.'); }
      return started;
    }

    async function look(seen: PromptSeen): Promise<PromptLook> {
      if (settled) return settled;
      const failed = (error: unknown): PromptLook => {
        if (cancelled(error) || step?.signal?.aborted) throw error;
        const word = error instanceof HelperSaid ? error.word : error instanceof WorkforceError ? error.code : 'failed';
        log.warn('prompt over adb failed', { word });
        return { by: 'nobody', why: `${KEPT} Over this phone's ADB link it did not work this time${error instanceof HelperSaid && BEFORE[error.word] ? `: ${BEFORE[error.word]}` : '.'} I try once more, or the person enters it on the phone.` };
      };
      if (!helper) {
        const got = await start(seen).catch((error: unknown) => {
          // The person's switches speak for themselves, as before any other step.
          if (error instanceof WorkforceError && (error.code === 'forbidden' || /phone use/i.test(error.message))) throw error;
          return failed(error);
        });
        if (!(got instanceof Helper)) return settled = got;
        helper = got;
      }
      try {
        const now = await helper.call<Look>('look', {}, LOOK_MS, step?.signal);
        const nodes = withPatternField(parseDump(now.xml ?? ''));
        if (!named && !promptField(screenNodes({ nodes }))) { named = true; log.info('prompt over adb: no field', { views: idsOf(nodes) }); }
        return { by: 'adb', width: now.width, height: now.height, nodes };
      } catch (error) {
        return settled = failed(error);
      }
    }

    /** The bubble and the touch guard let the next touches through; refused when the person paused or stopped the agent. */
    const letThrough = (ms: number) => app.maintainStep(serial, 'let_through', { ms }, step);

    async function enter(input: PromptInput, screen: { width: number; height: number }): Promise<void> {
      if (!helper || settled) throw untouched('The phone\'s ADB link ended.');
      const last = input.op === 'draw' ? input.strokes.at(-1) : undefined;
      const takes = last ? last.t + last.d : 5_000;
      // Asked again right before the touches, as before every step: the person's switches, then their Pause and ✕ on the phone.
      const link = await phones.adbLink?.(serial).catch((error: unknown) => { throw untouched(error); }) ?? {};
      if (link.adb === undefined) throw untouched('The phone\'s ADB link ended.');
      await letThrough(Math.min(THROUGH_MAX_MS, takes + THROUGH_MS)).catch((error: unknown) => {
        if (error instanceof WorkforceError && /^Unknown step/.test(error.message)) return; // an app before this step: its bubble may lie over the prompt
        throw untouched(error);
      });
      const { op, ...what } = input.op === 'draw'
        ? { ...input, strokes: input.strokes.map(({ t, d, points }) => ({ t, d, points: points.flatMap(({ x, y }) => [x, y]) })) }
        : input;
      try {
        await helper.call(op, { ...what, field: input.field.map(Math.round), width: screen.width, height: screen.height }, takes + ENTER_MS, step?.signal);
        log.info('prompt over adb entered');
      } catch (error) {
        if (!(error instanceof HelperSaid)) throw error;
        log.warn('prompt over adb stopped', { word: error.word, touched: error.touched });
        if (!error.touched) throw untouched(BEFORE[error.word] ?? 'The phone did not take it over ADB.');
        throw new WorkforceError('unavailable', 'Android stopped taking the touches over ADB');
      } finally {
        await letThrough(0).catch(() => undefined);
      }
    }

    return { look, enter, close };
  };
}
