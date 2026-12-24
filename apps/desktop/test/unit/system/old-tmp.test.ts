// The company's own temp folder empties itself (24.12.2026, system/old-tmp.ts, temp-uses.ts, remove-tree.ts): what goes and, more
// important, what stays. Works only in a folder of its own; "a week later" is the clock, because nobody can set when a file was made.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, promises as fsp, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync, type Stats } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { foldText } from '../../../src/shared/text/normalize.ts';
import { keptTexts } from '../../../src/runtime/system/temp-uses.ts';
import { KEEP_MS, oldTmp } from '../../../src/runtime/system/old-tmp.ts';
import { newestIn, removeTree } from '../../../src/runtime/system/remove-tree.ts';

const LONG = Number.MAX_SAFE_INTEGER;
const MINUTE = 60_000;

function world(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), 'old-tmp-test-'));
  const data = path.join(root, 'company');
  const temp = path.join(data, 'tmp');
  const workspace = path.join(root, 'files');
  mkdirSync(temp, { recursive: true });
  const db = new Db(':memory:');
  migrate(db);
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const clock = { at: Date.now() + KEEP_MS + MINUTE, now: () => clock.at };
  const write = (text: string | Buffer, ...parts: string[]) => { const file = path.join(root, ...parts); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); return file; };
  const put = (...parts: string[]) => write('12345', 'company', 'tmp', ...parts);
  const run = (id: string, status: string, step?: string) => {
    db.run('INSERT INTO runs (id, agent_id, trigger, status) VALUES (?, ?, ?, ?)', [id, 'ag_1', '{}', status]);
    if (step) db.run("INSERT INTO run_items (id, run_id, seq, kind, data, created_at) VALUES (?, ?, 1, 'tool_call', ?, 1)", [`it_${id}`, id, step]);
  };
  return { root, data, temp, workspace, db, clock, put, run, write, step: oldTmp({ clock, db, paths: { data, temp, workspace } }), left: () => readdirSync(temp).sort() };
}

/** While the round reads the company's notes, `first` happens. */
function whileReading(t: TestContext, first: (file: string) => void) {
  const readFile = fsp.readFile as (...args: unknown[]) => Promise<unknown>;
  return t.mock.method(fsp, 'readFile', (async (...args: unknown[]) => { first(String(args[0])); return readFile(...args); }) as never).mock;
}

test('what nobody wrote to for a week goes whole; a minute less, or a clock set back, keeps it', async (t) => {
  const w = world(t);
  w.put('models', 'deep', 'a.onnx');
  w.put('models', 'b.tar');
  w.put('review.diff');
  mkdirSync(path.join(w.temp, 'empty'));
  w.clock.at -= 2 * MINUTE;
  assert.equal(await w.step.run(LONG), 0, 'a minute short of a week');
  w.clock.at -= 30 * KEEP_MS;
  assert.equal(await w.step.run(LONG), 0, 'the clock was set back');
  assert.deepEqual(w.left(), ['empty', 'models', 'review.diff']);
  w.clock.at += 31 * KEEP_MS;
  assert.equal(await w.step.run(LONG), 3);
  assert.deepEqual(w.left(), []);
  assert.equal(await w.step.run(LONG), 0, 'a second round finds nothing');
});

test('the newest thing inside gives the age, whatever date it carries', async (t) => {
  const w = world(t);
  const file = w.put('mixed', 'deep', 'today.txt');
  w.clock.at = Date.now();
  for (const one of [file, path.dirname(file), path.join(w.temp, 'mixed')]) utimesSync(one, 1, 1); // unpacked now: the dates are the archive's
  assert.equal(await w.step.run(LONG), 0);
  utimesSync(file, new Date(w.clock.at + 30 * KEEP_MS), new Date(w.clock.at + 30 * KEEP_MS)); // written to a month from now
  w.clock.at += 30 * KEEP_MS + MINUTE;
  assert.equal(await w.step.run(LONG), 0, 'one new file deep inside keeps the whole entry');
  assert.deepEqual(w.left(), ['mixed']);
});

