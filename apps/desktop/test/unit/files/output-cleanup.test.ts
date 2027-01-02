// 16.1.16 (24.12.2026): the stored full texts of old tool answers go by themselves (runtime/files/output-cleanup.ts), and only
// they: a file somebody stored, sent or named stays whatever wrote it. Here: which files are outputs at all (tool-outputs.ts),
// every way one can still be needed (named.ts and the journal rows), what a round does when it is stopped, repeated or finds a
// file gone or locked, and that no other device is told. Real files, a real database, a clock that stands still.
// Owns: these assertions only. Never: a real company folder.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { wholeOutput } from '../../../src/runtime/context/items.ts';
import { finalizeOutput } from '../../../src/runtime/tools/outputs.ts';
import { AGAIN_MS, NEWEST_RUNS, outputCleanup, UNSEEN_MS } from '../../../src/runtime/files/output-cleanup.ts';
import { isOutput, KEEP_MS, outputName, outputsKnown, readJournal } from '../../../src/runtime/files/tool-outputs.ts';
import { NamedFiles } from '../../../src/runtime/files/named.ts';
import type { OutputRemoval } from '../../../src/runtime/files/output-retirement.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { withMediaHook } from '../../../src/runtime/media/hook.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { noteBlobs } from '../../../src/runtime/knowledge/memory-blobs.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { MOVED_TEXT } from '../../../src/runtime/splits/handover.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';
import { createDataLifecycle } from '../../../src/runtime/compose/data-lifecycle.ts';
import { EVERY_MS } from '../../../src/runtime/compose/quiet-cleanup.ts';
import type { RuntimeServices, SecretService } from '../../../src/runtime/contracts.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { ManualClock, MemoryLogger } from '../fakes.ts';
import { memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 24, 12);
const LATER = Number.MAX_SAFE_INTEGER;
const bytes = (text: string) => new TextEncoder().encode(text);
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

function world(t: TestContext, db: Db = memoryDb()) {
  const temp = tempDir('wf-outputs-');
  t.after(() => { try { db.close(); } catch { /* a test closed it */ } temp.cleanup(); });
  const clock = new ManualClock(NOW);
  const log = new MemoryLogger();
  const blobs = new Blobs({ db, blobs: path.join(temp.dir, 'blobs'), clock, log });
  const settingsFile = path.join(temp.dir, 'settings.json');
  const files = { remove: (id: string, output: OutputRemoval) => blobs.remove(id, output) };
  const deps = { db, clock, log, files, settingsFile, forget: (id: string) => new Feed(db, () => clock.now()).forget('files', id), notesKnown: () => true, keepsAll: () => false };
  let seq = 0;
  const run = (id: string, more: { status?: string; split?: string; agent?: string; source?: string } = {}) => {
    db.run('INSERT INTO runs (id, agent_id, trigger, status, started_at, split_id, source) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, more.agent ?? 'ag_a', 'message', more.status ?? 'done', clock.now() + ++seq, more.split ?? null, more.source ?? null]);
    return id;
  };
  /** Turns after everything so far, so that none of it is among the newest ones the agent's context reads. */
  const crowd = (agent = 'ag_a') => { for (let i = 0; i < NEWEST_RUNS; i++) run(`run_new_${agent}_${++seq}`, { agent }); };
  const row = (id: string, runId: string, kind: string, data: Record<string, unknown>) =>
    db.run('INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, runId, ++seq, kind, 'shell.exec', JSON.stringify(data), clock.now()]);
  /** A call and its long answer, as the journal writes them. */
  const answer = async (text: string, runId = run(`run_${++seq}`), data: Record<string, unknown> = { output: 'the beginning' }) => {
    const n = ++seq;
    row(`ri_c${n}`, runId, 'tool_call', { callId: `call_${n}` });
    row(`ri_r${n}`, runId, 'tool_result', { callId: `call_${n}`, ...data });
    const file = await blobs.putOutput(bytes(text), outputName('shell.exec'), `ri_r${n}`);
    db.run("UPDATE run_items SET data = json_set(data, '$.outputBlob', ?) WHERE id = ?", [file.id, `ri_r${n}`]);
    return { id: file.id, call: `ri_c${n}`, result: `ri_r${n}`, run: runId };
  };
  const kept = (id: string) => existsSync(blobs.path(id)) && Boolean(blobs.get(id));
  const gone = (id: string) => !existsSync(blobs.path(id)) && !blobs.get(id);
  const step = outputCleanup(deps);
  return { temp, db, clock, log, blobs, settingsFile, deps, step, run, crowd, row, answer, kept, gone };
}

test('an old answer goes, bytes and card, three days after it was written; a second round finds nothing', async (t) => {
  const w = world(t);
  const old = await w.answer('old');
  w.clock.advance(DAY);
  const young = await w.answer('young');
  w.crowd();
  w.clock.advance(KEEP_MS - DAY - 1);
  assert.equal(await w.step.run(LATER), 0, 'a moment too early');
  assert.ok(w.kept(old.id));
  w.clock.advance(1);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(old.id));
  assert.ok(w.kept(young.id));
  assert.equal(w.db.get('SELECT 1 FROM tool_outputs WHERE file_id = ?', [old.id]), undefined, 'its mark went with the card');
  assert.ok(w.db.get('SELECT 1 FROM run_items WHERE id = ?', [old.result]), 'the journal row stays');
  assert.deepEqual(w.log.entries.map((entry) => entry.message), ['old tool outputs removed']);
  assert.equal(await w.step.run(LATER), 0);
});

test('written again, the three days start again', async (t) => {
  const w = world(t);
  const first = await w.answer('same bytes');
  w.clock.advance(2 * DAY);
  await w.answer('same bytes');
  w.crowd();
  w.clock.advance(2 * DAY);
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(first.id));
});

test('0 keeps everything: no full text goes while it holds, the journal is read all the same, and a change back goes on at once', async (t) => {
  const w = world(t);
  const old = await w.answer('old');
  w.crowd();
  w.clock.advance(KEEP_MS);
  let all = true;
  const step = outputCleanup({ ...w.deps, keepsAll: () => all });
  assert.equal(outputsKnown(w.db), false);
  assert.equal(await step.run(LATER), 0);
  assert.ok(w.kept(old.id));
  assert.ok(outputsKnown(w.db), 'read to its end');
  assert.ok(w.db.get('SELECT 1 FROM tool_outputs WHERE file_id = ? AND item_id = ?', [old.id, old.result]), 'and marked');
  all = false;
  assert.equal(await step.run(LATER), 1, 'nothing was put off to another day');
  assert.ok(w.gone(old.id));
});

test('0 chosen in the middle of a round holds from that moment on, also for a file whose removal has begun', async (t) => {
  const w = world(t);
  const ids: string[] = [];
  for (let i = 0; i < 40; i++) ids.push((await w.answer(`answer ${i}`)).id);
  w.crowd();
  w.clock.advance(KEEP_MS);
  const triggers = () => w.db.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_temp_master WHERE type = 'trigger'")!.n;
  const before = triggers();
  let all = false, asked = 0;
  const step = outputCleanup({ ...w.deps, keepsAll: () => all, files: { remove: (id, also) => w.blobs.remove(id, {
    ...also,
    unused: () => {
      if (++asked === 4) all = true; // the person chooses while the store waited for the disk
      return also.unused();
    },
  }) } });
  assert.equal(await step.run(LATER), 3);
  assert.equal(ids.filter(w.gone).length, 3);
  assert.equal(ids.filter(w.kept).length, 37);
  assert.equal(triggers(), before, 'nothing goes on watching each write of the app');
  all = false;
  assert.equal(await step.run(LATER), 37, 'back to days: the rest goes with the next round');
});

test('a choice that cannot be read removes nothing', async (t) => {
  const w = world(t);
  const old = await w.answer('old');
  w.crowd();
  w.clock.advance(KEEP_MS);
  assert.equal(await outputCleanup({ ...w.deps, keepsAll: () => { throw new Error('unreadable'); } }).run(LATER), 0);
  assert.ok(w.kept(old.id));
  assert.equal(await w.step.run(LATER), 1);
});

