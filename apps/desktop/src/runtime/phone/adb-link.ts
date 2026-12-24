// Every adb command of this app on its way to a phone, across a repair of the link (adb-repair.ts, 23.12.2026).
// A repair changes how a phone is reached: one that comes through the Autark app gets a new port, so a new serial, and a fresh server
// counts its connections (`-t`) from 1 again, where an old number may be another phone's. A command that carries the old one is led to
// the same phone, or is not sent.
// Owns: which serial a phone has now, the phones to connect again after a repair and how each kind is, and which of them are on their way.
// Never: decides that something is repaired (adb-repair.ts), or opens a link through the app itself (app-shell.ts, given as `doors`).
// Without `server` nothing is watched and nothing repaired.

import { WorkforceError } from '../../shared/errors.ts';
import type { Logger } from '../contracts.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import type { ExecOptions, ExecResult } from './adb-exec.ts';
import { AdbRepair, type REPAIR_WAITS } from './adb-repair.ts';
import type { AdbServer } from './adb-server.ts';
import { parseDevices, type PhoneDevice } from './uiautomator.ts';

/** The links through the Autark app: the phone whose open link a serial is, and a new link for that phone (its serial). */
export interface AdbDoors { of(serial: string): string | undefined; reopen(phone: string): Promise<string | undefined> }

export interface AdbLinkDeps {
  /** Runs one adb command as it is. */
  exec(args: string[], options: ExecOptions): Promise<ExecResult>;
  server?: AdbServer;
  doors?: AdbDoors;
  /** The serials attached at the last look. */
  attached(): string[];
  /** What was known about the phones here is old now. */
  renewed(): void;
  log: Logger;
  timers: Timers;
  now(): number;
  waits?: Partial<typeof REPAIR_WAITS>;
}

/** `again`: it only reads, so it may run a second time after a repair; `before`: asked right before that, and throws where it must not.
 *  `device`: the phone a `-t` in the arguments means, as `devices()` listed it. */
export interface LinkRun { again?: boolean; before?(): void | Promise<void>; device?: PhoneDevice }

/** A phone on the network, by its address; adb finds the others (cable, emulator, wireless debugging it knows by name) by itself. */
const ADDRESS = /^(\[[\w:.%]+\]|[\w.-]+):\d{1,5}$/;
const LOOKS = 16;
const LOOK_MS = 500;

export class AdbLink {
  private readonly deps: AdbLinkDeps;
  private readonly repair: AdbRepair | undefined;
  /** A serial that ended with a repair, and the one the same phone has since. */
  private readonly moved = new Map<string, string>();
  /** How often a phone's own connection was renewed. */
  private readonly turns = new Map<string, number>();
  /** The phones the server's repair still has to bring back: their serials, and for one through the app its device id too. */
  private coming = new Set<string>();
  private readonly renewing = new Set<string>();

  constructor(deps: AdbLinkDeps) {
    this.deps = deps;
    const { server, log, timers, now, waits } = deps;
    this.repair = server && new AdbRepair({
      server, log, timers, now, waits,
      phones: { start: () => this.start(), remember: () => this.remember(), reacts: (serial) => this.reacts(serial), renew: (serial) => this.renew(serial) },
    });
  }

  async run(args: string[], options: ExecOptions, how: LinkRun = {}): Promise<ExecResult> {
    const { repair } = this;
    if (!repair) return this.deps.exec(args, options);
    const phone = args[0] === '-s' ? args[1] : how.device?.serial;
    // One that names no phone may be the repair's own (connect, disconnect, the list): it would wait for itself.
    if (phone !== undefined) await repair.settled();
    let ran = false;
    return repair.run({
      again: how.again === true,
      ...(phone === undefined ? {} : { serial: this.at(phone) }),
      go: async (signal) => {
        if (ran) await how.before?.();
        ran = true;
        return this.deps.exec(this.follow(args, how), { ...options, signal });
      },
    });
  }

  /** Waits until a repair is over and the phones are back. */
  async settled(): Promise<void> { await this.repair?.settled(); }

  /** adb is being repaired now; `which`: and this phone (its serial or, through the app, its device id) is still on its way back. */
  repairing(which?: string): boolean {
    const server = this.repair?.repairing() === true;
    return which === undefined ? server : (server && this.coming.has(which)) || this.renewing.has(which);
  }

  /** Why adb does not work here although it was repaired. */
  trouble(): string | undefined { return this.repair?.why(); }

  /** The serial this phone has now. */
  at(serial: string): string {
    let now = serial;
    for (let step = 0; step <= this.moved.size && this.moved.has(now); step++) now = this.moved.get(now)!;
    return now;
  }

  /** The serial is a connection of its own again: a port is given out anew. */
  taken(serial: string): void { this.moved.delete(serial); }

