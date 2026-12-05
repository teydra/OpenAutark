// bridge 0.3.31 (runtime/bridge/wait-text-1205.ts): the one-time structuring of old free-text outside waits – Mika's 13 cases
// (test/fixtures/wait-migration/cases.json, synthetic: not a database) and every invariant of her contract: why and since stay
// byte-identical, a second pass writes nothing, until/later/followedUp are never overwritten, nothing but the four columns
// changes, no notification, wake, message or event comes out of the pass, the rollback matches a strict snapshot, the marker
// clears when the wait changes, and what followUpPass does with an expired row is pinned.
// Owns: these assertions only. Never: a real company database (the rows here are made in memory).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { center, company } from '../task-center/fixture.ts';
import { agent } from '../chat/harness.ts';
import { TaskWatcher } from '../../../src/runtime/tasks/watch.ts';
import { renderTask } from '../../../src/runtime/context/task-text.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { NS, RELEASE_0321_AT, rollbackWaitBridge, structureOldWaits } from '../../../src/runtime/bridge/wait-text-1205.ts';
import { waitCheckOf } from '../../../src/shared/model/tasks.ts';
import { waitCheckNote } from '../../../src/ui/tasks/waiting.ts';

interface Case { id: string; why: string; input?: { until?: string; later?: string; followedUp?: string }; expected: Record<string, unknown> }
const contract = JSON.parse(readFileSync(new URL('../../fixtures/wait-migration/cases.json', import.meta.url), 'utf8')) as {
  clock: string; people: Array<{ id: string; name: string }>; existingTasks: string[];
  defaults: { since: string; rev: number; updatedAt: string }; cases: Case[]; invariants: string[];
};
const at = (iso: string) => Date.parse(iso);
const NOW = at(contract.clock);

function setup() {
  const h = center();
  company(h);
  for (const person of contract.people) h.org.add(agent(person.id, person.name));
  let now = NOW;
  h.s.clock.now = () => now;
  const owner = 'ag_tom';
  /** An old outside wait as 0.3.20 wrote it, with the contract's defaults (rev 4, since 18.11.). */
  const seed = (why: string, extra: { since?: number; until?: number; later?: number; followedUp?: number; assignee?: string; id?: string; ledger?: Record<string, unknown> } = {}) => {
    const task = h.tasks.create({ title: `Task ${why}`, createdBy: owner, assigneeId: extra.assignee ?? owner });
    const wait: Record<string, unknown> = { on: 'outside', why, since: extra.since ?? at(contract.defaults.since) };
    for (const key of ['until', 'later', 'followedUp'] as const) if (extra[key] !== undefined) wait[key] = key === 'later' ? true : extra[key];
    if (extra.later !== undefined) wait.later = true;
    h.db.run('UPDATE tasks SET status = ?, waiting_on = ?, ledger = ?, rev = ?, updated_at = ? WHERE id = ?',
      ['waiting', JSON.stringify(wait), JSON.stringify(extra.ledger ?? {}), contract.defaults.rev, at(contract.defaults.updatedAt), task.id]);
    if (extra.id) { h.db.run('UPDATE tasks SET id = ? WHERE id = ?', [extra.id, task.id]); return extra.id; }
    return task.id;
  };
  const open = (id: string) => {
    const task = h.tasks.create({ title: 'Existing task', createdBy: owner, assigneeId: 'ag_lea' });
    h.db.run('UPDATE tasks SET id = ? WHERE id = ?', [id, task.id]);
    return id;
  };
  const rows = () => h.db.all<Record<string, unknown>>('SELECT * FROM tasks ORDER BY id');
  const row = (id: string) => h.db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [id])!;
  const wait = (id: string) => JSON.parse(String(row(id).waiting_on)) as Record<string, unknown>;
  const ledger = (id: string) => JSON.parse(String(row(id).ledger)) as Record<string, unknown>;
  const quiet = () => { h.events.length = 0; h.notified.length = 0; };
  return { ...h, seed, open, rows, row, wait, ledger, quiet, advance: (to: number) => { now = to; } };
}

