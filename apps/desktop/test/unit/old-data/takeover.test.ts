// Old data takeover (runtime/old-data, 07.12.2026): after a start that set an old folder aside, what means the same is taken
// over read-only – shared skills, theme, default settings, secrets this app's key still decrypts – chats and open
// tasks become readable files, the report names what was not taken over, the old folder stays byte for byte as it was, a
// second start does nothing twice, and the person's answer decides: only a yes gives the Manager one task.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createDecipheriv } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import fs, { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { OLD_PROFILE_FILE } from '../../../src/shared/model/old-profile.ts';
import { askConsent, NO, QUESTION, RECOVER_TITLE, RESTORE, RESTORE_QUESTION, settleConsent, startOldData, YES } from '../../../src/runtime/old-data/consent.ts';
import { SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { parseOldProfileNote } from '../../../src/shared/model/old-profile.ts';
import { oldDataDir, readMarker, REPORT, takeOverOldData, writeMarker, type Services as TakeoverServices } from '../../../src/runtime/old-data/takeover.ts';
import { agent, harness, tick } from '../chat/harness.ts';
import { CHATS_DIR, TASKS_FILE } from '../../../src/runtime/old-data/report.ts';
import { writeOldProfile } from '../repair/old-profile.ts';
import { MemoryLogger } from '../fakes.ts';
import { tempDir } from '../store/helpers.ts';
import { SECRETS, snapshot, writeOldFolder } from './fixture.ts';

const NOW = Date.UTC(2026, 11, 7, 9);

function open(key: Buffer, data: Uint8Array): string {
  const buffer = Buffer.from(data);
  const decipher = createDecipheriv('aes-256-gcm', key, buffer.subarray(0, 12));
  decipher.setAuthTag(buffer.subarray(12, 28));
  return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8');
}

type Todo = { id: string; title: string; status: string; assigneeKind?: string; assigneeId?: string; notes?: string; widget?: Record<string, unknown>; result?: { answer?: unknown } };

/** A new data folder after a set-aside, with fakes for the services the takeover uses; `key`: this app's key now. */
function setup(options: { oldKey?: Buffer; key?: Buffer; old?: (dir: string, key: Buffer) => void; reason?: string } = {}) {
  const { dir, cleanup } = tempDir('wf-old-data-');
  const oldKey = options.oldKey ?? randomBytes(32);
  const key = options.key ?? oldKey;
  const oldDir = path.join(dir, 'Company-old-2026-12-07T08-00-00');
  (options.old ?? ((target, k) => writeOldFolder(target, k)))(oldDir, oldKey);
  const data = path.join(dir, 'Company');
  const workspace = path.join(data, 'workspace');
  const note = { reason: options.reason ?? 'older_schema', schema: 91, path: oldDir, at: NOW - 1000 };
  writeFileSync(path.join(mk(data), OLD_PROFILE_FILE), JSON.stringify(note));
  const settings: Record<string, Record<string, unknown>> = { profile: { name: '', company: '', language: 'en', notes: '' }, preferences: { theme: 'system', enterSends: true } };
  const stored = new Map<string, { label: string; kind: string; value?: string }>();
  const groups = new Map<string, unknown>();
  const todos = new Map<string, Todo>();
  const clientIds = new Map<string, string>();
  const log = new MemoryLogger();
  const s = {
    paths: { data, workspace, temp: path.join(data, 'tmp') }, log, clock: { now: () => NOW },
    settings: { get: () => settings, update: (patch: Record<string, Record<string, unknown>>) => { for (const [section, values] of Object.entries(patch)) Object.assign(settings[section], values); return settings; } },
    secrets: {
      list: () => [...stored.entries()].map(([id, item]) => ({ id, label: item.label, kind: item.kind })),
      groups: () => [...groups.keys()].map((id) => ({ id })),
      save: async (input: { id: string; label: string; kind: string; value?: string }) => { stored.set(input.id, { label: input.label, kind: input.kind, value: input.value }); return { id: input.id }; },
      saveGroup: async (input: { id: string }) => { groups.set(input.id, input); return { group: { id: input.id }, fields: [] }; },
    },
    host: { decrypt: async (cipher: Uint8Array) => open(key, cipher) },
    org: { list: () => [{ id: 'ag_new_manager', name: 'Lena', template: 'manager', createdAt: NOW - 5000 }] },
    tasks: {
      create: (input: Omit<Todo, 'id' | 'status'>, opts: { clientId?: string } = {}) => {
        const known = opts.clientId ? clientIds.get(opts.clientId) : undefined;
        if (known) return todos.get(known)!;
        const todo: Todo = { ...input, id: `task_${todos.size + 1}`, status: 'open' };
        todos.set(todo.id, todo);
        if (opts.clientId) clientIds.set(opts.clientId, todo.id);
        return todo;
      },
      get: (id: string) => todos.get(id),
      list: (filter: { status?: string[]; clientIdPrefix?: string } = {}) => [...todos.values()].filter((todo) => (!filter.status || filter.status.includes(todo.status))
        && (!filter.clientIdPrefix || [...clientIds].some(([key, id]) => id === todo.id && key.startsWith(filter.clientIdPrefix!)))),
      finish: (id: string, input: { status: string; summary: string }) => Object.assign(todos.get(id)!, { status: input.status, result: { summary: input.summary } }),
    },
  } as unknown as TakeoverServices & Parameters<typeof askConsent>[0];
  return { s, dir, data, oldDir, workspace, stored, groups, todos, settings, log, cleanup };
}

function mk(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

test('an old folder of schema 91: what means the same is taken over, chats and tasks become readable files, agents are listed', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const result = await takeOverOldData(f.s);
  assert.ok(result);
  assert.equal(result.database, 'read');
  assert.equal(existsSync(path.join(f.data, 'memory')), false);
  assert.ok(!('memory' in result));
  assert.ok(existsSync(path.join(f.workspace, 'skills', 'brand', 'SKILL.md')), 'the shared skill of a workspace inside the old folder');
  assert.ok(!existsSync(path.join(f.workspace, 'projects')), 'projects stay in the old folder');
  assert.equal(readFileSync(path.join(f.data, 'theme.css'), 'utf8'), ':root { --focus: #345; }\n');
  assert.deepEqual(f.settings.profile, { name: 'Alex Example', company: '', language: 'de', notes: 'Simple words.' });
  assert.deepEqual(f.settings.preferences, { theme: 'dark', enterSends: false });
  assert.equal(f.stored.get(SECRETS.token.id)?.value, SECRETS.token.value, 'the same key decrypts it: saved again under its own id');
  assert.equal(f.stored.get(SECRETS.note.id)?.value, SECRETS.note.value);
  assert.deepEqual(result.agents.map((agent) => [agent.name, agent.folder ?? '']), [['Mira', 'ag_lead'], ['Tom', '']]);
  const chats = readdirSync(path.join(oldDataDir(f.data), CHATS_DIR));
  assert.deepEqual(chats, ['001-spring-plan.md']);
  const chat = readFileSync(path.join(oldDataDir(f.data), CHATS_DIR, chats[0]), 'utf8');
  assert.match(chat, /\*\*You\*\* · .*\n\nPlease plan the spring fair\./);
  assert.match(chat, /\*\*Mira\*\* · .*\n\nI will draft the stand layout first\./);
  const tasks = readFileSync(path.join(oldDataDir(f.data), TASKS_FILE), 'utf8');
  assert.match(tasks, /Draft the stand layout\*\* · open · for Mira/);
  assert.match(tasks, /Sign the fair contract\*\* · waiting · for You/);
  assert.doesNotMatch(tasks, /Book the hall/, 'finished work is not listed');
  const report = readFileSync(path.join(oldDataDir(f.data), REPORT), 'utf8');
  assert.match(report, new RegExp(`kept here: ${f.oldDir.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
  assert.doesNotMatch(report, /^- Memory/im);
  assert.match(report, /Secrets: 2 \(Shop API token, Door code\)/);
  assert.match(report, /- Mira \(Manager\) – .*ag_lead \(SYSTEM\.md, HUMAN\.md, 1 skills\)/);
  assert.match(report, /prompts/);
  assert.ok(!report.includes(SECRETS.token.value) && !report.includes(SECRETS.note.value), 'no secret value in the report');
  assert.ok(!readFileSync(path.join(oldDataDir(f.data), 'takeover.json'), 'utf8').includes(SECRETS.token.value), 'nor in the marker');
});

test('secrets under another key are listed by name only, and nothing of their value is stored', async (t) => {
  const f = setup({ oldKey: randomBytes(32), key: randomBytes(32) });
  t.after(f.cleanup);
  const result = await takeOverOldData(f.s);
  assert.deepEqual(result?.secrets.taken, []);
  assert.deepEqual(result?.secrets.unreadable, [SECRETS.token.label, SECRETS.note.label]);
  assert.equal(f.stored.size, 0);
  const report = readFileSync(path.join(oldDataDir(f.data), REPORT), 'utf8');
  assert.match(report, /can no longer decrypt .*: Shop API token, Door code\. Enter them again\./);
});

test('an unreadable database: the files are still taken over, the report says the database could not be read', async (t) => {
  const f = setup({ old: (dir, key) => { writeOldFolder(dir, key); writeFileSync(path.join(dir, 'workforce.db'), Buffer.alloc(8192, 7)); } });
  t.after(f.cleanup);
  const before = snapshot(f.oldDir);
  const result = await takeOverOldData(f.s);
  assert.equal(result?.database, 'unreadable');
  assert.equal(existsSync(path.join(f.data, 'memory')), false);
  assert.ok(existsSync(path.join(f.workspace, 'skills', 'brand', 'SKILL.md')));
  assert.deepEqual(result?.agents.map((agent) => agent.name), ['ag_lead'], 'agents known by their folder only');
  assert.match(readFileSync(path.join(oldDataDir(f.data), REPORT), 'utf8'), /The database could not be read/);
  assert.deepEqual(snapshot(f.oldDir), before);
  assert.ok(askConsent(f.s), 'the person is asked about the rest');
});

test('the old folder stays byte for byte as it was – also with unwritten rows in its -wal', async (t) => {
  for (const wal of [false, true]) {
    const f = setup({ old: (dir, key) => writeOldFolder(dir, key, { wal }) });
    t.after(f.cleanup);
    const before = snapshot(f.oldDir);
    assert.equal(existsSync(path.join(f.oldDir, 'workforce.db-wal')), wal);
    const result = await takeOverOldData(f.s);
    assert.deepEqual(snapshot(f.oldDir), before, wal ? 'with a -wal' : 'without one');
    assert.equal(result?.chats.count, 1, 'the rows in the -wal are read too');
    assert.equal(f.stored.size, 2);
    assert.deepEqual(existsSync(f.s.paths.temp) ? readdirSync(f.s.paths.temp) : [], [], 'the copy is gone');
  }
});

test('takeover does not inspect old memory or touch existing memory', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const memory = path.join(f.data, 'memory');
  writeFileSync(path.join(mk(path.join(memory, 'company')), 'customers.md'), 'Current note.');
  const before = snapshot(memory);
  const probes = (['readdirSync', 'readFileSync', 'copyFileSync', 'lstatSync', 'statSync', 'existsSync'] as const)
    .map((name) => t.mock.method(fs, name));
  syncBuiltinESMExports();
  try {
    assert.ok(await takeOverOldData(f.s));
    assert.ok(askConsent(f.s));
    const old = path.join(f.oldDir, 'memory');
    for (const probe of probes) {
      const paths = probe.mock.calls.map((call) => String(call.arguments[0]));
      assert.deepEqual(paths.filter((file) => file === old || file.startsWith(old + path.sep)), []);
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(snapshot(memory), before);
});

test('old memory alone triggers no recovery question, even with historical counts', async (t) => {
  const f = setup({ old: (dir) => writeFileSync(path.join(mk(path.join(dir, 'memory', 'agents')), 'old.md'), 'Old note.') });
  t.after(f.cleanup);
  const result = await takeOverOldData(f.s);
  assert.ok(result);
  assert.equal(askConsent(f.s), undefined);
  const historical = { ...result, memory: { copied: 0, skipped: 0, failed: 0, keyed: { agents: 1 } } };
  writeMarker(f.data, historical);
  assert.equal(askConsent(f.s), undefined);
});

test('a second start with a historical marker imports nothing twice and asks once', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const result = await takeOverOldData(f.s);
  assert.ok(result);
  const historical = { ...result, memory: { copied: 2, skipped: 0, failed: 0, keyed: { agents: 1 } } };
  writeMarker(f.data, historical);
  f.stored.clear();
  assert.equal(await takeOverOldData(f.s), undefined);
  assert.equal(existsSync(path.join(f.data, 'memory')), false);
  assert.equal(f.stored.size, 0, 'no secret saved again');
  const first = askConsent(f.s);
  assert.ok(first);
  assert.doesNotMatch(first.notes ?? '', /memory notes/i);
  assert.equal(askConsent(f.s), undefined);
  assert.equal(f.todos.size, 1);
});

test('nothing set aside: nothing happens', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  writeFileSync(path.join(f.data, OLD_PROFILE_FILE), 'not a note');
  assert.equal(await takeOverOldData(f.s), undefined);
  assert.equal(readMarker(f.data), undefined);
  assert.equal(askConsent(f.s), undefined);
});

test('the person is asked first; only a yes gives the Manager one task, a no or a decline gives none', async (t) => {
  for (const [answer, status, expected] of [[{ choice: YES }, 'done', YES], [{ choice: NO }, 'done', NO], [{ declined: true }, 'dropped', NO], [undefined, 'removed', NO]] as const) {
    const f = setup();
    t.after(f.cleanup);
    await takeOverOldData(f.s);
    const todo = askConsent(f.s) as unknown as Todo;
    assert.equal(todo.title, QUESTION);
    assert.equal(todo.assigneeKind, 'human');
    assert.equal(todo.widget?.type, 'choice');
    assert.match(todo.notes ?? '', /Nothing was deleted/);
    assert.match(todo.notes ?? '', /No: nothing more happens/);
    settleConsent(f.s);
    assert.equal(f.todos.size, 1, 'no agent task while the person has not answered');
    if (status === 'removed') f.todos.delete(todo.id);
    else Object.assign(todo, { status, result: { answer } });
    settleConsent(f.s);
    settleConsent(f.s);
    const agentTasks = [...f.todos.values()].filter((item) => item.assigneeKind === 'agent');
    assert.equal(readMarker(f.data)?.answer, expected);
    if (expected === YES) {
      assert.equal(agentTasks.length, 1, 'one task, once');
      assert.equal(agentTasks[0].title, RECOVER_TITLE);
      assert.equal(agentTasks[0].assigneeId, 'ag_new_manager');
      assert.match(agentTasks[0].notes ?? '', /never write, move, rename or delete anything in/);
    } else {
      assert.equal(agentTasks.length, 0, `${JSON.stringify(answer)}: nothing more happens`);
    }
  }
});

test('with the real task service: the question is the person\'s to-do, nobody wakes for it, and their yes gives the Manager its task', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  await takeOverOldData(f.s);
  for (const [answer, expected] of [[{ choice: YES }, 1], [{ choice: NO }, 0]] as const) {
    const h = harness();
    h.org.add(agent('ag_lena', 'Lena', { template: 'manager' }));
    const s = { ...h.services, paths: f.s.paths, log: f.log } as unknown as Parameters<typeof askConsent>[0];
    const marker = readMarker(f.data)!;
    writeMarker(f.data, { ...marker, consentTaskId: undefined, answer: undefined, recoverTaskId: undefined });
    const todo = askConsent(s)!;
    assert.equal(todo.assigneeKind, 'human');
    assert.equal(todo.status, 'open');
    assert.equal(h.wakes.pending('ag_lena'), 0, 'the question wakes no agent');
    const stop = startOldData(s as Parameters<typeof startOldData>[0]); // its hook reads the answer
    t.after(stop);
    const view = h.tasks.answer({ taskId: todo.id, answer, by: 'human' });
    assert.equal(view?.status, 'done');
    assert.equal(h.tasks.list().filter((task) => task.assigneeKind === 'agent').length, 0, 'nothing inside the answer itself');
    await tick();
    const work = h.tasks.list().filter((task) => task.assigneeKind === 'agent');
    assert.equal(work.length, expected, JSON.stringify(answer));
    assert.equal(readMarker(f.data)?.answer, expected ? YES : NO);
    if (expected) {
      assert.equal(work[0].assigneeId, 'ag_lena');
      assert.ok(h.wakes.pending('ag_lena') > 0, 'the yes gives Lena her task, and she hears of it');
    } else assert.equal(h.wakes.pending('ag_lena'), 0);
    stop();
  }
});

test('data of schema 113 whose update failed: its team, chat and open to-do are read as well', async (t) => {
  const f = setup({ reason: 'migration_failed', old: (dir) => writeOldProfile(dir) });
  t.after(f.cleanup);
  const result = await takeOverOldData(f.s);
  assert.equal(result?.database, 'read');
  assert.deepEqual(result?.agents.map((agent) => agent.name), ['Mira', 'Vid']);
  assert.equal(result?.chats.count, 1);
  assert.equal(result?.tasks, 1);
  assert.match(readFileSync(path.join(oldDataDir(f.data), REPORT), 'utf8'), /updating it to this version failed/);
});

/** The restore choice's fakes: what main was asked to stage, and the folder's note as it stands. */
function restoreSetup() {
  const f = setup();
  const staged: number[] = [];
  (f.s as unknown as { host: Record<string, unknown> }).host.repairBringBack = async (schema: number) => { staged.push(schema); };
  const note = () => parseOldProfileNote(readFileSync(path.join(f.data, OLD_PROFILE_FILE), 'utf8'));
  const setNote = (patch: Record<string, unknown>) => writeFileSync(path.join(f.data, OLD_PROFILE_FILE), JSON.stringify({ ...note(), ...patch }));
  return { ...f, staged, note, setNote };
}

const values = (todo: Todo) => ((todo.widget?.options ?? []) as Array<{ value: string }>).map((option) => option.value);

test('bridge: when the set-aside folder opens now, the to-do also offers to bring all of it back; that choice restarts Autark, no agent task', async (t) => {
  const f = restoreSetup();
  t.after(f.cleanup);
  await takeOverOldData(f.s);
  const todo = askConsent(f.s) as unknown as Todo;
  assert.deepEqual(values(todo), [YES, RESTORE, NO]);
  assert.match((todo.widget?.options as Array<{ label: string }>)[1].label, /^Bring back all my old data \(Autark restarts; what you did since then is kept aside\)$/);
  assert.match(todo.notes ?? '', /Bring back all my old data: Autark restarts .*kept aside .*linked again/);
  assert.equal(f.note()?.restoreOffered, true, 'offered: never asked again on its own');
  Object.assign(todo, { status: 'done', result: { answer: { choice: RESTORE } } });
  settleConsent(f.s);
  settleConsent(f.s);
  assert.deepEqual(f.staged, [SCHEMA_VERSION], 'main stages the swap once, with this app\'s schema');
  assert.equal(readMarker(f.data)?.answer, RESTORE);
  assert.equal([...f.todos.values()].filter((item) => item.assigneeKind === 'agent').length, 0);
});

test('bridge: a folder that does not open is never offered', async (t) => {
  const f = restoreSetup();
  t.after(f.cleanup);
  rmSync(path.join(f.oldDir, 'workforce.db'));
  await takeOverOldData(f.s);
  const todo = askConsent(f.s) as unknown as Todo;
  assert.deepEqual(values(todo), [YES, NO]);
  assert.equal(f.note()?.restoreOffered, undefined);
  assert.equal(askConsent(f.s), undefined, 'and no question of its own');
  assert.equal(f.todos.size, 1);
});

test('bridge: a to-do answered before this choice existed gets it once more as its own question, only while the folder opens', async (t) => {
  for (const opens of [true, false]) {
    const f = restoreSetup();
    t.after(f.cleanup);
    await takeOverOldData(f.s);
    writeMarker(f.data, { ...readMarker(f.data)!, consentTaskId: 'task_from_0338', answer: NO }); // answered under 0.3.38
    if (!opens) writeFileSync(path.join(f.oldDir, 'workforce.db'), 'not a database');
    const todo = askConsent(f.s) as unknown as Todo | undefined;
    if (!opens) { assert.equal(todo, undefined); assert.equal(f.note()?.restoreOffered, undefined); continue; }
    assert.equal(todo?.title, RESTORE_QUESTION);
    assert.deepEqual(values(todo!), [RESTORE, NO]);
    assert.match(todo?.notes ?? '', new RegExp(`can now open the data kept in ${f.oldDir.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
    assert.equal(f.note()?.restoreOffered, true);
    assert.equal(askConsent(f.s), undefined, 'once');
    Object.assign(todo!, { status: 'done', result: { answer: { choice: NO } } });
    settleConsent(f.s);
    assert.deepEqual(f.staged, [], 'no: nothing changes');
    assert.equal(readMarker(f.data)?.answer, NO, 'the first answer stays');
  }
});

test('bridge: a swap the start refused is told in one line and asked again while the folder still opens', async (t) => {
  const f = restoreSetup();
  t.after(f.cleanup);
  await takeOverOldData(f.s);
  const first = askConsent(f.s) as unknown as Todo;
  Object.assign(first, { status: 'done', result: { answer: { choice: RESTORE } } });
  settleConsent(f.s);
  // The start could not rename (main/old-profile.ts bringBackOld): it clears restoreOffered and leaves one line.
  f.setNote({ restoreOffered: undefined, restoreProblem: 'Your old data could not be brought back: its folder is in use. Nothing was moved.' });
  const again = askConsent(f.s) as unknown as Todo;
  assert.equal(again.title, RESTORE_QUESTION);
  assert.match(again.notes ?? '', /^Your old data could not be brought back: its folder is in use/);
  assert.equal(f.note()?.restoreProblem, undefined, 'told once');
  Object.assign(again, { status: 'done', result: { answer: { choice: RESTORE } } });
  settleConsent(f.s);
  assert.deepEqual(f.staged, [SCHEMA_VERSION, SCHEMA_VERSION]);
  // Refused again, and now the folder no longer opens: the line only, no choice.
  f.setNote({ restoreOffered: undefined, restoreProblem: 'Your old data could not be brought back: this Autark can no longer open it. Nothing was moved.' });
  rmSync(path.join(f.oldDir, 'workforce.db'));
  const told = askConsent(f.s) as unknown as Todo;
  assert.equal(told.title, 'Your old data could not be brought back: this Autark can no longer open it. Nothing was moved.');
  assert.equal(told.widget, undefined);
  assert.equal(askConsent(f.s), undefined);
});

// Windows proof 0.3.52 (21.1.95 c): bring back, then switch back left the fresh data with the same question twice – the
// switch-back set a new folder aside, its takeover wrote a new marker, and the question of the earlier folder stayed open.
test('bring back, switch back, bring back again: one open question per data set, never two', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const key = randomBytes(32);
  await takeOverOldData(f.s);
  const first = askConsent(f.s) as unknown as Todo;
  assert.equal(first.title, QUESTION);
  const open = () => [...f.todos.values()].filter((todo) => todo.title === QUESTION && todo.status === 'open');
  for (const round of [1, 2]) {
    // The start after a swap sets the folder of what was active aside, under a new name, with a new note.
    const aside = path.join(f.dir, `Company-old-2026-12-11T08-3${round}-00`);
    writeOldFolder(aside, key);
    (f.s.clock as { now: () => number }).now = () => NOW + round * 60_000; // time passes: the question's client id follows the takeover's time
    writeFileSync(path.join(f.data, OLD_PROFILE_FILE), JSON.stringify({ reason: 'restored', schema: SCHEMA_VERSION, path: aside, at: NOW + round }));
    assert.ok(await takeOverOldData(f.s), `round ${round}: the new folder gets its takeover`);
    const asked = askConsent(f.s) as unknown as Todo;
    assert.ok(asked, `round ${round}: the new folder is asked about`);
    assert.deepEqual(open().map((todo) => todo.id), [asked.id], `round ${round}: only the question of the folder set aside now is open`);
    assert.equal(readMarker(f.data)?.consentTaskId, asked.id);
    assert.equal(askConsent(f.s), undefined, 'asked once');
    assert.equal(await takeOverOldData(f.s), undefined, 'taken over once');
  }
  assert.equal(first.status, 'dropped', 'the earlier question is closed, not left to answer into nothing');
});

test('bridge: a folder brought back that holds a marker of an earlier folder takes over from the one its note names now', async (t) => {
  const f = setup({ reason: 'restored' });
  t.after(f.cleanup);
  await takeOverOldData(f.s);
  writeMarker(f.data, { ...readMarker(f.data)!, source: path.join(f.dir, 'Company-old-2026-11-01T08-00-00'), consentTaskId: 'task_old', answer: NO });
  const again = await takeOverOldData(f.s);
  assert.equal(again?.source, f.oldDir);
  assert.equal(readMarker(f.data)?.consentTaskId, undefined, 'its own question comes');
  const todo = askConsent(f.s) as unknown as Todo;
  assert.match(todo.notes ?? '', /^You brought back your older Autark data\./);
  assert.match((todo.widget?.options as Array<{ label: string }>)[1].label, /^Switch back to the data I set aside/);
  assert.equal(await takeOverOldData(f.s), undefined, 'then once only');
});