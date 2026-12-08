import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync, utimesSync, rmSync, statSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { markStaleFileReads, pendingStaleNotice } from '../../../src/runtime/context/ledger/stale-files.ts';
import type { ContextLedger } from '../../../src/runtime/contracts/ledger.ts';
import type { FileObservation, LedgerItem, LedgerMark } from '../../../src/shared/model/context-ledger.ts';

function version(path: string) {
  const s = statSync(path);
  return { dev: s.dev, ino: s.ino, size: s.size, mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs };
}
/** What capture.ts records for a call on `path` right now. */
function seen(path: string, kind: FileObservation['kind'] = 'read'): FileObservation {
  return { path, kind, version: version(path), parentVersion: version(dirname(path)) };
}
// A distinct mtime, whatever the file system's clock granularity.
let tick = 0;
function touch(path: string): void {
  const at = new Date(Date.now() - 100_000 + ++tick * 1000);
  utimesSync(path, at, at);
}
function add(folder: string, name: string): string {
  const path = join(folder, name);
  writeFileSync(path, name);
  touch(folder);
  return path;
}

// Metadata only: the ledger of these tests has no view().
function ledgerOf(rows: Array<FileObservation | Partial<LedgerItem> | undefined>, unrecorded: Record<string, FileObservation> = {}) {
  const marks: LedgerMark[] = [];
  const items = rows.map((row, i) => ({
    itemId: `r${i}`, state: 'keep', order: i, createdAt: Date.now(),
    ...(row && 'path' in row ? { fileObservation: row } : row),
  }));
  const ledger = {
    items: () => items,
    fileCalls: () => Object.entries(unrecorded).map(([itemId, observation]) => ({ itemId, observation })),
    mark: (_a: string, _t: string, m: LedgerMark[]) => marks.push(...m),
  } as unknown as ContextLedger;
  const run = async () => {
    marks.length = 0;
    await markStaleFileReads(ledger, 'agent', 'main');
    return marks.map(m => m.itemId).sort();
  };
  return { run, marks };
}

async function inFolder(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'stale-'));
  try { await body(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a read is current until its file changes', () => inFolder(async dir => {
  const path = add(dir, 'IMG_2052.jpg');
  const { run, marks } = ledgerOf([seen(path)]);
  assert.deepEqual(await run(), []);
  writeFileSync(path, 'a new image');
  assert.deepEqual(await run(), ['r0']);
  assert.equal(marks[0].by, 'stale');
  assert.match(marks[0].condensed!, /out of date/);
}));

test('each read of a file is held against the version it saw', () => inFolder(async dir => {
  const path = add(dir, 'a.txt');
  const first = seen(path);
  writeFileSync(path, 'after with different size');
  assert.deepEqual(await ledgerOf([first, seen(path, 'write')]).run(), ['r0']);
  assert.deepEqual(await ledgerOf([first, seen(path)]).run(), ['r0']);
}));

test('replacement with the same mtime and size is detected by identity', () => inFolder(async dir => {
  const path = add(dir, 'a.txt'), replacement = add(dir, 'next');
  const before = seen(path);
  utimesSync(replacement, new Date(before.version!.mtimeMs), new Date(before.version!.mtimeMs));
  renameSync(replacement, path);
  assert.deepEqual(await ledgerOf([before]).run(), ['r0']);
}));

test('a file under a new name in the folder marks the read of the old one', () => inFolder(async dir => {
  const { run, marks } = ledgerOf([seen(add(dir, 'offer.pdf'))]);
  assert.deepEqual(await run(), []);
  add(dir, 'offer-v2.pdf');
  assert.deepEqual(await run(), ['r0']);
  assert.equal(marks[0].reason, 'folder changed since the file was read');
  assert.match(marks[0].condensed!, /List the folder/);
}));

test('an own write, then a new file within the same second, is still seen', () => inFolder(async dir => {
  const first = seen(add(dir, 'a.txt'));
  const mine = join(dir, 'mine.txt');
  writeFileSync(mine, 'mine');
  const rows = ledgerOf([first, seen(mine, 'write')]);
  assert.deepEqual(await rows.run(), []);
  await sleep(20);
  writeFileSync(join(dir, 'external.txt'), 'external');
  assert.deepEqual(await rows.run(), ['r0']);
}));

test('later own writes, reads and listings of the same folder move its baseline', () => inFolder(async dir => {
  const first = seen(add(dir, 'a.txt'));
  for (const kind of ['write', 'read', 'list'] as const) {
    const added = add(dir, `${kind}.txt`);
    const later = seen(kind === 'list' ? dir : added, kind);
    assert.deepEqual(await ledgerOf([first, later]).run(), [], kind);
  }
}));