/** The columns the pass may write; everything else must come out of it untouched. */
const WRITTEN = new Set(['waiting_on', 'ledger', 'rev', 'updated_at']);
const apart = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([key]) => !WRITTEN.has(key)));

// ---------------------------------------------------------------- Mika's 13 cases

test('the 13 contract cases come out as the contract says', () => {
  const h = setup();
  for (const id of contract.existingTasks) h.open(id);
  const ids = new Map<string, string>();
  for (const c of contract.cases) {
    ids.set(c.id, h.seed(c.why, {
      ...(c.input?.until ? { until: at(c.input.until) } : {}),
      ...(c.input?.later ? { later: at(c.input.later) } : {}),
      ...(c.input?.followedUp ? { followedUp: at(c.input.followedUp) } : {}),
    }));
  }
  const before = new Map([...ids].map(([name, id]) => [name, h.row(id)]));
  const report = structureOldWaits(h.s);
  assert.equal(report.checked, contract.cases.length);

  for (const c of contract.cases) {
    const id = ids.get(c.id)!;
    const was = JSON.parse(String(before.get(c.id)!.waiting_on)) as Record<string, unknown>;
    const now = h.wait(id);
    const check = waitCheckOf(h.tasks.get(id)!);
    assert.equal(now.why, c.why, `${c.id}: why stays byte-identical`);
    assert.equal(now.since, was.since, `${c.id}: since stays`);
    for (const key of ['until', 'later', 'followedUp']) if (was[key] !== undefined) assert.equal(now[key], was[key], `${c.id}: ${key} is never overwritten`);
    assert.deepEqual(apart(h.row(id)), apart(before.get(c.id)!), `${c.id}: no other column moves`);
    const expected = c.expected;
    if (expected.unchanged) {
      assert.equal(now.on, 'outside', `${c.id}: stays outside`);
      assert.equal(now.who, undefined, `${c.id}: no person`);
      assert.equal(now.ids, undefined, `${c.id}: no task`);
      if (was.until === undefined) assert.equal(now.until, undefined, `${c.id}: no date invented`);
    }
    if (expected.review) assert.equal(check?.review, true, `${c.id}: marked for a check`);
    else assert.equal(check?.review, undefined, `${c.id}: not marked for a check`);
    if (expected.expired) {
      assert.ok(check?.expired, `${c.id}: marked expired`);
      assert.equal(check?.expired?.until, at(String(expected.until ?? c.input?.until)), `${c.id}: the passed date is named, not moved`);
    } else assert.equal(check?.expired, undefined, `${c.id}: not expired`);
    if (expected.on) assert.equal(now.on, expected.on, `${c.id}: on`);
    if (expected.who) assert.equal(now.who, expected.who, `${c.id}: who`);
    if (expected.ids) assert.deepEqual(now.ids, expected.ids, `${c.id}: ids`);
    if (expected.until && !c.input?.until) assert.equal(now.until, at(String(expected.until)), `${c.id}: until from the text`);
    if (!check && !expected.on && !expected.until) assert.fail(`${c.id}: nothing recorded`);
  }
  assert.deepEqual(report.structured.map((item) => item.id).sort(), ['A', 'A2', 'A3'].map((name) => ids.get(name)!).sort());
});

// ---------------------------------------------------------------- invariants

test('a second pass writes nothing – not rev, not updated_at, not a kv row', () => {
  const h = setup();
  h.open('task_abc12345');
  for (const c of contract.cases) h.seed(c.why, c.input?.until ? { until: at(c.input.until) } : {});
  assert.ok(structureOldWaits(h.s).changed.length > 0);
  const snapshot = JSON.stringify(h.rows());
  const kvBefore = JSON.stringify(h.db.all('SELECT * FROM kv ORDER BY ns, key'));
  const again = structureOldWaits(h.s);
  assert.deepEqual(again.changed, []);
  assert.equal(JSON.stringify(h.rows()), snapshot);
  assert.equal(JSON.stringify(h.db.all('SELECT * FROM kv ORDER BY ns, key')), kvBefore);
  h.advance(NOW + 40 * 86_400_000); // weeks later: a future deadline that has passed since is a normal wait, not a row to mark
  assert.deepEqual(structureOldWaits(h.s).changed, []);
});

