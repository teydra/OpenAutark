// Whole devices for the tests of My ID: a PC of its own (pcs.ts) with the running service, against the real meeting server's
// code in this process. Time is real, but the waits inside are short.

import type { TestContext } from 'node:test';
import type { MyId } from '../../../src/shared/model/my-id.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { MyIdService, type MyIdDeps } from '../../../src/runtime/person/service.ts';
import { requireOwnScreen, type Press } from '../../../src/runtime/person/own-screen.ts';
import type { Server } from './meeting-server.ts';
import { joins, pc, type Pc } from './pcs.ts';

/** Waits until `done` gives something; a wait that never ends names what it waited for. The limit only has to end a wait for
 *  something that never comes: on a full PC a device alone needs more than 8 s to start. How soon the app does a thing is
 *  measured on a clock of the test's own (link/typed-paths.test.ts), not here. */
export async function until<T>(what: string, done: () => T | undefined | false | Promise<T | undefined | false>, ms = 30_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const value = await done();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(`never: ${what}`);
}

export interface Home {
  pc: Pc;
  service: MyIdService;
  /** The meeting server it was made with. */
  at: Server | undefined;
  /** Every line it logged. */
  lines: string[];
  events: number;
  get(): Promise<MyId>;
  /** Autark ends and starts again; `more` changes what it finds. */
  restart(more?: Partial<MyIdDeps>): Promise<void>;
  /** Another Autark on the same PC, with the same record; nothing runs before `start`. */
  beside(more?: Partial<MyIdDeps>): Home;
  stop(): void;
}

/** A PC with the service on it; nothing runs before `start`. */
export async function home(t: TestContext, name: string, at: Server | undefined, more: Partial<MyIdDeps> = {}): Promise<Home> {
  let self: Home | undefined;
  const others: MyIdService[] = [];
  t.after(() => { self?.stop(); for (const one of others) one.stop(); }); // before the folder goes (pcs.ts)
  const one = await pc(t, name);
  one.speaker.release();
  one.now = Date.now;
  const lines: string[] = [];
  const line = (message: string, fields?: unknown) => { lines.push(JSON.stringify([message, fields])); };
  const log = { debug: line, info: line, warn: line, error: line } as unknown as Logger;
  // Rests of a few seconds become short; a limit for an answer (10 s and more) stays what it is.
  const timers: MyIdDeps['timers'] = { set: (run, ms) => setTimeout(run, ms < 10_000 ? Math.min(ms, 60) : ms), clear: (timer) => clearTimeout(timer as NodeJS.Timeout) };
  const made = (extra: Partial<MyIdDeps>) => new MyIdService({
    store: one.store, clock: { now: Date.now } as MyIdDeps['clock'], timers, log, company: `company-of-${name}`,
    card: () => ({ name, kind: 'pc' }), alone: () => true, companies: () => 1, changed: () => { self!.events++; },
    relay: { url: at?.url ?? 'ws://127.0.0.1:9', random: () => 0 },
    ...more, ...extra,
  });
  self = {
    pc: one, service: made({}), at, lines, events: 0,
    get: () => self!.service.get(),
    restart: async (extra = {}) => { self!.service.stop(); self!.service = made(extra); await self!.service.start(); },
    beside: (extra = {}) => { const service = made(extra); others.push(service); return { ...self!, service, get: () => service.get(), stop: () => service.stop() }; },
    stop: () => self!.service.stop(),
  };
  return self;
}

/** The person in the window of this PC, or an agent of this PC in Trust AI mode. */
export const press = (agent?: string): Press => (agent === undefined ? requireOwnScreen({ kind: 'owner', desktop: true, person: true })
  : requireOwnScreen({ kind: 'agent', agentId: 'ag_1', runId: 'run_1' }, { trusted: () => true, ceo: () => true, name: () => agent }));

/** `newer` comes in through `older`, as joining will do it (4b): the services rest meanwhile. */
export async function comesIn(newer: Home, older: Home): Promise<void> {
  newer.stop();
  older.stop();
  await newer.pc.speak({ anew: true });
  await older.pc.speak();
  if (newer.pc.is === 'in') newer.pc.speaker.leave();
  const is = await joins(newer.pc, older.pc);
  if (is !== 'in') throw new Error(`did not come in: ${is}`);
  newer.pc.speaker.release();
  older.pc.speaker.release();
  await older.restart();
  await newer.restart();
}