test('observations in another folder do not move the baseline', () => inFolder(async dir => {
  const sub = join(dir, 'sub');
  mkdirSync(sub);
  const first = seen(add(dir, 'a.txt'));
  add(dir, 'external.txt');
  assert.deepEqual(await ledgerOf([first, seen(add(sub, 'b.txt'), 'write'), seen(sub, 'list')]).run(), ['r0']);
}));

test('a hidden or nested own write still moves the baseline; hidden and nested reads are not marked', () => inFolder(async dir => {
  const path = add(dir, 'a.txt');
  const first = seen(path);
  const write = seen(add(dir, 'mine.txt'), 'write');
  assert.deepEqual(await ledgerOf([first, { state: 'hidden', fileObservation: write }]).run(), []);
  assert.deepEqual(await ledgerOf([first, { nested: true, fileObservation: write }]).run(), []);
  writeFileSync(path, 'changed content');
  assert.deepEqual(await ledgerOf([{ state: 'hidden', fileObservation: first }, { nested: true, fileObservation: first }]).run(), []);
}));

test('a new folder entry after an own write marks an older listing', () => inFolder(async dir => {
  const listing = seen(dir, 'list');
  const write = seen(add(dir, 'a.txt'), 'write');
  assert.deepEqual(await ledgerOf([listing, write]).run(), []);
  add(dir, 'b.jpg');
  assert.deepEqual(await ledgerOf([listing, write]).run(), ['r0']);
}));

test('a file that is gone, or whose folder became a file, is stale', () => inFolder(async dir => {
  const parent = join(dir, 'parent');
  mkdirSync(parent);
  const child = seen(add(parent, 'child.txt'));
  const other = seen(add(dir, 'other.txt'));
  rmSync(parent, { recursive: true });
  writeFileSync(parent, 'now a file');
  rmSync(other.path);
  assert.deepEqual(await ledgerOf([child, other]).run(), ['r0', 'r1']);
}));

test('a file that changed during the read is stale', () => inFolder(async dir => {
  assert.deepEqual(await ledgerOf([{ ...seen(add(dir, 'a.txt')), changedDuringRead: true }]).run(), ['r0']);
}));

// Gabi's case: the row is older than recorded versions, so its own time is the only evidence.
test('without a version, a change after the row\'s time marks it: a legacy row and a pending stat alike', () => inFolder(async dir => {
  const path = join(dir, 'IMG_2052.jpg');
  writeFileSync(path, 'old image');
  await sleep(20);
  const legacy = ledgerOf([undefined], { r0: { path, kind: 'read' } });
  const pending = ledgerOf([{ path, kind: 'read' }]);
  const listing = ledgerOf([{ path: dir, kind: 'list' }]);
  for (const rows of [legacy, pending, listing]) assert.deepEqual(await rows.run(), []);
  await sleep(20);
  writeFileSync(path, 'new image');
  assert.deepEqual(await legacy.run(), ['r0']);
  assert.deepEqual(await pending.run(), ['r0']);
}));

test('without a version, a new entry after the row\'s time marks the read and the listing', () => inFolder(async dir => {
  const path = join(dir, 'a.txt');
  writeFileSync(path, 'a');
  await sleep(20);
  const read = ledgerOf([{ path, kind: 'read' }]);
  const listing = ledgerOf([{ path: dir, kind: 'list' }]);
  await sleep(20);
  writeFileSync(join(dir, 'b.txt'), 'b');
  assert.deepEqual(await read.run(), ['r0']);
  assert.deepEqual(await listing.run(), ['r0']);
}));

test('a row that names no file is never judged', () => inFolder(async dir => {
  add(dir, 'a.txt');
  assert.deepEqual(await ledgerOf([undefined, undefined]).run(), []);
}));

test('many other rows do not evict an older read', () => inFolder(async dir => {
  const path = add(dir, 'file.txt');
  const first = seen(path);
  writeFileSync(path, 'changed content');
  assert.deepEqual(await ledgerOf([first, ...Array.from({ length: 250 }, () => undefined)]).run(), ['r0']);
}));

test('stale notice stops when a rebuild applies the mark', async () => {
  const { ledgerSetup } = await import('./ledger-fixture.ts');
  const h = ledgerSetup();
  try {
    const row = h.ledger.record(h.tom.id, 'main', { kind: 'tool', title: 'read', tokens: 10, ref: 'item:read' });
    const warning = 'The file /tmp/example changed; open it again.';
    h.ledger.mark(h.tom.id, 'main', [{ itemId: row.itemId, state: 'condensed', by: 'stale', reason: 'file changed', condensed: warning }]);
    // No rebuilt() call: the rebuild was blocked and the old session remains.
    assert.equal(pendingStaleNotice(h.ledger, h.tom.id, 'main'), `## Files changed since I read them\n${warning}`);
    h.ledger.rebuilt(h.tom.id, 'main', row.order);
    assert.equal(pendingStaleNotice(h.ledger, h.tom.id, 'main'), undefined);
  } finally { h.cleanup(); }
});
