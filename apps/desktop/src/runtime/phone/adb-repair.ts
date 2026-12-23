// adb's link repairs itself (23.12.2026: the server on one PC hung for hours. Its port took every connection, no command got an
// answer, each phone step ran into its time limit, and only ending that process helped).
// A command that is still running after a few seconds asks how the server is (adb-server.ts):
//  - It answers: nothing is touched, however slow the phone or the file is. Other programs on this PC share that server.
//  - Silent twice in a row: it hangs. The process that holds its port is ended, and only when it is adb; a fresh one is started and
//    the phones it had are connected again.
//  - A command whose whole time is over while the server answers: is it the phone's connection? One that does not react to an empty
//    command, twice, gets its connection renewed – that phone's alone.
// Then the command runs once more when it only reads (`again`). A tap, a typed text or an installation may have arrived: it is not
// repeated, and the message says so.
// All commands that meet one hang share its repair, and for a minute after one there is no other: what still hangs then is told.
// Owns: that decision, the one repair at a time, what is said when it did not help.
// Never: runs adb itself or knows a phone's kind (adb.ts gives both), or ends a server that answers.

import { WorkforceError } from '../../shared/errors.ts';
import type { Logger } from '../contracts.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import type { ExecResult } from './adb-exec.ts';
import { isAdb, type AdbServer, type ServerHolder } from './adb-server.ts';

/** `firstLook`, `nextLook`: how long a command runs before the server is asked, and asked again. `answer`: the time the server has for
 *  its answer; `lastAsk`: right before it is ended, where one that is well needs milliseconds. `gone`: it has ended.
 *  `rest`: no second repair within it. `phones`: the phones are back, or the commands go on without them. */
export const REPAIR_WAITS = { firstLook: 3_000, nextLook: 10_000, answer: 3_000, lastAsk: 1_000, gone: 3_000, look: 250, rest: 60_000, phones: 20_000 };

export interface RepairPhones {
  /** `adb start-server`. */
  start(): Promise<void>;
  /** Notes the phones connected now; called with the fresh server, it connects them again. */
  remember(): () => Promise<void>;
  /** The phone runs an empty command. */
  reacts(serial: string): Promise<boolean>;
  /** Renews this one phone's connection; true: it is ready again. */
  renew(serial: string): Promise<boolean>;
}

export interface RepairDeps { server: AdbServer; phones: RepairPhones; log: Logger; timers: Timers; now(): number; waits?: Partial<typeof REPAIR_WAITS> }

/** One adb command. `go` runs it, for its repetition with the phone's new serial; `serial`: the phone it goes to; `again`: it only reads. */
export interface RepairStep { go(signal: AbortSignal): Promise<ExecResult>; serial?: string; again: boolean }

const LOOK_FIRST = 'This step may have reached the phone, so I did not repeat it: look at the phone with phone.screenshot or phone.ui_tree before you repeat it.';
/** adb's own words when it finds no server and cannot start one: a hung one whose queue is full refuses, and still holds the port. */
const NO_DAEMON = /cannot connect to daemon|failed to start daemon/i;

type Outcome = { result: ExecResult } | { error: unknown } | 'hangs';

export class AdbRepair {
  /** Counts the servers this app has seen: a number adb gave a connection (`-t`) holds for one of them only. */
  life = 0;
  private readonly deps: RepairDeps;
  private readonly waits: typeof REPAIR_WAITS;
  /** Runs until the fresh server answers; every new command waits for it. */
  private server: Promise<void> | undefined;
  /** The last repair with its phones; rejected: why it did not help. */
  private last: Promise<void> = Promise.resolve();
  private phonesOpen = false;
  private repairedAt = -Infinity;
  /** Why the last repair did not help; gone as soon as a command works again. */
  private trouble: WorkforceError | undefined;
  private asking: Promise<boolean> | undefined;
  /** Who holds the port, looked up while the server has its second chance to answer: that takes seconds on Windows. */
  private holder: Promise<ServerHolder | undefined> | undefined;
  private readonly renewals = new Map<string, Promise<boolean>>();
  private readonly renewedAt = new Map<string, number>();

  constructor(deps: RepairDeps) {
    this.deps = deps;
    this.waits = { ...REPAIR_WAITS, ...deps.waits };
  }

