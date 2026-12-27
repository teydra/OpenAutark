// Which stored files the notes name (runtime/knowledge/memory-blobs.ts) and when that can be trusted (blob-record.ts). The clean-up
// of old tool answers deletes a file because no note names it, so each note that is missed may cost a file somebody still needs.
// Here: notes and folders that were renamed or came from elsewhere, with the app closed and running; a pass that has not ended; a
// note that cannot be read or changes meanwhile; reports that got lost; large notes and other encodings. Real files, a real
// database and the real clean-up; what the system reports is given by hand, as Windows does it: only the folder's own name.
// Owns: these assertions only. Never: a real company folder.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, renameSync, rmSync, utimesSync, writeFileSync, type FSWatcher } from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { NamedFiles } from '../../../src/runtime/files/named.ts';
import { NEWEST_RUNS, outputCleanup } from '../../../src/runtime/files/output-cleanup.ts';
import type { OutputRemoval } from '../../../src/runtime/files/output-retirement.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { KEEP_MS, outputName } from '../../../src/runtime/files/tool-outputs.ts';
import { NoteIds, noteBlobs, scanChanged, SLACK_MS, SMALL_FILE_BYTES } from '../../../src/runtime/knowledge/memory-blobs.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { REARM_MS, RootWatcher, type WatchFn } from '../../../src/runtime/root/watcher.ts';
import { ManualClock, MemoryLogger } from '../fakes.ts';
import { memoryDb, tempDir } from '../store/helpers.ts';

const LATER = Number.MAX_SAFE_INTEGER;
const UNREAD = 'memory: a note could not be read; old tool outputs wait until it can';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

function fakeWatch() {
  let listener: ((event: string, name: string | null) => void) | undefined;
  let current: EventEmitter | undefined;
  const watch: WatchFn = (_target, _options, onEvent) => {
    listener = onEvent;
    current = Object.assign(new EventEmitter(), { close: () => { listener = undefined; } });
    return current as unknown as FSWatcher;
  };
  return { watch, report: (name: string | null) => listener?.('rename', name), fail: () => current?.emit('error', new Error('EPERM')) };
}

