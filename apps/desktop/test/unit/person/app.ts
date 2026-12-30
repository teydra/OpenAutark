// A company of Autark as far as My ID sees it: its own data folder in the PC's one folder for all companies, a real database
// with the number lists, and the real wiring (person/start.ts) turned on through its options. Two of them on one root are two
// companies of one PC, each in its own process. The key is sealed as the running app seals it.

import type { TestContext } from 'node:test';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOCAL_USERS_ON } from '../../../src/shared/model/local-user-picker.ts';
import type { MyId } from '../../../src/shared/model/my-id.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import type { Logger, RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { addMine } from '../../../src/runtime/person/join-tool.ts';
import { removeMine } from '../../../src/runtime/person/remove-tool.ts';
import type { MyIdService } from '../../../src/runtime/person/service.ts';
import { startMyId, type MyIdStart } from '../../../src/runtime/person/start.ts';
import { usersApart } from '../../../src/runtime/root/local-users.ts';
import { register as companies } from '../../../src/runtime/rpc/handlers/companies.ts';
import { register as friends } from '../../../src/runtime/rpc/handlers/friends.ts';
import { register } from '../../../src/runtime/rpc/handlers/my-id.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { localAgentTurn, type ToolContext, type ToolDef, type ToolOutput } from '../../../src/runtime/tools/types.ts';
import { fakeHost } from '../devices/fakes.ts';
import { company as database, first, second, type Seed } from '../numbers/rig.ts';
import type { Server } from './meeting-server.ts';

export const ANNA = '0a0a0a0a-1111-4111-8111-0a0a0a0a0a0a';
export const BEN = '0b0b0b0b-2222-4222-8222-0b0b0b0b0b0b';
/** A company without a server of the test calls this PC, where nobody answers, and never the server the app is built with. */
const NOWHERE = 'ws://127.0.0.1:9';
/** Only this PC; or a notebook, and the same person's tower was there before it. */
export const ONE: Seed = { self: first, pcs: [{ id: first, name: 'Tower' }], phones: [] };
export const TWO: Seed = { self: second, pcs: [{ id: first, name: 'Tower' }, { id: second, name: 'Notebook' }], phones: [] };
/** The window of the app itself (runtime/entry-electron.ts). */
export const WINDOW: ClientScope = { kind: 'owner', desktop: true, person: true };

/** `close`: what has to let go of the folder before it is removed. */
export interface Root { first: string; dir: string; close: (() => void)[] }

/** One PC: the first company's folder and the folder of all others. */
export function root(t: TestContext): Root {
  const at = mkdtempSync(path.join(os.tmpdir(), 'wf-myid-'));
  const made: Root = { first: path.join(at, 'first'), dir: path.join(at, 'all'), close: [] };
  t.after(async () => {
    for (const close of made.close) close();
    // A start still under way has the lock open a moment longer, and rmSync's own retries do not cover that on Windows.
    for (let left = 80; ; left--) {
      try { rmSync(at, { recursive: true, force: true }); return; } catch (error) { if (!left) throw error; }
      await new Promise((go) => setTimeout(go, 50));
    }
  });
  mkdirSync(made.first);
  mkdirSync(made.dir);
  return made;
}

/** A company folder and whose it is; `person` left out: it does not say. */
export function folder(at: Root, id: string | null, person?: string): string {
  const dir = id === null ? at.first : path.join(at.dir, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profile: { name: 'Test' } }));
  if (person) belongs(dir, person);
  return dir;
}
export const belongs = (dir: string, person: string): void => writeFileSync(path.join(dir, '.local-profile.json'), JSON.stringify({ id: person, storeId: person }));

/** This PC knows the person as a user of their own (root/local-users.ts), so that nobody else's company can be theirs. */
export function registers(at: Root, person: string): void {
  const dir = path.join(at.dir, '.profiles', 'local', person);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'profile.json'), JSON.stringify({ version: 1, id: person, name: 'Test' }));
}

/** The same, and `picker`: whether this PC shows its users and tells them apart there. */
export function added(t: TestContext, at: Root, person: string, picker = true): void {
  registers(at, person);
  usersApart.on = picker;
  t.after(() => { usersApart.on = LOCAL_USERS_ON; });
}

/** Everything that lies in the folder all companies share. */
export const shared = (at: Root): string[] => (readdirSync(at.dir, { recursive: true }) as string[]).sort();