test('whatever names the file keeps it', async (t) => {
  const w = world(t);
  const { db } = w;
  db.run("INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('c_1', 'Brand', 'human', 0, 0)");
  const message = (id: string, seq: number, more: { body?: string; attachments?: unknown; meta?: unknown }) =>
    db.run("INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, attachments, meta, created_at) VALUES (?, 'c_1', ?, 'human', 'human', ?, ?, ?, 0)",
      [id, seq, more.body ?? '', JSON.stringify(more.attachments ?? []), JSON.stringify(more.meta ?? {})]);
  const task = (id: string, column: string, value: string) => db.run(`INSERT INTO tasks (id, title, created_by, created_at, updated_at, ${column}) VALUES (?, 't', 'human', 0, 0, ?)`, [id, value]);
  const json = JSON.stringify;
  const uses: Record<string, (id: string) => void> = {
    'a message': (id) => message('m_1', 1, { body: `Look at blobs/${id.slice(0, 2)}/${id.slice(2, 4)}/${id}` }),
    'an attachment': (id) => message('m_2', 2, { attachments: [{ fileId: id }] }),
    'a card in a message': (id) => message('m_3', 3, { meta: { file: id } }),
    'a draft': (id) => db.run("INSERT INTO drafts (conversation_id, text, attachments, updated_at) VALUES ('c_1', '', ?, 0)", [json([{ fileId: id }])]),
    'chat settings': (id) => db.run('UPDATE conversations SET settings = ?', [json({ background: id })]),
    'task notes': (id) => task('tk_1', 'notes', `see ${id}`),
    'a task result': (id) => task('tk_2', 'result', json({ summary: 'done', evidence: [{ ref: id }] })),
    'a question': (id) => task('tk_3', 'widget', json({ file: id })),
    'a task ledger': (id) => task('tk_4', 'ledger', json({ facts: [`the log is ${id}`] })),
    'task files': (id) => task('tk_5', 'files', json([id])),
    // A note is a Markdown file; the app keeps a row of the files each one names.
    'a note': (id) => noteBlobs(db, 'agents/ag_a/build.md', `The full log: blobs/${id.slice(0, 2)}/${id.slice(2, 4)}/${id}.`, 0),
    'a memory of an older version': (id) => db.run("INSERT INTO knowledge (id, scope, kind, title, body, source, recorded_at, created_by) VALUES ('kn_1', 'global', 'fact', 't', ?, '{}', 0, 'human')", [`full log: ${id}`]),
    'the source of such a memory': (id) => db.run("INSERT INTO knowledge (id, scope, kind, title, body, source, recorded_at, created_by) VALUES ('kn_2', 'global', 'fact', 't', 'b', ?, 0, 'human')", [json({ ref: id })]),
    'a picture of an agent': (id) => db.run("INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at, archived_at) VALUES ('ag_old', 'Old', ?, 'human', 0, 0, 5)", [json({ kind: 'image', value: id })]),
    'feedback': (id) => db.run("INSERT INTO feedback (id, kind, text, author, screenshot_file_id, status, created_at) VALUES ('fb_1', 'bug', 't', 'human', ?, 'draft', 0)", [id]),
    'a schedule': (id) => db.run("INSERT INTO schedules (id, owner_id, kind, title, spec, payload, active, created_at) VALUES ('sc_1', 'human', 'message', 't', '{}', ?, 1, 0)", [json({ attachments: [{ fileId: id }] })]),
    'the app': (id) => db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('blocks.state', 'm_1:0', ?, 0)", [json({ recording: id })]),
    'a brief of a split': (id) => split(w, 'sp_1', { status: 'done', brief: `read ${id} first` }),
    'the summary of a turn': (id) => db.run('UPDATE runs SET summary = ? WHERE id = ?', [`wrote ${id}`, w.run('run_said')]),
    'another file’s preview': (id) => mediaRow(w, sha('a video'), { preview_file_id: id }),
    'settings.json': (id) => writeFileSync(w.settingsFile, json({ profile: { avatarFileId: id } })),
    'a table of a later version': (id) => { db.exec('CREATE TABLE later (id TEXT PRIMARY KEY, body TEXT) WITHOUT ROWID'); db.run("INSERT INTO later VALUES ('x', ?)", [`${id}`]); },
  };
  const ids: Record<string, string> = {};
  for (const name of Object.keys(uses)) ids[name] = (await w.answer(`answer of ${name}`)).id;
  const nobody = await w.answer('named by nobody');
  // An answer no longer gets a media row. Even one without a chat or description means it stays.
  const [described, posted, plain, own] = [await w.answer('described'), await w.answer('posted'), await w.answer('only listed'), await w.answer('listed under a name of its own')];
  mediaRow(w, described.id, { description: 'The build log' });
  mediaRow(w, posted.id, { conversation_id: 'c_1' });
  mediaRow(w, own.id, {}, 'notes.txt');
  mediaRow(w, plain.id, {});
  w.crowd();
  for (const [name, use] of Object.entries(uses)) use(ids[name]);
  w.clock.advance(KEEP_MS);
  assert.equal(await w.step.run(LATER), 1);
  for (const [name, id] of Object.entries(ids)) assert.ok(w.kept(id), name);
  assert.ok(w.kept(described.id));
  assert.ok(w.kept(posted.id));
  assert.ok(w.kept(own.id));
  assert.ok(w.gone(nobody.id));
  assert.ok(w.kept(plain.id));
  // Looked at again a day later: what stopped naming its file no longer keeps it.
  db.run("DELETE FROM messages WHERE id = 'm_1'");
  assert.equal(await w.step.run(LATER), 0, 'not before');
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(ids['a message']));
});

/** A part `id` in its group; `whole`: how the group stands. */
function split(w: ReturnType<typeof world>, id: string, more: { status: string; error?: string; brief?: string; group?: string; whole?: string }) {
  const group = more.group ?? 'sg_1';
  w.db.run("INSERT OR IGNORE INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_a', 'A', '{}', 'human', 0, 0)");
  w.db.run("INSERT OR IGNORE INTO split_groups (id, agent_id, parent_run_id, thread, goal, status, created_at) VALUES (?, 'ag_a', 'run_parent', 'main', 'g', ?, 0)", [group, more.whole ?? 'gathered']);
  w.db.run('INSERT INTO splits (id, group_id, agent_id, idx, title, brief, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)',
    [id, group, 'ag_a', Number(id.slice(3)), 't', more.brief ?? 'b', more.status, more.error ?? null]);
}

function mediaRow(w: ReturnType<typeof world>, id: string, more: Record<string, string>, name = outputName('shell.exec')) {
  const names = Object.keys(more);
  w.db.run('INSERT OR IGNORE INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, 1, 0)', [id, 'x', 'text/plain']);
  w.db.run(`INSERT INTO media (file_id, kind, mime, name, created_at, updated_at${names.map((name) => `, ${name}`).join('')}) VALUES (?, 'document', 'text/plain', ?, 0, 0${names.map(() => ', ?').join('')})`,
    [id, name, ...Object.values(more)]);
}

test('a use written while the round runs counts at once', async (t) => {
  const w = world(t);
  const first = await w.answer('one'), second = await w.answer('two'), third = await w.answer('three');
  w.crowd();
  w.clock.advance(KEEP_MS);
  const left = new Set([first.id, second.id, third.id]);
  const step = outputCleanup({ ...w.deps, files: { remove: async (id, also) => {
    left.delete(id);
    // As this one goes, somebody writes a note about the others, by two ways.
    const [a, b] = [...left];
    if (a) w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('x', 'y', ?, 0)", [JSON.stringify(a)]);
    if (b) w.db.run('UPDATE runs SET summary = ? WHERE id = ?', [b, first.run]);
    return w.blobs.remove(id, also);
  } } });
  assert.equal(await step.run(LATER), 1);
  for (const id of left) assert.ok(w.kept(id));
  // After the round nothing listens any more: a write costs what it did before.
  assert.equal(w.db.get("SELECT 1 FROM temp.sqlite_master WHERE name LIKE 'named%'"), undefined);
});

test('a new main result before the journal trigger stands protects the old answer without a new put', async (t) => {
  const w = world(t);
  const old = await w.answer('reused');
  w.crowd();
  w.clock.advance(KEEP_MS);
  const cleaning = w.step.run(LATER);
  queueMicrotask(() => w.row('ri_after', w.run('run_after'), 'tool_result', { output: 'preview', blobIds: [old.id] }));
  assert.equal(await cleaning, 0);
  assert.ok(w.kept(old.id));
  assert.ok(w.db.get("SELECT 1 FROM tool_outputs WHERE file_id = ? AND item_id = 'ri_after'", [old.id]));
});

test('a card or a message accepted during removal keeps that very file, not just later candidates', async (t) => {
  const w = world(t);
  const { db } = w;
  const card = await w.answer('card'), message = await w.answer('message'), both = await w.answer('both');
  db.run("INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('c_1', 'Chat', 'human', 0, 0)");
  w.crowd();
  w.clock.advance(KEEP_MS);
  let asked = 0;
  const step = outputCleanup({ ...w.deps, files: { remove: (id, output) => {
    const pending = w.blobs.remove(id, output);
    asked++;
    if (id !== message.id) {
      const row = { ...db.get('SELECT * FROM files WHERE id = ?', [id]), name: 'mine.txt', created_at: w.clock.now() };
      TABLE.get('files')!.write!(row, { s: { db } as RuntimeServices, first: false }, true);
    }
    if (id !== card.id) db.run(
      "INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, attachments, meta, created_at) VALUES (?, 'c_1', ?, 'human', 'human', '', ?, '{}', 0)",
      ['m_' + asked, asked, JSON.stringify([{ fileId: id }])]);
    return pending;
  } } });
  assert.equal(await step.run(LATER), 0);
  assert.equal(asked, 3);
  assert.ok(w.kept(card.id) && w.kept(message.id) && w.kept(both.id));
  assert.equal(w.blobs.get(both.id)?.name, 'mine.txt');
  assert.deepEqual(await w.blobs.read(both.id), bytes('both'));
  assert.ok(!isOutput(db, card.id) && isOutput(db, message.id));
  assert.equal(db.get("SELECT 1 FROM kv WHERE ns = 'files.retiring'"), undefined);
});