test('the app\'s standing folders, links and a folder with a repository in it stay; nothing goes through a link', async (t) => {
  const w = world(t);
  const standing = ['uploads', 'people', 'hear-pieces', 'open', 'vision', 'browser-import', 'helper', 'codex-image', 'agy'];
  for (const name of standing) w.put(name, 'x', 'a.bin');
  w.put('pc-cleanup.state');
  w.put('worktree', '.git');
  w.put('clones', 'one', '.git', 'config');
  w.put('mirror', 'HEAD');
  const photo = w.write('a person\'s', 'photos', 'photo.jpg');
  symlinkSync(path.dirname(photo), path.join(w.temp, 'link'), 'junction');
  w.put('with-link', 'a.txt');
  symlinkSync(path.dirname(photo), path.join(w.temp, 'with-link', 'out'), 'junction');
  assert.equal(await w.step.run(LONG), 1);
  assert.deepEqual(w.left(), [...standing, 'pc-cleanup.state', 'worktree', 'clones', 'mirror', 'link'].sort());
  assert.ok(existsSync(photo), 'the link in the folder that went was taken off, not followed');
});

test('what a running or waiting turn uses stays; when the turn has ended it goes', async (t) => {
  const w = world(t);
  w.put('claude-run_1-0a1b2c3d.prompt.md');
  for (const name of ['Models', 'proof', 'old', 'late', 'my pictures']) w.put(name, 'a.bin');
  w.run('run_1', 'running', JSON.stringify({ args: { command: 'node "C:\\data\\tmp\\MODELS\\try.cjs"' } }));
  w.run('run_2', 'queued', JSON.stringify({ args: { command: 'ls $TEMP/proof' } }));
  w.run('run_3', 'done', JSON.stringify({ args: { command: 'ls tmp/old' } }));
  w.run('run_4', 'running'); // a long turn that names it only now
  for (let seq = 1; seq <= 250; seq += 1) w.db.run("INSERT INTO run_items (id, run_id, seq, kind, data, created_at) VALUES (?, 'run_4', ?, 'tool_call', ?, 1)", [`it_4_${seq}`, seq, JSON.stringify({ args: { command: seq === 250 ? 'ls tmp/late' : 'ls' } })]);
  w.run('run_5', 'running', JSON.stringify({ text: '[here](file:///C:/data/tmp/my%20pictures/a.bin)' }));
  assert.equal(await w.step.run(LONG), 1);
  assert.deepEqual(w.left(), ['Models', 'claude-run_1-0a1b2c3d.prompt.md', 'late', 'my pictures', 'proof']);
  w.db.run("UPDATE runs SET status = 'interrupted'");
  assert.equal(await w.step.run(LONG), 5);
});

test('what a turn names only while the round is under way stays: in a new step, in one that grew after it was read, in a new turn', async (t) => {
  const w = world(t);
  const names = ['one', 'two', 'three', 'four', 'five'];
  for (const name of names) w.put(name, 'a.bin');
  w.run('run_1', 'running', '{}');
  w.db.run("INSERT INTO run_items (id, run_id, seq, kind, data, created_at) VALUES ('it_2', 'run_1', 2, 'reasoning', '{}', 1)");
  let named: string[] = [];
  const rename = fsp.rename as (from: string, to: string) => Promise<void>;
  t.mock.method(fsp, 'rename', (async (from: string, to: string) => {
    if (!named.length) { // the first goes, so all steps were read
      named = names.filter((name) => name !== path.basename(from)).slice(0, 3);
      w.db.run("INSERT INTO run_items (id, run_id, seq, kind, data, created_at) VALUES ('it_3', 'run_1', 3, 'tool_call', ?, 1)", [JSON.stringify({ args: { command: `ls tmp/${named[0]}` } })]);
      w.db.run("UPDATE run_items SET data = ? WHERE id = 'it_2'", [JSON.stringify({ summary: `I look into ${named[1]}` })]);
      w.run('run_2', 'queued', JSON.stringify({ args: { command: `ls tmp/${named[2]}` } }));
    }
    return rename(from, to);
  }) as never);
  assert.equal(await w.step.run(LONG), 2);
  assert.deepEqual(w.left(), named.sort());
});

