// A2A Felix #419 (05.12.2026): the owner rule holds at the shared write boundary (tasks/repo.ts insert/save), not only in the
// give and the archive – (A) a PC's first sync of a request row that names a colleague as owner, (B) a sync row against an
// unmarked old owner, (C) an undo that would give a request back to a colleague, and a direct repo write. (D) An unclear old
// intake agent stays fenced for good, also once it no longer owns any request – on this PC (kv) and on a PC that only got the
// row (its ledger's holders), even after that row is gone.
// Uses only APIs that b6008973 had already (tasks, sync receive, TaskRepo, isIntakeAgent, reconcileIntake), so the same file
// run against b6008973 shows which case was open there (red) – see the NACHWEIS.
// Real TaskService, Org, sync receive (version-vector engine of the rig). Owns: these assertions only. Never: a real engine,
// model, sync channel or second runtime. All names, keys and texts are invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import * as intake from '../../../src/runtime/a2a/intake.ts';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import { RunRepo } from '../../../src/runtime/store/runs.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { setup as toolSetup } from '../tools/helpers.ts';
import { link, makePc, Net, settle } from '../devices/sync-net.ts';

const MARK = 'a2a-intake';
const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const STAYS = /stays with the A2A intake agent|stays with its owner/;

type Db = { run: (sql: string, params?: unknown[]) => unknown; get: <T>(sql: string, params?: unknown[]) => T | undefined };
type View = { id: string; assigneeId?: string; assigneeKind?: string; assignedBy?: string; title?: string; parentId?: string };
type Tasks = { create: (input: never) => View; give: (id: string, to: string, by: string) => Promise<unknown>; undo: (id: string, by: string, changeId?: string) => unknown; finish: (id: string, input: never, by: string) => unknown; get: (id: string) => View | undefined };
const requestFor = (tasks: Tasks, owner: string) => tasks.create({ title: 'A2A request from KeyQ: Öffnungszeiten', createdBy: SYSTEM_ID, origin: { source: 'a2a:key_q', label: 'A2A agent KeyQ' }, ...(owner === HUMAN_ID ? { assigneeKind: 'human' } : { assigneeKind: 'agent', assigneeId: owner }) } as never);
const moveRaw = (db: Db, id: string, to: string) => db.run('UPDATE tasks SET assignee_kind = ?, assignee_id = ?, assigned_by = ? WHERE id = ?', ['agent', to, HUMAN_ID, id]);
const ownerOf = (db: Db, id: string) => ({ ...db.get<{ kind: string; id: string | null }>('SELECT assignee_kind AS kind, assignee_id AS id FROM tasks WHERE id = ?', [id]) });
/** Felix #471: what really classifies the old owner of a request – a run of his on it, after it was made (the assignee column alone no longer does). */
const ranOn = (p: { a: { h: { db: unknown; clock: { now(): number } } } }, agentId: string, taskId: string) => new RunRepo(p.a.h.db as never).save({ id: `run_${agentId}_${taskId}`, agentId, trigger: 'task', status: 'done', startedAt: p.a.h.clock.now() + 1, endedAt: p.a.h.clock.now() + 2, taskId } as never);
const holdersOf = (db: Db, id: string): string[] => JSON.parse(db.get<{ ledger: string }>('SELECT ledger FROM tasks WHERE id = ?', [id])?.ledger ?? '{}').a2aHolders ?? [];

