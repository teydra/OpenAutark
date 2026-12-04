// Local-only test of recipe/start-compare.mjs: runs the ACTUAL comparator functions on states made by the product's own migration
// and start-up code (source only, synthetic data, in a temp folder; no package, no product start, no network, no secrets).
// Usage: node s103/test-start-compare.mjs <82eb4db5 source root>
// Accepted: migration-only (pairing scope), and migration + start-up with an independent turn record (package scope).
// Negatives: altered prior rows, unexpected additions, missing/unexplained start-up effects, wrong scope, wrong evidence, wrong types.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const recipe = path.resolve(here, '..', 'recipe');
const srcRoot = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) { console.error('usage: node s103/test-start-compare.mjs <82eb4db5 source root>'); process.exit(2); }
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

    // ----------------------------------------------------------------------------------------------- diagnostics hygiene
    const text = seenText.join('\n');
    for (const secret of secrets) assert.ok(!text.includes(secret), `a diagnostic leaks "${secret}"`);
    assert.ok(!text.includes(CALENDAR_ERROR_TEXT), 'a diagnostic holds stored error text');
    console.log(`checks per comparison: migration ${run(old, migrated).length}, package ${pkg(old, started).length}`);
    assert.equal(problems.length, 0, `${problems.length} case(s) failed`);
    console.log(`OK: ${passed} cases (accepted and rejected); no diagnostic contains row values`);
  } finally { calendar?.stop(); db.close(); globalThis.fetch = fixedFetch; }
} finally { rmSync(tmp, { recursive: true, force: true }); }
