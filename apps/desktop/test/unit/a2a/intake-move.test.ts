// A2A Felix #435/#436 + Konrad #2273 (05.12.2026), requirement 3 on its own: the classification of a former holder holds at the
// PC the agent really runs on after a company move, and on a PC that joins later – and only for an agent that really held the
// request. An assignment that was only refused is no takeover (the colleague keeps its rights, nothing is written on its row).
// The classification rides in `permissions.a2aHeld` of the agent's own synced row – the one column that already travels with a
// moved agent (devices/sync/employee.ts SETUP); nothing else of the setup is added, and an employee PC that no agent moved to
// still receives the row without its setup. Rig: the company-move rig of the sync tests (a company PC, Lena's PC, a late PC).
// All names, ids and texts are invented; no engine or model, no real PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { RunRepo } from '../../../src/runtime/store/runs.ts';
import { homeElsewhere } from '../../../src/runtime/devices/sync/home.ts';
import { receiveLedger } from '../../../src/runtime/devices/sync/ledger.ts';
import { isArriving, noteMove, startMoves } from '../../../src/runtime/agents/move.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import * as intake from '../../../src/runtime/a2a/intake.ts';
import { permissionsHeld } from '../../../src/runtime/a2a/marks.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';

const LENA = 'per_lena000001';
const INTAKE = 'ag_intake';
const MIRA = 'ag_mira'; // really held a part of the request, then moves to Lena's PC
const TOM = 'ag_tom'; // was only asked for (a refused assignment)
const KIM = 'ag_kim'; // never touched it
type Row = Record<string, unknown>;

function dbOrg(pc: Pc): void {
  const repo = new AgentRepo(pc.h.db);
  Object.assign(pc.h.org, {
    get: (id: string) => repo.get(id),
    require: (id: string) => { const found = repo.get(id); if (!found) throw new Error(`missing ${id}`); return found; },
    list: () => repo.list(),
    add: (one: Agent & { instructions?: string }) => { const { instructions: _instructions, ...row } = one; repo.save(row); return row; },
    instructions: () => '',
  });
  Object.assign(pc.h.services, { agentCore: { write: () => {} } });
}

function pcOf(net: Net, id: string): Pc {
  const pc = makePc(net, id, 0, { kinds: { note: noteMove } });
  dbOrg(pc);
  pc.handlers.set('sync.ledger', (params, from) => receiveLedger(pc.h.services, params, from));
  Object.assign(pc.h.services.dispatcher, { leave: async () => true });
  startMoves(pc.h.services, { mesh: { register: (method, handler) => { pc.handlers.set(method, (params, from) => handler(params, from, new AbortController().signal)); } } });
  return pc;
}

const svc = (pc: Pc) => pc.h.services as RuntimeServices;
const permissionsOf = (pc: Pc, id: string): string | undefined => pc.h.db.get<{ permissions: string | null }>('SELECT permissions FROM agents WHERE id = ?', [id])?.permissions ?? undefined;
/** What the PC knows from its own agent row alone: its kv of A2A is emptied first (a PC that never saw the request). */
const fencedFromRowAlone = (pc: Pc, id: string): boolean => { pc.h.db.run(`DELETE FROM kv WHERE ns = 'a2a' AND key LIKE 'held:%'`); return intake.isIntakeAgent(svc(pc), id); };

async function until(check: () => boolean): Promise<void> {
  for (const end = Date.now() + 2_000; !check() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 5));
}

/** The company PC a with the intake agent, Mira, Tom and Kim; Lena's PC e linked as her employee PC. */
async function company() {
  const net = new Net();
  const a = pcOf(net, 'dev_a');
  const e = pcOf(net, 'dev_e');
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const at = a.h.clock.now() - 20_000;
  for (const one of [agent(INTAKE, 'A2A-Annahme', { template: 'a2a-intake', createdAt: at }), agent(MIRA, 'Mira', { instructions: 'Mira setup', createdAt: at }), agent(TOM, 'Tom', { createdAt: at }), agent(KIM, 'Kim', { createdAt: at })]) {
    a.h.org.add(one);
    a.h.bus.emit('agent.upserted', one);
  }
  link(a, e, LENA);
  assert.ok(await a.sync.catchUp('dev_e', undefined));
  await settle();
  return { net, a, e };
}