  /** The server is being repaired now, or its phones are being connected again. */
  repairing(): boolean { return this.server !== undefined || this.phonesOpen; }

  why(): string | undefined { return this.trouble?.message; }

  async run(step: RepairStep): Promise<ExecResult> {
    await this.server;
    const life = this.life;
    const outcome = await this.watched(step);
    const cured = await this.cure(step, outcome, life);
    if (!cured) return settled(outcome);
    if (!step.again) {
      const what = cured === 'server' ? 'adb had stopped answering here and was restarted.' : 'The phone\'s adb connection was stuck and was renewed.';
      throw new WorkforceError('timeout', `${what} ${LOOK_FIRST}`);
    }
    return settled(await this.watched(step));
  }

  /** Waits until a repair is over, its phones too. Not for a command that belongs to the repair: it would wait for itself. */
  async settled(): Promise<void> {
    await this.server;
    await this.last.catch(() => undefined);
  }

  /** What was repaired because of this outcome; undefined: nothing, and the outcome stands. Throws when the repair did not help. */
  private async cure(step: RepairStep, outcome: Outcome, life: number): Promise<'server' | 'phone' | undefined> {
    if (outcome !== 'hangs' && 'result' in outcome && outcome.result.code === 0) { this.trouble = undefined; return undefined; }
    const late = outcome !== 'hangs' && ('error' in outcome ? (outcome.error as { code?: string } | undefined)?.code === 'timeout' : outcome.result.code === null);
    const refused = outcome !== 'hangs' && 'result' in outcome && NO_DAEMON.test(outcome.result.stderr);
    if (refused) this.holder = undefined; // nobody was asked just now: what is known is from an earlier time
    const hangs = outcome === 'hangs' || refused || (this.life === life && late && await this.hangs());
    if (this.life !== life) { await this.last; return 'server'; } // the server was replaced under it, for another command
    if (hangs) { await this.fix(); return 'server'; }
    return late && step.serial !== undefined && await this.renewed(step.serial) ? 'phone' : undefined;
  }

  /** Runs it, and asks meanwhile how the server is; `hangs`: the command was given up because the server is silent. */
  private async watched(step: RepairStep): Promise<Outcome> {
    const { timers } = this.deps;
    const stop = new AbortController();
    let timer: unknown;
    let over = false;
    const hangs = new Promise<Outcome>((resolve) => {
      const look = (ms: number): void => {
        timer = timers.set(() => {
          void this.hangs().then((yes) => { if (over) return; if (yes) resolve('hangs'); else look(this.waits.nextLook); });
        }, ms);
      };
      look(this.waits.firstLook);
    });
    const work = step.go(stop.signal).then((result): Outcome => ({ result }), (error: unknown): Outcome => ({ error }));
    const outcome = await Promise.race([work, hangs]);
    over = true;
    timers.clear(timer);
    if (outcome === 'hangs') stop.abort();
    return outcome;
  }

  /** Silent twice in a row; commands that ask at the same moment share the question. */
  private hangs(): Promise<boolean> {
    const { server } = this.deps;
    return this.asking ??= (async () => {
      if (await server.says(this.waits.answer) !== 'silent') return false;
      this.holder = server.holder().catch(() => undefined);
      return await server.says(this.waits.answer) === 'silent';
    })().catch(() => false).finally(() => { this.asking = undefined; });
  }

  private async fix(): Promise<void> {
    if (!this.server) {
      // Also while the phones are connected again: a command of that very repair would wait for itself.
      if (this.phonesOpen || this.deps.now() - this.repairedAt < this.waits.rest) throw this.trouble ?? this.hangsAgain();
      const connect = this.deps.phones.remember();
      const fresh = this.freshServer().finally(() => { this.repairedAt = this.deps.now(); });
      this.last = fresh.then(async () => {
        this.phonesOpen = true;
        try { await this.within(connect(), this.waits.phones); } finally { this.phonesOpen = false; }
      });
      this.last.catch(() => undefined); // each command that waits for it says why
      this.server = fresh.then(() => { this.trouble = undefined; }, (error: WorkforceError) => { this.trouble = error; })
        .finally(() => { this.server = undefined; });
    }
    await this.last;
  }

