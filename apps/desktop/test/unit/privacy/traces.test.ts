// Old traces go (privacy/traces.ts): after 30 days, sooner while the database is over its limit – and never what an agent,
// its origin or a search still reads.
// Owns: these checks, over a real journal and its real readers. Never: when the step runs (compose/quiet-cleanup.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createDataLifecycle } from '../../../src/runtime/compose/data-lifecycle.ts';
import { EVERY_MS } from '../../../src/runtime/compose/quiet-cleanup.ts';
import { journalFence, markOutput, outputsKnown, readJournal } from '../../../src/runtime/files/tool-outputs.ts';
import { traceCleanup } from '../../../src/runtime/privacy/traces.ts';
import { contextItems, originalItem } from '../../../src/runtime/context/items.ts';
import { recentActions } from '../../../src/runtime/context/recent-actions.ts';
import { answerOf } from '../../../src/runtime/knowledge/saved-runs.ts';
import { MemoryTree } from '../../../src/runtime/knowledge/memory-tree.ts';
import { ProvenSources } from '../../../src/runtime/knowledge/opened.ts';
import { DAY_MS } from '../../../src/runtime/knowledge/age.ts';
import { resultOf } from '../../../src/runtime/splits/results.ts';
import { MOVED_TEXT } from '../../../src/runtime/splits/handover.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { pcOf } from '../../../src/runtime/settings/read.ts';
import { settingsText } from '../../../src/runtime/settings/schema-text.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { ROOT_SETTINGS } from '../../../src/runtime/root/layout.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { LifecycleSettings } from '../../../src/shared/model/lifecycle.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { splitThread } from '../../../src/shared/model/splits.ts';
import { clock as manualClock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const AGENT = 'ag_ava';
const FOREVER = Number.MAX_SAFE_INTEGER;
const HUGE = 1e12;
type Item = [kind: string, name: string | null, data?: Record<string, unknown>, effect?: string];
/** One call with its result, the answer and the word to its origin. */
const STEPS: Item[] = [
  ['tool_call', 'files.read', { callId: 'c1', args: '{"path":"a.md"}' }],
  ['tool_result', 'files.read', { callId: 'c1', output: 'the text of a' }],
  ['reasoning', null, { summary: 'thinking' }],
  ['note', 'Answer', { answer: true, text: 'the crane is booked' }],
  ['note', 'To my origin', { text: 'half way' }],
];
const KEPT = ['note:Answer', 'note:To my origin'];
/** How a batch chooses its rows; it runs once per batch, also when nothing is left to take. */
const CHOICE = /^\s*SELECT rowid AS at FROM run_items/;

function world(lifecycle: LifecycleSettings = {}) {
  const db = memoryDb();
  const clock = manualClock();
  db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, 'Ava', '{}', 'human', 0, 0)`, [AGENT]);
  const settings = { lifecycle };
  const runs = new Journal({ db, bus: recordingBus().bus, clock });
  const services = {
    db, clock, runs, secrets: { redact: (text: string) => text },
    log: { debug() {}, info() {}, warn(message: string, data: unknown) { throw new Error(`${message} ${JSON.stringify(data)}`); }, error() {} },
    chats: { list: () => [], message: () => undefined, members: () => [], messages: () => [] },
  } as unknown as RuntimeServices;
  let groups = 0;
  /** A run that ended `days` ago with these items. */
  const run = (id: string, days: number, items: Item[] = STEPS, split: string | null = null, source: string | null = null) => {
    const ended = clock.now() - days * DAY_MS;
    db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at, ended_at, summary, cost_usd, split_id, source) VALUES (?, ?, 'message', 'done', ?, ?, 'rendered', 1.5, ?, ?)`,
      [id, AGENT, ended - 1000, ended, split, source]);
    db.tx(() => items.forEach(([kind, name, data, effect], seq) => db.run(
      'INSERT INTO run_items (id, run_id, seq, kind, name, data, effect_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [`${id}_${seq}`, id, seq, kind, name, JSON.stringify(data ?? {}), effect ?? null, ended])));
  };
  /** The same, by a part of a group in this state; its split is sp_<id>. */
  const part = (id: string, days: number, items: Item[] = STEPS, group = 'gathered', other?: { status: string; error?: string }) => {
    const n = ++groups;
    db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, status, created_at) VALUES (?, ?, 'run_p', 'main', 'g', ?, 1)`, [`sg_${n}`, AGENT, group]);
    db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, status, created_at) VALUES (?, ?, ?, 1, 'One', 'b', 'done', 1)`, [`sp_${id}`, `sg_${n}`, AGENT]);
    if (other) db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, status, error, created_at) VALUES (?, ?, ?, 2, 'Two', 'b', ?, ?, 1)`, [`so_${n}`, `sg_${n}`, AGENT, other.status, other.error ?? null]);
    run(id, days, items, `sp_${id}`);
  };
  /** Sixty newer turns of the agent itself, so that an older one is no longer among them. */
  const crowd = () => { for (let i = 0; i < 60; i++) run(`run_new_${i}`, 1, []); };
  const left = (id: string) => db.all<{ is: string }>(`SELECT kind || coalesce(':' || name, '') AS "is" FROM run_items WHERE run_id = ? ORDER BY seq`, [id]).map((row) => row.is);
  const used = () => {
    const of = (name: string) => Number(Object.values(db.get(`PRAGMA ${name}`)!)[0]);
    return (of('page_count') - of('freelist_count')) * of('page_size');
  };
  /** Every batch from here on: how many rows each chose; all of them go in the same transaction. */
  const deletes: number[] = [];
  const read = db.all.bind(db);
  db.all = ((sql: string, params?: never) => {
    const rows = read(sql, params);
    if (CHOICE.test(sql)) deletes.push(rows.length);
    return rows;
  }) as typeof db.all;
  const step = (more: Partial<Parameters<typeof traceCleanup>[0]> = {}) => traceCleanup({ db, clock, settings: () => settings, sizeLimit: HUGE, ...more });
  return { db, clock, settings, services, runs, run, part, crowd, left, used, deletes, step };
}

const many = (count: number, chars = 10): Item[] => Array.from({ length: count }, (_, i): Item => ['tool_result', 'files.read', { callId: `c${i}`, output: 'x'.repeat(chars) }]);

test('a trace goes 30 days after its run ended; the run, its cost, its answer and its word to its origin stay', async () => {
  const f = world();
  f.run('run_old', 31);
  f.part('part_old', 31);
  f.part('part_new', 29);
  f.crowd();
  assert.equal(await f.step().run(FOREVER), 6, 'the call, its result and the reasoning of both');
  assert.deepEqual(f.left('run_old'), KEPT);
  assert.deepEqual(f.left('part_old'), KEPT);
  assert.equal(f.left('part_new').length, STEPS.length);
  assert.deepEqual({ ...f.db.get<Record<string, unknown>>(`SELECT status, summary, cost_usd FROM runs WHERE id = 'part_old'`) }, { status: 'done', summary: 'rendered', cost_usd: 1.5 });
  assert.equal(answerOf(f.db, 'part_old'), 'the crane is booked', 'a search still finds it');
  assert.equal(resultOf(f.runs, { id: 'part_old' }), 'the crane is booked', 'its origin still reads it');
});

test('an effect that is still pending or unknown stays, however old', async () => {
  const f = world();
  f.part('part_1', 400, [['tool_call', 'social.post', { callId: 'a' }, 'pending'], ['tool_call', 'mail.send', { callId: 'b' }, 'unknown'], ['tool_call', 'mail.send', { callId: 'c' }, 'confirmed']]);
  assert.equal(await f.step().run(FOREVER), 1);
  assert.deepEqual(f.left('part_1'), ['tool_call:social.post', 'tool_call:mail.send']);
});

test('an old run can still prove a recent task: the 90 days start when that task ends, including for a part', async (t) => {
  const f = world();
  const home = tempDir('wf-traces-proof-');
  t.after(home.cleanup);
  const proof = () => new ProvenSources(f.db, new MemoryTree(() => home.dir)).read(f.clock.now());
  const yesterday = f.clock.now() - DAY_MS;
  const items = (id: string): Item[] => [['tool_call', 'knowledge.open', { callId: 'read', args: JSON.stringify({ id }) }], ...STEPS];
  f.run('main', 91, items('direct'));
  f.part('part', 91, items('from-group'));
  f.run('other', 91, items('unchecked'));
  f.run('live', 91, items('ongoing'));
  f.crowd();
  for (const id of ['main', 'part', 'other', 'live']) {
    const status = id === 'live' ? 'open' : id === 'other' ? 'dropped' : 'done';
    f.db.run(`INSERT INTO tasks (id, title, status, result, created_by, created_at, updated_at, completed_at)
      VALUES (?, 'Work', ?, '{"verification":"verified"}', 'human', ?, ?, ?)`,
      [id, status, f.clock.now() - 92 * DAY_MS, yesterday, status === 'open' ? null : yesterday]);
    if (id === 'part') f.db.run("UPDATE split_groups SET task_id = 'part'");
    else f.db.run('UPDATE runs SET task_id = ? WHERE id = ?', [id, id]);
  }
  const before = proof();
  assert.equal(before.get('skill:direct')?.checked, 1);
  assert.equal(before.get('skill:from-group')?.checked, 1);
  assert.ok(before.get('skill:direct')!.lift > 0, 'the dropped task counts towards the average');
  const step = f.step();
  assert.equal(await step.run(FOREVER), 12, 'only the other three steps of each run go');
  assert.deepEqual(proof(), before, 'a fresh reader sees the same ranking evidence');
  f.clock.advance(89 * DAY_MS - 1);
  assert.equal(await step.run(FOREVER), 0);
  assert.deepEqual(proof(), before);
  f.clock.advance(1);
  assert.equal(proof().size, 0, 'the reader no longer uses the completed tasks at exactly 90 days');
  assert.equal(await step.run(FOREVER), 3);
  assert.deepEqual(f.left('live'), ['tool_call:knowledge.open', ...KEPT]);
  f.db.run("UPDATE tasks SET status = 'done', completed_at = ? WHERE id = 'live'", [f.clock.now()]);
  assert.equal(proof().get('skill:ongoing')?.checked, 1);
  f.clock.advance(90 * DAY_MS);
  assert.equal(await step.run(FOREVER), 1);
});

test('a quiet agent finds its context as it left it: its newest 60 turns stay, whatever their age or size', async () => {
  const f = world();
  const steps = (i: number): Item[] => [['tool_call', 'files.read', { callId: 'c', args: `{"n":${i}}` }], ['tool_result', 'files.read', { callId: 'c', output: `text ${i}` }]];
  for (let i = 0; i <= 60; i++) f.run(`run_${i}`, 80 - i / 2, steps(i));
  for (let i = 0; i < 70; i++) f.part(`part_${i}`, 5, []); // its parts never push its own turns out
  for (let i = 0; i < 70; i++) f.run(`guest_${i}`, 5, [], null, 'company:Side Shop'); // nor does another company's agent with its id
  const read = () => contextItems(f.services, AGENT, MAIN_THREAD);
  const before = read();
  assert.equal(before.length, 60);
  const step = f.step({ sizeLimit: 0 });
  assert.equal(await step.run(FOREVER), 2, 'only the turn before those');
  assert.deepEqual(f.left('run_0'), []);
  assert.deepEqual(read(), before);
  f.clock.advance(61 * DAY_MS);
  await step.run(FOREVER);
  assert.deepEqual(read(), before);
  f.crowd();
  assert.equal(await step.run(FOREVER), 120, 'they go once the agent has 60 newer turns');
});

test('the parts of an open group stay at any age; those of an ended one follow the rule', async () => {
  const f = world();
  f.part('gathered', 40, STEPS, 'gathered');
  f.part('stopped', 40, STEPS, 'stopped', { status: 'stopped', error: 'Stopped by a person.' });
  const stays = ['pending', 'running', 'settled'];
  for (const status of stays) f.part(status, 40, STEPS, status);
  f.part('moved', 40, STEPS, 'stopped', { status: 'stopped', error: MOVED_TEXT });
  f.run('no_group', 40, STEPS, 'sp_gone');
  const step = f.step({ sizeLimit: 0 });
  assert.equal(await step.run(FOREVER), 6);
  assert.deepEqual([f.left('gathered'), f.left('stopped')], [KEPT, KEPT]);
  for (const id of [...stays, 'moved', 'no_group']) assert.equal(f.left(id).length, STEPS.length, id);
  // The group ends: its parts follow the rule from then on.
  f.db.run(`UPDATE split_groups SET status = 'gathered' WHERE status = 'settled'`);
  assert.equal(await step.run(FOREVER), 3);
  assert.deepEqual(f.left('settled'), KEPT);
  f.part('open_moved', 40, STEPS, 'settled', { status: 'stopped', error: MOVED_TEXT });
  f.clock.advance(51 * DAY_MS);
  await step.run(FOREVER);
  for (const id of ['pending', 'running', 'open_moved', 'no_group']) assert.equal(f.left(id).length, STEPS.length, id);
  for (const id of ['settled', 'moved']) assert.deepEqual(f.left(id), KEPT);
  f.db.run("UPDATE split_groups SET status = 'stopped' WHERE status = 'running'");
  assert.equal(await f.step().run(FOREVER), 3, 'even after restart it revisits the now closed group');
  assert.deepEqual(f.left('running'), KEPT);
});

test('what an agent kept when it compacted stays whole, the call with its result, in every thread and past 90 days', async () => {
  const f = world();
  const pairs: Item[] = ['a', 'b', 'c', 'd'].flatMap((id): Item[] => [['tool_call', id, { callId: id, args: `{"q":"${id}"}` }], ['tool_result', id, { callId: id, output: `output of ${id}` }]]);
  f.run('run_1', 40, pairs);
  f.part('part_1', 40, pairs);
  f.crowd();
  const kv = new KvRepo(f.db);
  const fold = (thread: string, keep: string[]) => kv.set('fold', `${AGENT}|${thread}`, { at: 1, keep, hidden: [], rewritten: {} }, 1);
  fold(MAIN_THREAD, ['run_1_0', 'run_1_3', 'msg_gone']); // a's call; b by its result, as earlier versions named it
  fold(splitThread('sp_part_1'), ['part_1_4']);
  for (let i = 0; i < 50; i++) fold(splitThread(`sp_${i}`), []); // more threads than are read at once
  fold(splitThread('sp_z'), ['run_1_4']); // a part that began as its agent keeps one of the agent's own
  kv.set('fold', 'ag_avatar|main', { at: 1, keep: ['run_1_6'], hidden: [], rewritten: {} }, 1); // another agent's says nothing here
  const step = f.step();
  await step.run(FOREVER);
  assert.deepEqual(f.left('run_1'), ['a', 'b', 'c'].flatMap((id) => [`tool_call:${id}`, `tool_result:${id}`]));
  assert.deepEqual(f.left('part_1'), ['tool_call:c', 'tool_result:c']);
  assert.match(originalItem(f.services, AGENT, 'run_1_0') ?? '', /output of a/);
  assert.match(originalItem(f.services, AGENT, 'run_1_3') ?? '', /output of b/);
  f.clock.advance(100 * DAY_MS);
  await step.run(FOREVER);
  assert.equal(f.left('run_1').length + f.left('part_1').length, 8);
});

test('a rewritten call can still be restored, even by another thread or by the old id of the result', async () => {
  const f = world();
  f.run('run_old', 91);
  f.part('part_old', 91);
  f.crowd();
  new KvRepo(f.db).set('fold', `${AGENT}|${MAIN_THREAD}`, {
    at: 1, keep: [], hidden: [], rewritten: { run_old_0: 'short', part_old_1: 'short' },
  }, 1);
  assert.equal(await f.step().run(FOREVER), 2, 'only reasoning');
  for (const id of ['run_old_0', 'part_old_1']) assert.match(originalItem(f.services, AGENT, id) ?? '', /the text of a/);
});

test('what the agent keeps while a long run is being emptied stays', async () => {
  const f = world();
  f.part('part_1', 40, many(450));
  const plain = f.db.run.bind(f.db);
  let batches = 0;
  f.db.run = ((sql: string, params?: never) => {
    const result = plain(sql, params);
    if (/^\s*DELETE FROM run_items/.test(sql) && ++batches === 1) {
      setImmediate(() => new KvRepo(f.db).set('fold', `${AGENT}|${splitThread('sp_part_1')}`, { at: 1, keep: ['part_1_300'], hidden: [], rewritten: {} }, 1));
    }
    return result;
  }) as typeof f.db.run;
  assert.equal(await f.step().run(FOREVER), 449);
  assert.deepEqual(f.db.all('SELECT id FROM run_items').map((row) => row.id), ['part_1_300']);
});

test('switched off in the middle of a pass nothing more goes; switched on again it goes on there', async () => {
  const f = world();
  f.part('part_1', 40, many(450));
  f.part('part_2', 40);
  afterFirstBatch(f, () => { f.settings.lifecycle = { retention: { traceDays: 0 } }; });
  const step = f.step();
  assert.equal(await step.run(FOREVER), 15, 'the batch it was in');
  assert.equal(f.left('part_2').length, STEPS.length);
  f.settings.lifecycle = {};
  assert.equal(await step.run(FOREVER), 435 + 3);
});

test('over its limit the oldest go sooner, never before 7 days, and it stops once it is under the limit', async () => {
  const f = world();
  for (const days of [20, 15, 10, 8, 6]) f.part(`part_${days}`, days, many(100, 4000));
  assert.equal(await f.step({ sizeLimit: f.used() }).run(FOREVER), 0, 'not over it');
  const limit = f.used() - 600_000; // one run holds some 400 KB
  assert.equal(await f.step({ sizeLimit: limit }).run(FOREVER), 200);
  assert.deepEqual([20, 15, 10, 8, 6].map((days) => f.left(`part_${days}`).length), [0, 0, 100, 100, 100], 'the oldest two were enough');
  assert.ok(f.used() <= limit);
  assert.equal(await f.step({ sizeLimit: 0 }).run(FOREVER), 200);
  assert.equal(f.left('part_6').length, 100, 'younger than 7 days');
});

test('the number of days set by hand counts instead of the 30, the limit still holds, and 0 keeps everything', async () => {
  const f = world({ retention: { traceDays: 0 } });
  f.part('part_100', 100);
  f.part('part_40', 40);
  f.part('part_12', 12);
  const all = () => ['part_100', 'part_40', 'part_12'].map((id) => f.left(id).length);
  assert.equal(await f.step({ sizeLimit: 0 }).run(FOREVER), 0, '0: the size does not count either');
  f.settings.lifecycle = { retention: { traceDays: 365 } };
  assert.equal(await f.step().run(FOREVER), 0);
  assert.deepEqual(all(), [5, 5, 5]);
  f.settings.lifecycle = { retention: { traceDays: 60 } };
  const step = f.step();
  await step.run(FOREVER);
  assert.deepEqual(all(), [2, 5, 5]);
  f.settings.lifecycle = { retention: { traceDays: 10 } };
  await step.run(FOREVER);
  assert.deepEqual(all(), [2, 2, 2], 'a new number holds from the next step on');
  f.part('part_9', 9);
  f.settings.lifecycle = { retention: { traceDays: 365 } };
  await f.step({ sizeLimit: 0 }).run(FOREVER);
  assert.deepEqual(f.left('part_9'), KEPT);
});

test('what stands in settings.json decides: 0 under either default keeps everything, 90 under the old default becomes 30, 45 and 365 count', async (t) => {
  const env = { locale: 'en-US', timezone: 'Europe/Berlin' };
  const defaults = defaultSettings(env);
  const cases: [said: number, days: number, gone: number[]][] = [
    [90, 0, []], [30, 0, []], [90, 90, [31, 46, 366]],
    [90, 45, [46, 366]], [30, 45, [46, 366]],
    [90, 365, [366]], [30, 365, [366]],
  ];
  for (const [said, days, gone] of cases) {
    const f = world();
    const home = tempDir('wf-traces-settings-');
    t.after(home.cleanup);
    const body = settingsText(defaults, pcOf(defaults)).replace(/(Default: )30(\n\s*"traceDays": )30/, (_all, before, between) => `${before}${said}${between}${days}`);
    assert.match(body, new RegExp(`Default: ${said}\\n\\s*"traceDays": ${days}\\n`));
    writeFileSync(path.join(home.dir, ROOT_SETTINGS), body, 'utf8');
    const store = new SettingsStore({ db: f.db, bus: recordingBus().bus, clock: f.clock, env, dataDir: home.dir });
    for (const age of [31, 46, 366]) f.part(`part_${age}`, age);
    await f.step({ settings: () => store.get() }).run(FOREVER);
    assert.deepEqual([31, 46, 366].filter((age) => f.left(`part_${age}`).length < STEPS.length), gone, `${days} under "Default: ${said}"`);
    store.close();
  }
});

/** Insert at the turn boundary, not inside the transaction that removes a batch. */
function afterFirstBatch(f: ReturnType<typeof world>, act: () => void) {
  const read = f.db.all;
  f.db.all = ((sql: string, params?: never) => {
    const rows = read(sql, params);
    if (CHOICE.test(sql) && f.deletes.length === 1) setImmediate(act);
    return rows;
  }) as typeof f.db.all;
}

// SQLite's statistics are renewed only when the database closes. A company closed once while tiny and grown since still has the
// old ones, and none at all for an index an update added. Queries that leave SQLite a choice then read the whole table, or a whole
// index of it, in every batch.
test('statistics from when the table was tiny do not make a batch read the whole table', async () => {
  for (const [small, later] of [[1, false], [70, false], [1, true], [70, true]] as const) {
    const f = world();
    const added = f.db.get<{ sql: string }>("SELECT sql FROM sqlite_schema WHERE name = 'run_items_pending'")!.sql;
    f.run('first', 1, many(small));
    f.db.exec(later ? `DROP INDEX run_items_pending; ANALYZE; ${added}` : 'ANALYZE');
    f.part('part_40', 40, many(40));
    f.part('part_100', 100, many(40));
    f.crowd();
    new KvRepo(f.db).set('fold', `${AGENT}|${splitThread('sp_part_40')}`, { at: 1, keep: ['part_40_7'], hidden: [], rewritten: {} }, 1);
    await readJournal(f.db, f.clock, FOREVER, async () => {});
    const asked = new Map<string, unknown>();
    for (const name of ['run', 'all', 'get'] as const) {
      const plain = f.db[name].bind(f.db) as (sql: string, params?: unknown) => unknown;
      f.db[name] = ((sql: string, params?: unknown) => {
        if (/\brun_items\b/.test(sql)) asked.set(sql, params);
        return plain(sql, params);
      }) as never;
    }
    assert.equal(await f.step({ ready: () => journalFence(f.db) }).run(FOREVER), 79);
    for (const start of ['DELETE FROM run_items', 'SELECT rowid AS at', 'SELECT rowid AS row', 'SELECT id, data']) {
      assert.ok([...asked.keys()].some((sql) => sql.trim().startsWith(start)), start);
    }
    for (const [sql, params] of [...asked]) {
      const plan = f.db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params as never).map((row) => row.detail);
      // The last row by its number may be a walk from the end, never a sorted index; nothing else may walk at all.
      const slow = /ORDER BY rowid DESC LIMIT 1$/.test(sql) ? /INDEX|TEMP B-TREE/ : /^SCAN (run_items|i)\b/;
      assert.deepEqual(plan.filter((line) => slow.test(line.replace('INTEGER PRIMARY KEY', ''))), [], `${small}${later ? ', an index added later' : ''}: ${sql}`);
    }
  }
});

test('the app stops in the middle: the next start takes the rest', async () => {
  const f = world();
  f.part('part_1', 40, many(450));
  f.part('part_2', 100);
  const plain = f.db.run.bind(f.db);
  let rows = 0;
  f.db.run = ((sql: string, params?: never) => {
    if (/^\s*DELETE FROM run_items/.test(sql) && ++rows === 20) throw new Error('gone');
    return plain(sql, params);
  }) as typeof f.db.run;
  await assert.rejects(f.step().run(FOREVER), /gone/);
  const half = f.left('part_1').length;
  assert.equal(half, 435, 'the first batch went; of the second, cut off at its fifth row, nothing');
  f.db.run = plain;
  assert.equal(await f.step().run(FOREVER), half + 3);
  assert.deepEqual([f.left('part_1'), f.left('part_2')], [[], KEPT]);
});

test('a clock set back takes nothing, and a time in the future holds no other run up', async () => {
  const f = world();
  f.part('part_ahead', -300);
  f.part('part_1', 100);
  f.part('part_2', 20);
  const step = f.step();
  assert.equal(await step.run(FOREVER), 3);
  f.clock.advance(-200 * DAY_MS);
  assert.equal(await step.run(FOREVER), 0);
  assert.equal(await f.step({ sizeLimit: 0 }).run(FOREVER), 0);
  f.clock.advance(215 * DAY_MS);
  assert.equal(await step.run(FOREVER), 3);
  assert.deepEqual(f.left('part_2'), KEPT);
  assert.equal(f.left('part_ahead').length, STEPS.length);
});

test('a run that has not ended is left alone, and one without an end holds nothing up', async () => {
  const f = world();
  for (const [id, status] of [['run_live', 'running'], ['run_wait', 'queued'], ['run_odd', 'failed']]) {
    f.part(id, 200);
    f.db.run('UPDATE runs SET status = ?, ended_at = NULL WHERE id = ?', [status, id]);
  }
  f.part('part_1', 200);
  assert.equal(await f.step({ sizeLimit: 0 }).run(FOREVER), 3);
  for (const id of ['run_live', 'run_wait', 'run_odd']) assert.equal(f.left(id).length, STEPS.length, id);
});
