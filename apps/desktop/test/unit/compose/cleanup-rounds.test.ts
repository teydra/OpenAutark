// 16.1.16 (24.12.2026): what the quiet clean-up takes and what it leaves, round by round (runtime/compose/data-lifecycle.ts): both
// its steps as the app runs them, in a small company with a real database and real files, on a clock the test sets.
// The numbers it prints: files and their bytes as they lie on the disk; for journal rows the bytes of their text, which is not
// how much smaller the database file gets. The time is only shown, never judged.
// Owns: these amounts and that everything else is unchanged. Never: a real company folder.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createDataLifecycle } from '../../../src/runtime/compose/data-lifecycle.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { outputName } from '../../../src/runtime/files/tool-outputs.ts';
import { ROOT_SETTINGS } from '../../../src/runtime/root/layout.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { ManualClock, MemoryLogger } from '../fakes.ts';
import { recordingBus, tempDir } from '../store/helpers.ts';

const hour = 3_600_000;
const day = 24 * hour;
const start = Date.UTC(2026, 11, 24, 12);

test('a little each hour: disk files, journal payload and surviving content', async (t) => {
  const temp = tempDir('s5-clean-usage-');
  const db = new Db(path.join(temp.dir, 'workforce.db'));
  let life: ReturnType<typeof createDataLifecycle> | undefined;
  t.after(async () => {
    try { await life?.stop(); } finally { db.close(); temp.cleanup(); }
  });
  migrate(db);
  const clock = new ManualClock(start - 40 * day);
  const log = new MemoryLogger();
  const { bus } = recordingBus();
  const root = path.join(temp.dir, 'blobs');
  const blobs = new Blobs({ db, clock, log, blobs: root });
  const files = new Map<string, { bytes: Buffer; due: number }>();
  const entries = new Map<string, { data: string; due: number }>();
  function run(id: string, agent = 'ag_a') {
    db.run("INSERT INTO runs (id,agent_id,trigger,status,started_at,ended_at) VALUES (?,?,'message','done',?,?)",
      [id, agent, clock.now() - 1, clock.now()]);
  }
  function entry(runId: string, payload: object, due = Infinity, answer = false) {
    const seq = entries.size + 1;
    const id = 'ri_' + seq;
    const data = JSON.stringify(payload);
    db.run('INSERT INTO run_items (id,run_id,seq,kind,name,data,created_at) VALUES (?,?,?,?,?,?,?)',
      [id, runId, seq, answer ? 'note' : 'tool_result', answer ? 'Answer' : 'shell.exec', data, clock.now()]);
    entries.set(id, { data, due });
  }
  async function output(runId: string, due = Infinity, traceDue = Infinity) {
    const callId = 'c_' + files.size;
    const bytes = Buffer.from((callId + ':').padEnd(16_384, 'x'));
    const item = 'ri_' + (entries.size + 1);
    const { id } = await blobs.putOutput(bytes, outputName('shell.exec'), item);
    files.set(id, { bytes, due });
    entry(runId, { callId, output: bytes.toString('utf8', 0, 100), outputBlob: id }, traceDue);
    return id;
  }

  const bytes = Buffer.from('Keep my original file.');
  const saved = await blobs.put(bytes, 'notes.txt', 'text/plain');
  files.set(saved.id, { bytes, due: Infinity });
  run('run_context', 'ag_quiet'); // The only turn for this agent, despite its age.
  await output('run_context');
  run('run_chat');
  const attached = await output('run_chat', Infinity, 1); // The trace goes, not the attachment.
  const attachments = JSON.stringify([{ fileId: attached }]);
  const body = 'Here is the report.';
  db.run("INSERT INTO conversations (id,title,created_by,created_at,updated_at) VALUES ('c_1','Report','human',0,0)");
  db.run("INSERT INTO messages (id,conversation_id,seq,author_id,author_kind,body,attachments,meta,created_at) VALUES ('m_1','c_1',1,'human','human',?,?,'{}',0)",
    [body, attachments]);

  // Separate cohorts cross the 30-day trace and 3-day file cutoffs half an hour before each round.
  for (let i = 0; i < 3; i++) {
    clock.set(start - 30 * day + (i - 0.5) * hour);
    const id = 'run_trace_' + i;
    run(id);
    for (let j = 0; j < 18; j++) entry(id, { callId: 'old_' + j, output: 'ö'.repeat(512) }, i + 1);
    entry(id, { answer: true, text: 'Final answer ' + i }, Infinity, true);
  }
  for (let i = 0; i < 3; i++) {
    clock.set(start - 3 * day + (i - 0.5) * hour);
    const id = 'run_files_' + i;
    run(id);
    for (let j = 0; j < 16; j++) await output(id, i + 1);
  }
  for (let i = 0; i < 60; i++) {
    clock.set(start - hour + i);
    run('run_recent_' + i);
  }
  clock.set(start);
  const handle = createDataLifecycle({
    db, clock, log, bus, paths: { data: temp.dir, workspace: path.join(temp.dir, 'workspace'), accounts: path.join(temp.dir, 'accounts') },
    settings: { get: () => ({ lifecycle: { retention: { traceDays: 30 } } }) },
  } as unknown as RuntimeServices, { files: blobs, notesKnown: () => true });

  life = handle;
  function measure() {
    const disk = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .map((file) => statSync(path.join(root, file))).filter((s) => s.isFile());
    const rows = db.get<{ entries: number; jsonBytes: number }>(
      'SELECT count(*) AS entries, sum(length(CAST(data AS BLOB))) AS jsonBytes FROM run_items')!;
    return { blobs: disk.length, blobBytes: disk.reduce((sum, s) => sum + s.size, 0), ...rows };
  }
  function verify(round: number) {
    const chat = db.get<{ body: string; attachments: string }>("SELECT body,attachments FROM messages WHERE id='m_1'");
    assert.equal(chat?.body, body);
    assert.equal(chat?.attachments, attachments);
    for (const [id, file] of files) {
      const kept = file.due > round;
      assert.equal(Boolean(blobs.get(id)), kept, 'card ' + id);
      assert.equal(existsSync(blobs.path(id)), kept, 'file ' + id);
      if (kept) assert.deepEqual(readFileSync(blobs.path(id)), file.bytes, id);
    }
    for (const [id, row] of entries) {
      assert.equal(db.get<{ data: string }>('SELECT data FROM run_items WHERE id=?', [id])?.data,
        row.due > round ? row.data : undefined, id);
    }
    assert.equal(db.get<{ n: number }>('SELECT count(*) AS n FROM runs')?.n, 68);
  }

  verify(0);
  assert.equal(measure().blobs, 51);
  let completed = 0;
  for (const [offset, round] of [[0, 1], [hour - 1, 1], [hour, 2], [2 * hour, 3], [3 * hour, 3]] as const) {
    clock.set(start + offset);
    const before = measure();
    const began = performance.now();
    bus.emit('run.upserted', { id: 'run_trigger', agentId: 'ag_a', trigger: 'message', status: 'done', startedAt: 1, endedAt: clock.now() });
    await handle.settled();
    const ms = Number((performance.now() - began).toFixed(3));
    const after = measure();
    t.diagnostic(JSON.stringify({ offsetMs: offset, ms, before, after }));
    if (round === completed) {
      assert.deepEqual(after, before, offset < hour ? 'too early despite newly due data' : 'nothing left due');
    } else {
      assert.equal(before.blobs - after.blobs, 16);
      assert.equal(before.blobBytes - after.blobBytes, 16 * 16_384);
      assert.equal(before.entries - after.entries, round === 1 ? 19 : 18);
      assert.ok(after.jsonBytes < before.jsonBytes);
    }
    assert.equal(after.jsonBytes, [...entries.values()].reduce((sum, e) => sum + (e.due > round ? Buffer.byteLength(e.data) : 0), 0));
    verify(round);
    completed = round;
  }
});