test('a put waiting for a removal takes over the intact bytes and card', async (t) => {
  const w = world(t);
  const old = await w.answer('save');
  w.crowd();
  w.clock.advance(KEEP_MS);
  let saving: Promise<FileRef> | undefined;
  const step = outputCleanup({ ...w.deps, files: { remove: (id, output) => {
    const pending = w.blobs.remove(id, output);
    saving = w.blobs.put(bytes('save'), 'saved.txt');
    return pending;
  } } });
  assert.equal(await step.run(LATER), 0);
  assert.equal((await saving)?.name, 'saved.txt');
  assert.ok(w.kept(old.id) && !isOutput(w.db, old.id));
});

test('a failed COMMIT after the rename restores the bytes with the card, mark and feed line', async (t) => {
  const w = world(t);
  const { db } = w;
  const feed = new Feed(db, () => w.clock.now());
  feed.watch();
  const old = await w.answer('restore');
  const line = feed.get('files', old.id);
  w.crowd();
  w.clock.advance(KEEP_MS);
  db.exec('CREATE TABLE fail_commit (id TEXT REFERENCES files(id) DEFERRABLE INITIALLY DEFERRED)');
  let tried = false;
  const step = outputCleanup({ ...w.deps, forget(id) {
    tried = true;
    w.deps.forget(id);
    db.run('INSERT INTO fail_commit (id) VALUES (?)', [id]);
  } });
  assert.equal(await step.run(LATER), 0);
  assert.ok(tried && w.kept(old.id) && isOutput(db, old.id));
  assert.deepEqual(feed.get('files', old.id), line);
  assert.deepEqual(await w.blobs.read(old.id), bytes('restore'));
  assert.equal(db.get("SELECT 1 FROM kv WHERE ns = 'files.retiring'"), undefined);
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 1);
});

test('restart restores an interrupted move, finishes a committed one and never overwrites a competing file', async (t) => {
  const w = world(t);
  const { db } = w;
  const interrupted = async (text: string, committed = false) => {
    const { id } = await w.answer(text);
    const file = w.blobs.path(id);
    const token = randomUUID();
    const staged = file + '.' + token + '.retiring';
    db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('files.retiring', ?, ?, ?)", [committed ? `${id}.${token}` : id, JSON.stringify({ token }), NOW]);
    renameSync(file, staged);
    if (committed) db.run('DELETE FROM files WHERE id = ?', [id]);
    return { id, file, staged };
  };
  const recover = await interrupted('still mine');
  const gone = await interrupted('discarded', true);
  const both = await interrupted('original');
  writeFileSync(both.file, 'replacement');
  const twice = await interrupted('stored again');
  writeFileSync(twice.file, 'stored again');
  const reopen = () => new Blobs({ db, blobs: path.join(w.temp.dir, 'blobs'), clock: w.clock, log: w.log });
  const next = reopen();
  assert.deepEqual(await next.read(recover.id), bytes('still mine'));
  assert.ok(!existsSync(recover.staged) && !existsSync(gone.staged) && w.gone(gone.id));
  assert.equal(readFileSync(both.file, 'utf8'), 'replacement');
  assert.equal(readFileSync(both.staged, 'utf8'), 'original');
  assert.deepEqual(await next.read(twice.id), bytes('stored again'));
  assert.ok(!existsSync(twice.staged), 'the same bytes stand at the place already');
  assert.deepEqual(db.all("SELECT key FROM kv WHERE ns = 'files.retiring'").map((row) => row.key), [both.id]);
  rmSync(both.file);
  assert.deepEqual(await reopen().read(both.id), bytes('original'));
  assert.equal(db.get("SELECT 1 FROM kv WHERE ns = 'files.retiring'"), undefined);
});

test('a full recovery journal blocks new moves until a slot is free', async (t) => {
  const w = world(t);
  const old = await w.answer('not enough slots');
  w.crowd();
  w.clock.advance(KEEP_MS);
  // Moves that ended half way, each with another file in its place now: neither may be touched.
  const waiting = Array.from({ length: 8 }, (_, n) => {
    const text = `moved ${n}`, id = sha(text), token = randomUUID(), file = w.blobs.path(id);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'another file');
    writeFileSync(`${file}.${token}.retiring`, text);
    w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('files.retiring', ?, ?, ?)", [id, JSON.stringify({ token }), NOW]);
    return { file, text };
  });
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(old.id) && isOutput(w.db, old.id));
  assert.ok(waiting.every(({ file }) => readFileSync(file, 'utf8') === 'another file'));
  rmSync(waiting[0]!.file);
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 1, 'the first one is back in its place without a restart, and its slot is free');
  assert.equal(readFileSync(waiting[0]!.file, 'utf8'), waiting[0]!.text);
  assert.ok(w.gone(old.id));
});

/** Another program holds every moved copy from the moment its card is gone: a folder in its place cannot be deleted as a file. */
function holding(w: ReturnType<typeof world>) {
  const copies: string[] = [];
  const step = outputCleanup({ ...w.deps, forget(id) {
    w.deps.forget(id);
    w.db.afterCommit(() => {
      const dir = path.dirname(w.blobs.path(id));
      const copy = path.join(dir, readdirSync(dir).find((name) => name.startsWith(id + '.'))!);
      rmSync(copy);
      mkdirSync(copy);
      copies.push(copy);
    });
  } });
  const release = (copy: string, text: string) => { rmSync(copy, { recursive: true }); writeFileSync(copy, text); };
  const reopen = () => new Blobs({ db: w.db, blobs: path.join(w.temp.dir, 'blobs'), clock: w.clock, log: w.log });
  const left = () => w.db.all("SELECT key FROM kv WHERE ns = 'files.retiring'").length;
  return { step, copies, release, reopen, left };
}

test('copies another program holds after their cards went hold up nothing and never come back; each goes once it is free', async (t) => {
  const w = world(t);
  const old: Array<Awaited<ReturnType<typeof w.answer>>> = [];
  for (let n = 0; n < 12; n++) old.push(await w.answer(`held ${n}`));
  w.crowd();
  w.clock.advance(KEEP_MS);
  const h = holding(w);
  const allGone = () => old.every(({ id }) => w.gone(id));
  assert.equal(await h.step.run(LATER), 12, 'more than the moves that may be under way at once');
  assert.ok(allGone() && h.copies.every((copy) => existsSync(copy)));
  assert.equal(h.left(), 12);

  // The app runs on: the same bytes written again go again beside the held copy, and a copy that is free goes with them.
  const again = await w.answer('held 0');
  w.crowd();
  w.clock.advance(KEEP_MS);
  h.release(h.copies[1]!, 'free now');
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(again.id) && allGone() && !existsSync(h.copies[1]!));
  assert.equal(h.left(), 11);

  // The app starts again: still held, still gone.
  h.reopen();
  assert.ok(allGone());
  assert.equal(h.left(), 11);
  for (const copy of h.copies.filter((copy) => existsSync(copy))) h.release(copy, 'free now');
  h.reopen();
  assert.ok(allGone() && !h.copies.some((copy) => existsSync(copy)));
  assert.equal(h.left(), 0);
});

test('bytes stored again while the moved copy is held stay; the copy goes at the next start', async (t) => {
  const w = world(t);
  const old = await w.answer('wanted again');
  w.crowd();
  w.clock.advance(KEEP_MS);
  const h = holding(w);
  assert.equal(await h.step.run(LATER), 1);
  await w.blobs.put(bytes('wanted again'), 'mine.txt');
  h.release(h.copies[0]!, 'wanted again');
  const next = h.reopen();
  assert.equal(next.get(old.id)?.name, 'mine.txt');
  assert.deepEqual(await next.read(old.id), bytes('wanted again'));
  assert.ok(!existsSync(h.copies[0]!));
  assert.equal(h.left(), 0);
});

// A junction needs no special right on Windows; elsewhere the kind is ignored and it is a plain link.
for (const [what, up] of [['inner shard', 1], ['outer shard', 2], ['whole folder', 3]] as const) {
  test(`redirected to another place (${what}): no file outside the store is taken`, async (t) => {
    const w = world(t);
    const old = await w.answer('elsewhere');
    w.crowd();
    w.clock.advance(KEEP_MS);
    const file = w.blobs.path(old.id);
    let folder = file;
    for (let i = 0; i < up; i++) folder = path.dirname(folder);
    const away = path.join(w.temp.dir, 'away');
    renameSync(folder, away);
    symlinkSync(away, folder, 'junction');
    assert.equal(await w.step.run(LATER), 0);
    assert.equal(readFileSync(path.join(away, path.relative(folder, file)), 'utf8'), 'elsewhere');
    assert.ok(w.blobs.get(old.id));

    rmSync(folder); // the link alone
    renameSync(away, folder);
    w.clock.advance(AGAIN_MS);
    assert.equal(await w.step.run(LATER), 1, 'at its own place again it goes');
  });
}

test('a running turn keeps what its rows name and its own answers', async (t) => {
  const w = world(t);
  const read = await w.answer('read again by a running turn');
  w.crowd();
  const running = w.run('run_live', { status: 'running' });
  w.row('ri_live', running, 'tool_call', { args: { path: `/blobs/${read.id}` } });
  const own = await w.answer('its own answer', running);
  w.crowd();
  w.clock.advance(KEEP_MS);
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(read.id) && w.kept(own.id));
  w.db.run("UPDATE runs SET status = 'done' WHERE id = ?", [running]);
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 2);
});

