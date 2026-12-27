// The rig of the home tests (sync-homes*.test.ts, sync-browser.test.ts): the sync's fake devices (sync-net.ts) with the
// kinds of an agent's homes on (kinds/home.ts, browser.ts), a data folder and a disk of their own (a home project's one
// absolute path lies on each device's own disk), no folder watch (a test says what changed: `changed`), the agent Mara,
// and fake browser profiles. Every temp folder it makes goes again when the test file is done.
// Owns: this rig only. Never: asserts anything.

import { after } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Logger, RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ContextLike, StorageStateLike } from '../../../src/runtime/browser/page.ts';
import type { Session } from '../../../src/runtime/browser/sessions.ts';
import { homesNow } from '../../../src/runtime/devices/sync/kinds/homes.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { agent } from '../chat/harness.ts';
import { fakeHost } from './fakes.ts';
import { makePc, quietWatch, settle, type Net, type Pc } from './sync-net.ts';
import { RESOURCES } from './sync-kinds-rig.ts';

export const MARA = 'ag_mara';
/** Mara's home project: one absolute path, the same on every device. */
export const HOME = path.resolve(os.tmpdir(), 'home-project-of-mara');

const made: string[] = [];
/** A temp folder that goes when the test file is done. */
export async function tmp(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}
after(async () => { for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined); });

export type HomePc = Pc & {
  data: string; disk: string; root: string;
  /** agent.json's home per agent here. */
  homes: Map<string, string>;
  /** Everything logged here (as JSON lines). */
  logged: string[];
  /** What the folder watch would report, looked at now. */
  changed(...rels: string[]): Promise<void>;
  write(rel: string, text: string, mtime?: number): Promise<void>;
  read(rel: string): Promise<string | undefined>;
  /** The device restarts with the same kinds (makePc restart). */
  again(): unknown;
  /** Mara's row here: where she runs and her homes (announced like the org service does). */
  mara(runsOn: string, homes: string[]): void;
};

/** A device with the homes' kinds; Mara runs on `runsOn` and is at home on `homes` too. `project`: her agent.json names HOME here. */
export async function homePc(net: Net, id: string, runsOn: string, homes: string[], project = true): Promise<HomePc> {
  const pc = makePc(net, id);
  const base = await tmp(`home-${id}-`);
  const [data, disk, workspace, accounts] = ['data', 'disk', 'workspace', 'accounts'].map((name) => path.join(base, name));
  for (const dir of [data, disk, workspace, accounts]) await mkdir(dir, { recursive: true });
  const services = pc.h.services as RuntimeServices;
  Object.assign(services, { paths: { data, workspace, accounts, blobs: path.join(data, 'blobs'), resources: RESOURCES }, host: fakeHost() });
  const logged: string[] = [];
  const log = (...parts: unknown[]) => { logged.push(JSON.stringify(parts)); };
  (services as { log: Logger }).log = { debug: log, info: log, warn: log, error: log };
  const known = new Map<string, string>(project ? [[MARA, HOME]] : []);
  (services as { agentCore: unknown }).agentCore = { homes: { stored: (agentId: string) => known.get(agentId) } };
  const mara = (on: string, list: string[]) => { const row = pc.h.org.add(agent(MARA, 'Mara', { deviceId: on, homes: list })) as Agent; pc.h.bus.emit('agent.upserted', row); };
  pc.h.org.add(agent(MARA, 'Mara', { deviceId: runsOn, homes }));
  const root = path.join(disk, path.basename(HOME));
  const reports: Array<(rel: string) => void> = [];
  const again = () => pc.restart({
    home: {
      place: (home) => path.join(disk, path.basename(home)),
      watch: (_root, report) => { reports.push(report); return { close: () => { reports.splice(reports.indexOf(report), 1); } }; },
    },
    logins: { homeDir: path.join(base, 'user'), env: {}, watch: quietWatch },
  });
  again();
  return Object.assign(pc, {
    data, disk, root, homes: known, logged, mara, again,
    changed: async (...rels: string[]) => { for (const rel of rels) for (const report of [...reports]) report(rel); await homesNow(services, MARA); await calm(); },
    write: async (rel: string, text: string, mtime?: number) => {
      const file = path.join(root, ...rel.split('/'));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
      if (mtime !== undefined) await utimes(file, mtime / 1000, mtime / 1000);
    },
    read: (rel: string) => readFile(path.join(root, ...rel.split('/')), 'utf8').catch(() => undefined),
  });
}

/** Waits until `done` holds (the homes work in the background); throws after a minute, because a busy PC takes well over ten seconds for some of it. A test that must not pass by a later retry gives a shorter `ms`. */
export async function until(done: () => boolean | Promise<boolean>, what = 'it', ms = 60_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`${what} did not happen`);
}

/** Lets the background work of every device run out (calls, link-ups and the kinds' own queues). */
export const calm = async (): Promise<void> => { for (let i = 0; i < 4; i++) { await settle(); await new Promise((resolve) => setTimeout(resolve, 15)); } };

export type FakeProfile = ContextLike & { state: StorageStateLike; sets: number; reads: number };

/** A browser profile that hands out and takes its storage state like Playwright's context. */
export function profile(state: StorageStateLike): FakeProfile {
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const context = {
    state, sets: 0, reads: 0,
    pages: () => [], newPage: async () => { throw new Error('no page'); }, close: async () => {}, on: () => undefined, setDefaultTimeout: () => {},
    storageState: async () => { context.reads++; return copy(context.state); },
    setStorageState: async (next: StorageStateLike) => { context.sets++; context.state = copy(next); },
  };
  return context as unknown as FakeProfile;
}

export const sessionOf = (context: ContextLike, agentId = MARA): Session => ({ agentId, context } as unknown as Session);

export const cookie = (name: string, value: string, domain = 'example.com') => ({ name, value, domain, path: '/' });