test('a long turn is read once a round, not again for every entry; the app closes meanwhile: nothing goes', async (t) => {
  const w = world(t);
  for (let i = 0; i < 20; i += 1) w.put(`old-${i}`, 'a.bin');
  for (const name of ['mine', 'my-second', 'my-third']) w.put(name, 'a.bin');
  w.run('run_1', 'running');
  for (let seq = 1; seq <= 400; seq += 1) w.db.run("INSERT INTO run_items (id, run_id, seq, kind, data, created_at) VALUES (?, 'run_1', ?, 'tool_call', ?, 1)", [`it_${seq}`, seq, seq === 200 ? '{"text":"mine, my-second and my-third"}' : '{}']);
  let steps = 0;
  let going = true;
  const all = w.db.all.bind(w.db) as (sql: string, params?: never) => unknown[];
  t.mock.method(w.db, 'all', ((sql: string, params?: never) => { const rows = all(sql, params); if (sql.includes('run_items')) { steps += rows.length; going = steps < 100; } return rows; }) as never);
  assert.equal(await w.step.run(LONG, () => going), 0);
  assert.deepEqual([w.left().length, steps], [23, 100]);
  steps = 0;
  assert.equal(await w.step.run(LONG), 20);
  assert.deepEqual(w.left(), ['mine', 'my-second', 'my-third']);
  assert.ok(steps <= 400 + 20 * 10, `${steps}: all of it once, then only the last ones, and none for what is known to be in use`);
});

test('what work that has not begun names stays: a waiting part, a wake, a schedule, a draft; once that is over it goes', async (t) => {
  const w = world(t);
  const names = ['for-part', 'for-goal', 'for-wake', 'for-schedule', 'for-draft', 'for-nobody'];
  for (const name of names) w.put(name, 'a.bin');
  w.db.exec('PRAGMA foreign_keys = OFF');
  w.db.run("INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, created_at) VALUES ('g1', 'ag_1', 'run_0', 'x', 'All about for-goal', 1)");
  w.db.run("INSERT INTO splits (id, group_id, agent_id, idx, title, brief, created_at) VALUES ('s1', 'g1', 'ag_1', 1, 'One', 'Go on in the folder for-part.', 1)");
  w.db.run("INSERT INTO wakes (id, agent_id, reason, note, due_at, created_at) VALUES ('w1', 'ag_1', 'timer', 'look into for-wake', 1, 1)");
  w.db.run("INSERT INTO wakes (id, agent_id, reason, due_at, created_at) VALUES ('w2', 'ag_1', 'timer', 1, 1)"); // says nothing
  w.db.run("INSERT INTO schedules (id, owner_id, kind, title, spec, payload, created_at) VALUES ('p1', 'ag_1', 'x', 'Weekly', '{}', ?, 1)", [JSON.stringify({ note: 'read for-schedule' })]);
  w.db.run("INSERT INTO drafts (conversation_id, text, updated_at) VALUES ('c1', 'I will send you for-draft', 1)");
  assert.equal(await w.step.run(LONG), 1);
  assert.deepEqual(w.left(), names.filter((name) => name !== 'for-nobody').sort());
  w.db.run("UPDATE splits SET status = 'done'");
  w.db.run('DELETE FROM wakes');
  w.db.run('UPDATE schedules SET active = 0');
  w.db.run('DELETE FROM drafts');
  assert.equal(await w.step.run(LONG), 5);
});