test('a turn that runs again while a round waits for its next turn keeps its answers', async (t) => {
  const w = world(t);
  const answers = [];
  for (let i = 0; i < 3; i++) answers.push(await w.answer(`answer ${i}`));
  w.crowd();
  w.clock.advance(KEEP_MS);
  let stop = false;
  const at = w.clock.now();
  const step = outputCleanup({ ...w.deps, clock: { now: () => (stop ? LATER : at) }, files: { remove: async (id, also) => { stop = true; return w.blobs.remove(id, also); } } });
  assert.equal(await step.run(LATER), 1, 'the time ran out after the first one, with everything read');
  w.db.run("UPDATE runs SET status = 'running' WHERE id = ?", [answers[2].run]);
  for (let i = 0; i < 3; i++) { stop = false; await step.run(LATER); }
  assert.ok(w.gone(answers[0].id) && w.gone(answers[1].id));
  assert.ok(w.kept(answers[2].id));
});

test('a turn that runs again after the names were read keeps its answers', async (t) => {
  const w = world(t);
  const first = await w.answer('answer 0');
  w.clock.advance(1000);
  const again = await w.answer('answer 1');
  w.crowd();
  w.clock.advance(KEEP_MS);
  const step = outputCleanup({ ...w.deps, files: { remove: (id, also) => {
    w.db.run("UPDATE runs SET status = 'running' WHERE id = ?", [again.run]);
    return w.blobs.remove(id, also);
  } } });
  assert.equal(await step.run(LATER), 1);
  assert.ok(w.gone(first.id));
  assert.ok(w.kept(again.id));
});

test('the newest turns of an agent keep their answers, however old they are', async (t) => {
  const w = world(t);
  const outside = await w.answer('turn 61');
  const inside = await w.answer('turn 60');
  for (let i = 1; i < NEWEST_RUNS; i++) w.run(`run_n${i}`);
  w.crowd('ag_b'); // another agent's turns, and this one's parts, push nothing out
  for (let i = 0; i < NEWEST_RUNS; i++) w.run(`run_p${i}`, { split: 'sp_9' });
  for (let i = 0; i < NEWEST_RUNS; i++) w.run(`run_g${i}`, { source: 'company:Side Shop' }); // nor another company's agent with its id
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(outside.id));
  assert.ok(w.kept(inside.id));
});

test('a call the agent kept when it compacted keeps its answer without an age limit', async (t) => {
  const w = world(t);
  const kept = await w.answer('kept in the handover'), other = await w.answer('not kept');
  // The fold holds the id of the call's row, not of the answer's (agents/compact.ts, context/items.ts).
  w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('fold', 'ag_a|main', ?, 0)", [JSON.stringify({ keep: [kept.call] })]);
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.kept(kept.id));
  assert.ok(w.gone(other.id));
  // Another agent's fold keeps nothing of this one, and when this one's names the call no longer it goes.
  w.db.run("UPDATE kv SET key = 'ag_b|main' WHERE ns = 'fold'");
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(kept.id));
});

test('what the agent rewrote when it compacted keeps its original, what it only hid does not', async (t) => {
  const w = world(t);
  const rewritten = await w.answer('rewritten'), before = await w.answer('rewritten in an earlier version'), hidden = await w.answer('hidden'), left = await w.answer('left behind');
  const fold = { keep: [], hidden: [hidden.call], rewritten: { [rewritten.call]: 'in short: it worked', [before.result]: 'in short: it did not' } };
  w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('fold', 'ag_a|c_1', ?, 0)", [JSON.stringify(fold)]);
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 2);
  assert.ok(w.kept(rewritten.id) && w.kept(before.id));
  assert.ok(w.gone(hidden.id) && w.gone(left.id));
});

test('a fold written while a round runs counts, also when the agent\'s folds were read before', async (t) => {
  const w = world(t);
  const answers = [];
  // More than are removed side by side: the round waits once in between.
  for (let i = 0; i < 12; i++) {
    answers.push(await w.answer(`answer ${i}`));
    w.clock.advance(1); // oldest first; with the same age the ids would decide the order
  }
  w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('fold', 'ag_a|main', '{\"keep\":[]}', 0)");
  w.crowd();
  w.clock.advance(KEEP_MS);
  const last = answers.at(-1)!;
  let first: string | undefined;
  const step = outputCleanup({ ...w.deps, files: { remove: async (id, also) => {
    if (!first) { first = id; w.db.run("UPDATE kv SET value = ? WHERE ns = 'fold'", [JSON.stringify({ keep: [last.call] })]); }
    return w.blobs.remove(id, also);
  } } });
  assert.equal(await step.run(LATER), 11);
  assert.equal(first, answers[0].id, 'the oldest goes first');
  assert.ok(w.kept(last.id));
});

/** An agent with many threads, each with a fold: `turns` says in which turn of the app each piece of them was read, and from where. */
function manyFolds(w: ReturnType<typeof world>, count = 300) {
  const fold = (n: number, keep: string[]) => new KvRepo(w.db).set('fold', `ag_a|t${String(n).padStart(3, '0')}`, { at: 1, keep, hidden: [], rewritten: {} }, 1);
  w.db.tx(() => { for (let n = 0; n < count; n++) fold(n, []); });
  const pieces: Array<{ turn: number; from: string }> = [];
  const heard: { piece?: (n: number) => void } = {};
  let turn = 0;
  const all = w.db.all.bind(w.db);
  w.db.all = ((sql: string, params?: never) => {
    if (sql.includes("ns = 'fold'")) {
      pieces.push({ turn, from: String(params?.[0]) });
      setImmediate(() => { turn++; });
      heard.piece?.(pieces.length);
    }
    return all(sql, params);
  }) as typeof w.db.all;
  return { fold, pieces, heard };
}

test('the folds of an agent with many threads are read piece by piece, and everything else has its turn in between', async (t) => {
  const w = world(t);
  const kept = await w.answer('kept in a late thread'), other = await w.answer('not kept');
  const { fold, pieces } = manyFolds(w);
  fold(299, [kept.call]);
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.kept(kept.id) && w.gone(other.id));
  assert.ok(pieces.length > 1, 'not all at once');
  assert.equal(new Set(pieces.map((piece) => piece.turn)).size, pieces.length, 'each in a turn of its own');
});

test('a fold written into a piece that is read already counts while the rest is still being read', async (t) => {
  const w = world(t);
  const kept = await w.answer('kept just now'), other = await w.answer('not kept');
  const { fold, heard } = manyFolds(w);
  heard.piece = (n) => { if (n === 2) setImmediate(() => fold(0, [kept.call])); };
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.kept(kept.id) && w.gone(other.id));
});

test('stopped while it reads the folds nothing goes, and the next round reads on from there', async (t) => {
  const w = world(t);
  const kept = await w.answer('kept in a late thread'), other = await w.answer('not kept');
  const { fold, pieces } = manyFolds(w);
  fold(299, [kept.call]);
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER, () => pieces.length < 2), 0);
  assert.equal(pieces.length, 2);
  assert.ok(w.kept(kept.id) && w.kept(other.id));
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.kept(kept.id) && w.gone(other.id));
  assert.ok(pieces[2].from > pieces[1].from && pieces[1].from > pieces[0].from, 'no piece twice');
});
test('a part of an agent keeps its answers until it and its whole group are over for good', async (t) => {
  const w = world(t);
  const parts: Array<{ what: string; stays: boolean; status?: string; error?: string; group?: string; whole?: string }> = [
    { what: 'waits', stays: true, status: 'pending', group: 'sg_open', whole: 'running' },
    { what: 'done, its group still works', stays: true, status: 'done', group: 'sg_open' },
    { what: 'done, its group has not come back yet', stays: true, status: 'done', group: 'sg_back', whole: 'settled' },
    { what: 'cut by a move, goes on when its agent is back on this PC', stays: true, status: 'stopped', error: MOVED_TEXT, group: 'sg_moved', whole: 'stopped' },
    { what: 'done beside one that was cut by a move', stays: true, status: 'done', group: 'sg_moved' },
    { what: 'still works in a group that is over', stays: true, status: 'running', group: 'sg_over', whole: 'gathered' },
    { what: 'nothing is known of it', stays: true },
    { what: 'done in a group that is over', stays: false, status: 'done', group: 'sg_over' },
    { what: 'stopped by the person', stays: false, status: 'stopped', error: 'Stopped by you.', group: 'sg_stopped', whole: 'stopped' },
  ];
  const ids: string[] = [];
  for (const [n, part] of parts.entries()) {
    if (part.status) split(w, `sp_${n}`, { ...part, status: part.status });
    ids.push((await w.answer(part.what, w.run(`run_s${n}`, { split: `sp_${n}` }))).id);
  }
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 2);
  for (const [n, { what, stays }] of parts.entries()) assert.equal(w.kept(ids[n]), stays, what);
});

