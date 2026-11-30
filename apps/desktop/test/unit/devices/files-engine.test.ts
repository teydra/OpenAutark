// The one file engine (devices/files/, rebuild identity-sync P7): a pull asks the holders in turn and takes the first
// whose bytes hash right (one that announces another size is passed at its first piece), leaves no temp file behind and
// lets the caller put the file in place or drop it; pushed pieces arrive in order or not at all; the roots are one
// table with a holder list and a conflict rule each; the rule 'newer token' keeps an equal or older login and another
// person's; and the data root never follows a link inside <data> – a file behind one is neither served nor written.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { Arrivals, MAX_FILES, PIECE, ROOTS, appendPiece, newerToken, pull, pushPieces, readPiece, tempBeside, walk, writeWhole } from '../../../src/runtime/devices/files/index.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { FileSync } from '../../../src/runtime/devices/sync/files.ts';
import { Stamps } from '../../../src/runtime/devices/sync/stamps.ts';
import { ManualClock, memoryDb, recordingBus, silentLog } from './fakes.ts';

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const tmp = async (t: { after(fn: () => Promise<void>): void }, prefix: string) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
/** A holder serving `bytes` (its `calls` count the pieces asked for). */
const serving = (name: string, bytes: Buffer) => {
  const holder = { name, calls: 0, get: async (offset: number) => { holder.calls++; return { data: bytes.subarray(offset, offset + PIECE).toString('base64'), size: bytes.length }; } };
  return holder;
};

test('a pull takes the first holder whose bytes hash right, passes the others and leaves no temp file', async (t) => {
  const dir = await tmp(t, 'files-pull-');
  const target = path.join(dir, 'big.bin');
  const right = Buffer.alloc(PIECE * 2 + 17, 7);
  const down = { name: 'down', calls: 0, get: async () => { down.calls++; throw new WorkforceError('unavailable', 'offline'); } };
  const other = serving('other', Buffer.alloc(PIECE * 2 + 17, 9)); // same size, other bytes: pulled whole, then passed
  const shorter = serving('shorter', Buffer.alloc(10, 7)); // another size: passed at its first piece
  const good = serving('good', right);
  assert.equal(await pull({ sha: sha(right), size: right.length, holders: [down, shorter, other, good], temp: () => tempBeside(target), place: async (temp) => { await writeFile(target, await readFile(temp)); } }), true);
  assert.deepEqual([down.calls, shorter.calls, other.calls, good.calls], [1, 1, 3, 3]);
  assert.equal(sha(await readFile(target)), sha(right));
  assert.deepEqual(readdirSync(dir), ['big.bin'], 'no temp file is left');
});

test('a pull no holder can serve throws with each miss; a place that drops or throws leaves no temp file either', async (t) => {
  const dir = await tmp(t, 'files-pull-miss-');
  const target = path.join(dir, 'a.txt');
  const bytes = Buffer.from('hello');
  let placed = 0;
  await assert.rejects(() => pull({ sha: sha(bytes), holders: [serving('wrong', Buffer.from('other'))], temp: () => tempBeside(target), place: () => { placed++; } }), /No way worked \(wrong\)/);
  assert.equal(placed, 0);
  assert.equal(await pull({ sha: sha(bytes), holders: [serving('a', bytes)], temp: () => tempBeside(target), place: () => false }), false, 'dropped: this version is in place already');
  await assert.rejects(() => pull({ sha: sha(bytes), holders: [serving('a', bytes)], temp: () => tempBeside(target), place: () => { throw new Error('it changed here meanwhile'); } }), /changed here/);
  assert.deepEqual(readdirSync(dir), []);
});

test('pushed pieces arrive in order – on disk, or in memory for a sealed root – and a piece out of order ends it', async (t) => {
  const dir = await tmp(t, 'files-push-');
  const bytes = Buffer.alloc(PIECE * 2 + 5, 3);
  const part = path.join(dir, 'x.part');
  const pieces: number[] = [];
  const sent = await pushPieces(bytes.length, async (offset, length) => bytes.subarray(offset, offset + length), async ({ offset, data, last }) => { pieces.push(offset); await appendPiece(part, offset, Buffer.from(data, 'base64')); return last; });
  assert.deepEqual(pieces, [0, PIECE, PIECE * 2]);
  assert.equal(sent.bytes, bytes.length);
  assert.equal((await stat(part)).size, bytes.length);
  await assert.rejects(() => appendPiece(part, 5, Buffer.from('x')), /does not follow the last one/);
  const arriving = new Arrivals<number>(2, 'browser state');
  assert.equal(arriving.add('k', 0, 6, Buffer.from('abc').toString('base64'), 42), undefined);
  assert.deepEqual(arriving.add('k', 3, 6, Buffer.from('def').toString('base64'), 0), { bytes: Buffer.from('abcdef'), meta: 42 });
  assert.throws(() => arriving.add('k', 3, 6, 'AA==', 0), /browser state piece out of order/);
  assert.throws(() => arriving.add('j', 0, 2, Buffer.from('abc').toString('base64'), 0), /no browser state/);
  assert.equal(await readPiece(path.join(dir, 'none'), 0), undefined);
});

