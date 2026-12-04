// Field-exact comparison of the schema-103 profile before and after a migration (and, in package scope, after the product's start).
// Pure functions over typed rows: no I/O except readState (read-only SQLite), no product import, nothing is printed here.
// Typed rows: integers are BigInt, REAL are numbers, text are strings, blobs are Uint8Array, so 1 and 1.0 and '1' differ.
//
// Scopes:
//   startup=false  nothing but the migration ran (source-only run, or the paired identity check, which loads the device identity
//                  but starts no product service): the four tables below may change only by the two thread-settings rewrites.
//   startup=true   the packaged runtime started: additionally the documented start effects, each one exact:
//                  - conversations: two named chats become the owner's direct chat (settings + updated_at)
//                  - calendar_sources: status/error of the one source go ok/NULL → error/fixed text (4 s timer, no stored link)
//                  - people: one new owner row 'human'
//                  - engine_sessions: nothing new unless an independent turn record names the row (see sessionChecks)
//   stopLatch=true (only with startup): the package started with the person's stored "all agent work stopped" latch (kv work/stop,
//                  recipe/stop-latch.mjs, the one explicit synthetic precondition). Then NO agent turn may exist, and there is no
//                  "independent turn record" path: a new engine_sessions row, a run, a run item or a claimed wake is red even when a
//                  record is supplied. The scheduler still fires the overdue reminder before the dispatcher starts; that is not waived
//                  but compared exactly against the source-migrated reference (ctx.reference, see schedulerChecks): one reminder row
//                  moves (next_at, last_at, runs, lease) and exactly one unclaimed wake belongs to it. The runtime's own work.state
//                  answers (ctx.stopRpc) must have confirmed the stop; without them this is red.
// Diagnostics hold fixed words, column names and counts only: never ids, values, references or payloads.
import { Buffer } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';
import { LATCH_ROW } from './stop-latch.mjs';

export const CALENDAR_ERROR_TEXT = 'The calendar link is no longer stored. Remove the calendar and add it again.';
export const OWNER_ID = 'human';
/** The reviewed synthetic fixture (recipe/seed-s103.sql): the exact chats and rows each explanation is about. */
export const S103_FIXTURE = Object.freeze({
  appointmentId: 'ev_fest',
  migrationChats: Object.freeze(['ch_thread_a', 'ch_thread_b']),
  startupDirects: Object.freeze({ ch_garden: 'ag_ida', ch_office: 'ag_bo' }),
});
export const STATE_TABLES = Object.freeze(['calendar_sources', 'calendar_events', 'people', 'engine_sessions', 'conversations', 'members', 'messages',
  'kv', 'schedules', 'wakes', 'runs', 'run_items']);

const bytes = (v) => v instanceof Uint8Array;
export const sameValue = (a, b) => (bytes(a) || bytes(b) ? bytes(a) && bytes(b) && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0 : typeof a === typeof b && Object.is(a, b));
const colName = (c) => (/^[a-z][a-z0-9_]{0,39}$/.test(c) ? c : 'other');
export const keyOf = (row, cols) => cols.map((c) => `${typeof row[c]}:${String(row[c])}`).join('\u0000');
const parseObject = (text) => { try { const v = typeof text === 'string' ? JSON.parse(text) : undefined; return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined; } catch { return undefined; } };

/** All rows of the tables the comparison needs, typed (read-only use of a node:sqlite DatabaseSync). */
export function readState(db) {
  return Object.fromEntries(STATE_TABLES.map((table) => {
    const stmt = db.prepare(`SELECT * FROM "${table}"`);
    stmt.setReadBigInts(true);
    return [table, stmt.all().map((row) => ({ ...row }))];
  }));
}