test('an answer goes only while its journal row holds a copy of its own', async (t) => {
  const w = world(t);
  const run = w.run('run_1');
  const bare = await w.answer('nothing in the row', run, {});
  const empty = await w.answer('an empty text in the row', run, { output: '' });
  const preview = await w.answer('a preview in the row', run, { truncated: true, preview: '{"output":"the beg' });
  const parts = await w.answer('our own form', run, { output: { content: [{ type: 'text', text: 'the beginning' }] } });
  w.crowd();
  w.clock.advance(KEEP_MS);
  assert.equal(await w.step.run(LATER), 2);
  assert.ok(w.kept(bare.id) && w.kept(empty.id));
  assert.ok(w.gone(preview.id) && w.gone(parts.id));
  // Part of the journal may be shortened between two rounds: it is asked again each time, not remembered.
  w.db.run("UPDATE run_items SET data = json_set(data, '$.output', 'now it has') WHERE id = ?", [bare.result]);
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(bare.id));
});

test('once the journal row is gone nothing needs its answer any more', async (t) => {
  const w = world(t);
  const kept = await w.answer('kept in the handover'), newest = await w.answer('of a newest turn'), bare = await w.answer('no copy', undefined, {});
  const named = await w.answer('in a message');
  w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('fold', 'ag_a|main', ?, 0)", [JSON.stringify({ keep: [kept.call] })]);
  w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('x', 'y', ?, 0)", [JSON.stringify(named.id)]);
  w.clock.advance(KEEP_MS);
  assert.equal(await w.step.run(LATER), 0, 'all of them are still needed');
  // The clean-up of the journal takes whole turns and leaves the files to this one.
  for (const { run } of [kept, newest, bare, named]) { w.db.run('DELETE FROM run_items WHERE run_id = ?', [run]); w.db.run('DELETE FROM runs WHERE id = ?', [run]); }
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 3);
  assert.ok(w.gone(kept.id) && w.gone(newest.id) && w.gone(bare.id));
  assert.ok(w.kept(named.id), 'the message still names it');
});

test('an answer no journal row is known of stays a month', async (t) => {
  const w = world(t);
  const file = await w.blobs.putOutput(bytes('a part of a mixed answer'), outputName('web.fetch'));
  w.clock.advance(UNSEEN_MS - 1);
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(file.id));
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(file.id));
});

test('a file somebody stored on purpose is no answer, before or after a tool gave the same bytes', async (t) => {
  const w = world(t);
  new Feed(w.db, () => w.clock.now()).watch();
  const before = await w.blobs.put(bytes('a report'), 'report.txt');
  assert.equal((await w.answer('a report')).id, before.id);
  const after = await w.answer('an export');
  const sent = await w.answer('sent by its path');
  const line = w.db.get<{ seq: number }>("SELECT seq FROM feed WHERE kind = 'files' AND id = ?", [after.id])!.seq;
  w.crowd();
  w.clock.advance(DAY);
  const export_ = await w.blobs.put(bytes('an export'), 'export.csv');
  const again = await w.blobs.putPath(w.blobs.path(sent.id));
  assert.deepEqual([export_.name, export_.createdAt], ['export.csv', NOW + DAY], 'the card is now that file’s');
  assert.equal(again.name, 'shell.exec-output.txt', 'a bare id is no name');
  assert.ok(w.db.get<{ seq: number }>("SELECT seq FROM feed WHERE kind = 'files' AND id = ?", [after.id])!.seq > line, 'the other devices get it');
  await w.answer('an export'); // a tool gives the same bytes once more: still somebody's
  w.crowd();
  assert.ok(![before.id, after.id, sent.id].some((id) => isOutput(w.db, id)));
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(before.id) && w.kept(after.id) && w.kept(sent.id));
});

test('a file held for a moment says nothing about whose it is', async (t) => {
  const w = world(t);
  const answer = await w.answer('converted');
  const hold = await w.blobs.putTemporary(bytes('converted'), 'part.txt', 'text/plain', 1000);
  hold.release();
  assert.ok(isOutput(w.db, answer.id));
  assert.equal(w.blobs.get(answer.id)!.name, 'shell.exec-output.txt');
});

test('a file held for a moment under the name of an answer gets no mark, and a name alone makes no answer of it', async (t) => {
  const w = world(t);
  const hold = await w.blobs.putTemporary(bytes('converted'), outputName('shell.exec'), 'text/plain', 1000);
  hold.release();
  const marks = (id: string) => w.db.all('SELECT at FROM tool_outputs WHERE file_id = ?', [id]);
  assert.deepEqual(marks(sha('converted')), []);
  const answer = await w.answer('converted'); // now a tool gives the same bytes: whose the card here is, nobody can say
  assert.deepEqual(marks(answer.id), []);
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(answer.id));
});

test('bytes borrowed for one use and then given by a tool stay, with or without a loan still open', async (t) => {
  const w = world(t);
  const marks = (id: string) => w.db.all('SELECT at FROM tool_outputs WHERE file_id = ?', [id]);
  const loan = await w.blobs.borrow(bytes('heard'), 'part.txt', 'text/plain');
  const during = await w.answer('heard');
  await loan.release();
  assert.ok(w.kept(during.id), 'the last user leaves, and the bytes stay for the answer');
  await (await w.blobs.borrow(bytes('heard before'), 'part.txt', 'text/plain')).release();
  assert.ok(!existsSync(w.blobs.path(sha('heard before'))), 'nobody stored these: only their card stays');
  const after = await w.answer('heard before');
  assert.ok(w.kept(after.id));
  assert.deepEqual([...marks(during.id), ...marks(after.id)], [], 'a card was here first: whose it is, nobody can say');
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(during.id) && w.kept(after.id));
});

test('an answer borrowed for one use stays an answer: it goes as every other, but not while it is lent', async (t) => {
  const w = world(t);
  const answer = await w.answer('lent');
  w.crowd();
  w.clock.advance(KEEP_MS);
  const loan = await w.blobs.borrow(bytes('lent'), 'part.txt', 'text/plain');
  assert.equal(loan.ref.name, outputName('shell.exec'));
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(answer.id), 'somebody uses it right now');
  await loan.release();
  assert.ok(w.kept(answer.id) && isOutput(w.db, answer.id), 'it was here before the loan');
  assert.equal(w.blobs.get(answer.id)!.name, outputName('shell.exec'));
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(answer.id));
});

test('no other device is told that an answer went', async (t) => {
  const w = world(t);
  new Feed(w.db, () => w.clock.now()).watch();
  const { id } = await w.answer('gone here only'), { id: newest } = await w.answer('gone too, and the newest line');
  w.crowd();
  const feed = new Feed(w.db, () => 0), latest = feed.latest();
  w.clock.advance(KEEP_MS);
  assert.equal(await w.step.run(LATER), 2);
  assert.equal(feed.get('files', id), undefined, 'its line went with it');
  const line = feed.get('files', newest);
  assert.ok(!line || (!line.gone && line.l === 0 && line.by === ''), 'the last number stays in the list, and says nothing');
  assert.ok(feed.latest() >= latest, 'no device holds a position beyond the end');
});

test('bytes that are gone already take their card with them; a locked file keeps its card and is tried again a day later', async (t) => {
  const w = world(t);
  const lost = await w.answer('lost'), locked = await w.answer('locked');
  w.crowd();
  rmSync(w.blobs.path(lost.id));
  // A folder in its place cannot be deleted as a file: the same refusal as a file another program holds.
  rmSync(w.blobs.path(locked.id));
  mkdirSync(w.blobs.path(locked.id));
  w.clock.advance(KEEP_MS);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(lost.id));
  assert.ok(w.blobs.get(locked.id), 'the card stays with the file');
  assert.ok(isOutput(w.db, locked.id), 'its mark survives the failed removal');
  assert.deepEqual(w.log.entries.at(-1), { level: 'warn', message: 'old tool outputs not removed', data: { files: 1 } });
  const lines = w.log.entries.length;
  assert.equal(await w.step.run(LATER), 0);
  assert.equal(w.log.entries.length, lines, 'not asked again in the next round');
  rmSync(w.blobs.path(locked.id), { recursive: true });
  writeFileSync(w.blobs.path(locked.id), 'locked');
  w.clock.advance(AGAIN_MS);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(locked.id));
});

test('a round stops when its time is up and the next one goes on, also after the app was closed', async (t) => {
  const w = world(t);
  const ids: string[] = [];
  for (let i = 0; i < 8; i++) ids.push((await w.answer(`answer ${i}`)).id);
  w.crowd();
  w.clock.advance(KEEP_MS);
  assert.equal(await w.step.run(w.clock.now()), 0, 'no time at all');
  const at = w.clock.now();
  let asked = 0;
  // A clock that runs: 1 ms with every look at it.
  const running = { now: () => at + ++asked };
  const deps = { ...w.deps, clock: running };
  let removed = 0, rounds = 0, starts = 1;
  let step = outputCleanup(deps);
  // So little time that the reading takes many rounds and no round has enough for all eight files.
  while (removed < ids.length && rounds < 400) {
    const went = await step.run(running.now() + 10);
    assert.equal(ids.filter((id) => w.gone(id)).length, removed += went, 'a file and its card go together');
    rounds++;
    if (went && removed < ids.length) { step = outputCleanup(deps); starts++; }
  }
  assert.ok(starts > 1 && rounds > starts, `${rounds} rounds, ${starts} starts of the app`);
  assert.equal(removed, ids.length);
});

