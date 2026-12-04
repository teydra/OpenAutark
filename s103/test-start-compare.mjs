// Local-only test of recipe/start-compare.mjs: runs the ACTUAL comparator functions on states made by the product's own migration
// and start-up code (source only, synthetic data, in a temp folder; no package, no product start, no network, no secrets).
// Usage: node s103/test-start-compare.mjs <82eb4db5 source root>
// Accepted: migration-only (pairing scope), and migration + start-up with an independent turn record (package scope).
// Negatives: altered prior rows, unexpected additions, missing/unexplained start-up effects, wrong scope, wrong evidence, wrong types.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { register } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const recipe = path.resolve(here, '..', 'recipe');
const srcRoot = path.resolve(process.argv[2] ?? '');
const cronerDir = process.argv[3] ? path.resolve(process.argv[3]) : '';
if (!process.argv[2] || !cronerDir) { console.error('usage: node s103/test-start-compare.mjs <82eb4db5 source root> <croner 10.0.1 package dir>'); process.exit(2); }
// The source export has no node_modules; the scheduler needs croner (the version the source pins). Only that one module is redirected.
assert.equal(JSON.parse(readFileSync(path.join(cronerDir, 'package.json'), 'utf8')).version, '10.0.1', 'croner must be the version the source pins');
register('data:text/javascript,' + encodeURIComponent('export async function initialize(d){globalThis.__c=d.url} export async function resolve(s,c,n){if(s===\'croner\')return{url:globalThis.__c,shortCircuit:true};return n(s,c)}'),
  { data: { url: pathToFileURL(path.join(cronerDir, 'dist/croner.js')).href } });
const load = (rel) => import(pathToFileURL(path.join(srcRoot, 'apps/desktop/src', rel)).href);
const { compareStart, readState, S103_FIXTURE, CALENDAR_ERROR_TEXT, ownerRowProblems, validEvidence, sameValue, diffRows } =
  await import(pathToFileURL(path.join(recipe, 'start-compare.mjs')).href);
const { openDatabase } = await load('runtime/db/upgrade.ts');
const { createPeople } = await load('runtime/compose/people.ts');
const { SessionStore } = await load('runtime/agents/sessions.ts');
const { FakeEngine } = await load('runtime/engines/fake.ts');
const { threadKey } = await load('shared/model/origin.ts');
const { keepOwnerDirects } = await load('runtime/chat/direct.ts');
const { ChatServiceImpl } = await load('runtime/chat/service.ts');
const { CalendarSourcesImpl } = await load('runtime/calendar/sources/index.ts');
const { Bus } = await load('runtime/bus.ts');
const { WakeQueueImpl } = await load('runtime/wakes/queue.ts');
const { SchedulerImpl } = await load('runtime/schedules/scheduler.ts');
const { DispatcherImpl } = await load('runtime/agents/dispatcher.ts');
const { WorkStop, bindWorkStop } = await load('runtime/agents/work-stop.ts');
const latch = await import(pathToFileURL(path.join(recipe, 'stop-latch.mjs')).href);

const NOW = Date.UTC(2026, 11, 4, 4, 20);
const window = { from: NOW, to: NOW + 60_000 };
const tmp = mkdtempSync(path.join(tmpdir(), 's103-start-compare-'));
const profile = path.join(tmp, 'profile');
let passed = 0;
const secrets = ['fake-session-1', 'Garten-Kalender', 'Plant the sage', 'ch_garden', 'ev_fest', 'ag_ida', 'acct_synthetic_demo', 'Synthetische', 'Garden chat'];
const seenText = [];

const failedIds = (results) => results.filter((r) => !r.pass).map((r) => r.id);
const problems = [];
const soft = (fn) => { try { fn(); return true; } catch (e) { problems.push(String(e.message).split('\n')[0].slice(0, 400)); console.log('FAIL ' + problems.at(-1)); return false; } };
function accepted(name, results) {
  if (!soft(() => assert.deepEqual(failedIds(results), [], `${name}: expected all ${results.length} checks green`))) return;
  seenText.push(JSON.stringify(results)); passed++;
  console.log(`PASS accepted  ${name} (${results.length} checks)`);
}
/** Each expected fragment must appear in at least one failing id, and no failing id may be unexpected. */
function rejected(name, results, ...fragments) {
  const failed = failedIds(results);
  const ok = soft(() => {
    for (const f of fragments) assert.ok(failed.some((id) => id.includes(f)), `${name}: expected a failing check containing "${f}", got ${JSON.stringify(failed)}`);
    for (const id of failed) assert.ok(fragments.some((f) => id.includes(f)), `${name}: unexpected failing check "${id}"`);
  });
  seenText.push(JSON.stringify(results));
  if (ok) { passed++; console.log(`PASS rejected  ${name} -> ${failed.length} failing`); }
}
const mutate = (state, fn) => { const copy = structuredClone(state); fn(copy); return copy; };
const rowOf = (state, table, key, value) => state[table].find((r) => r[key] === value);
const run = (before, after, ctx = {}) => compareStart(before, after, { startup: false, window, ...ctx });