/** Rows by key: missing keys, added rows, and per kept key the columns of the BEFORE row whose typed value differs (or are gone). */
export function diffRows(before, after, keyCols) {
  const index = (rows) => { const m = new Map(); let dup = false; for (const r of rows) { const k = keyOf(r, keyCols); dup ||= m.has(k); m.set(k, r); } return { m, dup }; };
  const b = index(before), a = index(after);
  const missing = [...b.m.keys()].filter((k) => !a.m.has(k));
  const added = [...a.m].filter(([k]) => !b.m.has(k)).map(([, r]) => r);
  const changed = new Map();
  for (const [k, old] of b.m) {
    const now = a.m.get(k);
    if (!now) continue;
    const cols = Object.keys(old).filter((c) => !(c in now) || !sameValue(old[c], now[c]));
    if (cols.length) changed.set(k, cols);
  }
  return { missing, added, changed, dup: b.dup || a.dup, before: b.m, after: a.m };
}

const out = [];
const rule = (group, passId, failId, ok, detail = '') => out.push({ group, id: ok ? passId : failId, pass: Boolean(ok), detail });
const inWindow = (v, w) => typeof v === 'bigint' && Boolean(w) && Number(v) >= w.from && Number(v) <= w.to;
const namesOf = (cols) => [...new Set(cols.map(colName))].sort().join(',');

// ------------------------------------------------------------------------------------------------------------------ calendar
function calendarChecks(before, after, ctx) {
  const g = 'calendar';
  const src = diffRows(before.calendar_sources, after.calendar_sources, ['id']);
  rule(g, 'calendar_sources: the same sources, none added or removed and at least one', 'calendar_sources: sources added, removed or none at all',
    before.calendar_sources.length >= 1 && !src.dup && !src.missing.length && !src.added.length, `${before.calendar_sources.length} → ${after.calendar_sources.length}`);
  const changedCols = [...src.changed.values()].flat();
  rule(g, 'calendar_sources: only status and error may differ, all other columns identical', 'calendar_sources: a column other than status and error differs',
    changedCols.every((c) => c === 'status' || c === 'error'), namesOf(changedCols.filter((c) => c !== 'status' && c !== 'error')));
  const explained = (old, now) => old.status === 'ok' && old.error === null && old.secret_id === null && now.status === 'error' && now.error === CALENDAR_ERROR_TEXT;
  const rows = [...src.changed].map(([k, cols]) => ({ cols: new Set(cols), old: src.before.get(k), now: src.after.get(k) }));
  const statusOk = rows.every(({ cols, old, now }) => cols.has('status') && cols.has('error') && ctx.startup && explained(old, now) || (!cols.has('status') && !cols.has('error')));
  rule(g, 'calendar_sources: status and error untouched, or (after start-up only) exactly ok/none to error/fixed no-stored-link text for a source without stored link',
    'calendar_sources: status or error changed in a way that is not the explained start-up pair', statusOk, `${rows.length} changed`);

  const keptEvents = before.calendar_events.filter((e) => e.kind === 'event');
  const ev = diffRows(keptEvents, after.calendar_events, ['id']);
  const prior = keptEvents.find((e) => e.id === (ctx.fixture.appointmentId));
  rule(g, 'calendar_events: the prior appointment is kept with all columns identical, nothing else is there',
    'calendar_events: appointment missing, changed or an event was added', Boolean(prior) && !ev.dup && !ev.missing.length && !ev.added.length && !ev.changed.size, `${keptEvents.length} → ${after.calendar_events.length}`);
  const now = after.calendar_events.find((e) => e.id === ctx.fixture.appointmentId);
  const source = now && after.calendar_sources.find((s) => s.id === now.source_id);
  rule(g, 'calendar_events: the appointment still points to an existing source with the same owner',
    'calendar_events: appointment source or owner link broken', Boolean(source) && sameValue(now.owner_id, source.owner_id) && sameValue(prior?.source_id, now.source_id) && sameValue(prior?.owner_id, now.owner_id));
}