function wired(w: ReturnType<typeof world>, files = w.deps.files) {
  const { bus } = recordingBus();
  const state = { busy: false, traceDays: 30, applies: true };
  const handle = createDataLifecycle({
    db: w.db, clock: w.clock, log: w.log, bus, paths: { data: w.temp.dir },
    settings: { get: () => ({ lifecycle: { retention: { traceDays: state.traceDays } } }), applies: () => state.applies },
    memoryWaits: () => state.busy ? { waiting: 1 } : undefined,
  } as unknown as RuntimeServices, { files, notesKnown: () => true });
  const end = () => {
    bus.emit('run.upserted', { id: 'run_trigger', agentId: 'ag_a', trigger: 'message', status: 'done', startedAt: 1, endedAt: w.clock.now() });
    return handle.settled();
  };
  return { handle, end, state };
}

test('wired: a wait while reading the journal halts the scan; traces cannot overtake it when they get first turn next hour', async (t) => {
  const w = world(t);
  const old = await w.answer('long ago');
  for (let i = 0; i < 60; i++) w.row('extra_' + i, old.run, 'reasoning', {});
  w.db.run('UPDATE runs SET ended_at = ?', [w.clock.now()]);
  w.crowd();
  w.clock.advance(40 * DAY);
  const { handle, end, state } = wired(w);
  const trace = () => w.db.get('SELECT 1 FROM run_items WHERE id = ?', [old.result]);
  const first = end();
  queueMicrotask(() => { state.busy = true; }); // between the first 50 journal rows and the next page
  await first;
  assert.ok(w.db.get("SELECT 1 FROM kv WHERE ns = 'tool_outputs' AND key = 'walk'"), 'the first page ran');
  assert.equal(outputsKnown(w.db), false);
  assert.ok(w.kept(old.id) && trace());
  state.busy = false;
  w.clock.advance(EVERY_MS);
  await end();
  assert.ok(outputsKnown(w.db) && w.gone(old.id) && trace(), 'the reader caught up only after the trace step');
  state.traceDays = 0;
  w.clock.advance(EVERY_MS);
  await end();
  assert.ok(trace(), 'the setting is read again each round');
  state.traceDays = 30;
  w.clock.advance(EVERY_MS);
  await end();
  assert.equal(trace(), undefined);
  await handle.stop();
});

test('wired: with 0, or while the settings cannot be used, neither a full text nor a step goes; both go once 30 days hold again', async (t) => {
  const w = world(t);
  const old = await w.answer('long ago');
  w.db.run('UPDATE runs SET ended_at = ?', [w.clock.now()]);
  w.crowd();
  w.clock.advance(40 * DAY);
  const { handle, end, state } = wired(w);
  const step = () => Boolean(w.db.get('SELECT 1 FROM run_items WHERE id = ?', [old.result]));
  const rounds = async () => { for (let i = 0; i < 3; i++) { w.clock.advance(EVERY_MS); await end(); } };
  state.traceDays = 0;
  await rounds();
  assert.deepEqual([w.kept(old.id), step()], [true, true], '0 keeps both');
  state.traceDays = 30;
  state.applies = false; // get() says 30, the file does not
  await rounds();
  assert.deepEqual([w.kept(old.id), step()], [true, true], 'days nobody can vouch for remove nothing');
  state.applies = true;
  await rounds();
  assert.deepEqual([w.gone(old.id), step()], [true, false]);
  await handle.stop();
});

test('wired: stopping during removal drains that file before database close and starts no more work', async (t) => {
  const w = world(t);
  const ids = [(await w.answer('a')).id, (await w.answer('b')).id];
  w.crowd();
  w.clock.advance(KEEP_MS);
  let stop: Promise<void> | undefined;
  const calls: string[] = [];
  const { handle, end } = wired(w, { remove: async (id, also) => {
    calls.push('started');
    stop = handle.stop().then(() => { calls.push('stopped'); });
    const removed = await w.blobs.remove(id, also);
    calls.push('finished');
    return removed;
  } });
  await end();
  await stop;
  assert.deepEqual(calls, ['started', 'finished', 'stopped']);
  assert.equal(ids.filter(w.gone).length, 1);
  assert.equal(ids.filter(w.kept).length, 1);
});

test('a clock that was set back removes nothing early and forgets no file', async (t) => {
  const w = world(t);
  const early = await w.answer('written a year ahead');
  w.crowd();
  w.clock.set(NOW - 365 * DAY);
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(early.id));
  // Looked at with the clock far ahead, then set right: "again tomorrow" of then is years away now.
  const named = await w.answer('named for a while');
  w.crowd();
  w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('x', 'y', ?, 0)", [JSON.stringify(named.id)]);
  w.clock.set(NOW + 900 * DAY);
  await w.step.run(LATER);
  w.db.run("DELETE FROM kv WHERE ns = 'x'");
  w.clock.set(NOW);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(named.id));
});

test('nothing goes before the journal is read to its end, also when the clock jumps ahead and back', async (t) => {
  const w = world(t);
  const answer = await w.answer('old');
  w.crowd();
  w.clock.advance(KEEP_MS);
  const at = w.clock.now();
  let looks = 0;
  // Only the first look, the one of the journal's reader, says that the time is up.
  const step = outputCleanup({ ...w.deps, clock: { now: () => (looks++ ? at : at + 2 * DAY) } });
  assert.equal(await step.run(at + DAY), 0);
  assert.equal(outputsKnown(w.db), false);
  assert.ok(w.kept(answer.id));
  assert.equal(await step.run(at + DAY), 1, 'the next round reads it and goes on');
});

test('not even an old tool row with the exact name, type and bytes proves that nobody kept the file', async (t) => {
  const db = new Db(':memory:');
  migrate(db, { until: 157 });
  const w = world(t, db);
  w.run('run_1');
  const files: string[] = [];
  for (const [i, name] of [outputName('shell.exec'), 'shell.exec-OUTPUT.txt', 'my notes-output.txt', 'notes.txt', outputName('shell.exec')].entries()) {
    const text = 'report ' + i;
    const id = sha(text);
    files.push(id);
    mkdirSync(path.dirname(w.blobs.path(id)), { recursive: true });
    writeFileSync(w.blobs.path(id), text);
    db.run("INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, 'text/plain', ?, ?)", [id, name, text.length, NOW]);
    if (i === 4) mediaRow(w, id, {});
    w.row('ri_' + i, 'run_1', 'tool_result', i % 2 ? { output: 'x', blobIds: [id] } : { output: 'x', outputBlob: id });
  }
  migrate(db);
  const position = db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'tool_outputs' AND key = 'walk'");
  assert.equal(outputsKnown(db), false);
  assert.equal((await w.answer('report 0')).id, files[0], 'another tool gave the same bytes after the upgrade');
  const fresh = await w.answer('a new answer');
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 1);
  assert.ok(w.gone(fresh.id));
  assert.equal(outputsKnown(db), true);
  for (const id of files) assert.ok(w.kept(id) && !isOutput(db, id));
  // The reader's place goes with the turn. It has to read the old rows; they still cannot give a file a mark.
  db.run('DELETE FROM run_items WHERE run_id = ?', [fresh.run]);
  assert.equal(await readJournal(db, w.clock, w.clock.now(), async () => undefined), false);
  assert.equal(outputsKnown(db), false, 'the reader started again');
  assert.equal(await w.step.run(LATER), 0);
  assert.equal(outputsKnown(db), true);
  for (const id of files) assert.ok(w.kept(id) && !isOutput(db, id));
  assert.equal(JSON.parse(position?.value ?? '{}').id, 'ri_4', 'the reader starts after the old rows');
});

test('a database that already took step 159 gets the marks with step 160, and what it holds stays', async (t) => {
  const db = new Db(':memory:');
  migrate(db, { until: 159 });
  assert.equal(db.get("SELECT 1 FROM sqlite_master WHERE name = 'tool_outputs'"), undefined, '159 is another step');
  assert.ok(db.get("SELECT 1 FROM sqlite_master WHERE name = 'held_drafts'"), '159 is the chat reference');
  db.run(`INSERT INTO accounts (id, provider, label, auth, state, priority, enabled, detected, created_at, only_for)
    VALUES ('acc_1', 'anthropic', 'Anthropic', 'cli', 'ok', 0, 1, 0, 1, '{"at":5}')`);
  const w = world(t, db);
  w.row('ri_old', w.run('run_1'), 'tool_result', { output: 'x' });
  assert.deepEqual(migrate(db), { from: 159, to: SCHEMA_VERSION });
  assert.equal(db.get<{ only_for: string }>("SELECT only_for FROM accounts WHERE id = 'acc_1'")?.only_for, '{"at":5}');
  const place = db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'tool_outputs' AND key = 'walk'");
  assert.equal(JSON.parse(place?.value ?? '{}').id, 'ri_old', 'the reader starts after the old rows');
  assert.ok(isOutput(db, (await w.answer('a new answer')).id), 'a new answer gets its mark');
});

test('old bytes without a card stay too when a tool gives them again', async (t) => {
  const w = world(t);
  const id = sha('an old file');
  mkdirSync(path.dirname(w.blobs.path(id)), { recursive: true });
  writeFileSync(w.blobs.path(id), 'an old file');
  assert.equal((await w.answer('an old file')).id, id);
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(id) && !isOutput(w.db, id));
});