/** Two linked PCs with the real Org each; a marked intake agent and an unmarked colleague, made on `a`, synced to `b`. */
async function pcs() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  for (const pc of [a, b]) (pc.h.services as { org: unknown }).org = new Org({ db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  link(a, b);
  const sa = a.h.services as RuntimeServices;
  const sb = b.h.services as RuntimeServices;
  const marked = intake.ensureIntake(sa);
  const tom = sa.org.create({ name: 'Tom', role: 'Fachfrage', createdBy: HUMAN_ID }).id;
  const old = sa.org.create({ name: 'A2A-Annahme Alt', role: 'Annahme für Aufträge fremder Agenten (A2A)', createdBy: HUMAN_ID }).id; // made before the mark
  await settle();
  const unit = (id: string, s: Record<string, unknown>, later: number) => ({ k: 'tasks', id, v: b.numbers.next(), at: a.h.clock.now() + later, s });
  return { a, b, sa, sb, marked, tom, old, unit, db: a.h.db as unknown as Db, tasks: a.h.tasks as unknown as Tasks };
}

// ------------------------------------------------------------------------------------------------ (A) the first sync

test('#419 A: a PC\'s first sync of a request row that names a colleague as owner – the person gets it, the colleague is fenced for good', async () => {
  const p = await pcs();
  const seed = requestFor(p.tasks, HUMAN_ID);
  const row = { ...p.a.h.db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [seed.id])! };
  const id = 'tsk_first_unseen';
  assert.equal(p.a.h.tasks.get(id), undefined, 'this PC never saw the row');
  const got = await p.a.sync.receive({ units: [p.unit(id, { ...row, id, assignee_kind: 'agent', assignee_id: p.tom, assigned_by: HUMAN_ID, title: 'A2A request from KeyQ: Lieferzeit' }, 3_600_000)] }, 'dev_b');
  assert.equal(got.failed, undefined, JSON.stringify(got.failed));
  assert.deepEqual(ownerOf(p.db, id), { kind: 'human', id: null }, 'the first write of the row already follows the rule: the person, not Tom');
  assert.equal(p.a.h.tasks.get(id)?.title, 'A2A request from KeyQ: Lieferzeit', 'the rest of the row is taken');
  assert.equal(p.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks WHERE assignee_id = ?', [p.tom])?.n, 0, 'Tom owns nothing');
  assert.ok(!holdersOf(p.db, id).includes(p.tom), 'Konrad #2273: the row only asked for Tom – he is no past holder');
  assert.equal(intake.isIntakeAgent(p.sa, p.tom), false, 'Tom keeps his rights: a refused assignment is no takeover');

  const control = 'tsk_first_marked';
  const ok = await p.a.sync.receive({ units: [p.unit(control, { ...row, id: control, assignee_kind: 'agent', assignee_id: p.marked, assigned_by: SYSTEM_ID }, 3_600_000)] }, 'dev_b');
  assert.equal(ok.failed, undefined, JSON.stringify(ok.failed));
  assert.deepEqual(ownerOf(p.db, control), { kind: 'agent', id: p.marked }, 'to the marked intake agent: written as it came');
});

test('#419 A: a request made here for a colleague (a direct create) goes to the person', async () => {
  const p = await pcs();
  const ask = requestFor(p.tasks, p.tom);
  assert.deepEqual(ownerOf(p.db, ask.id), { kind: 'human', id: null }, 'no colleague owns a request, not even at its first write');
  assert.equal(intake.isIntakeAgent(p.sa, p.tom), false, 'Konrad #2273: the one it was meant for never held it – a refused assignment is no takeover');
});

// ------------------------------------------------------------------------------------------------ (B) an unmarked old owner

test('#419 B: a sync row against an unmarked old owner moves nothing – not to the person, a marked intake agent or a colleague', async () => {
  const p = await pcs();
  const ask = requestFor(p.tasks, HUMAN_ID);
  await settle();
  moveRaw(p.db, ask.id, p.old); // a row from before the rule
  const row = { ...p.a.h.db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [ask.id])! };
  let later = 3_600_000;
  for (const [kind, who] of [['human', null], ['agent', p.marked], ['agent', p.tom]] as const) {
    const got = await p.a.sync.receive({ units: [p.unit(ask.id, { ...row, assignee_kind: kind, assignee_id: who, assigned_by: HUMAN_ID, title: `A2A request from KeyQ: neu ${later}` }, later)] }, 'dev_b');
    later += 3_600_000;
    assert.equal(got.failed, undefined, JSON.stringify(got.failed));
    assert.deepEqual(ownerOf(p.db, ask.id), { kind: 'agent', id: p.old }, `a row giving it to ${who ?? 'the person'}: the old record keeps it`);
  }
  assert.equal(intake.isIntakeAgent(p.sa, p.old), true, 'the old record stays fenced');
  assert.equal(intake.isIntakeAgent(p.sa, p.tom), false, 'Konrad #2273: the colleague the row only named keeps his rights');
});

// ------------------------------------------------------------------------------------------------ (C) undo and a direct write

test('#419 C: an undo that would give a request back to a colleague is refused; one back to a marked intake agent works', async () => {
  const h = toolSetup();
  h.org.add(agent('ag_intake', 'A2A-Annahme', { template: MARK }));
  h.org.add(agent('ag_tom', 'Tom'));
  const tasks = h.tasks as unknown as Tasks;
  const db = h.db as unknown as Db;
  const ask = requestFor(tasks, HUMAN_ID);
  const now = h.clock.now();
  // A change log entry as a PC on older code wrote it: "given from Tom to the person" (so an undo would give it to Tom).
  db.run(`UPDATE tasks SET ledger = json_set(ledger, '$.changes', json(?)) WHERE id = ?`, [JSON.stringify([{ id: 'chg_tom', at: now, by: HUMAN_ID, kind: 'give', before: { assigneeKind: 'agent', assigneeId: 'ag_tom' }, after: { assigneeKind: 'human', assigneeId: null } }]), ask.id]);
  assert.throws(() => tasks.undo(ask.id, HUMAN_ID, 'chg_tom'), STAYS, 'the undo is refused with the give\'s reason');
  assert.deepEqual(ownerOf(db, ask.id), { kind: 'human', id: null }, 'the person keeps it');

  await tasks.give(ask.id, 'ag_intake', HUMAN_ID);
  await tasks.give(ask.id, HUMAN_ID, HUMAN_ID);
  tasks.undo(ask.id, HUMAN_ID);
  assert.deepEqual(ownerOf(db, ask.id), { kind: 'agent', id: 'ag_intake' }, 'undoing a give to the person brings it back to the intake agent');
});