// ----------------------------------------------------------------------------------------------------------------- people
const OWNER_COLUMNS = ['id', 'name', 'title', 'avatar', 'manager_id', 'scopes', 'status', 'created_at', 'updated_at', 'joined_at', 'revoked_at'];
export function ownerRowProblems(row, window) {
  const bad = [];
  for (const c of OWNER_COLUMNS) if (!(c in row)) bad.push(c);
  const exact = { id: OWNER_ID, name: '', title: 'CEO', manager_id: null, status: 'active', revoked_at: null };
  for (const [c, v] of Object.entries(exact)) if (!sameValue(row[c], v)) bad.push(c);
  if (!isDeepStrictEqual(parseObject(row.avatar), { kind: 'initials', value: '' })) bad.push('avatar');
  if (!isDeepStrictEqual(parseObject(row.scopes), { spaces: 'all', startChats: true, assignAgents: true })) bad.push('scopes');
  const times = ['created_at', 'updated_at', 'joined_at'].map((c) => row[c]);
  if (!times.every((t) => inWindow(t, window) && t === times[0])) bad.push('times');
  for (const c of Object.keys(row)) if (!OWNER_COLUMNS.includes(c) && row[c] !== null) bad.push(c);
  return [...new Set(bad)];
}
function peopleChecks(before, after, ctx) {
  const g = 'people';
  const d = diffRows(before.people, after.people, ['id']);
  rule(g, 'people: every prior row identical in all prior columns, none missing', 'people: a prior row changed or is missing',
    !d.dup && !d.missing.length && !d.changed.size && before.people.length >= 1, `${before.people.length} prior, ${d.changed.size} changed, ${d.missing.length} missing`);
  const ownerExpected = ctx.startup && !before.people.some((p) => p.id === OWNER_ID);
  if (!ownerExpected) {
    rule(g, 'people: no row added', 'people: unexpected row added', d.added.length === 0, `${d.added.length} added`);
  } else {
    const row = d.added[0];
    const problems = d.added.length === 1 ? ownerRowProblems(row, ctx.window) : ['count'];
    rule(g, 'people: exactly one row added, the owner row with the explained values and a start time inside the window',
      'people: added rows are not exactly the explained owner row', problems.length === 0, `${d.added.length} added${problems.length ? `, fields: ${namesOf(problems)}` : ''}`);
  }
}

