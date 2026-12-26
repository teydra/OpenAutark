// What the tests of the folder sync's loop share (folders-engine, folders-losses): members with a database, a real folder and
// an engine each, and a network that can be cut. Throwaway folders only.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { step, token } from '../../../src/runtime/devices/folders/core.ts';
import { diskSource } from '../../../src/runtime/devices/folders/disk.ts';
import { Engine } from '../../../src/runtime/devices/folders/engine.ts';
import { SAID } from '../../../src/runtime/devices/folders/said.ts';
import { OWN, type Source } from '../../../src/runtime/devices/folders/source.ts';
import { FolderStore } from '../../../src/runtime/devices/folders/store.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

export const F = 'f1';
export const shaOf = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');
let tick = Date.UTC(2026, 0, 2);
/** A file's bytes; undefined while it is not there, also in the moment the sync puts a new version in its place. */
export function bytesOf(file: string): Buffer | undefined {
  try { return readFileSync(file); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}

/** One member: its database, its folder and its engine. */
export class Pc {
  db = new Db(':memory:');
  store: FolderStore;
  root: string;
  engine!: Engine;
  source: Source;
  online = true;
  /** Every piece others asked for, and whether this member hands any out. */
  asked: number[] = [];
  /** How often it asked a member that cannot be reached, and what its log says. */
  tried = 0;
  logged: string[] = [];
  free = Infinity;
  readonly name: string;
  private readonly net: Net;

  constructor(net: Net, name: string) {
    this.net = net;
    this.name = name;
    migrate(this.db);
    this.store = new FolderStore(this.db, () => Date.now());
    this.store.changed = () => {};
    this.root = mkdtempSync(path.join(tmpdir(), `folders-engine-${name}-`));
    this.source = diskSource(this.root, async () => this.free);
  }
  start(source: Source = this.source, everyMs = 60_000): void {
    this.engine = new Engine({
      id: F, store: this.store.of(F, this.name), source, everyMs, settleMs: 40, nameOf: (member) => `PC ${member}`, log: (message) => { this.logged.push(message); },
      fetch: async (member, sha, offset) => {
        const from = this.net.pcs.get(member)!;
        if (!from.online || !this.online) { this.tried++; throw new WorkforceError('unavailable', `PC ${member} cannot be reached now.`); }
        from.asked.push(offset);
        return this.net.cut?.(from, offset) ? undefined : from.engine.piece(sha, offset);
      },
    });
  }
  /** Its copy lies at another place from now on. */
  at(root: string): void { this.root = root; this.source = diskSource(root, async () => this.free); }
  file(rel: string): string { return path.join(this.root, rel); }
  /** Writes a file whose own time is long past, so it counts as finished. */
  write(rel: string, text: string | Buffer, at = (tick += 60_000)): this {
    mkdirSync(path.dirname(this.file(rel)), { recursive: true });
    writeFileSync(this.file(rel), text);
    utimesSync(this.file(rel), at / 1000, at / 1000);
    return this;
  }
  remove(rel: string): this { rmSync(this.file(rel), { recursive: true }); return this; }
  read(rel: string): string | undefined { return bytesOf(this.file(rel))?.toString('utf8'); }
  /** Every file with its content's hash, without what the sync keeps for itself; none while the folder is away. */
  tree(): Record<string, string> {
    const out: Record<string, string> = {};
    if (!existsSync(this.root)) return out;
    for (const entry of readdirSync(this.root, { recursive: true, withFileTypes: true })) {
      const rel = path.relative(this.root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
      const bytes = entry.isFile() && !rel.startsWith(OWN) ? bytesOf(this.file(rel)) : undefined;
      if (bytes) out[rel] = shaOf(bytes);
    }
    return out;
  }
  trash(): string[] {
    const dir = this.file(`${OWN}/trash`);
    return existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'utf8')).sort() : [];
  }
  open(): string[] { return [...this.store.open(F)].flatMap((open) => [...open.keys()]); }
  conflicts(): string[] { return this.open().filter((rel) => step(this.store.rows(F, rel), this.name).do === 'wait'); }
  settle(rel: string, keep: string, shown = token(this.store.rows(F, rel))): Promise<string | undefined> { return this.engine.settle(rel, shown, keep); }
}