test('a card without bytes is no blank cheque for a tool either', async (t) => {
  const w = world(t);
  const id = sha('already on the way');
  w.db.run("INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, 'text/plain', 18, ?)", [id, outputName('shell.exec'), NOW]);
  assert.equal((await w.answer('already on the way')).id, id);
  w.crowd();
  w.clock.advance(300 * DAY);
  assert.equal(await w.step.run(LATER), 0);
  assert.ok(w.kept(id) && !isOutput(w.db, id));
});

test('a tool that cannot tell whether the bytes are there stops before writing', { skip: process.platform === 'win32' }, async (t) => {
  const w = world(t);
  const file = w.blobs.path(sha('text'));
  mkdirSync(path.dirname(path.dirname(file)), { recursive: true });
  writeFileSync(path.dirname(file), 'not a directory');
  // On Unix stat fails with ENOTDIR, not ENOENT. Getting as far as mkdir would give EEXIST instead.
  await assert.rejects(() => w.blobs.putOutput(bytes('text'), outputName('shell.exec')), { code: 'ENOTDIR' });
});

test('the journal is read once to its end, then only its new rows; when its place is lost it starts again', async (t) => {
  const w = world(t);
  const none = async () => undefined;
  const first = await w.answer('one');
  assert.equal(await readJournal(w.db, w.clock, w.clock.now(), none), false, 'no time: not known');
  assert.equal(outputsKnown(w.db), false);
  assert.equal(await readJournal(w.db, w.clock, LATER, none), true);
  const place = () => w.db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'tool_outputs' AND key = 'walk'")!.value;
  assert.equal(JSON.parse(place()).id, first.result);
  // The row at its place went with its turn, and the number is given to a new row: that one must be read too.
  w.db.run('DELETE FROM run_items');
  w.db.run("DELETE FROM tool_outputs WHERE item_id != ''");
  const second = await w.answer('two');
  w.db.run("UPDATE tool_outputs SET item_id = '' WHERE file_id = ?", [second.id]); // marked, its row not seen yet
  assert.equal(await readJournal(w.db, w.clock, w.clock.now(), none), false);
  assert.equal(outputsKnown(w.db), false, 'meanwhile nobody relies on the marks');
  assert.equal(await readJournal(w.db, w.clock, LATER, none), true);
  assert.ok(w.db.get('SELECT 1 FROM tool_outputs WHERE file_id = ? AND item_id = ?', [second.id, second.result]));
});

test('a last row that is replaced while the reading waits is read too, though newer rows follow it', async (t) => {
  const w = world(t);
  const { db } = w;
  const { id } = await w.blobs.putOutput(bytes('an answer'), outputName('shell.exec'));
  w.run('run_1');
  for (let n = 1; n <= 50; n++) w.row('ri_' + n, 'run_1', 'tool_result', { output: 'x' }); // one step of the reading
  const rowOf = (item: string) => db.get<{ rowid: number }>('SELECT rowid FROM run_items WHERE id = ?', [item])?.rowid;
  const number = rowOf('ri_50');
  let waits = 0;
  assert.equal(await readJournal(db, w.clock, LATER, async () => {
    if (++waits > 1) return;
    db.run("DELETE FROM run_items WHERE id = 'ri_50'");
    w.row('ri_new', 'run_1', 'tool_result', { outputBlob: id });
    w.row('ri_after', 'run_1', 'tool_result', { output: 'x' });
  }), true);
  assert.equal(rowOf('ri_new'), number, 'it took the number of the row that went');
  assert.ok(outputsKnown(db));
  assert.ok(db.get('SELECT 1 FROM tool_outputs WHERE file_id = ? AND item_id = ?', [id, 'ri_new']));
});

