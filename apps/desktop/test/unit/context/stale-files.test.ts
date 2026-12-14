import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync, utimesSync, rmSync, statSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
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
let threads = 0;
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
  const thread = `main-${++threads}`; // a folder already named stays quiet per thread
  const notes: string[] = [];
  // Marked rows, then 'folder' when the turn gets a changed-folder line (the read itself is kept).
  const run = async (log?: { warn(line: string): void }) => {
    marks.length = 0;
    const { folders } = await markStaleFileReads(ledger, 'agent', thread, log);
    if (folders) notes.push(folders);
    return [...marks.map(m => m.itemId).sort(), ...(folders ? ['folder'] : [])];
  };
  return { run, marks, notes };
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
  // It stands where the old result stood: it says the call did return the content, or the model takes back right answers.
  assert.match(marks[0].condensed!, /that read returned its content; what I said from it was right for that version/);
  assert.match(marks[0].condensed!, /changed afterwards.*out of date\. I open it again/);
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

test('a file under a new name keeps the old read and names its folder', () => inFolder(async dir => {
  const { run, notes } = ledgerOf([seen(add(dir, 'offer.pdf'))]);
  assert.deepEqual(await run(), []);
  add(dir, 'offer-v2.pdf');
  assert.deepEqual(await run(), ['folder'], 'the copy of offer.pdf is still exact: no mark, one line for the folder');
  assert.match(notes[0], /^## Folders changed since I read files in them\n- .* changed at .*: .*My copies of offer\.pdf are still exactly what those files say.*I list the folder/);
  assert.deepEqual(await run(), ['folder'], 'stands while the folder is unlisted; the session record says it once');
  await sleep(20);
  add(dir, 'offer-v3.pdf');
  assert.deepEqual(await run(), ['folder'], 'a further change keeps being named');
}));

test('an own write, then a new file within the same second, is still seen', () => inFolder(async dir => {
  const first = seen(add(dir, 'a.txt'));
  const mine = join(dir, 'mine.txt');
  const before = version(dir);
  writeFileSync(mine, 'mine');
  const rows = ledgerOf([first, { ...seen(mine, 'write'), parentBefore: before }]);
  assert.deepEqual(await rows.run(), []);
  await sleep(20);
  writeFileSync(join(dir, 'external.txt'), 'external');
  assert.deepEqual(await rows.run(), ['folder']);
}));

test('a proven own write moves the folder baseline', () => inFolder(async dir => {
  const first = seen(add(dir, 'a.txt'));
  const before = version(dir);
  const added = add(dir, 'write.txt');
  const later = { ...seen(added, 'write'), parentBefore: before };
  assert.deepEqual(await ledgerOf([first, later]).run(), []);
}));

test('a later read of another file in the folder does not hide a new entry', () => inFolder(async dir => {
  const notes = add(dir, 'notes.txt');
  const scan = seen(add(dir, 'scan0007.jpg'));
  add(dir, 'scan0008.jpg');
  const listing = seen(dir, 'list');
  assert.deepEqual(await ledgerOf([scan, seen(notes)]).run(), ['folder']);
  add(dir, 'scan0009.jpg');
  assert.deepEqual(await ledgerOf([listing, seen(notes)]).run(), ['r0']);
}));

test('outside addition before my write or listing is never absorbed', () => inFolder(async dir => {
  const first = seen(add(dir, 'a.txt'));
  add(dir, 'outside.txt');
  const before = version(dir);
  const mine = add(dir, 'mine.txt');
  const write = { ...seen(mine, 'write'), parentBefore: before };
  assert.deepEqual(await ledgerOf([first, write]).run(), ['folder']);
  assert.deepEqual(await ledgerOf([first, seen(dir, 'list')]).run(), [], 'a current listing already shows the outside file');
  assert.deepEqual(await ledgerOf([first, seen(mine, 'write')]).run(), ['folder']);
}));

test('a read already marked stale is not marked a second time', () => inFolder(async dir => {
  const first = seen(add(dir, 'a.txt'));
  writeFileSync(first.path, 'changed content');
  const row = { itemId: 'once', state: 'keep', createdAt: Date.now(), fileObservation: first };
  let count = 0;
  const ledger = { items: () => [row], fileCalls: () => [], mark: () => { count++; row.state = 'condensed'; } } as unknown as ContextLedger;
  assert.equal((await markStaleFileReads(ledger, 'once-agent', 'main')).marked, 1);
  assert.equal((await markStaleFileReads(ledger, 'once-agent', 'main')).marked, 0);
  assert.equal(count, 1);
}));

test('an own write before a read is not the read\'s baseline', () => inFolder(async dir => {
  const write = seen(add(dir, 'mine.txt'), 'write');
  const read = seen(add(dir, 'a.txt'));
  assert.deepEqual(await ledgerOf([write, read]).run(), []);
}));

test('observations in another folder do not move the baseline', () => inFolder(async dir => {
  const sub = join(dir, 'sub');
  mkdirSync(sub);
  const first = seen(add(dir, 'a.txt'));
  add(dir, 'external.txt');
  assert.deepEqual(await ledgerOf([first, seen(add(sub, 'b.txt'), 'write'), seen(sub, 'list')]).run(), ['folder']);
}));

test('a hidden or nested own write still moves the baseline; hidden and nested reads are not marked', () => inFolder(async dir => {
  const path = add(dir, 'a.txt');
  const first = seen(path);
  const before = version(dir);
  const write = { ...seen(add(dir, 'mine.txt'), 'write'), parentBefore: before };
  assert.deepEqual(await ledgerOf([first, { state: 'hidden', fileObservation: write }]).run(), []);
  assert.deepEqual(await ledgerOf([first, { nested: true, fileObservation: write }]).run(), []);
  writeFileSync(path, 'changed content');
  assert.deepEqual(await ledgerOf([{ state: 'hidden', fileObservation: first }, { nested: true, fileObservation: first }]).run(), []);
}));

test('a new folder entry after an own write marks an older listing', () => inFolder(async dir => {
  const listing = seen(dir, 'list');
  const before = version(dir);
  const write = { ...seen(add(dir, 'a.txt'), 'write'), parentBefore: before };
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

test('without a version, a new entry after the row\'s time names the read\'s folder and marks the listing', () => inFolder(async dir => {
  const path = join(dir, 'a.txt');
  writeFileSync(path, 'a');
  await sleep(20);
  const read = ledgerOf([{ path, kind: 'read' }]);
  const listing = ledgerOf([{ path: dir, kind: 'list' }]);
  await sleep(20);
  writeFileSync(join(dir, 'b.txt'), 'b');
  assert.deepEqual(await read.run(), ['folder']);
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

test('a timed-out check leaves unanswered rows unmarked, logs one line and asks them first next turn', () => inFolder(async dir => {
  const quick = add(dir, 'quick.txt'), slow = add(dir, 'slow.txt');
  const rows = ledgerOf([seen(quick), seen(slow)]);
  writeFileSync(quick, 'quick changed');
  writeFileSync(slow, 'slow changed');
  const real = fsPromises.stat;
  const asked: string[] = [], lines: string[] = [];
  const log = { warn: (line: string) => { lines.push(line); } };
  let answer = () => {};
  const held = new Promise<void>(resolve => { answer = resolve; });
  const stat = (hang: boolean) => {
    fsPromises.stat = (async (path: string) => {
      asked.push(path);
      if (hang && path === slow) await held;
      return real(path);
    }) as typeof real;
    syncBuiltinESMExports();
  };
  try {
    stat(true);
    assert.deepEqual(await rows.run(log), ['r0']);
    answer(); // the late answer arrives after the check returned
    await sleep(20);
    assert.deepEqual(rows.marks.map(m => m.itemId), ['r0']);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^stale check timed out after \d+ ms, 2 of 3 checked$/);
    asked.length = 0;
    stat(false);
    assert.deepEqual(await rows.run(log), ['r0', 'r1']);
    assert.equal(asked[0], slow);
    assert.equal(lines.length, 1);
  } finally { fsPromises.stat = real; syncBuiltinESMExports(); }
}));

/** stat() answers `answers` times, then stays open for the paths `hangs` names; no `answers`: the real one again. */
function statAnswers(real: typeof fsPromises.stat, answers?: number, hangs: (path: string) => boolean = () => true): void {
  let asked = 0;
  fsPromises.stat = answers === undefined ? real : (async (path: string) => {
    if (hangs(path) && asked++ >= answers) await new Promise(() => {});
    return real(path);
  }) as typeof real;
  syncBuiltinESMExports();
}

test('checks that time out turn after turn still reach every row: each turn goes on where the last stopped', () => inFolder(async dir => {
  const paths = Array.from({ length: 20 }, (_, i) => add(dir, `${i}.txt`));
  const rows = ledgerOf(paths.map(path => seen(path)));
  for (const path of paths) writeFileSync(path, 'changed content');
  const real = fsPromises.stat;
  const marked = new Set<string>();
  try {
    for (let turn = 1; turn <= 4; turn++) {
      statAnswers(real, 6);
      const found = await rows.run();
      assert.ok(found.length >= 5, `turn ${turn} applies what it found`);
      for (const id of found) marked.add(id);
    }
    assert.equal(marked.size, 20);
  } finally { statAnswers(real); }
}));

test('hung paths that hold every worker do not keep the others from being checked', () => inFolder(async dir => {
  const healthy = add(dir, 'healthy.txt');
  const hung = Array.from({ length: 9 }, (_, i) => add(dir, `hung-${i}.txt`)); // newest first: they head the queue
  const rows = ledgerOf([seen(healthy), ...hung.map(path => seen(path))]);
  writeFileSync(healthy, 'changed content');
  const real = fsPromises.stat;
  const marked = new Set<string>();
  try {
    statAnswers(real, 0, path => path.includes('hung-') || path === dir);
    for (let turn = 1; turn <= 3; turn++) for (const id of await rows.run()) marked.add(id);
    assert.ok(marked.has('r0'));
  } finally { statAnswers(real); }
}));

test('a folder that answered is judged although its file did not', () => inFolder(async dir => {
  const path = add(dir, 'offer.pdf');
  const rows = ledgerOf([seen(path)]);
  add(dir, 'offer-v2.pdf');
  const real = fsPromises.stat;
  try {
    statAnswers(real, 0, asked => asked === path);
    assert.deepEqual(await rows.run(), ['folder']);
    assert.equal(rows.marks.length, 0);
  } finally { statAnswers(real); }
}));

test('a versions row has no title, condensed text or body to leak', async () => {
  const { ledgerSetup } = await import('./ledger-fixture.ts');
  const h = ledgerSetup();
  try {
    h.ourCall(h.turn(), 'files.list', { path: 'read sk-abcdefgh123' }, 'body sk-abcdefgh123');
    await h.journal.settled();
    const [row] = h.ledger.items(h.tom.id, 'main');
    assert.equal(row.kind, 'tool');
    h.ledger.mark(h.tom.id, 'main', [{ itemId: row.itemId, state: 'condensed', by: 'stale', reason: 'why sk-abcdefgh123', condensed: 'words sk-abcdefgh123' }]);
    const [versions] = h.ledger.items(h.tom.id, 'main', { fields: 'versions' });
    assert.deepEqual(Object.keys(versions).sort(), ['createdAt', 'fileObservation', 'itemId', 'kind', 'nested', 'state']);
    assert.doesNotMatch(JSON.stringify(versions), /sk-|words|body|read/);
  } finally { h.cleanup(); }
});

test('stale notice stops when a rebuild applies the mark', async () => {
  const { ledgerSetup } = await import('./ledger-fixture.ts');
  const h = ledgerSetup();
  try {
    h.ourCall(h.turn(), 'files.list', { path: 'read sk-abcdefgh123' }, 'body sk-abcdefgh123');
    await h.journal.settled();
    const [row] = h.ledger.items(h.tom.id, 'main');
    assert.equal(row.kind, 'tool');
    const warning = 'The file /tmp/sk-abcdefgh123 changed; open it again.';
    const shown = 'The file /tmp/secret://key changed; open it again.'; // the path of the notice is redacted on the way out
    h.ledger.mark(h.tom.id, 'main', [{ itemId: row.itemId, state: 'condensed', by: 'stale', reason: 'file changed', condensed: warning }]);
    // No rebuilt() call: the rebuild was blocked and the old session remains.
    assert.equal(pendingStaleNotice(h.ledger, h.tom.id, 'main'), `## Files changed since I read them\n${shown}`);
    h.ledger.rebuilt(h.tom.id, 'main', h.ledger.projection(h.tom.id, 'main'));
    assert.equal(pendingStaleNotice(h.ledger, h.tom.id, 'main'), undefined);
  } finally { h.cleanup(); }
});

test('a stale observation delayed by stat may not replace a newer hide, condensation or pin', () => inFolder(async dir => {
  const { ledgerSetup } = await import('./ledger-fixture.ts');
  const h = ledgerSetup();
  try {
    const run = h.turn();
    for (let i = 1; i <= 4; i++) h.ourCall(run, 'files.read', { path: join(dir, `missing-${i}`) }, 'body');
    h.done(run);
    await h.journal.settled();
    const { ledger, tom, db } = h;
    const pending = markStaleFileReads(ledger, tom.id, 'main');
    const ids = ledger.items(tom.id, 'main').map(row => row.itemId);
    assert.equal(ids.length, 4);
    ledger.mark(tom.id, 'main', [
      { itemId: ids[0], by: 'fold', state: 'hidden', reason: 'later' },
      { itemId: ids[1], by: 'fold', state: 'condensed', condensed: 'my words', reason: 'later' },
      { itemId: ids[2], by: 'restore', state: 'keep', keep: true, reason: 'later' },
    ]);
    const result = await pending;
    assert.equal(result.marked, 1, 'only the unchanged fourth row');
    const rows = db.all('SELECT state, applied, marked_by, condensed FROM context_items ORDER BY "order"');
    assert.deepEqual(rows.map(row => [row.state, row.applied, row.marked_by]), [
      ['hidden', 'keep', 'fold'], ['condensed', 'keep', 'fold'], ['keep', 'keep', 'restore'], ['condensed', 'keep', 'stale'],
    ]);
    assert.equal(rows[1].condensed, 'my words');
    assert.doesNotMatch(pendingStaleNotice(ledger, tom.id, 'main')!, /missing-[123]/);
    assert.equal(ledger.foldPending(tom.id, 'main'), true);
  } finally { h.cleanup(); h.db.close(); }
}));

test('a late folder notice may not reveal the file name of a now hidden read', () => inFolder(async dir => {
  const read = { itemId: 'f1', state: 'keep', createdAt: Date.now(), fileObservation: seen(add(dir, 'private.txt')) };
  const ledger = { items: () => [{ ...read }], mark: () => assert.fail('not stale') } as unknown as ContextLedger;
  add(dir, 'other');
  assert.match((await markStaleFileReads(ledger, 'fixture', 'main')).folders!, /private\.txt/);
  const pending = markStaleFileReads(ledger, 'fixture', 'main');
  read.state = 'hidden';
  assert.equal((await pending).folders, undefined);
}));