/** A request of a foreign agent on `a`, and a part of it that an older write left with Mira – then a real write on that part. */
async function miraHeldIt(a: Pc) {
  const s = svc(a);
  const request = (a.h.tasks as unknown as { create: (input: never) => { id: string } }).create({ title: 'A2A request from KeyQ: Öffnungszeiten', createdBy: SYSTEM_ID, assigneeKind: 'agent', assigneeId: INTAKE, origin: { source: 'a2a:key_q', label: 'A2A agent KeyQ' } } as never);
  const now = a.h.clock.now();
  a.h.db.run(`INSERT INTO tasks (id, kind, title, notes, status, parent_id, assignee_kind, assignee_id, created_by, created_at, updated_at)
    VALUES ('tsk_part_m', 'todo', 'Auftrag Kranichfeder', '', 'open', ?, 'agent', ?, ?, ?, ?)`, [request.id, MIRA, INTAKE, now, now]);
  // Felix #468: Mira really held it – the proof is a run of hers on the part (a stored assignee alone classifies nobody)
  new RunRepo(a.h.db).save({ id: 'run_mira_teil', agentId: MIRA, taskId: 'tsk_part_m', trigger: 'task', status: 'done', startedAt: now, endedAt: now } as never);
  const repo = new TaskRepo(a.h.db, s);
  const part = repo.get('tsk_part_m')!;
  repo.save({ ...part, title: 'Auftrag Kranichfeder (bearbeitet)' }, part.rev); // any write on it passes the boundary: Mira ran on it, so she is classified
  await settle();
  return request;
}

test('#435 R3 move: the agent that really held a part of a request is classified at the PC it moves to – from its own row alone, after the request is gone', async () => {
  const { a, e } = await company();
  const request = await miraHeldIt(a);
  assert.equal(intake.isIntakeAgent(svc(a), MIRA), true, 'control: classified where it held the request');
  assert.equal(permissionsHeld(permissionsOf(a, MIRA)), true, 'its own row carries the flag');
  await settle();
  assert.equal(permissionsHeld(permissionsOf(e, MIRA)), false, 'before the move Lena\'s PC gets Mira\'s row without her setup – and without the flag in it (nothing broad is replicated)');

  // The request and its part are deleted everywhere: no request row, no ledger, no kv entry at the target.
  const repo = new TaskRepo(a.h.db);
  repo.delete('tsk_part_m'); repo.delete(request.id);
  a.h.bus.emit('task.removed', { id: 'tsk_part_m' }); a.h.bus.emit('task.removed', { id: request.id });
  await settle();
  assert.equal(a.h.db.get('SELECT 1 FROM tasks WHERE id = ?', [request.id]), undefined);

  // The company moves Mira to Lena's PC.
  const next = { ...a.h.org.require(MIRA), deviceId: 'dev_e', updatedAt: a.h.clock.now() + 1 } as Agent;
  a.h.org.add(next);
  a.h.bus.emit('agent.upserted', next);
  await until(() => !homeElsewhere(e.h.services, MIRA) && !isArriving(e.h.services, MIRA));
  await settle();
  assert.equal(e.h.db.get<{ device_id: string | null }>('SELECT device_id FROM agents WHERE id = ?', [MIRA])?.device_id, null, 'Mira runs on Lena\'s PC now');
  assert.equal(permissionsHeld(permissionsOf(e, MIRA)), true, 'her row at the target PC carries the classification');
  assert.deepEqual(Object.keys(JSON.parse(permissionsOf(e, MIRA) ?? '{}')).sort(), Object.keys(JSON.parse(permissionsOf(a, MIRA) ?? '{}')).sort(), 'the same permission keys as on the company PC – nothing added');
  assert.equal(e.h.db.get('SELECT 1 FROM tasks WHERE id = ?', [request.id]), undefined, 'the request never reached that PC');
  assert.equal(fencedFromRowAlone(e, MIRA), true, 'Mira is fenced at the PC she really runs on');
  assert.equal(intake.beginTurnFence(svc(e), MIRA, 'run_move_1'), true, 'and her first turn there begins fenced');
  intake.endTurnFence('run_move_1');
  assert.equal(fencedFromRowAlone(e, KIM), false, 'control: Kim is free there');
  assert.equal(fencedFromRowAlone(e, TOM), false, 'control: Tom is free there');
});