test('a deadline that passes after the first run does not get marked by a later pass', () => {
  const h = setup();
  h.seed('Antwort bis 2026-12-10 erwartet', { until: NOW + 3600_000, since: RELEASE_0321_AT - 1000 }); // dated and not expired, no review: stays unmarked
  assert.deepEqual(structureOldWaits(h.s).changed, [], 'nothing to mark at the first run');
  h.advance(NOW + 2 * 3600_000);
  assert.deepEqual(structureOldWaits(h.s).changed, [], 'the horizon is the first run, not now');
});

/** Another PC in this database's devices list (allow: its joinedAs), as pairing writes it. */
function addPc(h: ReturnType<typeof setup>, id: string, extra: { status?: string; revokedAt?: number; joinedAs?: string } = {}) {
  h.db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, last_seen_at, revoked_at, allow)
    VALUES (?, ?, 'pc', 'peer', ?, NULL, '[]', '{}', ?, 0, ?, NULL, ?, ?)`,
  [id, `PC ${id}`, `fp-${id}`, extra.status ?? 'paired', NOW - 86_400_000, extra.revokedAt ?? null, JSON.stringify(extra.joinedAs ? { joinedAs: extra.joinedAs } : {})]);
}

test('the pass sends no notification, wake, message, run or event, and stamps nothing for the sync', () => {
  const h = setup();
  h.open('task_abc12345');
  for (const c of contract.cases) h.seed(c.why);
  h.db.run('DELETE FROM wakes');
  h.quiet();
  const messages = h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages')!.n;
  const chats = h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM conversations')!.n;
  const report = structureOldWaits(h.s);
  assert.ok(report.changed.length > 0);
  assert.equal(report.peerHistory, undefined);
  assert.equal(h.notified.length, 0);
  assert.equal(h.urgent.length, 0);
  assert.equal(h.wakeRows().length, 0);
  assert.equal(h.events.length, 0, 'a raw write has no event');
  assert.equal(h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages')!.n, messages);
  assert.equal(h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM conversations')!.n, chats);
  assert.deepEqual(new KvRepo(h.db).list(NS, '').map((entry) => entry.key.replace(/:.*/, ':')).filter((key) => key !== 'row:' && key !== 'first-run'), [], 'no queue for the sync');
});

test('any other PC in device history blocks the bridge, even revoked or never online', () => {
  for (const pc of [
    { status: 'offline' }, { status: 'pairing' }, { joinedAs: 'employee' }, { joinedAs: 'colleague' },
    { revokedAt: NOW - 1000, status: 'revoked' },
  ]) {
    const h = setup();
    h.seed('Wartet auf Felix');
    addPc(h, 'pc_b', pc);
    const before = h.rows();
    assert.equal(structureOldWaits(h.s).peerHistory, 1, JSON.stringify(pc));
    assert.deepEqual(h.rows(), before, 'no row written');
    assert.equal(new KvRepo(h.db).list(NS, '').length, 0, 'not even the first run is kept');
  }
});

test('once linked, even revocation cannot re-enable a rollback or discard the saved wait', () => {
  const h = setup();
  const id = h.seed('Wartet auf Felix');
  assert.deepEqual(structureOldWaits(h.s).changed, [id]);
  addPc(h, 'pc_b');
  const written = h.row(id);
  const blocked = { restored: [], left: [], peerHistory: 1 };
  assert.deepEqual(rollbackWaitBridge(h.db, NOW + 1000), blocked);
  h.db.run('UPDATE devices SET revoked_at = ?, status = ? WHERE id = ?', [NOW + 2000, 'revoked', 'pc_b']);
  assert.deepEqual(rollbackWaitBridge(h.db, NOW + 3000), blocked);
  assert.deepEqual(h.row(id), written);
  assert.equal(new KvRepo(h.db).has(NS, 'off'), false);
  assert.equal(new KvRepo(h.db).list(NS, 'row:').length, 1);
});

test('a date due right when the pass runs, or found due at a later run, wakes nobody and is marked (Felix 05.12.)', () => {
  const h = setup();
  const exact = h.seed(`Antwort bis ${new Date(NOW).toISOString()} erwartet`);
  structureOldWaits(h.s);
  assert.equal(h.wait(exact).until, NOW);
  assert.equal(h.wait(exact).followedUp, true, 'due right now counts as followed up');
  assert.deepEqual(h.ledger(exact).waitCheck, { v: 1, since: at(contract.defaults.since), expired: { until: NOW, zone: (h.ledger(exact).waitCheck as { expired: { zone: string } }).expired.zone } });
  // A row first found two days after the first run (it arrived or turned old since): due between the first run and now.
  h.advance(NOW + 2 * 86_400_000);
  const late = h.seed(`Antwort bis ${new Date(NOW + 86_400_000).toISOString()} erwartet`);
  structureOldWaits(h.s);
  assert.equal(h.wait(late).followedUp, true, 'due before this run: followed up');
  assert.equal((h.ledger(late).waitCheck as { expired?: { until: number } }).expired?.until, NOW + 86_400_000);
  h.db.run('DELETE FROM wakes');
  h.quiet();
  const written = [h.row(exact).waiting_on, h.row(late).waiting_on];
  new TaskWatcher(h.s).recover();
  // The stuck escalation (two days without a move) is its own rule and comes the same without the bridge: not a follow-up.
  const followUps = h.wakeRows().filter((row) => (row.task_id === exact || row.task_id === late) && !String(row.note).startsWith('Stuck'));
  assert.equal(followUps.length, 0, 'the watcher wakes nobody for either');
  assert.equal(h.notified.length, 0);
  assert.deepEqual([h.row(exact).waiting_on, h.row(late).waiting_on], written, 'and does not touch their waits (no "sent", no new date)');
});
test('until, later and followedUp are never overwritten, and a deadline is never taken from text when one is set', () => {
  const h = setup();
  const until = at('2026-12-20T09:00:00+01:00');
  const named = h.seed('Wartet auf Felix: Antwort bis 2026-12-24T10:00:00+01:00', { until });
  const dated = h.seed('Antwort bis 2026-12-24T10:00:00+01:00 erwartet', { until });
  const later = h.seed('Wartet auf Felix', { later: at('2026-12-05T09:00:00+01:00') });
  const sent = h.seed('Wartet auf task_zzzz9999', { followedUp: at('2026-11-20T09:05:00+01:00') });
  structureOldWaits(h.s);
  assert.equal(h.wait(named).until, until, 'a date in the text never replaces the one set');
  assert.equal(h.wait(named).on, 'outside', 'a person and a date in one text is not clear');
  assert.equal(h.wait(dated).until, until);
  assert.equal(h.wait(later).on, 'outside', 'a "Later" row is not restructured');
  assert.equal(h.wait(later).later, true);
  assert.equal(h.wait(sent).followedUp, at('2026-11-20T09:05:00+01:00'));
});

test('scope: only waits with a recorded start before the cutoff; later rows stay even without until', () => {
  const h = setup();
  const after = RELEASE_0321_AT + 3600_000;
  const oldNoUntil = h.seed('Wartet auf Felix', { since: RELEASE_0321_AT - 1000 });
  const oldUntil = h.seed('Wartet auf Felix', { since: RELEASE_0321_AT - 1000, until: NOW + 86_400_000 });
  const newUntil = h.seed('Wartet auf Felix', { since: after, until: NOW + 86_400_000 });
  const atCutoff = h.seed('Wartet auf Felix', { since: RELEASE_0321_AT });
  const noStart = h.seed('Wartet auf Felix');
  h.db.run("UPDATE tasks SET waiting_on = json_remove(waiting_on, '$.since') WHERE id = ?", [noStart]);
  const invalidStart = h.seed('Wartet auf Felix', { since: 0 });
  const untouched = [newUntil, atCutoff, noStart, invalidStart];
  const before = untouched.map(h.row);
  const report = structureOldWaits(h.s);
  assert.equal(report.checked, 2);
  for (const id of [oldNoUntil, oldUntil]) assert.equal(h.wait(id).on, 'who', `${id} structured`);
  assert.deepEqual(untouched.map(h.row), before, 'skipped rows are byte-identical');
});

test('modern task writes can create an outside wait without until and can drop an existing until', () => {
  const h = setup();
  h.advance(RELEASE_0321_AT + 3600_000);
  const wait = { on: 'outside', why: 'Wartet auf Felix' } as const;
  const fresh = h.tasks.create({ title: 'Fresh', createdBy: 'ag_tom', assigneeId: 'ag_tom', waitingOn: wait });
  const replaced = h.tasks.create({
    title: 'Existing deadline', createdBy: 'ag_tom', assigneeId: 'ag_tom', waitingOn: { ...wait, until: NOW + 86_400_000 },
  });
  assert.equal(h.wait(replaced.id).until, NOW + 86_400_000);
  h.tasks.update(replaced.id, { status: 'waiting', waitingOn: wait }, 'ag_tom');
  const ids = [fresh.id, replaced.id];
  for (const id of ids) {
    assert.equal(h.wait(id).since, RELEASE_0321_AT + 3600_000);
    assert.equal(h.wait(id).until, undefined);
  }
  const before = ids.map(h.row);
  assert.equal(structureOldWaits(h.s).checked, 0);
  assert.deepEqual(ids.map(h.row), before, 'no change or marker for either modern wait');
  assert.equal(new KvRepo(h.db).list(NS, '').length, 0);
});

test('names: the owner alone is no reference, a finished task is a check, two people of a name are a check, other states are skipped', () => {
  const h = setup();
  const finished = h.open('task_done0001');
  h.db.run("UPDATE tasks SET status = 'done' WHERE id = ?", [finished]);
  const self = h.seed('Wartet auf Tom');
  const done = h.seed('Wartet auf task_done0001');
  const full = h.seed('Wartet auf Felix, danach task_abc12345');
  const lea = h.seed('Lea: Antwort offen');
  const none = h.seed('Warten auf das Paket');
  h.open('task_abc12345');
  const open = h.tasks.create({ title: 'Plain open', createdBy: 'ag_tom', assigneeId: 'ag_tom' });
  const inbox = h.row(open.id);
  structureOldWaits(h.s);
  assert.equal(h.wait(self).on, 'outside');
  assert.equal(waitCheckOf(h.tasks.get(self)!)?.review, true);
  assert.equal(waitCheckOf(h.tasks.get(done)!)?.review, true, 'a finished task is for the person to read');
  assert.equal(h.wait(done).on, 'outside');
  assert.equal(h.wait(full).on, 'outside');
  assert.equal(waitCheckOf(h.tasks.get(full)!)?.review, true);
  assert.equal(h.wait(lea).on, 'who', 'the head "Lea: …" is the one name waitOf reads');
  assert.equal(h.wait(lea).who, 'ag_lea');
  assert.equal(waitCheckOf(h.tasks.get(none)!)?.review, true);
  assert.deepEqual(h.row(open.id), inbox, 'a task that is not waiting on outside is not touched');
});

test('names (Felix 05.12.): a first name that is also the first name of a longer one is a check; a task\'s own id is never its dependency', () => {
  const h = setup();
  h.org.add(agent('ag_sam', 'Sam'));
  h.org.add(agent('ag_sams', 'Sam Schmidt'));
  const short = h.seed('Wartet auf Sam');
  const long = h.seed('Wartet auf Sam Schmidt');
  const head = h.seed('Sam: Rückmeldung zum Entwurf');
  const own = h.seed('Wartet auf task_self0001', { id: 'task_self0001' });
  structureOldWaits(h.s);
  assert.equal(h.wait(short).on, 'outside', '"Sam" names Sam and Sam Schmidt');
  assert.equal(waitCheckOf(h.tasks.get(short)!)?.review, true);
  assert.equal(h.wait(head).on, 'outside');
  assert.equal(waitCheckOf(h.tasks.get(head)!)?.review, true);
  assert.equal(h.wait(long).on, 'who', 'the full name is one person');
  assert.equal(h.wait(long).who, 'ag_sams');
  assert.equal(h.wait(own).on, 'outside', 'its own id is no dependency');
  assert.equal(h.wait(own).ids, undefined);
  assert.equal(waitCheckOf(h.tasks.get(own)!)?.review, true);
});

test('only waiting-on-outside rows without a marker are read; other waits, other states and broken JSON are left alone', () => {
  const h = setup();
  const task = h.tasks.create({ title: 'On Felix', createdBy: 'ag_tom', assigneeId: 'ag_tom' });
  h.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'who', who: 'ag_felix', why: 'Pairing' } }, 'ag_tom');
  const broken = h.tasks.create({ title: 'Broken', createdBy: 'ag_tom', assigneeId: 'ag_tom' });
  h.db.run("UPDATE tasks SET status = 'waiting', waiting_on = '{nope' WHERE id = ?", [broken.id]);
  const marked = h.seed('Wartet auf draußen', { ledger: { waitCheck: { v: 1, since: 1, review: true } } });
  const before = JSON.stringify(h.rows());
  const report = structureOldWaits(h.s);
  assert.deepEqual(report.changed, []);
  assert.equal(JSON.stringify(h.rows()), before);
  assert.ok(marked);
});

// ---------------------------------------------------------------- rollback

/** A row as the strict snapshot compares it: every column but the two the rollback moves on (rev + 1, updated_at). */
const restoredView = (row: Record<string, unknown>) => {
  const { rev: _rev, updated_at: _at, ...rest } = row;
  return rest;
};

test('the rollback brings back the strict pre-migration snapshot, ledger included, moves rev on and keeps the pass off', () => {
  const h = setup();
  h.open('task_abc12345');
  for (const c of contract.cases) h.seed(c.why, c.input?.until ? { until: at(c.input.until) } : {});
  const snapshot = h.rows();
  const changed = structureOldWaits(h.s).changed;
  assert.ok(changed.length >= 5);
  assert.notDeepEqual(h.rows(), snapshot);
  const written = new Map(changed.map((id) => [id, Number(h.row(id).rev)]));
  const out = rollbackWaitBridge(h.db, NOW);
  assert.deepEqual(out.left, []);
  assert.deepEqual([...out.restored].sort(), [...changed].sort());
  for (const before of snapshot) {
    const id = String(before.id);
    const now = h.row(id);
    if (!written.has(id)) { assert.deepEqual(now, before, `${id}: a row the pass did not write is not touched`); continue; }
    assert.deepEqual(restoredView(now), restoredView(before), `${id}: every column as it was`);
    assert.equal(now.waiting_on, before.waiting_on, `${id}: the wait byte for byte`);
    assert.equal(now.ledger, before.ledger, `${id}: the ledger byte for byte, no marker left`);
    assert.equal(Number(now.rev), written.get(id)! + 1, `${id}: rev moves on, never back to one a writer may still hold`);
    assert.equal(waitCheckOf(h.tasks.get(id)!), undefined, `${id}: nothing shows`);
  }
  assert.deepEqual(new KvRepo(h.db).list(NS, 'row:'), [], 'its row store is empty');
  const restored = JSON.stringify(h.rows());
  assert.deepEqual(structureOldWaits(h.s).changed, [], 'rolled back stays rolled back');
  assert.equal(JSON.stringify(h.rows()), restored);
});

test('the rollback keeps what came since (a note, the watcher\'s follow-up) and leaves a row whose wait was set anew', () => {
  const h = setup();
  const kept = h.seed('Wartet auf Felix');
  const worked = h.seed('Wartet auf Lea');
  const review = h.seed('Wartet auf draußen');
  const anew = h.seed('Wartet auf task_abc12345');
  h.open('task_abc12345');
  structureOldWaits(h.s);
  h.tasks.update(worked, { notes: 'The owner worked on it' }, 'ag_tom');
  new TaskWatcher(h.s).recover(); // the first start: the review row gets its default follow-up from the watcher
  const followUp = h.wait(review).until;
  assert.equal(typeof followUp, 'number');
  h.tasks.update(anew, { status: 'waiting', waitingOn: { on: 'who', who: 'ag_felix', why: 'Pairing' } }, 'ag_tom');
  const after = h.row(anew);
  const out = rollbackWaitBridge(h.db, NOW);
  assert.deepEqual([...out.restored].sort(), [kept, worked, review].sort());
  assert.deepEqual(out.left, [{ id: anew, reason: 'changed since' }]);
  assert.deepEqual(h.row(anew), after, 'a wait set anew is not touched');
  assert.equal(h.wait(kept).on, 'outside');
  assert.equal(h.wait(worked).on, 'outside');
  assert.equal(h.wait(worked).who, undefined);
  assert.equal(h.tasks.get(worked)?.notes, 'The owner worked on it', 'the note stays');
  assert.equal(h.wait(review).until, followUp, 'a follow-up the pass did not write stays');
  assert.equal(waitCheckOf(h.tasks.get(review)!), undefined, 'its "check" note goes');
});

test('the rollback cannot overwrite an unrelated edit even at the same revision', () => {
  const h = setup();
  const id = h.seed('Wartet auf draußen');
  const before = h.row(id);
  structureOldWaits(h.s);
  const migrated = h.row(id);
  h.db.run('UPDATE tasks SET notes = ?, ledger = ? WHERE id = ?',
    ['Unrelated edit', JSON.stringify({ ...h.ledger(id), movedAt: NOW }), id]);
  assert.equal(h.row(id).rev, migrated.rev);
  assert.deepEqual(rollbackWaitBridge(h.db, NOW).restored, [id]);
  assert.equal(h.row(id).waiting_on, before.waiting_on);
  assert.equal(h.row(id).notes, 'Unrelated edit');
  assert.equal(h.ledger(id).movedAt, NOW);
  assert.equal(h.ledger(id).waitCheck, undefined);
});

// ---------------------------------------------------------------- the marker

test('the marker shows in tasks.list and the UI note, and goes when the wait is answered, changed or ends', () => {
  const h = setup();
  const review = h.seed('Wartet auf draußen');
  const expired = h.seed('Antwort bis 2026-11-20T09:00:00+01:00 erwartet');
  const answered = h.seed('Wartet auf draußen');
  const moved = h.seed('Wartet auf draußen');
  const kept = h.seed('Wartet auf draußen');
  structureOldWaits(h.s);

  const text = renderTask(h.s, h.tasks.get(review)!, 'Europe/Berlin', 'Task');
  assert.match(text, /Needs a check/);
  assert.match(text, /Wartet auf draußen/, 'the original text is shown');
  assert.match(renderTask(h.s, h.tasks.get(expired)!, 'Europe/Berlin', 'Task'), /had passed – not moved/);
  assert.match(waitCheckNote(h.tasks.get(review)!, NOW, 'Europe/Berlin') ?? '', /Please check this wait/);
  assert.match(waitCheckNote(h.tasks.get(expired)!, NOW, 'Europe/Berlin') ?? '', /follow-up date/);
  assert.equal(waitCheckNote(h.tasks.get(h.tasks.create({ title: 'Plain', createdBy: 'ag_tom' }).id)!), undefined);

  h.tasks.update(answered, { status: 'open' }, 'ag_tom'); // the owner answered the wait
  assert.equal(waitCheckOf(h.tasks.get(answered)!), undefined);
  assert.equal(h.ledger(answered).waitCheck, undefined);
  h.tasks.update(moved, { status: 'waiting', waitingOn: { on: 'who', who: 'ag_felix', why: 'Pairing' } }, 'ag_tom'); // a person tied it
  assert.equal(waitCheckOf(h.tasks.get(moved)!), undefined);
  h.tasks.update(kept, { notes: 'a note' }, 'ag_tom'); // unrelated edits keep it
  assert.equal(waitCheckOf(h.tasks.get(kept)!)?.review, true);
  h.tasks.update(expired, { title: 'Renamed' }, 'ag_tom');
  assert.ok(waitCheckOf(h.tasks.get(expired)!)?.expired);
  // The person moves the follow-up date ("Later" keeps on, why and since): the passed date is no longer shown as passed.
  const wait = h.tasks.get(expired)!.waitingOn!;
  h.tasks.update(expired, { status: 'waiting', waitingOn: { ...wait, until: NOW + 86_400_000, later: true } }, 'ag_tom');
  assert.equal(h.tasks.get(expired)!.waitingOn!.until, NOW + 86_400_000);
  assert.equal(waitCheckOf(h.tasks.get(expired)!), undefined, 'a moved date ends the "had passed" note');
  assert.doesNotMatch(renderTask(h.s, h.tasks.get(expired)!, 'Europe/Berlin', 'Task'), /had passed/);
});

test('an older PC reads the new ledger field as part of the JSON and passes it on', () => {
  const h = setup();
  const id = h.seed('Wartet auf draußen');
  structureOldWaits(h.s);
  const stored = h.ledger(id);
  assert.equal((stored.waitCheck as { review?: boolean }).review, true);
  // 0.3.20 code has no waitCheck in its TaskLedger type: it parses the column as JSON and writes the whole object back.
  h.db.run('UPDATE tasks SET ledger = ? WHERE id = ?', [JSON.stringify({ ...stored, movedAt: NOW }), id]);
  assert.deepEqual((h.ledger(id).waitCheck as object), stored.waitCheck);
  assert.equal(h.tasks.get(id)?.waitingOn?.why, 'Wartet auf draußen');
});

// ---------------------------------------------------------------- followUpPass on an expired row (C2)

test('followUpPass on an expired row from the text (C2): no wake at the start, the row stays as the pass wrote it, the rollback still works', () => {
  const h = setup();
  const id = h.seed('Antwort bis 2026-11-20T09:00:00+01:00 erwartet');
  const before = h.row(id);
  structureOldWaits(h.s);
  assert.equal(h.wait(id).until, at('2026-11-20T09:00:00+01:00'));
  assert.equal(h.wait(id).followedUp, true, 'a date that had passed counts as followed up');
  const written = h.row(id);
  h.db.run('DELETE FROM wakes');
  h.quiet();
  new TaskWatcher(h.s).recover();
  assert.equal(h.wakeRows().filter((row) => row.task_id === id).length, 0, 'the watcher wakes nobody for it');
  assert.equal(h.notified.length, 0);
  assert.deepEqual(h.row(id), written, 'the watcher does not write the row');
  assert.ok(waitCheckOf(h.tasks.get(id)!)?.expired, 'the person reads the marker instead');
  const out = rollbackWaitBridge(h.db, NOW);
  assert.deepEqual(out.restored, [id]);
  assert.equal(h.row(id).waiting_on, before.waiting_on, 'until and followedUp the pass wrote go back');
});

test('the watcher does not backfill an until before the bridge: structured rows first, so a row with a person is not dated by default', () => {
  const h = setup();
  const id = h.seed('Wartet auf Felix');
  structureOldWaits(h.s);
  h.db.run('DELETE FROM wakes');
  new TaskWatcher(h.s).recover();
  assert.equal(h.wait(id).on, 'who');
  assert.equal(h.wait(id).who, 'ag_felix');
  assert.equal(h.wait(id).until, undefined, 'a wait on a person gets no default follow-up');
  const unread = h.seed('Wartet auf draußen');
  new TaskWatcher(h.s).recover(); // without the bridge in front, the pass would give this one its default until at the first start
  assert.ok(typeof h.wait(unread).until === 'number');
});