function world(t: TestContext) {
  const temp = tempDir('wf-notes-');
  const db = memoryDb();
  const clock = new ManualClock(Date.now() - 2 * KEEP_MS);
  const log = new MemoryLogger();
  const root = path.join(temp.dir, 'memory');
  mkdirSync(root);
  const settingsFile = path.join(temp.dir, 'settings.json');
  const blobs = new Blobs({ db, blobs: path.join(temp.dir, 'blobs'), clock, log });
  const apps: Array<() => void> = [];
  t.after(() => { for (const close of apps) close(); db.close(); temp.cleanup(); });
  let seq = 0;
  const run = (id: string) => {
    db.run('INSERT INTO runs (id, agent_id, trigger, status, started_at) VALUES (?, ?, ?, ?, ?)', [id, 'ag_a', 'message', 'done', clock.now() + ++seq]);
    return id;
  };
  /** The stored full text of a tool answer, as the journal knows it; its id. */
  const answer = async (text: string) => {
    const item = `ri_${++seq}`;
    db.run('INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [item, run(`run_${seq}`), seq, 'tool_result', 'shell.exec', JSON.stringify({ callId: 'call_1', output: 'the beginning' }), clock.now()]);
    const { id } = await blobs.putOutput(Buffer.from(text), outputName('shell.exec'), item);
    db.run("UPDATE run_items SET data = json_set(data, '$.outputBlob', ?) WHERE id = ?", [id, item]);
    return id;
  };
  const at = (rel: string) => path.join(root, ...rel.split('/'));
  const note = (rel: string, text: string | Buffer) => { mkdirSync(path.dirname(at(rel)), { recursive: true }); writeFileSync(at(rel), text); };
  /** The answers so far are old now. The next pass counts as begun at this moment, so that to the one after it, all written before is unchanged. */
  const aged = async () => {
    await sleep(30); // file times can be coarser than the clock
    clock.set(Date.now() + SLACK_MS);
    for (let i = 0; i < NEWEST_RUNS; i++) run(`run_new_${++seq}`);
    await sleep(30);
  };
  /** Starts the app: `read` ends with its first pass. */
  const open = (options: { watch?: false } = {}) => {
    const fake = fakeWatch();
    const watcher = new RootWatcher({ root: temp.dir, clock, log, watch: options.watch ?? fake.watch, recursive: true, debounceMs: 60_000, maxWaitMs: 60_000 }); // only flush() hands over
    watcher.start();
    const notes = new KnowledgeStore({ db, clock, log, root });
    const read = notes.startMemory(watcher);
    const cleanup = outputCleanup({
      db, clock, log, settingsFile, forget: () => {}, notesKnown: () => notes.notesKnown(), keepsAll: () => false,
      files: { remove: (id: string, output: OutputRemoval) => blobs.remove(id, output) },
    });
    const close = () => { notes.stopMemory(); watcher.stop(); };
    apps.push(close);
    return {
      notes, read, close, fail: fake.fail,
      report: (...names: Array<string | null>) => { for (const name of names) fake.report(name && `memory/${name}`); },
      clean: () => cleanup.run(LATER),
      /** Hands over what was reported and waits for the reading, a few times at most; whether the notes are known then. */
      known: async () => {
        for (let i = 0; i < 5 && !notes.notesKnown(); i++) { watcher.flush(); await notes.notesSettled(); }
        return notes.notesKnown();
      },
    };
  };
  /** The recorded notes, each with the ids it names. */
  const rows = () => Object.fromEntries(db.all<{ key: string; value: string }>("SELECT key, value FROM kv WHERE ns = 'memory.blobs' ORDER BY key")
    .map(({ key, value }) => [key, value.split(' ').slice(1).join(' ')]));
  const scanned = () => db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'memory.blobs-scanned'")?.value;
  /** Whether the reading of all that names a file finds it. */
  const names = async (id: string) => {
    const named = new NamedFiles(db, settingsFile);
    try { return await named.read(clock, LATER, async () => {}) && named.has(id); } finally { await named.close(async () => {}); }
  };
  const kept = (id: string) => existsSync(blobs.path(id)) && Boolean(blobs.get(id));
  return { temp, db, clock, log, root, answer, at, note, aged, open, rows, scanned, names, kept };
}

/** From now on `act` stands between this note and whoever reads it; the answer takes it away again. */
function onRead(t: TestContext, file: string, act: (read: () => Promise<string | Buffer>) => Promise<string | Buffer>): () => void {
  const real = fsp.readFile;
  const mock = t.mock.method(fsp, 'readFile', (...args: Parameters<typeof real>) => (args[0] === file ? act(() => real(...args)) : real(...args)));
  const off = () => { mock.mock.restore(); syncBuiltinESMExports(); };
  t.after(off);
  syncBuiltinESMExports();
  return off;
}

const NOTE = 'topics/build/deep/log.md';
const RENAMED = [
  { what: 'folder', from: 'topics/build', to: 'topics/release', then: 'topics/release/deep/log.md' },
  { what: 'note', from: NOTE, to: 'topics/build/deep/record.md', then: 'topics/build/deep/record.md' },
];

for (const { what, from, to, then } of RENAMED) {
  test(`a ${what} renamed while the app was closed: the file the note names stays, and one nobody names goes`, async (t) => {
    const w = world(t);
    const [named, nobody] = [await w.answer('named in a note'), await w.answer('named by nobody')];
    w.note(NOTE, `The full log: ${named}.`);
    await w.aged();
    const before = w.open();
    await before.read;
    assert.deepEqual(w.rows(), { [NOTE]: named });
    before.close();

    renameSync(w.at(from), w.at(to));
    const app = w.open();
    await app.read;
    assert.deepEqual(w.rows(), { [then]: named }, 'recorded at its new place, and only there');
    assert.ok(await w.names(named));
    assert.equal(await app.clean(), 1);
    assert.ok(w.kept(named));
    assert.ok(!w.kept(nobody));
  });

  test(`a ${what} renamed while the app was closed, after the PC's clock had run ahead: it is read at its new place all the same`, async (t) => {
    const w = world(t);
    const named = await w.answer('named in a note');
    w.note(NOTE, `The full log: ${named}.`);
    await w.aged();
    w.clock.advance(60 * 60_000); // the first pass is noted an hour ahead of every time the disk writes
    const before = w.open();
    await before.read;
    before.close();

    renameSync(w.at(from), w.at(to)); // so its new times are older than that pass, and only the empty place says that something happened
    w.clock.advance(1000);
    const app = w.open();
    await app.read;
    assert.deepEqual(w.rows(), { [then]: named });
    assert.equal(await app.clean(), 0);
    assert.ok(w.kept(named));
  });

  test(`a ${what} renamed while the app runs: nothing goes until its new place is read, then only what nobody names`, async (t) => {
    const w = world(t);
    const [named, nobody] = [await w.answer('named in a note'), await w.answer('named by nobody')];
    w.note(NOTE, `The full log: ${named}.`);
    await w.aged();
    const app = w.open();
    assert.ok(await app.known());

    renameSync(w.at(from), w.at(to));
    app.report(from, to);
    assert.equal(app.notes.notesKnown(), false, 'reported, but not read yet');
    assert.equal(await app.clean(), 0);
    assert.ok(w.kept(nobody));
    assert.ok(await app.known());
    assert.deepEqual(w.rows(), { [then]: named }, 'recorded at its new place, and only there');
    assert.ok(await w.names(named));
    assert.equal(await app.clean(), 1);
    assert.ok(w.kept(named));
    assert.ok(!w.kept(nobody));
  });
}

for (const running of [false, true]) {
  test(`a folder that came from elsewhere ${running ? 'while the app runs' : 'while the app was closed'} is read, though its notes keep their old times`, async (t) => {
    const w = world(t);
    const named = await w.answer('named in a note');
    const elsewhere = path.join(w.temp.dir, 'elsewhere');
    mkdirSync(path.join(elsewhere, 'deep'), { recursive: true });
    writeFileSync(path.join(elsewhere, 'deep', 'log.md'), `The full log: ${named}.`);
    w.note('topics/other.md', 'Names no file.');
    await w.aged();
    let app = w.open();
    assert.ok(await app.known());
    assert.deepEqual(w.rows(), {});

    if (!running) app.close();
    renameSync(elsewhere, w.at('topics/build'));
    if (running) app.report('topics/build', 'topics');
    else app = w.open();
    assert.ok(await app.known());
    assert.deepEqual(w.rows(), { [NOTE]: named });
    assert.equal(await app.clean(), 0);
    assert.ok(w.kept(named));
  });
}

test('a note put back from a copy that keeps its old time while the app was closed is read', async (t) => {
  const w = world(t);
  const [first, second] = [await w.answer('named at first'), await w.answer('named in the copy')];
  w.note(NOTE, `The full log: ${first}.`);
  utimesSync(w.at(NOTE), 1000, 1000);
  await w.aged();
  const before = w.open();
  await before.read;
  before.close();

  writeFileSync(w.at(NOTE), `The full log: ${second}.`);
  utimesSync(w.at(NOTE), 1000, 1000);
  const app = w.open();
  await app.read;
  assert.deepEqual(w.rows(), { [NOTE]: second });
  assert.equal(await app.clean(), 1);
  assert.ok(w.kept(second) && !w.kept(first));
});

test('a note deleted while the app runs no longer holds its file', async (t) => {
  const w = world(t);
  const named = await w.answer('named in a note');
  w.note(NOTE, `The full log: ${named}.`);
  await w.aged();
  const app = w.open();
  assert.ok(await app.known());
  rmSync(w.at(NOTE));
  app.report(NOTE);
  assert.ok(await app.known());
  assert.deepEqual(w.rows(), {});
  assert.equal(await app.clean(), 1);
  assert.ok(!w.kept(named));
});

test('asked before the first pass has ended nothing goes', async (t) => {
  const w = world(t);
  const [named, nobody] = [await w.answer('named in a note'), await w.answer('named by nobody')];
  w.note(NOTE, `The full log: ${named}.`);
  await w.aged();
  const held = Promise.withResolvers<void>();
  onRead(t, w.at(NOTE), async (read) => { await held.promise; return read(); });
  const app = w.open();
  assert.equal(await app.clean(), 0);
  assert.ok(w.kept(named) && w.kept(nobody));
  held.resolve();
  await app.read;
  assert.equal(await app.clean(), 1);
  assert.ok(w.kept(named));
  assert.ok(!w.kept(nobody));
});

test('a note that cannot be read holds everything and keeps its row; once it can be read the clean-up goes on', async (t) => {
  const w = world(t);
  const [first, second, nobody] = [await w.answer('named at first'), await w.answer('named since'), await w.answer('named by nobody')];
  w.note(NOTE, `The full log: ${first}.`);
  await w.aged();
  const before = w.open();
  await before.read;
  before.close();
  const since = w.scanned();
  assert.ok(since);

  w.note(NOTE, `The full log is another one now: ${second}.`);
  w.clock.advance(1000);
  const off = onRead(t, w.at(NOTE), async () => { throw Object.assign(new Error('EBUSY: another program holds it'), { code: 'EBUSY' }); });
  const app = w.open();
  await app.read;
  assert.equal(w.scanned(), since, 'the next pass looks from the same time on');
  assert.deepEqual(w.rows(), { [NOTE]: first });
  assert.equal(await app.known(), false);
  assert.equal(await app.clean(), 0);
  assert.ok(w.kept(first) && w.kept(second) && w.kept(nobody));
  assert.ok(w.log.entries.some((entry) => entry.message === UNREAD && entry.data?.file === NOTE), 'the log names it');

  off();
  assert.ok(await app.known());
  assert.notEqual(w.scanned(), since);
  assert.deepEqual(w.rows(), { [NOTE]: second });
  assert.equal(await app.clean(), 2);
  assert.ok(w.kept(second));
});

test('the system lost track of the changes: nothing goes until all was looked through again', async (t) => {
  const w = world(t);
  const [named, nobody] = [await w.answer('named in a note'), await w.answer('named by nobody')];
  await w.aged();
  const app = w.open();
  assert.ok(await app.known());
  w.note(NOTE, `The full log: ${named}.`);
  app.report(null);
  assert.equal(await app.clean(), 0);
  assert.ok(w.kept(nobody));
  assert.ok(await app.known());
  assert.deepEqual(w.rows(), { [NOTE]: named });
  assert.equal(await app.clean(), 1);
  assert.ok(w.kept(named));
});

test('the watch broke: nothing goes until it stands again and all was looked through', async (t) => {
  const w = world(t);
  const [named, nobody] = [await w.answer('named in a note'), await w.answer('named by nobody')];
  await w.aged();
  const app = w.open();
  assert.ok(await app.known());
  app.fail();
  w.note(NOTE, `The full log: ${named}.`); // nobody reports it
  assert.equal(await app.known(), false);
  assert.equal(await app.clean(), 0);
  assert.ok(w.kept(named) && w.kept(nobody));
  w.clock.advance(REARM_MS + 1);
  assert.equal(await app.clean(), 0, 'it stands again, but what came meanwhile is not read yet');
  assert.ok(await app.known());
  assert.equal(await app.clean(), 1);
  assert.ok(w.kept(named));
});

test('where the system reports no changes at all nothing goes', async (t) => {
  const w = world(t);
  const nobody = await w.answer('named by nobody');
  await w.aged();
  const app = w.open({ watch: false });
  await app.read;
  assert.equal(await app.known(), false);
  assert.equal(await app.clean(), 0);
  assert.ok(w.kept(nobody));
});

test('stopped in the middle of a pass it writes nothing more', async (t) => {
  const w = world(t);
  w.note(NOTE, `The full log: ${sha('a log')}.`);
  const [held, reached] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  onRead(t, w.at(NOTE), async (read) => { reached.resolve(); await held.promise; return read(); });
  const app = w.open();
  await reached.promise;
  app.close();
  held.resolve();
  await app.read;
  assert.deepEqual(w.rows(), {});
  assert.equal(w.scanned(), undefined);
  assert.equal(app.notes.notesKnown(), false);
});

test('a note that is written while a pass reads it: the newer text counts; one that never rests is said to be unread', async (t) => {
  const w = world(t);
  const [older, newer] = [sha('older'), sha('newer')];
  w.note(NOTE, `The full log: ${older}.`);
  let writes = 0, most = 1;
  onRead(t, w.at(NOTE), async (read) => {
    const text = await read();
    if (writes < most) { const now = `${'Again. '.repeat(++writes)}The full log: ${newer}.`; w.note(NOTE, now); noteBlobs(w.db, NOTE, now, 1); }
    return text;
  });
  assert.equal(await scanChanged(w.db, w.root, Date.now()), true);
  assert.deepEqual(w.rows(), { [NOTE]: newer });
  const since = w.scanned();
  most = LATER;
  assert.equal(await scanChanged(w.db, w.root, Date.now() + 1000), false);
  assert.equal(w.scanned(), since);
});

test('the whole memory folder is away: that says nothing about its notes, their rows stay', async (t) => {
  const w = world(t);
  const id = sha('a log');
  w.note(NOTE, `The full log: ${id}.`);
  assert.equal(await scanChanged(w.db, w.root, Date.now()), true);
  renameSync(w.root, path.join(w.temp.dir, 'away'));
  assert.equal(await scanChanged(w.db, w.root, Date.now() + 1000), false);
  assert.deepEqual(w.rows(), { [NOTE]: id });
});

test('UTF-16 and UTF-32 notes in either byte order keep a link beside a full-width space across any split', () => {
  const id = sha('wide link');
  const little = Buffer.from('漢字/files/' + id + '\u3000next', 'utf16le');
  const wide = Buffer.alloc(little.length * 2);
  for (let i = 0; i < little.length; i += 2) wide.writeUInt32LE(little.readUInt16LE(i), i * 2);
  for (const bytes of [little, Buffer.from(little).swap16(), wide, Buffer.from(wide).swap32()]) {
    const hash = createHash('sha256').update(bytes).digest('hex');
    for (let split = 0; split <= bytes.length; split++) {
      const note = new NoteIds();
      note.add(bytes.subarray(0, split));
      note.add(bytes.subarray(split));
      assert.deepEqual(note.verified(hash), [id], 'split at byte ' + split);
    }
  }
});

test('large notes and other encodings count too', async (t) => {
  const w = world(t);
  const [border, end, wide] = [sha('over a border'), sha('at the end'), sha('two bytes a letter')];
  const large = Buffer.alloc(SMALL_FILE_BYTES + 100_000, ' ');
  large.write('_' + border + '_', 64 * 1024 - 31); // a large note is read in pieces of 64 KB
  large.write(end, large.length - 64);
  w.note('company/large.md', large);
  w.note('company/wide.md', Buffer.from(`\ufeff# Log\nThe full log: _${wide}_.`, 'utf16le'));
  assert.equal(await scanChanged(w.db, w.root, Date.now()), true);
  assert.deepEqual(w.rows(), { 'company/large.md': `${border} ${end}`, 'company/wide.md': wide });
});
