// One second screen on an Android phone, as this PC holds it: the helper process on the phone
// (resources/phone-display/PhoneDisplay.java, started by adb.ts startDisplay) behind its JSON lines – one request per line in,
// one answer per line out, `{event: "dismissed"}` when the person ended it from its notification.
// The screen lives exactly as long as that process: closed here, killed there or the cable pulled, Android removes the
// display and ends the agent's apps on it. So nothing is restarted here – whoever holds it hears once that it is over.
// Owns: the wire, a deadline per request, the start and the end. Never: decides which step goes to this screen
// (second-screen.ts), or repeats a request.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import type { Lease } from '../system/supervisor.ts';
import type { Timers } from '../flow/timers.ts';
import { pendingCalls, type PendingCalls } from '../../shared/flow/pending.ts';
import { WorkforceError, type ErrorCode } from '../../shared/errors.ts';

export type DisplayOp = 'start' | 'open' | 'shot' | 'tree' | 'tap' | 'swipe' | 'type' | 'key' | 'state' | 'stop';

/** Why it ended without being closed from here: the person ended it, or its process is gone (cable, phone, crash). */
export type DisplayEnd = 'dismissed' | 'gone';

export interface DisplayNotice { title: string; text: string; channel: string }

export interface DisplayDeps {
  lease: Lease;
  log: Logger;
  timers: Timers;
  /** Told once, and not when it was closed from here. */
  ended(why: DisplayEnd): void;
}

/** The helpers' jar as adb sends it: named by its content, read once (and again after a failed read). */
export function helperFile(jar: string): () => Promise<{ file: string; name: string; bytes: number }> {
  let read: Promise<{ file: string; name: string; bytes: number }> | undefined;
  return () => read ??= readFile(jar).then((data) => ({
    file: path.resolve(jar), name: `autark-display-${createHash('sha256').update(data).digest('hex').slice(0, 16)}.jar`, bytes: data.length,
  })).catch((error) => { read = undefined; throw error; });
}

/** A shot comes as one line: a picture of the largest edge asked for stays far below this. */
const LINE_MAX = 32 * 1024 * 1024;
// The start may first have to pair the phone with itself (DeviceDisplay.java): up to 18 seconds more.
const DEADLINE: Record<DisplayOp, number> = {
  start: 40_000, open: 20_000, shot: 10_000, tree: 15_000, tap: 10_000, swipe: 20_000, type: 20_000, key: 10_000, state: 7_000, stop: 3_000,
};
/** The helper's own words for a refusal, as this app's error codes. */
const CODES: Record<string, ErrorCode> = { conflict: 'conflict', not_found: 'not_found', bad_request: 'bad_request', forbidden: 'forbidden' };

export class PhoneDisplay {
  /** Android's number of this screen, from the answer to `start`. */
  id?: number;
  /** Phone pixels, from the answer to `start`. */
  width = 0;
  height = 0;
  private readonly deps: DisplayDeps;
  private readonly calls: PendingCalls<DisplayOp>;
  private rest = '';
  private said = '';
  /** What the helper tried and got: way, flags, screen group, Android and One UI. */
  facts: unknown;
  private closed = false;

  private constructor(deps: DisplayDeps) {
    this.deps = deps;
    this.calls = pendingCalls<DisplayOp>({
      timers: deps.timers,
      timeout: (op) => new WorkforceError('timeout', `The second screen did not answer "${op}" in time and was closed.`),
      // Whatever hangs there would hold up every later step, and nobody knows what of it still happens: it ends.
      expired: (_id, op) => { this.deps.log.warn('second screen hung', { op, said: this.said.slice(-500) }); this.over('gone'); },
    });
    const { child } = deps.lease;
    child.stdout?.setEncoding?.('utf8');
    child.stdout?.on('data', (chunk: Buffer | string) => this.read(String(chunk)));
    child.stderr?.on('data', (chunk: Buffer | string) => { this.said = `${this.said}${String(chunk)}`.slice(-2000); });
    child.stdin?.on('error', () => undefined); // written after its end: the exit below tells it
    void deps.lease.exited.then((code) => {
      if (!this.closed) this.deps.log.info('second screen ended', { code, said: this.said.slice(-500) });
      this.over('gone');
    });
  }

  /** Opens the screen; its process ends again when that fails. A phone that cannot do it throws with `details.unsupported`. */
  static async open(deps: DisplayDeps, options: { notice: DisplayNotice; keepOut: readonly string[] }): Promise<PhoneDisplay> {
    const display = new PhoneDisplay(deps);
    try {
      const { display: id, width, height, facts } = await display.call<{ display?: number; width: number; height: number; facts?: unknown }>('start', { ...options });
      display.facts = facts;
      if (Number.isInteger(id) && id! > 0) display.id = id; // 0 is the person's own
      display.width = width;
      display.height = height;
      return display;
    } catch (error) {
      deps.log.warn('second screen did not open', { error, facts: display.facts, said: display.said.slice(-500) });
      display.close();
      throw error;
    }
  }

  get open(): boolean { return !this.closed; }

  call<T = Record<string, unknown>>(op: DisplayOp, args: Record<string, unknown> = {}, options: { signal?: AbortSignal; extraMs?: number } = {}): Promise<T> {
    if (this.closed) return Promise.reject(gone());
    return this.calls.call<T>((id) => {
      try { this.deps.lease.child.stdin!.write(`${JSON.stringify({ ...args, id, op })}\n`); } catch { throw gone(); }
    }, { meta: op, deadline: DEADLINE[op] + (options.extraMs ?? 0), signal: options.signal });
  }

  /** Ends the screen and every app on it; the person's own screen is not touched. */
  close(): void {
    this.closed = true;
    this.calls.close(gone());
    // The end of its input is the helper's sign to clean up; whatever is left after that goes with the process.
    try { this.deps.lease.child.stdin?.end(); } catch { /* it is gone already */ }
    void this.deps.lease.releaseAfter(3_000);
  }

  private over(why: DisplayEnd): void {
    if (this.closed) return;
    this.close();
    this.deps.ended(why);
  }

  private read(chunk: string): void {
    this.rest += chunk;
    for (let end = this.rest.indexOf('\n'); end >= 0; end = this.rest.indexOf('\n')) {
      const line = this.rest.slice(0, end).trim();
      this.rest = this.rest.slice(end + 1);
      if (line) this.take(line);
    }
    if (this.rest.length > LINE_MAX) { this.rest = ''; this.over('gone'); }
  }

  private take(line: string): void {
    let message: { id?: unknown; event?: unknown; error?: unknown; code?: unknown; facts?: unknown };
    try { message = JSON.parse(line) as typeof message; } catch { this.said = `${this.said}${line}\n`.slice(-2000); return; } // Android's own words before the helper runs
    if (message === null || typeof message !== 'object') return;
    if (message.event === 'dismissed') { this.over('dismissed'); return; }
    if (typeof message.id !== 'number') return;
    if (message.error === undefined) { this.calls.answer(message.id, message); return; }
    const code = String(message.code ?? '');
    if (message.facts !== undefined) this.facts = message.facts;
    this.calls.refuse(message.id, new WorkforceError(CODES[code] ?? 'unavailable', String(message.error).slice(0, 500), code === 'unsupported' ? { details: { unsupported: true } } : {}));
  }
}

const gone = (): WorkforceError => new WorkforceError('unavailable', 'The second screen is closed.');