test('what a chat or a task says where to find stays, however the path is written; the bare word keeps nothing', async (t) => {
  const w = world(t);
  const quoted = process.platform === 'win32' ? "say 'hi'" : 'say "hi"';
  for (const name of ['review-proof', 'numbers.csv', 'Größe', 'my pictures ä', quoted, 'spoken']) w.put(name, 'a.txt');
  const message = (id: string, text: string) => w.db.run('INSERT INTO messages_fts (message_id, conversation_id, text) VALUES (?, ?, ?)', [id, 'c1', foldText(text)]); // as chat/message-repo.ts writes it
  message('m1', 'The pictures are in C:\\Users\\me\\company\\tmp\\review-proof.');
  message('m3', 'Look into tmp/Größe, please.');
  message('m4', '[The pictures](file:///C:/Users/me/company/tmp/my%20pictures%20%C3%A4/a.txt)');
  message('m2', 'Nothing has spoken yet, and I say hi.');
  w.db.run('INSERT INTO tasks_fts (task_id, text) VALUES (?, ?)', ['t1', 'see <data>/tmp/numbers.csv']);
  assert.equal(await w.step.run(LONG), 2);
  const said = ['Größe', 'my pictures ä', 'numbers.csv', 'review-proof'];
  assert.deepEqual(w.left(), said);
  assert.equal(await w.step.run(LONG), 0);
});

test('what a note, a skill, a setting, a connection, an agent\'s own text or a task\'s facts and evidence say where to find stays', async (t) => {
  const w = world(t);
  const kept = ['by-note', 'by-skill', 'by-own-skill', 'by-script', 'by-connection', 'by-setting', 'by-state', 'by-role', 'by-variable', 'by-windows-text', 'by link ä', 'by-line', 'by-fact', 'by-evidence', 'by-a-name-of-more-words-than-are-ever-looked-at-one-by-one'];
  for (const name of [...kept, 'by-word', 'by-package']) w.put(name, 'a.txt');
  w.write('The measurements are in `<data>\\tmp\\by-note`.\nby-word is a word.', 'company', 'memory', 'agents', 'ag_1', 'Where.md');
  w.write('[Pictures](file:///C:/company/tmp/by%20link%20%C3%A4/a.txt)', 'company', 'memory', 'Pictures.md');
  w.write('In <data>/tmp/by-a-name-of-more-words-than-are-ever-looked-at-one-by-one/', 'company', 'memory', 'Long.md');
  w.write('Start %TEMP%/by-skill/run.exe', 'files', 'skills', 'measure', 'SKILL.md');
  w.write('See TMP/By-Own-Skill', 'files', 'agents', '1.1.1', 'skills', 'mine', 'SKILL.md');
  w.write("const tool = path.join(os.tmpdir(), 'by-script');", 'files', 'agents', '1.1.1', 'skills', 'mine', 'run.mjs');
  w.write(JSON.stringify({ mcpServers: { mine: { command: 'node', cwd: 'C:\\company\\tmp\\by-connection' } } }), 'company', 'connectors', 'mcp.json');
  w.write(JSON.stringify({ sound: 'C:\\company\\tmp\\by-setting' }), 'company', 'settings.json');
  w.write('ls $TMPDIR/by-variable', 'files', 'briefs', 'how.md');
  w.write(Buffer.from('\ufeffsee tmp\\by-windows-text', 'utf16le'), 'files', 'skills', 'measure', 'notes.txt');
  w.write('tmp/by-package', 'files', 'agents', '1.1.1', 'node_modules', 'x', 'README.md');
  w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('app', 'a', ?, 1)", [JSON.stringify({ open: 'C:\\company\\tmp\\by-state' })]);
  w.db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('app', 'b', ?, 1)", [JSON.stringify({ text: 'They lie here:\ntmp/by-line' })]);
  w.db.run("INSERT INTO agents (id, name, avatar, instructions, created_by, created_at, updated_at) VALUES ('ag_1', 'One', '{}', 'Your scripts are in tmp/by-role.', 'x', 1, 1)");
  const task = (id: string, ledger: object, result: object | null) => w.db.run("INSERT INTO tasks (id, title, created_by, ledger, result, created_at, updated_at) VALUES (?, 'One', 'ag_1', ?, ?, 1, 1)", [id, JSON.stringify(ledger), result && JSON.stringify(result)]);
  task('t1', { facts: ['The raw numbers are in <data>/tmp/by-fact.'] }, null);
  task('t2', {}, { summary: 'Done.', evidence: [{ label: 'Picture', ref: 'C:\\company\\tmp\\by-evidence\\a.txt' }] });
  assert.equal(await w.step.run(LONG), 2);
  assert.deepEqual(w.left(), [...kept].sort());
});

