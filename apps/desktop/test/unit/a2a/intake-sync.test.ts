// A2A NO-GO 98936b98 (Felix 05.12.2026): the intake agent's identity across linked PCs, through the real local sync code
// (devices/sync/engine.ts, apply.ts receiveUnits, kinds/rows.ts, tables.ts) on the rig's fake mesh (sync-net.ts) and the
// real Org on each PC's store. (1) A new intake agent is marked in the row its first publication carries – no unmarked
// version of it is ever pushed. (2) An old record (made before the mark, only this PC's kv names it) is fenced on a linked PC
// before it is marked anywhere – it owns a foreign agent's request – and is marked by the start's reconcile on the PC whose kv
// names it; a colleague who works its hand-over stays unfenced. (3) A newer edit of the row from a PC that had not seen the
// mark never takes it off: the mark stays, and goes back to that PC.
// Owns: these assertions. Never: a real channel, a real engine or model, or a second process. All names, keys and texts are invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import * as intake from '../../../src/runtime/a2a/intake.ts';
import { intakeLimit } from '../../../src/runtime/security/tool-gate.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { tool } from '../tools/helpers.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';

const MARK = 'a2a-intake'; // intake.ts INTAKE_MARK, spelled out so this file loads on a head without the fix
const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const refused = (value: string | undefined, label: string) => assert.match(value ?? '', /^Refused: the A2A intake agent/, label);

/** Two linked CEO PCs, each with the real Org on its own store (the rig's FakeOrg reads no synced row). */
function pcs() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const orgs = new Map<Pc, Org>();
  for (const pc of [a, b]) {
    const org = new Org({ db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
    (pc.h.services as { org: unknown }).org = org;
    orgs.set(pc, org);
  }
  link(a, b);
  const s = (pc: Pc) => pc.h.services as RuntimeServices;
  const template = (pc: Pc, id: string) => pc.h.db.get<{ template: string | null }>('SELECT template FROM agents WHERE id = ?', [id])?.template ?? null;
  const kv = (pc: Pc) => pc.h.db.get<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', ['a2a', 'intake'])?.value;
  return { net, a, b, org: (pc: Pc) => orgs.get(pc)!, s, template, kv };
}

/** The intake agent as the A2A core made it before the mark existed (98936b98's parent): an unmarked hire, named by this PC's kv. */
function oldRecord(pc: Pc, org: Org): string {
  const id = org.create({ name: 'A2A-Annahme', role: 'Annahme für Aufträge fremder Agenten (A2A)', createdBy: HUMAN_ID }).id;
  pc.h.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)', ['a2a', 'intake', id, 1]);
  return id;
}

/** A foreign agent's request as core.ts make() writes it: top-level, by the system, origin a2a:<key>, owned by the intake agent. */
function request(pc: Pc, intakeId: string) {
  return pc.h.tasks.create({ title: 'A2A request from KeyA: ask', createdBy: SYSTEM_ID, origin: { source: 'a2a:key_a', label: 'A2A agent KeyA' }, assigneeKind: 'agent', assigneeId: intakeId });
}

const ctxOf = (pc: Pc, agentId: string, taskId: string) => ({
  services: pc.h.services, agent: (pc.h.services as RuntimeServices).org.require(agentId), taskId, runId: 'run_resume', mode: 'general', signal: new AbortController().signal, status: () => {},
}) as unknown as ToolContext;

test('atomic: a new intake agent is marked in the row its first publication carries – no unmarked version is pushed or announced', async () => {
  const h = pcs();
  const announced: Array<string | null> = [];
  h.a.h.bus.on('agent.upserted', (agent) => { if (agent.name === 'A2A-Annahme') announced.push(h.template(h.a, agent.id)); });
  const engine = h.a.sync.engine;
  const push = engine.push.bind(engine);
  const pushed: Array<string | null> = [];
  engine.push = ((wire: { k: string; s: Record<string, unknown> | null }, ...rest: unknown[]) => {
    if (wire.k === 'agents' && wire.s?.name === 'A2A-Annahme') pushed.push((wire.s.template as string | undefined) ?? null);
    return (push as (...args: unknown[]) => unknown)(wire, ...rest);
  }) as typeof engine.push;

  const id = intake.ensureIntake(h.s(h.a));
  await settle();
  assert.ok(pushed.length >= 1, 'its row went out');
  assert.deepEqual(pushed, pushed.map(() => MARK), `every version pushed carries the mark (pushed: ${JSON.stringify(pushed)})`);
  assert.deepEqual(announced, announced.map(() => MARK), `every announcement finds the mark in the row (announced: ${JSON.stringify(announced)})`);
  assert.equal(h.template(h.b, id), MARK, 'the linked PC has it marked');
  assert.equal(h.kv(h.b), undefined, 'and no kv entry');
  assert.equal(intake.isIntakeAgent(h.s(h.b), id), true, 'so it is fenced there');
});