export interface Company {
  s: RuntimeServices;
  db: Db;
  dir: string;
  bus: Bus;
  /** Listeners on the bus, timers set, tools registered, 'myId.updated' sent. */
  seen: { listeners: number; timers: number; tools: Map<string, ToolDef>; events: number; lines: string[] };
  mode: { is: string };
  wiring: { wake(): void; stop(): void };
  call<T = unknown>(method: string, params?: unknown, scope?: ClientScope): Promise<T>;
  get(): Promise<MyId>;
  tool(args: Record<string, unknown>, by?: { agent?: string; services?: RuntimeServices; fromPc?: string; name?: string }): Promise<ToolOutput>;
}

export interface Open {
  id?: string | null; person?: string; seed?: Seed; kind?: 'electron' | 'node'; mode?: string; server?: Server; start?: MyIdStart;
  host?: Partial<RuntimeServices['host']>;
  /** A device of homes.ts speaks for this company, in the place of the wiring. */
  service?: MyIdService;
  /** A device of company/rig.ts: its database, bus and numbers in the place of `seed`. */
  on?: Pick<RuntimeServices, 'db' | 'bus' | 'numbers'>;
}

/** The company runs: like its process does after a start. */
export function open(_t: TestContext, at: Root, { id = null, person = ANNA, seed = ONE, kind = 'electron', mode = 'trust', server, start = {}, host, service, on: device }: Open = {}): Company {
  const dir = folder(at, id, person);
  const db = device?.db ?? database(seed);
  const clock = { now: Date.now } as RuntimeServices['clock'];
  const bus = device?.bus ?? new Bus((error) => { throw error; });
  const seen: Company['seen'] = { listeners: 0, timers: 0, tools: new Map(), events: 0, lines: [] };
  const on = bus.on.bind(bus);
  bus.on = ((event, listener) => { seen.listeners++; const off = on(event, listener); return () => { seen.listeners--; off(); }; }) as Bus['on'];
  bus.onAny((event) => { if (event === 'myId.updated') seen.events++; });
  const line = (message: string, fields?: unknown) => { seen.lines.push(JSON.stringify([message, fields])); };
  const numbers = device?.numbers ?? createNumbers({ db, clock, bus });
  const given = { is: mode };
  const agents = new Map([['ag_ida00001', { id: 'ag_ida00001', name: 'Ida' }]]);
  const s = {
    db, clock, bus, numbers, log: { debug: line, info: line, warn: line, error: line } as unknown as Logger,
    host: { ...fakeHost(), kind, app: { ...fakeHost().app, dataDir: dir, companies: { first: at.first, dir: at.dir } }, ...host },
    tools: { register: (tool: ToolDef) => { seen.tools.set(tool.name, tool); } },
    devices: { self: () => ({ name: 'Tower' }) }, org: { get: (ref: string) => agents.get(ref) },
    security: { current: () => ({ mode: given.is }) },
  } as unknown as RuntimeServices;
  const timers: MyIdStart['timers'] = {
    set: (run, ms) => { seen.timers++; return setTimeout(run, ms < 10_000 ? Math.min(ms, 60) : ms); }, clear: (timer) => clearTimeout(timer as NodeJS.Timeout),
  };
  const wiring = startMyId(s, { on: true, timers, lookMs: 25, near: { may: () => Promise.resolve(false) }, relay: { url: server?.url ?? NOWHERE, random: () => 0 }, ...(service ? { on: false } : start) });
  if (service) { s.myId = service; for (const tool of [addMine(), removeMine()]) s.tools.register(tool); }
  at.close.push(() => { wiring.stop(); if (!device) db.close(); });
  const table = new HandlerTable();
  register(table);
  friends(table);
  companies(table); // myId.stopLoad belongs to the existing company menu, even with My ID off
  return {
    s, db, dir, bus, seen, mode: given, wiring,
    call: async <T>(method: string, params: unknown = {}, scope: ClientScope = WINDOW): Promise<T> =>
      await table.get(method)!.handler(params as never, { scope, services: s, extras: { pwa: { qr: async (url: string) => `data:${url}` } } } as unknown as HandlerContext) as T,
    get: () => s.myId!.get(),
    tool: (args, { agent = 'ag_ida00001', services = s, fromPc, name = 'devices.remove_mine' } = {}) => {
      const who = services.org.get(agent) ?? { id: agent, name: 'Nobody' };
      const ctx = { ...localAgentTurn(services, who as never, 'run_1'), services, ...(fromPc ? { fromPc } : {}) } as unknown as ToolContext;
      return seen.tools.get(name)!.run(args, ctx);
    },
  };
}