test('#419 C: a direct repo write to a colleague is held at the boundary', async () => {
  const h = toolSetup();
  h.org.add(agent('ag_intake', 'A2A-Annahme', { template: MARK }));
  h.org.add(agent('ag_tom', 'Tom'));
  const tasks = h.tasks as unknown as Tasks;
  const db = h.db as unknown as Db;
  const ask = requestFor(tasks, 'ag_intake');
  const repo = new TaskRepo(h.db);
  const row = repo.get(ask.id)!;
  repo.save({ ...row, assigneeKind: 'agent', assigneeId: 'ag_tom', assignedBy: HUMAN_ID, updatedAt: h.clock.now() + 1 }, row.rev);
  assert.deepEqual(ownerOf(db, ask.id), { kind: 'agent', id: 'ag_intake' }, 'the repo keeps the intake agent');
  const again = repo.get(ask.id)!;
  repo.save({ ...again, parentId: 'tsk_elsewhere', updatedAt: h.clock.now() + 2 }, again.rev);
  assert.equal(repo.get(ask.id)?.parentId, undefined, 'a request stays top-level (a parent would make it no request)');
});

// ------------------------------------------------------------------------------------------------ (D) fenced for good

test('#419 D: an unclear old intake agent stays fenced once it no longer owns the request – here (kv) and on a PC that got the row (ledger), even after the row is gone', async () => {
  const p = await pcs();
  const ask = requestFor(p.tasks, HUMAN_ID);
  await settle();
  moveRaw(p.db, ask.id, p.old); // from before the rule
  ranOn(p, p.old, ask.id); // #471: the old record really worked on it – only that writes it for good (a bare assignment does not, a2a-marker-471)
  p.a.h.db.run('UPDATE tasks SET updated_at = ? WHERE id = ?', [p.a.h.clock.now(), ask.id]);
  p.tasks.finish(ask.id, { status: 'done', summary: 'Montag bis Freitag 9 bis 17 Uhr.' } as never, p.old); // a write through the boundary
  await settle();
  assert.ok(holdersOf(p.db, ask.id).includes(p.old), 'the row names the old record as a holder');
  assert.ok(holdersOf(p.b.h.db as unknown as Db, ask.id).includes(p.old), 'and the row reached the other PC with it');

  // The request leaves it outside every rule and its ledger is wiped – nothing on the row names it any more.
  p.db.run(`UPDATE tasks SET assignee_kind = 'human', assignee_id = NULL, ledger = '{}' WHERE id = ?`, [ask.id]);
  assert.equal(p.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks WHERE assignee_id = ?', [p.old])?.n, 0, 'it owns nothing');
  assert.equal(intake.isIntakeAgent(p.sa, p.old), true, 'still fenced on this PC (kv, never removed)');

  const sb = p.sb;
  assert.equal(intake.isIntakeAgent(sb, p.old), true, 'fenced on the other PC from the row it got');
  p.b.h.db.run('DELETE FROM tasks WHERE id = ?', [ask.id]);
  assert.equal(intake.isIntakeAgent(sb, p.old), true, 'and still after that row is gone there');
});

test('#419 D: the start\'s reconcile notes an unmarked owner, so a later raw move away does not free it', async () => {
  const p = await pcs();
  const ask = requestFor(p.tasks, HUMAN_ID);
  moveRaw(p.db, ask.id, p.old);
  ranOn(p, p.old, ask.id); // #471: a run of his on the request, after it was made – the bare assignment would only fence him while he owns it
  const done = intake.reconcileIntake(p.sa);
  assert.ok(done.unclear.includes(p.old), 'named as unclear');
  p.db.run(`UPDATE tasks SET assignee_kind = 'human', assignee_id = NULL, ledger = '{}' WHERE id = ?`, [ask.id]);
  assert.equal(intake.isIntakeAgent(p.sa, p.old), true, 'fenced without owning anything');
  assert.equal(intake.isIntakeAgent(p.sa, p.tom), false, 'a colleague that never held one is not fenced');
});