export class Net {
  pcs = new Map<string, Pc>();
  /** Whether a piece does not arrive. */
  cut: ((from: Pc, offset: number) => boolean) | undefined;

  constructor(t: TestContext, ...names: string[]) {
    for (const name of names) this.pcs.set(name, new Pc(this, name));
    for (const pc of this.pcs.values()) for (const name of names) pc.store.setMember(F, name, { name: 'Test', device: name, path: this.pcs.get(name)!.root });
    t.after(async () => {
      for (const pc of this.pcs.values()) { await pc.engine?.stop(); pc.db.close(); rmSync(pc.root, { recursive: true, force: true }); }
    });
  }
  start(): this { for (const pc of this.pcs.values()) pc.start(); return this; }
  /** Everyone online hears everyone's own rows, as they are now. */
  tell(): void {
    const on = [...this.pcs.values()].filter((pc) => pc.online);
    for (const from of on) {
      const rows = from.db.all<{ rel: string }>('SELECT rel FROM folder_files WHERE member = ?', [from.name]);
      for (const to of on) {
        if (to === from) continue;
        to.db.tx(() => {
          to.db.run('DELETE FROM folder_files WHERE member = ?', [from.name]);
          for (const { rel } of rows) to.store.setRow(F, from.name, rel, from.store.row(F, from.name, rel)!);
        });
        to.engine.poke(0);
      }
    }
  }
  /** Until nothing moves any more: every engine looked anew four times and all of it stayed the same. Counts looks, not time. */
  async calm(): Promise<void> {
    let last = '';
    for (let same = 0, rounds = 0; same < 4; rounds++) {
      assert.ok(rounds < 400, 'it never comes to rest');
      this.tell();
      const before = [...this.pcs.values()].map((pc) => pc.engine['listing']);
      for (const pc of this.pcs.values()) { pc.engine.look(); pc.engine.poke(0); } // a look alone may leave the placing for a little later
      await sleep(40);
      for (const pc of this.pcs.values()) await pc.engine['queue'];
      const looked = [...this.pcs.values()].every((pc, i) => pc.engine.hold || pc.engine['stopped'] || pc.engine['listing'] !== before[i]);
      const state = JSON.stringify([...this.pcs.values()].map((pc) => [pc.tree(), pc.engine.hold, pc.open(), pc.db.all('SELECT rel, sha, vv, seen FROM folder_files WHERE member = ?', [pc.name]), pc.db.all("SELECT key FROM kv WHERE ns = 'folders.note'")]));
      same = state !== last ? 0 : looked ? same + 1 : same;
      last = state;
    }
  }
  off(...names: string[]): void { for (const pc of this.pcs.values()) pc.online = !names.includes(pc.name); }
}
export async function setup(t: TestContext, names: string[], files: Record<string, string> = {}): Promise<[Net, ...Pc[]]> {
  const net = new Net(t, ...names);
  const pcs = [...net.pcs.values()];
  for (const [rel, text] of Object.entries(files)) pcs[0].write(rel, text);
  net.start();
  await net.calm();
  return [net, ...pcs];
}

/** b knows of `files` on a, and none of them came yet; nothing but the returned passes moves from here on. */
export async function waiting(t: TestContext, files: Record<string, string>) {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'f' });
  for (const pc of [a, b]) { await pc.engine.stop(); pc.start({ ...pc.source, watch: () => () => {} }); }
  net.cut = () => true;
  for (const [rel, text] of Object.entries(files)) a.write(rel, text);
  await net.calm();
  net.cut = undefined;
  [a.asked, b.logged] = [[], []];
  const away = () => [...b.engine.problems()].filter(([, why]) => why === SAID.away).map(([rel]) => rel);
  assert.deepEqual(away().sort(), Object.keys(files).sort());
  return { net, a, b, away, pass: (pc: Pc) => pc.engine['run'](() => pc.engine['pass']()) };
}
export const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`many/${i}`, `text ${i}`]));