// ------------------------------------------------------------------------------------------------------- engine sessions
const sessionKeyCols = ['agent_id', 'conversation_id', 'engine'];
const nonEmpty = (v) => typeof v === 'string' && v.length > 0;
/** An evidence item comes from the test harness' own record of the turn it ran, never from the database row it explains. */
export function validEvidence(ev) {
  return Boolean(ev) && ['agent_id', 'conversation_id', 'engine', 'account_id', 'session_ref'].every((k) => nonEmpty(ev[k])) && Number.isSafeInteger(ev.generation)
    && (ev.cursor_seq === undefined || Number.isSafeInteger(ev.cursor_seq));
}
function sessionRowProblems(row, ev, window) {
  const want = { agent_id: ev.agent_id, conversation_id: ev.conversation_id, engine: ev.engine, account_id: ev.account_id, session_ref: ev.session_ref,
    generation: BigInt(ev.generation), cursor_seq: BigInt(ev.cursor_seq ?? 0), ...(ev.values ?? {}) };
  const bad = [];
  for (const c of [...sessionKeyCols, 'account_id', 'session_ref', 'generation', 'cursor_seq', 'updated_at']) if (!(c in row)) bad.push(c);
  for (const c of Object.keys(row)) {
    if (c === 'updated_at') { if (!inWindow(row[c], window)) bad.push(c); }
    else if (!sameValue(row[c], c in want ? want[c] : null)) bad.push(c);
  }
  return [...new Set(bad)];
}
function sessionChecks(before, after, ctx) {
  const g = 'engine_sessions';
  const d = diffRows(before.engine_sessions, after.engine_sessions, sessionKeyCols);
  rule(g, 'engine_sessions: every prior row identical in all prior columns, none missing', 'engine_sessions: a prior row changed or is missing',
    !d.dup && !d.missing.length && !d.changed.size && before.engine_sessions.length >= 1, `${before.engine_sessions.length} prior, ${d.changed.size} changed, ${d.missing.length} missing`);
  const records = ctx.evidence?.sessions ?? [];
  if (ctx.stopLatch) { // no turn can have run: nothing may be added, and no turn record may be offered to explain a row
    rule(g, 'engine_sessions: no row added although a start-up ran with agent work stopped', 'engine_sessions: a row appeared although agent work was stopped by the latch', d.added.length === 0, `${d.added.length} added`);
    rule(g, 'engine_sessions: no turn record is offered in the stopped scope', 'engine_sessions: a turn record was offered in the stopped scope (no turn may have run)', records.length === 0, `${records.length} records`);
    return;
  }
  if (d.added.length === 0 && (!ctx.startup || records.length === 0)) { rule(g, 'engine_sessions: no row added', '', true); return; }
  if (!ctx.startup) { rule(g, '', 'engine_sessions: row added although no start-up ran', false, `${d.added.length} added`); return; }
  if (!records.length || !records.every(validEvidence)) {
    rule(g, '', 'engine_sessions: new row without independent binding evidence, supply the harness turn record (agent, thread, engine, account, session, generation)',
      false, `${d.added.length} added, ${records.length} records`);
    return;
  }
  const recordKeys = records.map((r) => keyOf(r, sessionKeyCols));
  const problems = [];
  if (new Set(recordKeys).size !== records.length) problems.push('duplicate record');
  const matched = new Set();
  for (const row of d.added) {
    const i = recordKeys.indexOf(keyOf(row, sessionKeyCols));
    if (i < 0 || matched.has(i)) { problems.push('unidentified'); continue; }
    matched.add(i);
    problems.push(...sessionRowProblems(row, records[i], ctx.window));
  }
  if (matched.size !== records.length) problems.push('record without row');
  rule(g, 'engine_sessions: every added row matches one independent turn record in all columns and every record has its row',
    'engine_sessions: added rows do not match the independent turn records', problems.length === 0, `${d.added.length} added, ${records.length} records${problems.length ? `, ${problems.length} problems: ${namesOf(problems)}` : ''}`);
}