test('#435 R3 late entry: a PC that joins after the move and after the request was deleted classifies the same agent from its row, and no other', async () => {
  const { net, a, e } = await company();
  const request = await miraHeldIt(a);
  const repo = new TaskRepo(a.h.db);
  repo.delete('tsk_part_m'); repo.delete(request.id);
  a.h.bus.emit('task.removed', { id: 'tsk_part_m' }); a.h.bus.emit('task.removed', { id: request.id });
  const next = { ...a.h.org.require(MIRA), deviceId: 'dev_e', updatedAt: a.h.clock.now() + 1 } as Agent;
  a.h.org.add(next);
  a.h.bus.emit('agent.upserted', next);
  await until(() => !homeElsewhere(e.h.services, MIRA) && !isArriving(e.h.services, MIRA));
  await settle();

  const late = pcOf(net, 'dev_late'); // another PC of the company, linked only now
  link(a, late);
  assert.ok(await a.sync.catchUp('dev_late', undefined));
  await settle();
  assert.equal(late.h.db.get('SELECT 1 FROM tasks WHERE id = ?', [request.id]), undefined, 'it never saw the request');
  assert.equal(late.h.db.get('SELECT 1 FROM kv WHERE ns = \'a2a\' AND key = ?', [`held:${MIRA}`]), undefined, 'and has no kv entry of its own for Mira');
  assert.equal(fencedFromRowAlone(late, MIRA), true, 'Mira is classified there from her synced row');
  assert.equal(fencedFromRowAlone(late, KIM), false, 'control: Kim is free');
  assert.equal(fencedFromRowAlone(late, TOM), false, 'control: Tom is free');
});

test('#436 refused assignment: a colleague a request was only given to – by an older PC, refused here – is no holder: no flag, no kv, no fence', async () => {
  const { net, a } = await company();
  const e = pcOf(net, 'dev_old'); // another PC of the company, on older code: it gave the request to Tom
  link(a, e);
  assert.ok(await a.sync.catchUp('dev_old', undefined));
  const request = (a.h.tasks as unknown as { create: (input: never) => { id: string } }).create({ title: 'A2A request from KeyQ: Öffnungszeiten', createdBy: SYSTEM_ID, assigneeKind: 'agent', assigneeId: INTAKE, origin: { source: 'a2a:key_q', label: 'A2A agent KeyQ' } } as never);
  await settle();
  const row = { ...a.h.db.get<Row>('SELECT * FROM tasks WHERE id = ?', [request.id])! };
  const later = a.h.clock.now() + 60_000;
  const got = await a.sync.receive({ units: [{ k: 'tasks', id: request.id, v: e.numbers.next(), at: later, s: { ...row, assignee_kind: 'agent', assignee_id: TOM, title: 'A2A request from KeyQ: Öffnungszeiten (alt)', updated_at: later } }] }, 'dev_old');
  assert.equal(got.failed, undefined, JSON.stringify(got.failed));
  await settle();
  assert.equal(a.h.db.get<{ title: string }>('SELECT title FROM tasks WHERE id = ?', [request.id])?.title, 'A2A request from KeyQ: Öffnungszeiten (alt)', 'control: the older PC\'s version was taken (so the give to Tom really was asked for and refused)');
  assert.equal(a.h.db.get<{ assignee_kind: string; assignee_id: string | null }>('SELECT assignee_kind, assignee_id FROM tasks WHERE id = ?', [request.id])?.assignee_id, INTAKE, 'the request stays with the intake agent');
  assert.equal(intake.isIntakeAgent(svc(a), TOM), false, 'Tom keeps his rights');
  assert.equal(permissionsHeld(permissionsOf(a, TOM)), false, 'nothing is written on his row');
  assert.equal(a.h.db.get('SELECT 1 FROM kv WHERE ns = \'a2a\' AND key = ?', [`held:${TOM}`]), undefined, 'no kv entry names him');
  const holders = (JSON.parse(String(a.h.db.get<{ ledger: string }>('SELECT ledger FROM tasks WHERE id = ?', [request.id])?.ledger ?? '{}')) as { a2aHolders?: string[] }).a2aHolders ?? [];
  assert.ok(!holders.includes(TOM), `the request's ledger does not name him: ${JSON.stringify(holders)}`);
  assert.equal(new KvRepo(a.h.db).get('a2a', `held:${TOM}`), undefined);
});