try {
  // ------------------------------------------------------------------------------------------------ build the three real states
  const built = spawnSync(process.execPath, [path.join(recipe, 'build-profile.mjs'), path.join(srcRoot, 'apps/desktop/test/fixtures/schema-0.3.9.sql'), profile], { stdio: 'ignore' });
  assert.equal(built.status, 0, 'synthetic fixture build');
  const ro = new DatabaseSync(path.join(profile, 'workforce.db'), { readOnly: true });
  const old = readState(ro); ro.close();
  assert.equal(old.people.length, 2); assert.equal(old.engine_sessions.length, 1); assert.equal(old.conversations.length, 5);

  const fixedFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('no network in this test'); };
  const db = openDatabase({ file: path.join(profile, 'workforce.db'), dataDir: profile, version: 's103-compare-test', freeBytes: () => Infinity });
  let calendar;
  try {
    const migrated = readState(db.raw);
    const agents = db.all('SELECT id, name FROM agents ORDER BY id').map((r) => ({ id: r.id, name: r.name }));
    const org = { get: (id) => agents.find((a) => a.id === id), list: () => agents };
    const bus = new Bus(); const clock = { now: () => NOW };
    const chats = new ChatServiceImpl({ db, bus, clock, org }, { liveGapMs: 0 });
    keepOwnerDirects({ db, bus, clock, org, chats, log: { warn() { throw new Error('start-up hook warned'); } } })();
    createPeople({ db, bus: { on() {}, emit() {} }, clock, log: {}, settings: { get: () => ({ profile: { name: 'Synthetische Inhaberin' } }) } });
    const timers = { pending: [], set(fn, ms) { this.pending.push({ fn, ms }); return Symbol(); }, clear() {} };
    const forbid = () => { throw new Error('forbidden'); };
    calendar = new CalendarSourcesImpl({ db, clock, settings: { get: () => ({ profile: { timezone: 'UTC' } }) }, bus: { emit() {} }, secrets: { use: forbid } }, { timers, fetch: forbid, env: {} });
    const realSync = calendar.sync.bind(calendar); let syncing;
    calendar.sync = (...a) => (syncing = realSync(...a));
    calendar.start(); assert.equal(timers.pending[0].ms, 4000); timers.pending[0].fn(); await syncing;
    const engine = new FakeEngine();
    const turn = await engine.run({ input: [{ type: 'text', text: 'Synthetischer Starttest' }], agentId: 'ag_ida', runId: 'r_synthetic_start', signal: new AbortController().signal, onEvent() {}, callTool: () => assert.fail('tool call') });
    const binding = { agentId: 'ag_ida', conversationId: threadKey({}), engine: engine.id, accountId: 'acct_synthetic_demo', ref: turn.session.ref, generation: turn.session.generation, cursorSeq: 0, updatedAt: NOW };
    new SessionStore(db).save(binding);
    const started = readState(db.raw);
    const record = { agent_id: binding.agentId, conversation_id: binding.conversationId, engine: binding.engine, account_id: binding.accountId, session_ref: binding.ref, generation: binding.generation, cursor_seq: 0 };
    const evidence = { sessions: [record] };
    const pkg = (before, after, extra = {}) => run(before, after, { startup: true, evidence, ...extra });

    // sanity: the product really made the explained changes (the comparator is not checking an empty difference)
    assert.equal(started.people.length, 3); assert.equal(started.engine_sessions.length, 2);
    assert.equal(rowOf(started, 'calendar_sources', 'id', 'cs_ics').status, 'error');
    assert.equal(rowOf(started, 'calendar_sources', 'id', 'cs_ics').error, CALENDAR_ERROR_TEXT);
    assert.equal(validEvidence(record), true); assert.equal(sameValue(1n, 1), false); assert.equal(sameValue(new Uint8Array([1]), new Uint8Array([1])), true);

    // ---------------------------------------------------------------------------------------------------------- accepted
    accepted('pairing/migration scope: 103 -> 127 migration only', run(old, migrated));
    accepted('package scope: migration + start-up + independent turn record', pkg(old, started));
    accepted('package scope: calendar timer not yet fired (status/error untouched)', pkg(old, mutate(started, (s) => { Object.assign(rowOf(s, 'calendar_sources', 'id', 'cs_ics'), { status: 'ok', error: null }); })));
    assert.equal(diffRows(old.people, started.people, ['id']).added.length, 1);
    assert.deepEqual(ownerRowProblems(rowOf(started, 'people', 'id', 'human'), window), []);

    // ---------------------------------------------------------------------------- start-up effects without a start-up scope
    const noStart = run(old, started);
    rejected('pairing scope refuses start-up effects (calendar, owner row, direct chats, new session)', noStart,
      'calendar_sources: status or error', 'people: unexpected row added', 'conversations: a column other', 'conversations: a start-up direct change', 'engine_sessions: row added although');
    // ---------------------------------------------------------------------------------------------- unidentified session
    rejected('package scope: new session row without a turn record', run(old, started, { startup: true }), 'engine_sessions: new row without independent binding evidence');
    rejected('package scope: empty evidence list', run(old, started, { startup: true, evidence: { sessions: [] } }), 'engine_sessions: new row without independent binding evidence');
    for (const [label, change] of [
      ['other agent', { agent_id: 'ag_bo' }], ['generic split thread', { conversation_id: 'split:x' }], ['other engine', { engine: 'claude' }],
      ['other account', { account_id: 'acct_other' }], ['other session', { session_ref: 'other-ref' }], ['other generation', { generation: 2 }], ['other cursor', { cursor_seq: 5 }],
    ]) {
      const results = pkg(old, started, { evidence: { sessions: [{ ...record, ...change }] } });
      const fragment = 'engine_sessions: added rows do not match';
      rejected(`wrong turn record (${label})`, results, fragment);
    }
    rejected('two records for one row', pkg(old, started, { evidence: { sessions: [record, { ...record, session_ref: 'x' }] } }), 'engine_sessions: added rows do not match');
    rejected('record without a row', pkg(old, mutate(started, (s) => { s.engine_sessions.pop(); }), {}), 'engine_sessions: added rows do not match');
    rejected('incomplete record (no session ref)', pkg(old, started, { evidence: { sessions: [{ ...record, session_ref: undefined }] } }), 'engine_sessions: new row without independent binding evidence');
    rejected('added session row with an extra non-null column', pkg(old, mutate(started, (s) => { s.engine_sessions.find((r) => r.engine === 'fake').model = 'm'; })), 'engine_sessions: added rows do not match');
    rejected('added session updated outside the window', pkg(old, mutate(started, (s) => { s.engine_sessions.find((r) => r.engine === 'fake').updated_at = 1n; })), 'engine_sessions: added rows do not match');
    rejected('second unexpected session row', pkg(old, mutate(started, (s) => { s.engine_sessions.push({ ...s.engine_sessions.find((r) => r.engine === 'fake'), agent_id: 'ag_bo' }); })), 'engine_sessions: added rows do not match');

    // ------------------------------------------------------------------------------------------------- altered prior rows
    const alter = (name, fn, ...fragments) => {
      rejected(`altered old row: ${name} (migration scope)`, run(old, mutate(migrated, fn)), ...fragments);
      rejected(`altered old row: ${name} (package scope)`, pkg(old, mutate(started, fn)), ...fragments);
    };
    alter('calendar source label', (s) => { rowOf(s, 'calendar_sources', 'id', 'cs_ics').label = 'anders'; }, 'calendar_sources: a column other');
    alter('calendar source secret link', (s) => { rowOf(s, 'calendar_sources', 'id', 'cs_ics').secret_id = 'sec_x'; }, 'calendar_sources: a column other');
    alter('appointment title', (s) => { rowOf(s, 'calendar_events', 'id', 'ev_fest').title = 'anders'; }, 'calendar_events: appointment missing');
    alter('appointment source link', (s) => { rowOf(s, 'calendar_events', 'id', 'ev_fest').source_id = 'cs_other'; }, 'calendar_events: appointment missing', 'calendar_events: appointment source');
    alter('appointment owner link', (s) => { rowOf(s, 'calendar_events', 'id', 'ev_fest').owner_id = 'someone'; }, 'calendar_events: appointment missing', 'calendar_events: appointment source');
    alter('old person name', (s) => { s.people.find((p) => p.id !== 'human').name = 'anders'; }, 'people: a prior row changed');
    alter('old person scopes', (s) => { s.people.find((p) => p.id !== 'human').title = 'geändert'; }, 'people: a prior row changed');
    alter('old session generation', (s) => { s.engine_sessions.find((r) => r.engine !== 'fake').generation += 1n; }, 'engine_sessions: a prior row changed');
    alter('old session ref', (s) => { s.engine_sessions.find((r) => r.engine !== 'fake').session_ref = 'x'; }, 'engine_sessions: a prior row changed');
    alter('chat title', (s) => { rowOf(s, 'conversations', 'id', 'ch_garden').title = 'anders'; }, 'conversations: a column other');
    alter('chat naming flag', (s) => { rowOf(s, 'conversations', 'id', 'ch_dm').title_named = 1n; }, 'conversations: a column other');
    alter('chat space', (s) => { rowOf(s, 'conversations', 'id', 'ch_office').space_id = null; }, 'conversations: a column other');
    alter('unrelated chat settings', (s) => { rowOf(s, 'conversations', 'id', 'ch_dm').settings = '{"x":1}'; }, 'conversations: a column other');
    alter('member role', (s) => { s.members[0].role = 'geändert'; }, 'members: a row changed');
    alter('message body', (s) => { rowOf(s, 'messages', 'id', 'msg_g1').body = 'anders'; }, 'messages: a row changed');
    alter('typed value (integer stored as real)', (s) => { const m = rowOf(s, 'messages', 'id', 'msg_g1'); m.created_at = Number(m.created_at); }, 'messages: a row changed');
    alter('typed value (text instead of integer)', (s) => { s.members[0].joined_at = String(s.members[0].joined_at); }, 'members: a row changed');
    alter('thread parent changed', (s) => { rowOf(s, 'conversations', 'id', 'ch_thread_a').settings = '{"parentId":"ch_office"}'; }, 'conversations: a migration settings change');
    alter('thread anchor kept', (s) => { rowOf(s, 'conversations', 'id', 'ch_thread_a').settings = '{"anchorId":"msg_g1","parentId":"ch_garden"}'; }, 'conversations: a migration settings change');
    alter('dangling parent', (s) => { rowOf(s, 'conversations', 'id', 'ch_thread_b').settings = '{"parentId":"ch_missing"}'; }, 'conversations: a migration settings change', 'conversations: an invalid parent');
    const cycle = (s) => { rowOf(s, 'conversations', 'id', 'ch_garden').settings = '{"parentId":"ch_thread_a"}'; };
    rejected('altered old row: parent cycle (migration scope)', run(old, mutate(migrated, cycle)), 'conversations: a column other', 'conversations: an invalid parent', 'conversations: a start-up');
    rejected('altered old row: parent cycle (package scope)', pkg(old, mutate(started, cycle)), 'conversations: an invalid parent', 'conversations: a start-up');
    alter('message moved to a missing chat', (s) => { rowOf(s, 'messages', 'id', 'msg_g1').conversation_id = 'ch_gone'; }, 'messages: a row changed', 'messages: a row without');

    // ---------------------------------------------------------------------------------------------- unexpected additions
    const extra = (name, fn, ...fragments) => {
      rejected(`unexpected addition: ${name} (migration scope)`, run(old, mutate(migrated, fn)), ...fragments);
      rejected(`unexpected addition: ${name} (package scope)`, pkg(old, mutate(started, fn)), ...fragments);
    };
    extra('calendar source', (s) => { s.calendar_sources.push({ ...s.calendar_sources[0], id: 'cs_new' }); }, 'calendar_sources: sources added');
    extra('calendar event', (s) => { s.calendar_events.push({ ...s.calendar_events[0], id: 'ev_new' }); }, 'calendar_events: appointment missing');
    extra('person', (s) => { s.people.push({ ...s.people[0], id: 'extra' }); }, 'people: ');
    extra('chat', (s) => { s.conversations.push({ ...s.conversations[0], id: 'ch_new' }); }, 'conversations: chats added');
    extra('member', (s) => { s.members.push({ ...s.members[0], member_id: 'newcomer' }); }, 'members: a row changed');
    extra('message', (s) => { s.messages.push({ ...s.messages[0], id: 'msg_new', seq: 99n }); }, 'messages: a row changed');
    extra('unrelated session', (s) => { s.engine_sessions.push({ ...s.engine_sessions[0], agent_id: 'ag_new' }); }, 'engine_sessions: ');
    rejected('missing prior rows (person, session, chat)', pkg(old, mutate(started, (s) => { s.people.shift(); s.engine_sessions.shift(); s.conversations.pop(); })), 'people: a prior row', 'engine_sessions: a prior row', 'conversations: chats added', 'conversations: a migration settings change');

    // ------------------------------------------------------------------------------- start-up effects that are NOT the explained ones
    const badStart = (name, fn, ...fragments) => rejected(`unexplained start-up change: ${name}`, pkg(old, mutate(started, fn)), ...fragments);
    badStart('calendar error text', (s) => { rowOf(s, 'calendar_sources', 'id', 'cs_ics').error = 'x'; }, 'calendar_sources: status or error');
    badStart('calendar status only', (s) => { rowOf(s, 'calendar_sources', 'id', 'cs_ics').error = null; }, 'calendar_sources: status or error');
    badStart('calendar error only', (s) => { rowOf(s, 'calendar_sources', 'id', 'cs_ics').status = 'ok'; }, 'calendar_sources: status or error');
    badStart('calendar last sync time', (s) => { rowOf(s, 'calendar_sources', 'id', 'cs_ics').last_sync_at = 5n; }, 'calendar_sources: a column other');
    for (const [label, fn] of [
      ['title', (r) => { r.title = 'CTO'; }], ['name', (r) => { r.name = 'Mira'; }], ['status', (r) => { r.status = 'revoked'; }], ['manager', (r) => { r.manager_id = 'ag_ida'; }],
      ['revoked', (r) => { r.revoked_at = 7n; }], ['scopes', (r) => { r.scopes = '{"spaces":"all"}'; }], ['avatar', (r) => { r.avatar = '{}'; }],
      ['time before window', (r) => { r.created_at = 1n; r.updated_at = 1n; r.joined_at = 1n; }], ['unequal times', (r) => { r.joined_at += 1n; }],
      ['time as real', (r) => { r.created_at = Number(r.created_at); }], ['id', (r) => { r.id = 'owner2'; }],
    ]) badStart(`owner row ${label}`, (s) => fn(rowOf(s, 'people', 'id', s.people.some((p) => p.id === 'human') ? 'human' : 'owner2')), 'people: ');
    badStart('second added person', (s) => { s.people.push({ ...rowOf(s, 'people', 'id', 'human'), id: 'extra' }); }, 'people: ');
    badStart('direct chat pair reversed', (s) => { rowOf(s, 'conversations', 'id', 'ch_garden').settings = '{"direct":true,"directPair":["human","ag_ida"]}'; }, 'conversations: a start-up');
    badStart('direct chat start time outside window', (s) => { rowOf(s, 'conversations', 'id', 'ch_office').updated_at = 2n; }, 'conversations: a start-up');
    badStart('direct chat missing', (s) => { const chat = rowOf(s, 'conversations', 'id', 'ch_office'); chat.settings = rowOf(old, 'conversations', 'id', 'ch_office').settings; chat.updated_at = rowOf(old, 'conversations', 'id', 'ch_office').updated_at; }, 'conversations: a start-up');
    badStart('third chat turned direct', (s) => { const c = rowOf(s, 'conversations', 'id', 'ch_dm'); c.settings = '{"direct":true,"directPair":["ag_ida","human"]}'; c.updated_at = BigInt(NOW); }, 'conversations: a column other');
    badStart('direct chat title also changed', (s) => { rowOf(s, 'conversations', 'id', 'ch_office').title = 'Bo'; }, 'conversations: a column other');
    rejected('no measuring window in package scope', compareStart(old, started, { startup: true, evidence }), 'people: added rows are not', 'conversations: a start-up direct', 'engine_sessions: added rows do not match');

    // =========================================================================== stopped scope: package start with the stop latch
    // A second real profile: the prepared one plus the exact latch row, opened by the product's own upgrade code, then the real start
    // steps in the start order (WorkStop.restore, the scheduler's start tick, dispatcher.start) and the same documented effects as above.
    {
      const latchedDir = path.join(tmp, 'latched');
      const built2 = spawnSync(process.execPath, [path.join(recipe, 'build-profile.mjs'), path.join(srcRoot, 'apps/desktop/test/fixtures/schema-0.3.9.sql'), latchedDir], { stdio: 'ignore' });
      assert.equal(built2.status, 0, 'second synthetic fixture build');
      latch.applyLatch(path.join(latchedDir, 'workforce.db'));
      const roL = new DatabaseSync(path.join(latchedDir, 'workforce.db'), { readOnly: true });
      const oldL = readState(roL); roL.close();
      const dbL = openDatabase({ file: path.join(latchedDir, 'workforce.db'), dataDir: latchedDir, version: 's103-compare-test', freeBytes: () => Infinity });
      let calendarL;
      try {
        const reference = readState(dbL.raw); // the source-migrated profile, before any start-up step
        const agentsL = dbL.all('SELECT id, name FROM agents ORDER BY id').map((r) => ({ id: r.id, name: r.name, status: 'idle' }));
        const orgL = { get: (id) => agentsL.find((a) => a.id === id), list: () => agentsL };
        const busL = new Bus(); const clockL = { now: () => NOW };
        const chatsL = new ChatServiceImpl({ db: dbL, bus: busL, clock: clockL, org: orgL }, { liveGapMs: 0 });
        keepOwnerDirects({ db: dbL, bus: busL, clock: clockL, org: orgL, chats: chatsL, log: { warn() { throw new Error('start-up hook warned'); } } })();
        createPeople({ db: dbL, bus: { on() {}, emit() {} }, clock: clockL, log: {}, settings: { get: () => ({ profile: { name: 'Synthetische Inhaberin' } }) } });
        const timersL = { pending: [], set(fn, ms) { this.pending.push({ fn, ms }); return Symbol(); }, clear() {} };
        const forbidL = () => { throw new Error('forbidden'); };
        calendarL = new CalendarSourcesImpl({ db: dbL, clock: clockL, settings: { get: () => ({ profile: { timezone: 'UTC' } }) }, bus: { emit() {} }, secrets: { use: forbidL } }, { timers: timersL, fetch: forbidL, env: {} });
        const realSyncL = calendarL.sync.bind(calendarL); let syncingL;
        calendarL.sync = (...a) => (syncingL = realSyncL(...a));
        calendarL.start(); timersL.pending[0].fn(); await syncingL;
        // the scheduler, the wake queue, the dispatcher and the product's own stop latch, as main.ts / compose/services.ts start them
        const logL = { info() {}, warn() {}, error() {} };
        const sL = { db: dbL, bus: busL, clock: clockL, log: logL, wakes: new WakeQueueImpl({ db: dbL, clock: clockL }), org: orgL,
          chats: new Proxy({}, { get: (_t, k) => { throw new Error(`chats.${String(k)} used`); } }), tasks: { get: () => undefined } };
        sL.scheduler = new SchedulerImpl(sL);
        const dispatcherL = new DispatcherImpl({ services: () => sL, executor: { execute: () => { throw new Error('executor used'); } } });
        const startedTurns = [];
        dispatcherL.runs.start = (_s, agent) => { startedTurns.push(agent.id); };
        sL.dispatcher = dispatcherL;
        const workStopL = new WorkStop({ services: () => sL }); bindWorkStop(sL, workStopL);
        workStopL.restore(); sL.scheduler.start(); dispatcherL.start();
        assert.deepEqual(startedTurns, [], 'the real dispatcher started no turn');
        const stoppedState = readState(dbL.raw);
        dispatcherL.stop(); sL.scheduler.stop();

        // sanity: the real start changed what the comparator is about to explain (not an empty difference)
        assert.equal(stoppedState.engine_sessions.length, 1); assert.equal(stoppedState.runs.length, 0); assert.equal(stoppedState.run_items.length, 0);
        assert.equal(stoppedState.wakes.length, 1); assert.equal(stoppedState.wakes[0].claimed_at, null);
        const firedRow = rowOf(stoppedState, 'schedules', 'id', 'sch_agent');
        assert.equal(firedRow.runs, rowOf(reference, 'schedules', 'id', 'sch_agent').runs + 1n);
        assert.equal(stoppedState.kv.filter((r) => r.ns === 'work').length, 1);

        const pkgL = (before, after, extra = {}) => run(before, after, { startup: true, stopLatch: true, reference, stopRpc: { valid: 3, invalid: 0 }, ...extra });
        const fakeSession = started.engine_sessions.find((r) => r.engine === 'fake');
        accepted('stopped package scope: migration + start-up effects + latch + exactly the explained scheduler fire and its unclaimed wake', pkgL(oldL, stoppedState));
        accepted('stopped package scope: the scheduler did not fire at all (no schedule change, no wake)', pkgL(oldL, mutate(stoppedState, (s) => {
          s.schedules = s.schedules.map((r) => (r.id === 'sch_agent' ? { ...rowOf(reference, 'schedules', 'id', 'sch_agent') } : r)); s.wakes = [];
        })));

        // ---- a session appears: rejected, with and without a turn record, and a record without a row
        const withSession = mutate(stoppedState, (s) => { s.engine_sessions.push({ ...fakeSession }); });
        rejected('stopped scope: a new engine session row appears (no record)', pkgL(oldL, withSession), 'engine_sessions: a row appeared although agent work was stopped');
        rejected('stopped scope: a new engine session row appears WITH a valid independent turn record (no turn can have run)', pkgL(oldL, withSession, { evidence }),
          'engine_sessions: a row appeared although agent work was stopped', 'engine_sessions: a turn record was offered');
        rejected('stopped scope: a turn record is offered but no row appeared', pkgL(oldL, stoppedState, { evidence }), 'engine_sessions: a turn record was offered');
        rejected('stopped scope: a prior session row altered', pkgL(oldL, mutate(stoppedState, (s) => { s.engine_sessions.find((r) => r.engine !== 'fake').generation += 1n; })), 'engine_sessions: a prior row changed');
        // ---- the other places a turn leaves a trace
        rejected('stopped scope: a run row appears', pkgL(oldL, mutate(stoppedState, (s) => { s.runs.push({ id: 'run_x' }); })), 'runs: a row exists');
        rejected('stopped scope: a run item appears', pkgL(oldL, mutate(stoppedState, (s) => { s.run_items.push({ id: 'ri_x' }); })), 'run_items: a row exists');
        rejected('stopped scope: the wake was claimed (a turn started)', pkgL(oldL, mutate(stoppedState, (s) => { s.wakes[0].claimed_at = BigInt(NOW); })), 'wakes: a wake was claimed', 'wakes: wakes do not match');
        rejected('stopped scope: the wake of the fire disappeared (taken and done)', pkgL(oldL, mutate(stoppedState, (s) => { s.wakes = []; })), 'wakes: wakes do not match');
        rejected('stopped scope: an unexplained second wake', pkgL(oldL, mutate(stoppedState, (s) => { s.wakes.push({ ...s.wakes[0], id: 'wk_other', source: 'schedule:sch_x' }); })), 'wakes: wakes do not match');
        rejected('stopped scope: the profile already held a wake', pkgL(mutate(oldL, (s) => { s.wakes.push({ id: 'wk_old' }); }), stoppedState), 'wakes: the profile already held wakes');
        // ---- the latch itself
        rejected('stopped scope: latch row missing after the start', pkgL(oldL, mutate(stoppedState, (s) => { s.kv = s.kv.filter((r) => r.ns !== 'work'); })), 'kv: the latch row is missing or changed after');
        rejected('stopped scope: latch row changed after the start (stopped=false)', pkgL(oldL, mutate(stoppedState, (s) => { s.kv.find((r) => r.ns === 'work').value = '{"stopped":false}'; })), 'kv: the latch row is missing or changed after');
        rejected('stopped scope: latch row time changed after the start', pkgL(oldL, mutate(stoppedState, (s) => { s.kv.find((r) => r.ns === 'work').updated_at += 1n; })), 'kv: the latch row is missing or changed after');
        rejected('stopped scope: latch row doubled-typed (time as real)', pkgL(oldL, mutate(stoppedState, (s) => { const r = s.kv.find((x) => x.ns === 'work'); r.updated_at = Number(r.updated_at); })), 'kv: the latch row is missing or changed after');
        rejected('stopped scope: the profile before the start had no latch row', pkgL(mutate(oldL, (s) => { s.kv = s.kv.filter((r) => r.ns !== 'work'); }), stoppedState), 'kv: the injected latch row is missing');
        rejected('stopped scope: the profile before the start had another latch row', pkgL(mutate(oldL, (s) => { s.kv.find((r) => r.ns === 'work').value = '{"stopped":true}'; }), stoppedState), 'kv: the injected latch row is missing');
        // ---- the runtime's own answers (work.state)
        rejected('stopped scope: no work.state evidence at all', pkgL(oldL, stoppedState, { stopRpc: undefined }), 'work.state: the runtime did not confirm the stop');
        rejected('stopped scope: only one valid work.state answer', pkgL(oldL, stoppedState, { stopRpc: { valid: 1, invalid: 0 } }), 'work.state: the runtime did not confirm the stop');
        rejected('stopped scope: one invalid work.state answer among valid ones', pkgL(oldL, stoppedState, { stopRpc: { valid: 5, invalid: 1 } }), 'work.state: the runtime did not confirm the stop');
        rejected('stopped scope: work.state counts of the wrong type', pkgL(oldL, stoppedState, { stopRpc: { valid: '5', invalid: 0 } }), 'work.state: the runtime did not confirm the stop');
        // ---- the scheduler: not waived, compared
        const schedBad = (name, fn, ...fragments) => rejected(`stopped scope, scheduler: ${name}`, pkgL(oldL, mutate(stoppedState, fn)), ...fragments);
        schedBad('the person\'s message schedule fired too', (s) => { const r = rowOf(s, 'schedules', 'id', 'sch_human'); r.runs += 1n; r.last_at = BigInt(NOW); r.next_at += 1000n; }, 'schedules: a column changed that is not the explained reminder fire');
        schedBad('the fire also changed the payload', (s) => { rowOf(s, 'schedules', 'id', 'sch_agent').payload = '{"note":"x"}'; }, 'schedules: a column changed that is not', 'wakes: wakes do not match');
        schedBad('the fire ran twice', (s) => { rowOf(s, 'schedules', 'id', 'sch_agent').runs += 1n; }, 'schedules: a column changed that is not', 'wakes: wakes do not match');
        schedBad('the fire switched the reminder off', (s) => { rowOf(s, 'schedules', 'id', 'sch_agent').active = 0n; }, 'schedules: a column changed that is not', 'wakes: wakes do not match');
        schedBad('the reminder time went backwards', (s) => { rowOf(s, 'schedules', 'id', 'sch_agent').next_at = 1n; }, 'schedules: a column changed that is not', 'wakes: wakes do not match');
        schedBad('a lease marker that does not name the fire', (s) => { rowOf(s, 'schedules', 'id', 'sch_agent').lease = 'abcd1234:1'; }, 'schedules: a column changed that is not', 'wakes: wakes do not match');
        schedBad('a schedule added', (s) => { s.schedules.push({ ...rowOf(s, 'schedules', 'id', 'sch_human'), id: 'sch_new' }); }, 'schedules: schedules added');
        schedBad('a schedule removed', (s) => { s.schedules = s.schedules.filter((r) => r.id !== 'sch_human'); }, 'schedules: schedules added');
        schedBad('the wake belongs to another agent', (s) => { s.wakes[0].agent_id = 'ag_bo'; }, 'wakes: wakes do not match');
        schedBad('the wake carries another reason', (s) => { s.wakes[0].reason = 'message'; }, 'wakes: wakes do not match');
        schedBad('the wake note is not the reminder\'s', (s) => { s.wakes[0].note = 'anders'; }, 'wakes: wakes do not match');
        schedBad('the wake time is outside the window', (s) => { s.wakes[0].due_at = 1n; }, 'wakes: wakes do not match');
        // ---- the real clock: the tick reads it once (last_at, lease), wake() reads it again (due_at = created_at), so the wake is due 0..few ms later
        // (reproduced 15 of 30 times with the product's own systemClock, s103-wake-repro-felix/repro.mjs; the frozen test clock hid it).
        const wakeAt = (s, dueAt, createdAt = dueAt) => { s.wakes[0].due_at = BigInt(dueAt); s.wakes[0].created_at = BigInt(createdAt); };
        const lastAt = (s, at) => { const r = rowOf(s, 'schedules', 'id', 'sch_agent'); r.last_at = BigInt(at); r.lease = r.lease.replace(/:\d+$/, `:${at}`); };
        for (const ms of [0, 1, 5, 1000]) accepted(`stopped scope, real clock: the wake is due ${ms} ms after the fire`, pkgL(oldL, mutate(stoppedState, (s) => { wakeAt(s, NOW + ms); })));
        accepted('stopped scope, real clock: fire and wake both a few ms into the window', pkgL(oldL, mutate(stoppedState, (s) => { lastAt(s, NOW + 7); wakeAt(s, NOW + 9); })));
        schedBad('the wake is due 1001 ms after the fire', (s) => { wakeAt(s, NOW + 1001); }, 'wakes: wakes do not match');
        schedBad('the wake is due 1 ms BEFORE the fire (both inside the window)', (s) => { lastAt(s, NOW + 5); wakeAt(s, NOW + 4); }, 'wakes: wakes do not match');
        schedBad('the wake created_at is 1 ms later than its due_at', (s) => { wakeAt(s, NOW + 1, NOW + 2); }, 'wakes: wakes do not match');
        schedBad('the wake created_at is 1 ms earlier than its due_at', (s) => { wakeAt(s, NOW + 2, NOW + 1); }, 'wakes: wakes do not match');
        schedBad('the wake due_at is a real, not an integer', (s) => { s.wakes[0].due_at = Number(s.wakes[0].due_at); }, 'wakes: wakes do not match');
        schedBad('the wake is due after the window closed', (s) => { wakeAt(s, window.to + 1); }, 'wakes: wakes do not match');
        schedBad('a skewed wake with another note is still rejected', (s) => { wakeAt(s, NOW + 3); s.wakes[0].note = 'anders'; }, 'wakes: wakes do not match');
        schedBad('a skewed wake that is claimed is still rejected', (s) => { wakeAt(s, NOW + 3); s.wakes[0].claimed_at = BigInt(NOW + 3); }, 'wakes: a wake was claimed', 'wakes: wakes do not match');
        schedBad('a skewed wake with an extra attempt is still rejected', (s) => { wakeAt(s, NOW + 3); s.wakes[0].attempts = 1n; }, 'wakes: wakes do not match');
        schedBad('a skewed wake duplicated under the same source', (s) => { wakeAt(s, NOW + 3); s.wakes.push({ ...s.wakes[0], id: 'wk_dup' }); }, 'wakes: wakes do not match');
        schedBad('a duplicate of the exact wake', (s) => { s.wakes.push({ ...s.wakes[0], id: 'wk_dup' }); }, 'wakes: wakes do not match');
        schedBad('a wake with no source link to the fired reminder', (s) => { wakeAt(s, NOW + 3); s.wakes[0].source = 'schedule:sch_other'; }, 'wakes: wakes do not match');
        rejected('stopped scope: no source-migrated reference supplied', pkgL(oldL, stoppedState, { reference: undefined }), 'schedules: no source-migrated reference');
        rejected('stopped scope: no measuring window', compareStart(oldL, stoppedState, { startup: true, stopLatch: true, reference, stopRpc: { valid: 3, invalid: 0 } }),
          'people: added rows are not', 'conversations: a start-up direct', 'schedules: a column changed that is not', 'wakes: wakes do not match');
        assert.throws(() => compareStart(oldL, stoppedState, { startup: false, window, stopLatch: true, reference, stopRpc: { valid: 3, invalid: 0 } }), /needs the start-up scope/);
        passed++; console.log('PASS stopped scope without a start-up scope is refused');
        // the other groups still bite in the stopped scope
        rejected('stopped scope: an altered prior message', pkgL(oldL, mutate(stoppedState, (s) => { rowOf(s, 'messages', 'id', 'msg_g1').body = 'anders'; })), 'messages: a row changed');
        rejected('stopped scope: calendar error changed', pkgL(oldL, mutate(stoppedState, (s) => { rowOf(s, 'calendar_sources', 'id', 'cs_ics').error = 'x'; })), 'calendar_sources: status or error');
        // the existing (turn) scope is unaffected by the new tables
        accepted('package scope with a turn record still accepted as before', pkg(old, started));
      } finally { calendarL?.stop(); dbL.close(); }
    }

    // ----------------------------------------------------------------------------------------------- diagnostics hygiene
    const text = seenText.join('\n');
    for (const secret of secrets) assert.ok(!text.includes(secret), `a diagnostic leaks "${secret}"`);
    assert.ok(!text.includes(CALENDAR_ERROR_TEXT), 'a diagnostic holds stored error text');
    console.log(`checks per comparison: migration ${run(old, migrated).length}, package ${pkg(old, started).length}`);
    assert.equal(problems.length, 0, `${problems.length} case(s) failed`);
    console.log(`OK: ${passed} cases (accepted and rejected); no diagnostic contains row values`);
  } finally { calendar?.stop(); db.close(); globalThis.fetch = fixedFetch; }
} finally { rmSync(tmp, { recursive: true, force: true }); }