// ---------------------------------------------------------------------------------------------------------- conversations
/** Migration 119: a thread keeps its parent only when the parent chat exists (and is not itself); the message anchor is dropped. */
export function migratedSettings(settings, id, chatIds) {
  const { anchorId: _anchor, parentId, ...rest } = settings;
  return typeof parentId === 'string' && parentId !== id && chatIds.has(parentId) ? { ...rest, parentId } : rest;
}
function conversationChecks(before, after, ctx) {
  const g = 'conversations';
  const d = diffRows(before.conversations, after.conversations, ['id']);
  const ids = new Set(before.conversations.map((c) => c.id));
  rule(g, 'conversations: the same chats, none added or removed', 'conversations: chats added or removed', !d.dup && !d.missing.length && !d.added.length && ids.size >= 5, `${before.conversations.length} → ${after.conversations.length}`);
  const startChats = ctx.fixture.startupDirects;
  const migrationIds = new Set(ctx.fixture.migrationChats);
  const parsedBefore = new Map(before.conversations.map((c) => [c.id, parseObject(c.settings)]));
  const anchored = [...parsedBefore].filter(([, s]) => s && 'anchorId' in s).map(([id]) => id).sort();
  rule(g, 'conversations: exactly the two named thread chats carry a message anchor before the migration', 'conversations: anchored chats are not the two named threads',
    isDeepStrictEqual(anchored, [...migrationIds].sort()), `${anchored.length} anchored`);

  const bad = [];
  for (const [k, cols] of d.changed) {
    const id = d.before.get(k).id;
    const allowed = migrationIds.has(id) ? ['settings'] : ctx.startup && id in startChats ? ['settings', 'updated_at'] : [];
    bad.push(...cols.filter((c) => !allowed.includes(c)));
  }
  rule(g, 'conversations: stored titles, naming flags, spaces, creators, pins, times and every other column identical, only the named settings and start times differ',
    'conversations: a column other than the named settings and start times differs', bad.length === 0, namesOf(bad));

  const row = (side, id) => (side === 'before' ? d.before : d.after).get(keyOf({ id }, ['id']));
  const migrationBad = [...migrationIds].filter((id) => {
    const old = parsedBefore.get(id), now = parseObject(row('after', id)?.settings);
    return !old || !now || !('anchorId' in old) || !isDeepStrictEqual(now, migratedSettings(old, id, ids));
  });
  rule(g, 'conversations: the two migration settings changes are exact (message anchor dropped, live parent kept, missing parent dropped)', 'conversations: a migration settings change is not the exact explained one',
    migrationBad.length === 0, `${migrationBad.length} differ`);
  const startBad = Object.entries(startChats).filter(([id, agent]) => {
    const old = parsedBefore.get(id), a = row('after', id), b = row('before', id), now = parseObject(a?.settings);
    if (!old || !now || !a || !b) return true;
    if (!ctx.startup) return !sameValue(a.settings, b.settings) || !sameValue(a.updated_at, b.updated_at);
    return !isDeepStrictEqual(now, { ...old, direct: true, directPair: [agent, OWNER_ID] }) || !inWindow(a.updated_at, ctx.window) || !(a.updated_at > b.updated_at) || 'direct' in old;
  });
  rule(g, ctx.startup ? 'conversations: the two start-up direct changes are exact (direct flag, owner pair, start time inside the window)' : 'conversations: the two start-up chats are untouched, no start-up ran',
    'conversations: a start-up direct change is missing or not the exact explained one', startBad.length === 0, `${startBad.length} differ`);

  const afterRows = after.conversations.map((c) => ({ id: c.id, settings: parseObject(c.settings) }));
  const byId = new Map(afterRows.map((c) => [c.id, c.settings]));
  const parentBad = afterRows.filter(({ id, settings }) => {
    if (!settings) return true;
    if (!('parentId' in settings)) return false;
    let at = settings.parentId;
    for (let hops = 0; hops <= afterRows.length; hops++) {
      if (typeof at !== 'string' || at === id || !byId.has(at)) return true;
      const next = byId.get(at);
      if (!next || !('parentId' in next)) return false;
      at = next.parentId;
    }
    return true;
  });
  rule(g, 'conversations: every parent link is valid (existing chat, no cycle) and every settings value is a JSON object', 'conversations: an invalid parent link or unreadable settings', parentBad.length === 0, `${parentBad.length} invalid`);

  for (const [table, keyCols, label] of [['members', ['conversation_id', 'member_id'], 'members'], ['messages', ['id'], 'messages']]) {
    const t = diffRows(before[table], after[table], keyCols);
    rule(g, `${label}: every prior row identical in all prior columns, none missing or added`, `${label}: a row changed, went missing or was added`,
      !t.dup && !t.missing.length && !t.added.length && !t.changed.size && before[table].length >= 1, `${before[table].length} → ${after[table].length}, ${t.changed.size} changed`);
    const chats = new Set(after.conversations.map((c) => c.id));
    rule(g, `${label}: every row belongs to an existing chat`, `${label}: a row without its chat`, after[table].every((r) => chats.has(r.conversation_id)));
  }
}