  private async freshServer(): Promise<void> {
    const { server, phones, log } = this.deps;
    const holder = await (this.holder ?? server.holder());
    this.holder = undefined;
    // Looking that up takes a few seconds, and another program may have replaced the server meanwhile.
    const says = await server.says(this.waits.lastAsk);
    if (says === 'answers') { this.life++; return; }
    if (says === 'silent' && !holder) throw this.told(`adb does not answer here, and I cannot see which program holds ${server.where}.`);
    if (holder && !isAdb(holder)) {
      throw new WorkforceError('unavailable', `adb cannot work here: ${server.where} belongs to another program, "${holder.name}" (process ${holder.pid}). I left it alone. Close it or give it another port, then the phone works again.`);
    }
    this.life++;
    if (holder) {
      log.warn('adb hung: its server is ended', { pid: holder.pid });
      const ended = await server.end(holder).catch(() => false);
      const until = this.deps.now() + this.waits.gone;
      while (await server.says(this.waits.lastAsk) === 'silent') {
        if (!ended || this.deps.now() > until) throw this.told(`adb hangs here and could not be ended (process ${holder.pid}).`);
        await this.sleep(this.waits.look);
      }
    }
    await phones.start().catch((error: unknown) => {
      throw this.told(`${holder ? 'adb hung here and was ended, but a fresh one' : 'adb is not running here and'} did not start: ${error instanceof Error ? error.message : String(error)}`);
    });
    for (let look = 0; await server.says(this.waits.answer) !== 'answers'; look++) {
      if (look === 2) throw this.told('adb hung here and was restarted, but the fresh one does not answer either.');
      await this.sleep(this.waits.look);
    }
    log.info('adb runs again', { life: this.life });
  }

  /** Renews the connection of a phone that does not react while the server is well; false: it reacts, or it was renewed just now. */
  private renewed(serial: string): Promise<boolean> {
    const running = this.renewals.get(serial);
    if (running) return running;
    const { phones, log } = this.deps;
    if (this.deps.now() - (this.renewedAt.get(serial) ?? -Infinity) < this.waits.rest) return Promise.resolve(false);
    const renewal = (async () => {
      if (await phones.reacts(serial) || await phones.reacts(serial)) return false;
      log.warn('a phone\'s adb connection is stuck: it is renewed', { serial });
      const ready = await phones.renew(serial).catch(() => false);
      this.renewedAt.set(serial, this.deps.now());
      if (!ready) {
        throw new WorkforceError('unavailable', `The phone ${serial} does not answer over adb, although adb itself works. I renewed its connection and it still does not. Unlock the phone, then unplug its cable and plug it in again, or switch Wireless debugging off and on.`);
      }
      return true;
    })().finally(() => { this.renewals.delete(serial); });
    this.renewals.set(serial, renewal);
    return renewal;
  }

  private hangsAgain(): WorkforceError { return this.told('adb stopped answering here again, right after it was restarted.'); }

  private told(what: string): WorkforceError {
    return new WorkforceError('unavailable', `${what} Close programs that use adb too (Android Studio, a screen mirror), end "adb" in the Task Manager or restart this device, then try again.`);
  }

  private sleep(ms: number): Promise<void> { return new Promise((resolve) => { this.deps.timers.set(() => resolve(), ms); }); }

  /** Waits for `work`, at most this long; what fails in it is logged, because the commands go on without it. */
  private async within(work: Promise<void>, ms: number): Promise<void> {
    let timer: unknown;
    const enough = new Promise<void>((resolve) => { timer = this.deps.timers.set(() => resolve(), ms); });
    const done = work.catch((error: unknown) => { this.deps.log.warn('a phone was not connected again', { error: error instanceof Error ? error.message : String(error) }); });
    await Promise.race([done, enough]);
    this.deps.timers.clear(timer);
  }
}

function settled(outcome: Outcome): ExecResult {
  if (outcome === 'hangs') throw new WorkforceError('timeout', 'adb stopped answering here again, right after it was restarted. phone.status shows whether the phone is back.');
  if ('error' in outcome) throw outcome.error;
  return outcome.result;
}