  /** Which count of connections a number (`-t`) belongs to that adb gives this phone now. */
  mark(serial: string): string | undefined { return this.repair && `${this.repair.life}.${this.turns.get(serial) ?? 0}`; }

  private follow(args: string[], how: LinkRun): string[] {
    if (args[0] === '-s') return ['-s', this.at(args[1]), ...args.slice(2)];
    const { device } = how;
    if (args[0] !== '-t' || device?.link === undefined || device.link === this.mark(device.serial)) return args;
    if (!how.again) throw new WorkforceError('conflict', 'adb\'s connection to the phone was renewed meanwhile, so nothing was sent. Call it again.');
    return ['-s', this.at(device.serial), ...args.slice(2)];
  }

  private async start(): Promise<void> {
    const { code, stderr } = await this.deps.exec(['start-server'], { timeoutMs: 20_000, maxBytes: 64 * 1024 });
    if (code !== 0) throw new Error(stderr.trim().split(/\r?\n/).at(-1)?.slice(0, 300) || (code === null ? 'it did not start in time' : `exit ${code}`));
  }

  private remember(): () => Promise<void> {
    const had = this.deps.attached();
    const own = new Map<string, string>();
    for (const serial of had) { const phone = this.deps.doors?.of(serial); if (phone !== undefined) own.set(serial, phone); }
    this.coming = new Set([...had, ...own.values()]);
    this.deps.renewed();
    const others = had.filter((serial) => !own.has(serial));
    return async () => {
      const back = async (): Promise<void> => {
        await Promise.all(others.filter((serial) => ADDRESS.test(serial)).map((address) => this.connect(address)));
        const missing = await this.ready(others);
        if (missing.length) this.deps.log.warn('phones did not come back after adb\'s repair', { phones: missing.length });
      };
      await Promise.all([back(), ...[...own].map(([serial, phone]) => this.reopen(serial, phone))]);
      this.deps.renewed();
    };
  }

  /** A command that ends at its time limit throws: that is the answer "no" here, and what a renewal is for. */
  private async reacts(serial: string): Promise<boolean> {
    return await this.deps.exec(['-s', this.at(serial), 'shell', 'true'], { timeoutMs: 5_000, maxBytes: 4096 }).then(({ code }) => code === 0, () => false);
  }

  private async renew(asked: string): Promise<boolean> {
    const serial = this.at(asked);
    const phone = this.deps.doors?.of(serial);
    const names = [asked, serial, ...(phone === undefined ? [] : [phone])];
    for (const name of names) this.renewing.add(name);
    this.turns.set(serial, (this.turns.get(serial) ?? 0) + 1);
    try {
      if (phone !== undefined) {
        if (!await this.reopen(serial, phone)) return false;
      } else {
        if (ADDRESS.test(serial)) {
          await this.quietly(['disconnect', serial], 5_000);
          await this.connect(serial);
        } else await this.quietly(['-s', serial, 'reconnect'], 5_000);
        if ((await this.ready([serial])).length) return false;
      }
      return await this.reacts(serial);
    } finally {
      for (const name of names) this.renewing.delete(name);
      this.deps.renewed();
    }
  }

  /** A new link through the app for the phone whose link was `serial`. */
  private async reopen(serial: string, phone: string): Promise<boolean> {
    const fresh = await this.deps.doors!.reopen(phone).catch((error: unknown) => {
      this.deps.log.warn('the link through the app did not open again', { phone, error: error instanceof Error ? error.message : String(error) });
      return undefined;
    });
    this.coming.delete(serial);
    this.coming.delete(phone);
    if (fresh === undefined) return false;
    this.moved.delete(fresh);
    if (fresh !== serial) this.moved.set(serial, fresh);
    return true;
  }

  private async connect(address: string): Promise<void> { await this.quietly(['connect', address], 10_000); }

  /** Whether it helped shows in the list of phones, not in what it says. */
  private async quietly(args: string[], timeoutMs: number): Promise<void> {
    await this.deps.exec(args, { timeoutMs, maxBytes: 4096 }).catch(() => undefined);
  }

  /** Waits until adb lists these phones as ready, and gives those that did not come. */
  private async ready(serials: string[]): Promise<string[]> {
    let missing = serials;
    for (let look = 0; missing.length && look < LOOKS; look++) {
      if (look) await new Promise<void>((resolve) => { this.deps.timers.set(() => resolve(), LOOK_MS); });
      const listed = await this.deps.exec(['devices', '-l'], { timeoutMs: 5_000, maxBytes: 256 * 1024 }).then(({ stdout }) => Buffer.from(stdout).toString('utf8'), () => '');
      const up = new Set(parseDevices(listed).filter((device) => device.state === 'device').map((device) => device.serial));
      for (const serial of missing) if (up.has(serial)) this.coming.delete(serial);
      missing = missing.filter((serial) => !up.has(serial));
    }
    return missing;
  }
}