// ------------------------------------------------------------------------------------------ stop latch: no turn, scheduler explained
const LATCH_COLS = ['ns', 'key', 'value', 'updated_at'];
const isLatchRow = (r) => r.ns === LATCH_ROW.ns && r.key === LATCH_ROW.key;
const sameRow = (a, b) => Boolean(a) && Object.keys(a).length === LATCH_COLS.length && LATCH_COLS.every((c) => sameValue(a[c], b[c]));
/** The one change the scheduler makes to a due reminder: next_at moves on, last_at is the start, runs +1, a lease marker "<id>:<last_at>". */
const FIRE_COLUMNS = ['last_at', 'lease', 'next_at', 'runs'];
function explainedFire(old, now, cols, window) {
  if (cols.slice().sort().join(',') !== FIRE_COLUMNS.join(',')) return false;
  const lease = typeof now.lease === 'string' ? /^[A-Za-z0-9_-]{4,16}:(\d{10,16})$/.exec(now.lease) : null;
  return old.kind === 'reminder' && old.owner_id !== OWNER_ID && sameValue(old.active, 1n) && sameValue(now.active, 1n) && old.last_at !== undefined
    && typeof old.next_at === 'bigint' && typeof now.next_at === 'bigint' && Boolean(window) && Number(old.next_at) <= window.to && now.next_at > old.next_at
    && typeof now.runs === 'bigint' && typeof old.runs === 'bigint' && now.runs === old.runs + 1n
    && inWindow(now.last_at, window) && now.next_at > now.last_at && Boolean(lease) && BigInt(lease[1]) === now.last_at;
}
/** Most the real clock may advance between the scheduler tick's read (last_at) and the wake's own read (synchronous code; measured 0..5 ms locally). */
export const WAKE_SKEW_MS = 1000n;
/** The wake a fired reminder leaves: unclaimed (nothing may claim it while the latch holds), the reminder's own note, due at the fire. */
function wakeProblems(wake, schedule, window) {
  const bad = [];
  const note = parseObject(schedule.payload)?.note;
  const exact = { agent_id: schedule.owner_id, conversation_id: schedule.conversation_id ?? null, task_id: schedule.task_id ?? null, reason: 'schedule',
    claimed_at: null, attempts: 0n, source: `schedule:${schedule.id}`, source_label: 'Reminder', mail_origin: null };
  for (const [c, v] of Object.entries(exact)) if (!sameValue(wake[c], v)) bad.push(c);
  if (typeof wake.id !== 'string' || !wake.id) bad.push('id');
  if (typeof note !== 'string' || !note || !sameValue(wake.note, note)) bad.push('note');
  // The scheduler reads the clock once for the tick (schedule.last_at, lease) and again inside wake() (due_at = created_at, one read), so on the
  // real clock the wake is due 0..few ms AFTER last_at, never before. Exact: due_at = created_at, last_at <= due_at <= last_at + WAKE_SKEW_MS, both in the window.
  const skew = typeof wake.due_at === 'bigint' && typeof schedule.last_at === 'bigint' ? wake.due_at - schedule.last_at : -1n;
  if (!inWindow(wake.due_at, window) || !sameValue(wake.due_at, wake.created_at) || skew < 0n || skew > WAKE_SKEW_MS) bad.push('times');
  for (const c of Object.keys(wake)) if (!(c in exact) && !['id', 'note', 'due_at', 'created_at'].includes(c)) bad.push(c);
  return bad;
}
function latchChecks(before, after, ctx) {
  const g = 'stop-latch';
  const b = before.kv.filter(isLatchRow), a = after.kv.filter(isLatchRow);
  rule(g, 'kv: the profile held exactly the one injected latch row before the start', 'kv: the injected latch row is missing, doubled or not the exact one before the start', b.length === 1 && sameRow(b[0], LATCH_ROW));
  rule(g, 'kv: the latch row is unchanged after the start (typed, every column)', 'kv: the latch row is missing or changed after the start', a.length === 1 && sameRow(a[0], LATCH_ROW));
  const rpc = ctx.stopRpc;
  rule(g, 'work.state: the runtime itself reported stopped=true and working=false at every poll, at least twice, never anything else',
    'work.state: the runtime did not confirm the stop (no, too few or invalid answers)', Boolean(rpc) && Number.isSafeInteger(rpc.valid) && Number.isSafeInteger(rpc.invalid) && rpc.valid >= 2 && rpc.invalid === 0,
    rpc ? `${rpc.valid} valid, ${rpc.invalid} invalid` : 'none');
  for (const t of ['runs', 'run_items']) {
    rule(g, `${t}: none before and none after (no agent turn ran)`, `${t}: a row exists although agent work was stopped`, before[t].length === 0 && after[t].length === 0, `${before[t].length} → ${after[t].length}`);
  }
  rule(g, 'wakes: none in the profile', 'wakes: the profile already held wakes', before.wakes.length === 0);
  rule(g, 'wakes: no wake is claimed (the dispatcher claimed nothing)', 'wakes: a wake was claimed although agent work was stopped', after.wakes.every((w) => w.claimed_at === null), `${after.wakes.length} wakes`);

  const ref = ctx.reference?.schedules;
  if (!Array.isArray(ref)) { rule(g, '', 'schedules: no source-migrated reference was supplied, the scheduler effect cannot be compared', false); return; }
  const d = diffRows(ref, after.schedules, ['id']);
  rule(g, 'schedules: the same schedules as after the source migration, none added, removed or duplicated', 'schedules: schedules added, removed or duplicated',
    !d.dup && !d.missing.length && !d.added.length && ref.length >= 1, `${ref.length} → ${after.schedules.length}`);
  const fired = [], bad = [];
  for (const [k, cols] of d.changed) {
    const old = d.before.get(k), now = d.after.get(k);
    if (explainedFire(old, now, cols, ctx.window)) fired.push(now); else bad.push(...cols);
  }
  rule(g, 'schedules: every column identical to the source-migrated reference, except next_at/last_at/runs/lease of a due agent reminder that fired once',
    'schedules: a column changed that is not the explained reminder fire', bad.length === 0, namesOf(bad));
  const wakeBad = [];
  const wakes = after.wakes.slice();
  for (const schedule of fired) {
    const i = wakes.findIndex((w) => sameValue(w.source, `schedule:${schedule.id}`));
    if (i < 0) { wakeBad.push('missing'); continue; }
    wakeBad.push(...wakeProblems(wakes[i], schedule, ctx.window));
    wakes.splice(i, 1);
  }
  if (wakes.length) wakeBad.push('unexplained');
  rule(g, 'wakes: exactly one unclaimed wake per fired reminder with the reminder values, no other wake', 'wakes: wakes do not match the explained reminder fires', wakeBad.length === 0,
    `${fired.length} fired, ${after.wakes.length} wakes${wakeBad.length ? `, fields: ${namesOf(wakeBad)}` : ''}`);
}

/**
 * before, after: readState() results (before from the untouched profile, after from the data folder under test).
 * ctx: { startup: boolean, window: { from, to } ms (start-up measuring window, needed when startup), evidence?: { sessions: [...] }, fixture?,
 *        stopLatch?: boolean (the stopped scope, needs startup), reference?: { schedules } (readState of the source-migrated profile),
 *        stopRpc?: { valid, invalid } (the driver's own count of work.state answers) }
 * Returns [{ group, id, pass, detail }]; a failing id is the actionable fixed diagnostic.
 */
export function compareStart(before, after, ctx) {
  out.length = 0;
  const full = { fixture: S103_FIXTURE, ...ctx, startup: Boolean(ctx.startup), stopLatch: Boolean(ctx.stopLatch) };
  if (full.stopLatch && !full.startup) throw new Error('stopLatch needs the start-up scope');
  calendarChecks(before, after, full);
  peopleChecks(before, after, full);
  sessionChecks(before, after, full);
  conversationChecks(before, after, full);
  if (full.stopLatch) latchChecks(before, after, full);
  return out.splice(0);
}
