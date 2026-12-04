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
// Diagnostics hold fixed words, column names and counts only: never ids, values, references or payloads.
import { Buffer } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';

export const CALENDAR_ERROR_TEXT = 'The calendar link is no longer stored. Remove the calendar and add it again.';
export const OWNER_ID = 'human';
/** The reviewed synthetic fixture (recipe/seed-s103.sql): the exact chats and rows each explanation is about. */
export const S103_FIXTURE = Object.freeze({
  appointmentId: 'ev_fest',
  migrationChats: Object.freeze(['ch_thread_a', 'ch_thread_b']),
  startupDirects: Object.freeze({ ch_garden: 'ag_ida', ch_office: 'ag_bo' }),
});
export const STATE_TABLES = Object.freeze(['calendar_sources', 'calendar_events', 'people', 'engine_sessions', 'conversations', 'members', 'messages']);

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

/**
 * before, after: readState() results (before from the untouched profile, after from the data folder under test).
 * ctx: { startup: boolean, window: { from, to } ms (start-up measuring window, needed when startup), evidence?: { sessions: [...] }, fixture? }
 * Returns [{ group, id, pass, detail }]; a failing id is the actionable fixed diagnostic.
 */
export function compareStart(before, after, ctx) {
  out.length = 0;
  const full = { fixture: S103_FIXTURE, ...ctx, startup: Boolean(ctx.startup) };
  calendarChecks(before, after, full);
  peopleChecks(before, after, full);
  sessionChecks(before, after, full);
  conversationChecks(before, after, full);
  return out.splice(0);
}
