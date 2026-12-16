// The one file engine (devices/files/, rebuild identity-sync P7): a pull asks the holders in turn and takes the first
// whose bytes hash right (one that announces another size is passed at its first piece), leaves no temp file behind and
// lets the caller put the file in place or drop it; pushed pieces arrive in order or not at all; a sealed root pulls
// into memory; the roots are one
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
import { MAX_FILES, PIECE, ROOTS, appendPiece, newerToken, pieceOf, pull, pullBytes, pushPieces, readPiece, tempBeside, walk, writeWhole } from '../../../src/runtime/devices/files/index.ts';
import { servePiece } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { link, makePc, Net, settle } from './sync-net.ts';
import { until, withFolders, withSettings } from './sync-kinds-rig.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';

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

test('pushed pieces arrive in order and a piece out of order ends it; a sealed root pulls into memory, never past its limit', async (t) => {
  const dir = await tmp(t, 'files-push-');
  const bytes = Buffer.alloc(PIECE * 2 + 5, 3);
  const part = path.join(dir, 'x.part');
  const pieces: number[] = [];
  const sent = await pushPieces(bytes.length, async (offset, length) => bytes.subarray(offset, offset + length), async ({ offset, data, last }) => { pieces.push(offset); await appendPiece(part, offset, Buffer.from(data, 'base64')); return last; });
  assert.deepEqual(pieces, [0, PIECE, PIECE * 2]);
  assert.equal(sent.bytes, bytes.length);
  assert.equal((await stat(part)).size, bytes.length);
  await assert.rejects(() => appendPiece(part, 5, Buffer.from('x')), /does not follow the last one/);
  assert.equal(await readPiece(path.join(dir, 'none'), 0), undefined);
  const state = Buffer.alloc(PIECE + 9, 5);
  const big = serving('big', Buffer.alloc(PIECE * 3, 5)); // over the limit: passed at its first piece
  assert.deepEqual(await pullBytes({ sha: sha(state), max: PIECE * 2, holders: [big, serving('wrong', Buffer.alloc(PIECE + 9, 6)), serving('right', state)] }), state);
  assert.equal(big.calls, 1);
  assert.deepEqual(pieceOf(state, PIECE), { data: state.subarray(PIECE).toString('base64'), size: state.length });
  assert.deepEqual(readdirSync(dir), ['x.part'], 'a memory pull writes nothing');
});

test('an agent\'s per-turn logs (context.md, last-run.md) stay on their PC; its other files travel', () => {
  for (const rel of ['agents/1.1.1/context.md', 'agents/ag_1/last-run.md', 'agents/ag_1/last-request.md']) assert.equal(ROOTS.data.carries(rel), false, rel);
  for (const rel of ['agents/1.1.1/SYSTEM.md', 'agents/1.1.1/notes/context.md', 'memory/context.md', 'agents/1.1.1/last-run.md.bak']) assert.equal(ROOTS.data.carries(rel), true, rel);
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

test('the data root never follows a link inside the data folder: a file behind one is neither served nor written there', async (t) => {
  const net = new Net();
  const [a, b] = ['dev_a', 'dev_b'].map((id) => { const pc = makePc(net, id); const folders = withFolders(pc); withSettings(pc, {}); t.after(() => folders.done()); return Object.assign(pc, { data: folders.data, root: folders.root }); });
  const outside = path.join(b.root, 'outside');
  await mkdir(outside);
  await writeFile(path.join(outside, 'private.md'), 'not for the other PC');
  await symlink(outside, path.join(b.data, 'memory'), 'junction'); // b's memory/ leads out of its data folder
  await mkdir(path.join(a.data, 'memory'), { recursive: true });
  await writeFile(path.join(a.data, 'memory', 'note.md'), 'from A');
  await writeFile(path.join(a.data, 'theme.css'), ':root {}');
  for (const pc of [a, b]) pc.restart();
  link(a, b);
  await until(() => existsSync(path.join(b.data, 'theme.css')));
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(await readFile(path.join(b.data, 'theme.css'), 'utf8'), ':root {}');
  assert.equal(existsSync(path.join(outside, 'note.md')), false, 'nothing is written through the link');
  assert.deepEqual(new KvRepo(b.h.db).get<{ retry: unknown[] }>('sync.pos', 'dev_a')?.retry, [], 'what lies behind a link there is left alone – no failure');
  await assert.rejects(() => servePiece(b.h.services, { op: 'get', rel: 'memory/private.md', offset: 0 }, 'dev_a'), /not here/);
  assert.equal(existsSync(path.join(a.data, 'memory', 'private.md')), false, 'nothing behind the link is offered');
});
