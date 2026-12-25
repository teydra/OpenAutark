// What the tests of synced folders over the sync share (folders-service, folders-phone): devices of the fake mesh, each with
// its own database, data folder and real folder on disk. Throwaway folders only.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { heads } from '../../../src/runtime/devices/folders/core.ts';
import { foldersOf, type FolderSync } from '../../../src/runtime/devices/folders/service.ts';
import { OWN } from '../../../src/runtime/devices/folders/source.ts';
import { FOLDER_METHOD } from '../../../src/runtime/devices/sync/kinds/folders.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Net, link, makePc, relink, settle, type Pc } from './sync-net.ts';

let tick = Date.UTC(2026, 0, 2);
export const PIECE = 1024 * 1024;

/** A device with a data folder of its own and a place for the synced folder. */
export class Device {
  readonly pc: Pc;
  readonly dir: string;
  readonly root: string;
  constructor(net: Net, dir: string, id: string, options: { old?: boolean } = {}) {
    this.dir = path.join(dir, id);
    this.root = path.join(this.dir, 'notes');
    mkdirSync(this.dir);
    this.pc = makePc(net, id, { kinds: { folders: { everyMs: 60_000, settleMs: 40 } } });
    if (!options.old) this.update();
  }
  /** The app that knows synced folders starts here (the rig's harness has no folders of its own). */
  update(): void {
    const data = path.join(this.dir, 'data');
    this.pc.h.services.paths = { data, workspace: path.join(data, 'workspace'), accounts: path.join(data, 'accounts'), temp: path.join(data, 'tmp') } as RuntimeServices['paths'];
    for (const one of ['workspace', 'accounts', 'tmp']) mkdirSync(path.join(data, one), { recursive: true });
    this.pc.restart();
  }
  get id(): string { return this.pc.id; }
  get folders(): FolderSync { return foldersOf(this.pc.h.services); }
  get engines() { return [...this.folders['engines'].values()]; }
  file(rel: string): string { return path.join(this.root, rel); }
  /** Writes a file whose own time is long past, so it counts as finished. */
  write(rel: string, text: string | Buffer): this {
    mkdirSync(path.dirname(this.file(rel)), { recursive: true });
    writeFileSync(this.file(rel), text);
    tick += 60_000;
    utimesSync(this.file(rel), tick / 1000, tick / 1000);
    return this;
  }
  remove(rel: string): this { rmSync(this.file(rel)); return this; }
  /** undefined while it is not there, also in the moment the sync puts a new version in its place. */
  read(rel: string): string | undefined { try { return readFileSync(this.file(rel), 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; } }
  tree(): Record<string, string> { return treeOf(this.root); }
  /** As its records say, straight from the store: usable between two steps of a test. */
  conflicts(): string[] {
    const store = this.folders['store'];
    return [...store.folders().keys()].flatMap((id) => [...store.open(id)].flat().filter((rel) => heads(store.rows(id, rel)).length > 1));
  }
}

/** Every file below a folder with its content's hash, without what the sync keeps for itself. */
export function treeOf(root: string): Record<string, string> {
  if (!existsSync(root)) return {};
  return Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter((rel) => !rel.startsWith(OWN)).sort().map((rel) => [rel, createHash('sha256').update(readFileSync(path.join(root, rel))).digest('hex')]));
}

/** Until nothing moves any more: every folder was looked at anew four times and all of it stayed the same. */
export async function calm(...devices: Device[]): Promise<void> {
  let last = '';
  for (let same = 0, rounds = 0; same < 4; rounds++) {
    assert.ok(rounds < 300, 'it never comes to rest');
    await settle();
    for (const device of devices) { await device.folders['turn']; for (const engine of device.engines) engine.look(); }
    await sleep(40);
    for (const device of devices) for (const engine of device.engines) await engine['queue'];
    await settle();
    const views = await Promise.all(devices.map((device) => device.folders.list()));
    const state = JSON.stringify(devices.map((device, i) => [device.tree(), views[i], device.pc.h.db.all('SELECT * FROM folder_files ORDER BY folder, member, rel')]));
    same = state === last ? same + 1 : 0;
    last = state;
  }
}

/** Until it is so by itself: unlike calm(), nothing is looked at anew here. Below the 30 s of the next try, with room for a busy test machine (8 s were too few there). */
export async function until(check: () => boolean, what: string, ms = 20_000): Promise<void> {
  for (const end = Date.now() + ms; !check(); await sleep(20)) assert.ok(Date.now() < end, `not within ${ms} ms: ${what}`);
}
/** Devices of one person, all linked with each other. */
export function mesh(t: TestContext, ...ids: string[]): { net: Net; dir: string; all: Device[]; add: (id: string, options?: { old?: boolean }) => Device } {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'folders-service-')));
  const net = new Net();
  const all: Device[] = [];
  const add = (id: string, options?: { old?: boolean }) => {
    const device = new Device(net, dir, id, options);
    for (const other of all) link(other.pc, device.pc);
    all.push(device);
    return device;
  };
  for (const id of ids) add(id);
  t.after(async () => {
    for (const device of all) { device.pc.detach(); if (device.pc.h.services.paths) await device.folders['turn']; }
    await settle();
    for (const device of all) device.pc.h.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { net, dir, all, add };
}
export const places = (...devices: Device[]) => devices.map((device) => ({ device: device.id, path: device.root }));
export const pieces = (net: Net) => net.calls.filter((call) => call.method === FOLDER_METHOD && (call.params as { op?: string }).op === 'piece');
export const code = (wanted: string) => (error: unknown) => { assert.equal((error as { code?: string }).code, wanted, String(error)); return true; };
export const down = (net: Net) => { net.up = false; for (const pc of net.pcs.values()) for (const id of net.pcs.keys()) if (id !== pc.id) pc.sync.core.offline(id); };
export const up = (net: Net) => { net.up = true; relink(net); };