test('resume: an old record without the mark is fenced on a PC without the kv entry before any start marks it; the start on its PC marks it, the sync carries the mark', async () => {
  const h = pcs();
  const id = oldRecord(h.a, h.org(h.a));
  const colleague = h.org(h.a).create({ name: 'Mara', role: 'Fachfrage', createdBy: HUMAN_ID }).id;
  const ask = request(h.a, id);
  const part = h.a.h.tasks.create({ title: 'A2A request from KeyA: ask (hand-over)', createdBy: id, parentId: ask.id, assigneeKind: 'agent', assigneeId: colleague });
  await settle();
  assert.equal(h.template(h.b, id), null, 'B has the old record, unmarked');
  assert.equal(h.kv(h.b), undefined, 'and no kv entry');
  assert.equal(h.b.h.tasks.get(ask.id)?.origin?.source, 'a2a:key_a', 'B has the request with its origin');
  assert.equal(h.b.h.tasks.get(part.id)?.parentId, ask.id, 'and the hand-over under it');

  // A has not started on the fix yet (no reconcile there): B resumes the old record's interrupted turn.
  h.net.part(h.a, h.b);
  assert.equal(intake.isIntakeAgent(h.s(h.b), id), true, 'B: the owner of a foreign agent\'s request counts as the intake agent');
  for (const name of ['shell.exec', 'files.read', 'secrets.list', 'web.fetch', 'chat.direct', 'agents.update']) refused(intakeLimit(tool(name, 'read'), {}, { summary: name } as never, ctxOf(h.b, id, ask.id)), `B: ${name}`);
  assert.deepEqual(intake.fencedInput(h.s(h.b), id, { ownTools: true, fence: true } as never), { fenced: true }, 'B: its turn starts without the engine\'s own tools');
  assert.throws(() => intake.fencedInput(h.s(h.b), id, { ownTools: true } as never), /only on an engine whose own tools can be switched off/);
  assert.equal(intake.isIntakeAgent(h.s(h.b), colleague), false, 'B: the colleague who works the hand-over stays unfenced');

  const reconcile = (intake as { reconcileIntake?: (s: RuntimeServices) => { marked: string[]; unclear: string[] } }).reconcileIntake;
  assert.equal(typeof reconcile, 'function', 'the start puts old records in order');
  assert.deepEqual(reconcile!(h.s(h.b)), { marked: [], unclear: [id] }, 'B: not marked on a guess, named as unclear (fenced)');
  assert.equal(h.template(h.b, id), null);

  // A starts: its kv names the old record – marked before any wake is recovered, and the mark travels.
  assert.deepEqual(reconcile!(h.s(h.a)), { marked: [id], unclear: [] }, 'A: the agent its kv names is marked');
  assert.equal(h.template(h.a, id), MARK);
  assert.deepEqual(reconcile!(h.s(h.a)), { marked: [], unclear: [] }, 'A: a second start changes nothing');
  h.net.together(h.a, h.b);
  assert.ok(await h.a.sync.catchUp('dev_b'));
  assert.ok(await h.b.sync.catchUp('dev_a'));
  await settle();
  assert.equal(h.template(h.b, id), MARK, 'B: the mark arrived by sync');
  assert.equal(intake.isIntakeAgent(h.s(h.b), colleague), false, 'B: the colleague still unfenced');
});

test('sync: a newer edit of the row from a PC that had not seen the mark keeps the mark – on the PC that had it and, sent back, on the editor\'s', async () => {
  const h = pcs();
  const id = oldRecord(h.a, h.org(h.a));
  await settle();
  assert.equal(h.template(h.b, id), null, 'B has the old record, unmarked');

  h.net.part(h.a, h.b);
  intake.ensureIntake(h.s(h.a)); // A marks it (at its now) – the next request there, or its start (reconcileIntake)
  assert.equal(h.template(h.a, id), MARK);
  h.b.h.clock.advance(60_000);
  h.org(h.b).update(id, { role: 'Annahme (umbenannt)' }); // B edits the unmarked row later: its version is the newer one
  assert.equal(h.template(h.b, id), null);

  h.net.together(h.a, h.b);
  assert.ok(await h.a.sync.catchUp('dev_b'));
  assert.ok(await h.b.sync.catchUp('dev_a'));
  await settle();
  assert.equal(h.a.h.db.get<{ role: string }>('SELECT role FROM agents WHERE id = ?', [id])?.role, 'Annahme (umbenannt)', 'A took B\'s newer edit');
  assert.equal(h.template(h.a, id), MARK, 'A: the mark stayed');
  assert.equal(h.template(h.b, id), MARK, 'B: the mark came back');
  assert.equal(h.b.h.db.get<{ role: string }>('SELECT role FROM agents WHERE id = ?', [id])?.role, 'Annahme (umbenannt)', 'B keeps its edit');
  assert.equal(h.kv(h.b), undefined);
  assert.equal(intake.isIntakeAgent(h.s(h.b), id), true, 'B fences it by the mark');
});

test('sync: an incoming row without the mark, applied by receiveUnits directly, never clears it; a row that is no intake agent is written as it came', async () => {
  const h = pcs();
  const id = intake.ensureIntake(h.s(h.a));
  const other = h.org(h.a).create({ name: 'Mara', role: 'Fachfrage', createdBy: HUMAN_ID }).id;
  await settle();
  const row = (pc: Pc, agentId: string) => ({ ...pc.h.db.get<Record<string, unknown>>('SELECT * FROM agents WHERE id = ?', [agentId])! });
  const unit = (agentId: string, s: Record<string, unknown>) => {
    const { status_note: _note, instructions: _text, ...state } = s;
    return { k: 'agents', id: agentId, v: h.b.numbers.next(), at: h.a.h.clock.now() + 3_600_000, s: state };
  };
  const answer = await h.a.sync.receive({ units: [unit(id, { ...row(h.a, id), template: null, role: 'alt' }), unit(other, { ...row(h.a, other), template: null, role: 'Neu' })] }, 'dev_b');
  assert.equal(answer.failed, undefined, JSON.stringify(answer.failed));
  assert.equal(h.template(h.a, id), MARK, 'the intake agent keeps its mark');
  assert.equal(row(h.a, id).role, 'alt', 'the rest of the newer row is taken');
  assert.equal(row(h.a, other).role, 'Neu', 'another agent\'s row is written as it came');
  assert.equal(h.template(h.a, other), null);
});