test('a note that cannot be read: nothing goes; one that went meanwhile says nothing', async (t) => {
  const w = world(t);
  w.put('proof', 'a.txt');
  w.write('nothing about it', 'company', 'memory', 'Where.md');
  let code = 'EACCES';
  whileReading(t, () => { throw Object.assign(new Error(code), { code }); });
  await assert.rejects(w.step.run(LONG), /EACCES/);
  await assert.rejects(w.step.run(LONG), /EACCES/, 'the next round does not take it for read');
  assert.deepEqual(w.left(), ['proof']);
  code = 'ENOENT';
  assert.equal(await w.step.run(LONG), 1);
});

test('more notes than a round can read: nothing goes, the next round goes on with the rest; only a changed one is read again', async (t) => {
  const w = world(t);
  w.put('proof', 'a.txt');
  for (let i = 0; i < 20; i += 1) w.write('nothing about it', 'company', 'memory', `${i}.md`);
  const reading = whileReading(t, () => { w.clock.at += 1000; });
  assert.equal(await w.step.run(w.clock.at + 5000), 0);
  assert.deepEqual([w.left(), reading.callCount()], [['proof'], 8], 'the files under way ended, no more began');
  assert.equal(await w.step.run(LONG), 1);
  assert.equal(reading.callCount(), 20);
  w.put('second', 'a.txt');
  w.write('The second one is in tmp/second.', 'company', 'memory', '7.md');
  assert.equal(await w.step.run(LONG), 0);
  assert.deepEqual([w.left(), reading.callCount()], [['second'], 21]);
});

test('a brief pause while listing notes makes that list incomplete even when the pause has ended', async (t) => {
  const w = world(t);
  w.write('see tmp/proof', 'company', 'memory', 'Where.md');
  const read = keptTexts({ db: w.db, paths: w });
  let calls = 0;
  assert.equal(await read(['proof'], () => ++calls !== 1), undefined);
  assert.deepEqual(await read(['proof'], () => true), new Set(['proof']));
});

test('the round stops for every entry if the look through notes was interrupted, even for an instant', async (t) => {
  const w = world(t);
  w.put('one');
  w.put('two');
  w.write('see tmp/one and tmp/two', 'company', 'memory', 'Where.md');
  let pause = false;
  whileReading(t, () => { pause = true; });
  assert.equal(await w.step.run(LONG, () => {
    if (!pause) return true;
    pause = false;
    return false;
  }), 0);
  assert.deepEqual(w.left(), ['one', 'two']);
});

test('written to while the questions were asked: it stays', async (t) => {
  const w = world(t);
  w.put('proof', 'a.txt');
  w.write('nothing about it', 'company', 'memory', 'Where.md');
  const reading = whileReading(t, () => { const now = new Date(w.clock.at); utimesSync(w.put('proof', 'new.txt'), now, now); });
  assert.equal(await w.step.run(LONG), 0);
  assert.equal(reading.callCount(), 1);
  assert.deepEqual(readdirSync(path.join(w.temp, 'proof')).sort(), ['a.txt', 'new.txt']);
});

test('a folder too big for one round comes last in the next, so the others still go', async (t) => {
  const w = world(t);
  for (let i = 0; i < 40; i += 1) w.put('a-big-one', `${i}.bin`);
  let asked = 0;
  const shortly = () => (asked += 1) <= 30; // over before the big one is seen
  assert.equal(await w.step.run(LONG, shortly), 0);
  assert.deepEqual(w.left(), ['a-big-one']);
  w.put('b-small', 'a.bin');
  asked = 0;
  assert.equal(await w.step.run(LONG, shortly), 1);
  assert.deepEqual(w.left(), ['a-big-one']);
  assert.equal(await w.step.run(LONG), 1, 'with time enough it goes too');
});