test('the roots are one table: each has its holders and its conflict rule, a secret is written 0600', async (t) => {
  assert.deepEqual(Object.fromEntries(Object.entries(ROOTS).map(([name, root]) => [name, root.conflict])), { data: 'newer', blobs: 'content', home: 'both', browser: 'cookies', logins: 'token', send: 'never' });
  for (const rel of ['agents/ag_1/SYSTEM.md', 'memory/notes/a.md', 'theme.css', 'skills/report/SKILL.md', 'connectors/mcp.json']) assert.equal(ROOTS.data.carries(rel), true, rel);
  for (const rel of ['agents/README.md', 'logs/runtime.log', 'memory/.hidden', 'memory/a.md.1234.tmp', 'connectors/status.json', '../x']) assert.equal(ROOTS.data.carries(rel), false, rel);
  assert.equal(ROOTS.data.above('connectors'), true, 'a folder above some of the root');
  assert.equal(ROOTS.home.carries('src/a.ts') && !ROOTS.home.carries('node_modules/x/i.js') && !ROOTS.home.carries('a.txt.1.autark-part'), true);
  assert.equal(ROOTS.browser.secret && ROOTS.logins.secret, true);
  assert.equal(ROOTS.logins.carries('auth.json') && !ROOTS.logins.carries('../auth.json'), true);
  assert.deepEqual(ROOTS.send.holders({} as never, 'dev_t'), ['dev_t'], 'the one target');
  const dir = await tmp(t, 'files-secret-');
  await writeWhole(path.join(dir, 'auth.json'), '{"a":1}', { mode: 0o600 });
  if (process.platform !== 'win32') assert.equal((await stat(path.join(dir, 'auth.json'))).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ['auth.json']);
});

test('one cap for every walk; the rule newer token keeps an equal or older login and another person\'s', async (t) => {
  const dir = await tmp(t, 'files-walk-');
  for (const name of ['a', 'b', 'c']) await writeFile(path.join(dir, name), name);
  assert.equal((await walk(dir, { carries: () => true }, 2)).length, 2);
  assert.equal(MAX_FILES, 200_000);
  assert.equal(newerToken(undefined, { at: 5 }), 'take');
  assert.equal(newerToken({ at: 5, who: 'u1' }, { at: 5, who: 'u1' }), 'older');
  assert.equal(newerToken({ at: 4, who: 'u1' }, { at: 5, who: 'u2' }), 'other');
  assert.equal(newerToken({ at: 4 }, { at: 5, who: 'u2' }), 'take', 'a login that says nobody');
});

const record = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

test('the data root never follows a link inside the data folder: a file behind one is neither served nor written there', async (t) => {
  const base = await tmp(t, 'files-link-');
  const pcs = new Map<string, FileSync>();
  const make = async (id: string, other: string) => {
    const data = path.join(base, id, 'data');
    const workspace = path.join(base, id, 'workspace');
    await mkdir(data, { recursive: true });
    await mkdir(workspace, { recursive: true });
    const db = memoryDb();
    new DevicesRepo(db).upsert(record(id, { self: true }));
    new DevicesRepo(db).upsert(record(other, id === 'dev_b' ? { joinedAs: 'ceo' } : {}));
    const s = {
      db, bus: recordingBus().bus, clock: new ManualClock(), log: silentLog, paths: { data, workspace, blobs: path.join(data, 'blobs') },
      files: { get: () => undefined, path: (fileId: string) => path.join(data, 'blobs', fileId) },
      settings: { get: () => ({}) as Settings, update: () => ({}) }, // the same (empty) settings on both: only files travel here
      devices: { online: (peer: string) => pcs.has(peer), call: async (peer: string, _method: string, params: unknown) => pcs.get(peer)!.receive(JSON.parse(JSON.stringify(params)), id) },
    } as unknown as RuntimeServices;
    const files = new FileSync(s, new Stamps(db, s.clock));
    pcs.set(id, files);
    return { data, files };
  };
  const a = await make('dev_a', 'dev_b');
  const b = await make('dev_b', 'dev_a');
  const outside = path.join(base, 'outside');
  await mkdir(outside);
  await writeFile(path.join(outside, 'private.md'), 'not for the other PC');
  await symlink(outside, path.join(b.data, 'memory'), 'junction'); // b's memory/ leads out of its data folder
  await mkdir(path.join(a.data, 'memory'), { recursive: true });
  await writeFile(path.join(a.data, 'memory', 'note.md'), 'from A');
  await writeFile(path.join(a.data, 'theme.css'), ':root {}');
  assert.equal(await a.files.catchUp('dev_b', undefined), true, 'what lies behind a link there is left alone – no failure');
  assert.equal(await readFile(path.join(b.data, 'theme.css'), 'utf8'), ':root {}');
  assert.equal(existsSync(path.join(outside, 'note.md')), false, 'nothing is written through the link');
  await assert.rejects(() => b.files.receive({ op: 'get', rel: 'memory/private.md', offset: 0 }, 'dev_a'), /not here/);
  assert.equal(await b.files.catchUp('dev_a', undefined), true);
  assert.equal(existsSync(path.join(a.data, 'memory', 'private.md')), false, 'nothing behind the link is offered');
});