test('a partial reading and a restart link the rows to marked answers only', async (t) => {
  const w = world(t);
  const { db } = w;
  w.run('run_1');
  const files: string[] = [];
  for (let n = 0; n < 60; n++) {
    const data = bytes('answer ' + n);
    const name = outputName('shell.exec');
    const { id } = n % 2 ? await w.blobs.putOutput(data, name) : await w.blobs.put(data, name, 'text/plain');
    files.push(id);
    w.row('ri_' + n, 'run_1', 'tool_result', { output: 'x', blobIds: [id] });
  }
  let looks = 0;
  assert.equal(await readJournal(db, { now: () => looks++ }, 1, async () => undefined), false, 'one step, not all');
  const at = JSON.parse(db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'tool_outputs' AND key = 'walk'")!.value) as { id: string };
  db.run('DELETE FROM run_items WHERE id = ?', [at.id]);
  assert.equal(await readJournal(db, w.clock, LATER, async () => undefined), true);
  for (const [i, id] of files.entries()) {
    assert.equal(isOutput(db, id), Boolean(i % 2));
    assert.equal(Boolean(db.get("SELECT 1 FROM tool_outputs WHERE file_id = ? AND item_id = ?", [id, 'ri_' + i])), Boolean(i % 2));
  }
});

test('a path handed to a model stays readable even when its only reader is a dormant agent', async (t) => {
  const w = world(t);
  const secrets = { redact: (text: string) => text } as unknown as SecretService;
  const long = 'x'.repeat(40_000);
  const { output, blobIds } = await finalizeOutput({ content: [{ type: 'text', text: long }] }, { secrets, files: w.blobs }, 'web.fetch');
  const id = sha(long);
  assert.deepEqual(blobIds, [id]);
  const part = output.content[0]!;
  assert.ok(part.type === 'text' && part.text.includes(JSON.stringify(w.blobs.path(id))));
  const system = path.join(w.temp.dir, 'SYSTEM.md');
  writeFileSync(system, w.blobs.path(id));
  const later = await w.answer('a restored answer'.repeat(400));
  const restored = wholeOutput({ files: w.blobs }, { outputBlob: later.id }, 512);
  assert.ok(restored.includes(JSON.stringify(w.blobs.path(later.id))));
  const unused = await w.answer('unused text');
  w.crowd();
  w.clock.advance(UNSEEN_MS + DAY);
  assert.equal(await outputCleanup(w.deps).run(LATER), 1);
  assert.ok(w.gone(unused.id));
  assert.equal(readFileSync(readFileSync(system, 'utf8'), 'utf8'), long);
  assert.equal(readFileSync(w.blobs.path(later.id), 'utf8'), 'a restored answer'.repeat(400));
  assert.ok(isOutput(w.db, id) && isOutput(w.db, later.id), 'kept privately, not as ordinary files');
});

test('if the store cannot keep a path, neither the answer nor a later restore promises it', async (t) => {
  const w = world(t);
  const secrets = { redact: (text: string) => text } as unknown as SecretService;
  w.db.exec("CREATE TRIGGER no_pin BEFORE INSERT ON kv WHEN NEW.ns = 'files.shared-output' BEGIN SELECT RAISE(ABORT, 'no room'); END");
  const long = 'y'.repeat(40_000);
  const { output, blobIds } = await finalizeOutput({ content: [{ type: 'text', text: long }] }, { secrets, files: w.blobs }, 'web.fetch');
  assert.deepEqual(blobIds, [sha(long)]);
  const part = output.content[0]!;
  assert.ok(part.type === 'text' && part.text.includes('no stored copy') && !part.text.includes(sha(long)));
  assert.ok(!wholeOutput({ files: w.blobs }, { blobIds, output: 'preview' }, 512).includes(sha(long)));
});

test('permanent answers of a finished split still name files beyond the first line', async (t) => {
  const w = world(t);
  split(w, 'sp_1', { status: 'done' });
  const run = w.run('run_split', { split: 'sp_1' });
  const unused = await w.answer('other text', run);
  const ids = [];
  for (const [i, name] of ['Answer', 'To my origin'].entries()) {
    const { id } = await w.answer('report ' + i, run);
    ids.push(id);
    w.row('ri_note' + i, run, 'note', { text: 'Details follow.\nFull report: ' + w.blobs.path(id) });
    w.db.run('UPDATE run_items SET name = ? WHERE id = ?', [name, 'ri_note' + i]);
  }
  w.db.run('UPDATE runs SET summary = ? WHERE id = ?', ['Details follow.', run]);
  w.clock.advance(UNSEEN_MS + DAY);
  assert.equal(await outputCleanup(w.deps).run(LATER), 1);
  assert.ok(w.gone(unused.id));
  for (const [i, id] of ids.entries()) assert.equal(readFileSync(w.blobs.path(id), 'utf8'), 'report ' + i);
});

test('answers no longer enter the media library, by either way they are stored', async (t) => {
  const w = world(t);
  const seen: FileRef[] = [];
  const files = withMediaHook(w.blobs, (file) => { seen.push(file); }, w.log);
  const secrets = { redact: (text: string) => text } as unknown as SecretService;
  const long = 'x'.repeat(40_000);
  const output = await finalizeOutput({ content: [{ type: 'text', text: long }, { type: 'text', text: 'and a short part' }] } as never, { secrets, files } as never, 'web.fetch');
  const journal = new Journal({
    db: w.db, clock: w.clock, bus: recordingBus().bus, log: w.log,
    keepOutput: async (text, name, _runId, itemId) => (await w.blobs.putOutput(bytes(text), outputName(name), itemId)).id,
  });
  journal.start({ id: 'run_1', agentId: 'ag_a', trigger: 'message' } as never);
  const item = journal.item('run_1', { kind: 'tool_result', name: 'Bash', data: { callId: 'c', output: 'y'.repeat(5000) } });
  await journal.settled();
  assert.deepEqual(seen, []);
  const marks = w.db.all<{ name: string; item_id: string }>('SELECT f.name, o.item_id FROM tool_outputs o JOIN files f ON f.id = o.file_id ORDER BY f.name, o.item_id');
  assert.deepEqual(marks.map((mark) => [mark.name, mark.item_id]), [['Bash-output.txt', item.id], ['web.fetch-output.txt', ''], ['web.fetch-output.txt', '']]);
  assert.ok(output);
  await files.put(bytes('a file'), 'a.txt');
  assert.equal(seen.length, 1, 'a file still does');
});

test('a reading that did not come to its end goes on where it stopped', async (t) => {
  const w = world(t);
  const { id } = await w.answer('named in the last table read');
  w.db.exec('CREATE TABLE zz_last (body TEXT)');
  w.db.run('INSERT INTO zz_last VALUES (?)', [id]);
  const named = new NamedFiles(w.db, w.settingsFile);
  const heard = () => w.db.get<{ n: number }>("SELECT count(*) AS n FROM temp.sqlite_master WHERE type = 'trigger' AND name LIKE 'named%'")!.n;
  let now = 0, rounds = 1, first = 0;
  while (!(await named.read({ now: () => now++ }, now + 3, async () => undefined))) { first ||= heard(); rounds++; assert.ok(rounds < 200); }
  assert.ok(rounds > 5);
  assert.ok(first > 0 && first < heard(), `the time is up while the triggers are made too: ${first} of ${heard()}`);
  assert.ok(named.has(id));
  await named.close(async () => undefined);
});

test('a pause to let the app work can stop the name scan even with time left', async (t) => {
  const w = world(t);
  const named = new NamedFiles(w.db, w.settingsFile);
  let pauses = 0;
  assert.equal(await named.read(w.clock, LATER, async () => { pauses++; }, () => pauses === 0), false);
  assert.equal(pauses, 1, 'no second batch of triggers');
  assert.equal(await named.read(w.clock, LATER, async () => {}, () => true), true);
  await named.close(async () => {});
});

test('nothing written while the names are read is missed, also not while the triggers are still being made', async (t) => {
  const w = world(t);
  const MOST = 600;
  w.db.exec('CREATE TABLE zz_last (body TEXT)');
  w.db.tx(() => {
    for (let n = 0; n < MOST; n++) {
      w.db.run('INSERT INTO zz_last (rowid, body) VALUES (?, ?)', [n + 1, '']);
      w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('old', ?, '0', 0)", [`k${n}`]);
    }
  });
  const heard = () => w.db.get<{ n: number }>("SELECT count(*) AS n FROM temp.sqlite_master WHERE type = 'trigger' AND name LIKE 'named%'")!.n;
  const named = new NamedFiles(w.db, w.settingsFile);
  const written: Array<[string, string]> = [], steps: number[] = [];
  // In every pause the app writes: new rows and changed ones, in a table read early and in the last one, and a turn that starts.
  const pause = async () => {
    const n = steps.push(heard()) - 1;
    assert.ok(n < MOST);
    const id = (what: string) => { const made = sha(`${what} ${n}`); written.push([`${what} in pause ${n}`, made]); return made; };
    w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('new', ?, ?, 0)", [`k${n}`, JSON.stringify(id('new in kv'))]);
    w.db.run("UPDATE kv SET value = ? WHERE ns = 'old' AND key = ?", [JSON.stringify(id('changed in kv')), `k${n}`]);
    w.db.run('INSERT INTO zz_last VALUES (?)', [id('new in the last table')]);
    w.db.run('UPDATE zz_last SET body = ? WHERE rowid = ?', [id('changed in the last table'), n + 1]);
    w.row(`ri_p${n}`, w.run(`run_p${n}`, { status: 'running' }), 'tool_call', { args: { path: id('read by a new turn') } });
  };
  assert.equal(await named.read({ now: () => 0 }, 1, pause), true);
  assert.deepEqual(written.filter(([, id]) => !named.has(id)).map(([what]) => what), []);
  const making = steps.filter((n, i) => i === 0 || n > steps[i - 1]);
  assert.ok(making.length > 3 && making[0] <= 10, `the triggers came in groups: ${making.join(', ')}`);

  const all = heard(), left: number[] = [];
  await named.close(async () => { left.push(heard()); });
  assert.ok(left.length > 3 && left[0] >= all - 10, `and went in groups: ${left.join(', ')}`);
  assert.equal(heard(), 0);
});

test('between two rounds the app\'s writes are heard only while the reading is not over', async (t) => {
  const w = world(t);
  for (let n = 0; n < 3; n++) await w.answer(`answer ${n}`);
  w.crowd();
  w.clock.advance(KEEP_MS);
  const heard = () => Boolean(w.db.get("SELECT 1 FROM temp.sqlite_master WHERE name LIKE 'named%'"));
  const at = w.clock.now();
  let looks = 0, most = 6;
  const step = outputCleanup({ ...w.deps, clock: { now: () => (++looks > most ? LATER : at) }, files: { remove: async (id, also) => { most = 0; return w.blobs.remove(id, also); } } });
  assert.equal(await step.run(LATER), 0);
  assert.ok(heard(), 'the reading goes on in the next round');
  most = LATER;
  assert.equal(await step.run(LATER), 1, 'read to the end; the time ran out after the first removal');
  assert.equal(heard(), false);
  most = LATER;
  assert.equal(await step.run(LATER), 1);
  most = LATER;
  assert.equal(await step.run(LATER), 1);
  assert.equal(heard(), false);
});

test('a round whose time is up just as the reading is over gives the next one its first file', async (t) => {
  const w = world(t);
  await w.answer('old');
  w.crowd();
  w.clock.advance(KEEP_MS);
  const at = w.clock.now();
  let looks = 0, most = LATER, asked = 0;
  // It says that the file went, and leaves it: so every round has the same to do.
  const start = () => outputCleanup({ ...w.deps, clock: { now: () => (++looks > most ? LATER : at) }, files: { remove: async () => { asked = looks; return true; } } });
  await start().run(LATER); // the journal is read
  looks = 0;
  await start().run(LATER);
  const whole = asked;
  assert.ok(whole > 20);
  for (most = whole - 5; most <= whole; most++) {
    const step = start();
    asked = 0;
    for (let round = 0; round < 4 && !asked; round++) { looks = 0; await step.run(LATER); }
    assert.ok(asked, `with time for ${most} of ${whole} looks at the clock`);
  }
});

test('a round takes at most 5,000 distinct files even with duplicates on the first page', async (t) => {
  const w = world(t);
  w.db.tx(() => {
    for (let n = 0; n < 5001; n++) {
      const id = sha(String(n));
      w.db.run("INSERT INTO files (id, name, mime, size, created_at) VALUES (?, 'log', 'text/plain', 1, ?)", [id, NOW]);
      w.db.run("INSERT INTO tool_outputs (file_id, item_id, at) VALUES (?, 'gone', ?)", [id, NOW + 1]);
      if (!n) w.db.run("INSERT INTO tool_outputs (file_id, item_id, at) VALUES (?, 'another', ?)", [id, NOW]);
    }
  });
  w.clock.advance(KEEP_MS + 1);
  const step = outputCleanup({ ...w.deps, files: { remove: async () => true } });
  assert.equal(await step.run(LATER), 5000);
});

test('an error reaching settings is not evidence that no setting uses the file', { skip: process.platform === 'win32' }, async (t) => {
  const w = world(t);
  const old = await w.answer('might be named in settings');
  w.crowd();
  w.clock.advance(KEEP_MS);
  writeFileSync(w.settingsFile, 'not a directory');
  const step = outputCleanup({ ...w.deps, settingsFile: path.join(w.settingsFile, 'child.json') });
  await assert.rejects(step.run(LATER), { code: 'ENOTDIR' });
  assert.ok(w.kept(old.id));
});

test('a setting changed while a round runs counts, even when a copy keeps the time and size', async (t) => {
  const w = world(t);
  const answers = [];
  for (let i = 0; i < 40; i++) answers.push(await w.answer(`answer ${i}`));
  w.crowd();
  writeFileSync(w.settingsFile, JSON.stringify({ profile: { avatarFileId: sha('initial avatar') } }));
  utimesSync(w.settingsFile, 1, 1);
  w.clock.advance(KEEP_MS);
  const last = answers.sort((a, b) => a.id.localeCompare(b.id)).at(-1)!; // equal ages: sorted by id
  let removals = 0;
  const step = outputCleanup({ ...w.deps, files: { remove: async (id, also) => {
    if (!removals++) {
      writeFileSync(w.settingsFile, JSON.stringify({ profile: { avatarFileId: last.id } }));
      utimesSync(w.settingsFile, 1, 1); // a copy with exactly the same timestamp and length
    }
    return w.blobs.remove(id, also);
  } } });
  assert.equal(await step.run(LATER), 39);
  assert.ok(w.kept(last.id));

  // `has` alone looks at no file: whoever asks says when to look again.
  const named = new NamedFiles(w.db, w.settingsFile);
  await named.read({ now: () => 0 }, 1, async () => undefined);
  assert.equal(named.has(last.id), false);
  named.look();
  assert.ok(named.has(last.id));
  await named.close(async () => undefined);
});