test('a drive mounted directly under tmp stays too', async (t) => {
  const w = world(t);
  const file = w.put('mounted', 'a.txt');
  const folder = path.dirname(file);
  const lstat = fsp.lstat as (name: string) => Promise<Stats>;
  t.mock.method(fsp, 'lstat', (async (name: string) => {
    const stat = await lstat(name);
    if (name === folder || name === file) stat.dev += 1;
    return stat;
  }) as never);
  assert.equal(await w.step.run(LONG), 0);
  assert.equal(await removeTree(folder, () => true), false);
  assert.ok(existsSync(file));
});

test('what lies on another drive inside a leftover folder is neither judged nor deleted', async (t) => {
  const w = world(t);
  const theirs = w.put('leftover', 'mounted', 'theirs.txt');
  w.put('leftover', 'own.txt');
  const lstat = fsp.lstat as (file: string) => Promise<Stats>;
  t.mock.method(fsp, 'lstat', (async (file: string) => { const stat = await lstat(file); if (path.basename(file) === 'theirs.txt') stat.dev += 1; return stat; }) as never);
  const folder = path.join(w.temp, 'leftover');
  assert.equal(await newestIn(folder, () => 1, () => true), undefined);
  assert.equal(await w.step.run(LONG), 0);
  assert.deepEqual(w.left(), ['leftover']);
  assert.equal(await removeTree(folder, () => true), false);
  assert.ok(existsSync(theirs), 'hung in after it was judged: only what lies beside it goes');
  assert.deepEqual(readdirSync(folder), ['mounted']);
});

test('stopped in the middle it leaves nothing half under its name, and the next round finishes; no time: nothing begins', async (t) => {
  const w = world(t);
  for (let i = 0; i < 6; i++) w.put('big', `${i}.bin`);
  assert.equal(await w.step.run(0), 0);
  assert.deepEqual(w.left(), ['big']);
  let looks = 0;
  const closing = () => existsSync(path.join(w.temp, 'big')) || looks++ < 5; // the app closes a few files after the folder got its last name
  assert.equal(await w.step.run(LONG, closing), 0);
  assert.deepEqual(w.left(), ['.autark-gone-big']);
  const rest = readdirSync(path.join(w.temp, '.autark-gone-big')).length;
  assert.ok(rest > 0 && rest < 6, `${rest} files are left`);
  w.put('big', 'new.bin'); // somebody uses the name again
  w.clock.at = Date.now();
  assert.equal(await w.step.run(LONG), 1, 'begun before: the rest goes without another look at its age');
  assert.deepEqual(w.left(), ['big']);
});

test('a folder a program works in stays whole', { skip: process.platform !== 'win32' && 'only Windows holds a folder for an open file' }, async (t) => {
  const w = world(t);
  const file = await open(w.put('in-use', 'a.bin'), 'r');
  w.put('in-use', 'b.bin');
  try {
    assert.equal(await w.step.run(LONG), 0);
    assert.deepEqual(readdirSync(path.join(w.temp, 'in-use')).sort(), ['a.bin', 'b.bin']);
  } finally { await file.close(); }
  assert.equal(await w.step.run(LONG), 1);
});

test('no temp folder, one that is a link and one that is not the company\'s own: nothing goes', async (t) => {
  const w = world(t);
  const other = path.join(w.root, 'system-temp');
  mkdirSync(other);
  writeFileSync(path.join(other, 'a.txt'), 'another program\'s');
  assert.equal(await oldTmp({ clock: w.clock, db: w.db, paths: { data: w.data, temp: other, workspace: w.workspace } }).run(LONG), 0);
  rmSync(w.temp, { recursive: true });
  assert.equal(await w.step.run(LONG), 0);
  symlinkSync(other, w.temp, 'junction');
  assert.equal(await w.step.run(LONG), 0);
  assert.ok(existsSync(path.join(other, 'a.txt')));
});