test('a disk edit to keep everything while removing an output stops both the file and trace before the watcher runs', async (t) => {
  const temp = tempDir('wf-keep-work-');
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock(start - 40 * day);
  const log = new MemoryLogger();
  const { bus } = recordingBus();
  const settings = new SettingsStore({ db, clock, bus, dataDir: temp.dir, env: { locale: 'en-US', timezone: 'UTC' } });
  let life: ReturnType<typeof createDataLifecycle> | undefined;
  t.after(async () => {
    try { await life?.stop(); } finally { settings.close(); db.close(); temp.cleanup(); }
  });
  const blobs = new Blobs({ db, clock, log, blobs: path.join(temp.dir, 'blobs') });
  const { id } = await blobs.putOutput(Buffer.from('text'.repeat(4096)), outputName('files.read'), 'step');
  for (let i = 0; i <= 60; i++) db.run(
    "INSERT INTO runs (id,agent_id,trigger,status,started_at,ended_at) VALUES (?,'ag_a','message','done',?,?)",
    ['run_' + i, clock.now() + i, clock.now() + i]);
  db.run("INSERT INTO run_items (id,run_id,seq,kind,name,data,created_at) VALUES ('step','run_0',1,'tool_result','files.read',?,?)",
    [JSON.stringify({ callId: 'old', output: 'text', outputBlob: id }), clock.now()]);
  clock.set(start);
  settings.get(); // no watcher in this test
  const file = path.join(temp.dir, ROOT_SETTINGS);
  const initial = readFileSync(file, 'utf8');
  const keep = initial.replace('"traceDays": 30', '"traceDays":  0');
  assert.notEqual(keep, initial);
  let edited = false;
  const handle = createDataLifecycle({
    db, clock, log, bus, paths: { data: temp.dir, workspace: path.join(temp.dir, 'workspace'), accounts: path.join(temp.dir, 'accounts') }, settings,
  } as unknown as RuntimeServices, {
    notesKnown: () => true,
    files: { remove: async (key, output) => {
      if (!edited) { writeFileSync(file, keep); edited = true; }
      return blobs.remove(key, output);
    } },
  });
  life = handle;
  async function round() {
    clock.advance(hour);
    bus.emit('run.upserted', { id: 'run_trigger', agentId: 'ag_a', trigger: 'message', status: 'done', startedAt: 1, endedAt: clock.now() });
    await handle.settled();
    return [!!blobs.get(id), existsSync(blobs.path(id)), !!db.get("SELECT 1 FROM run_items WHERE id='step'")];
  }
  const first = await round();
  assert.ok(edited, 'the output reached the final check');
  assert.deepEqual(first, [true, true, true]);
  assert.equal(readFileSync(file, 'utf8'), keep, 'checking must not rewrite an outside edit');
  settings.fromDisk();
  assert.deepEqual(await round(), [true, true, true]);
  settings.update({ lifecycle: { retention: { traceDays: 30 } } });
  assert.deepEqual(await round(), [false, false, false], 'both were due and go when allowed again');
});
