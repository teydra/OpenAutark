// Two agent reports of 06.12.2026, each reproduced first:
// R57 – "after an update a second default Manager folder appeared, with no registered agent": the folder is the first-run
//   Manager a PC makes before it joins the company, archived at link-up (devices/sync/apply.ts retireSeed). Its row stays
//   (archived) and its folder stays for a restore, but F14 keeps it out of org.list({includeArchived}), so agents.list never
//   named it. The seed itself is made once: an archived Manager still counts, a later start makes none. agents.list with
//   includeArchived now names such an agent, marked untouched.
// R61 – "agents.update {homes} on an agent without homes fails with 'Something went wrong'": an agent whose manager is a
//   person ('owner') failed the foreign key on every save before Einfach-Runde 2 (store/agents.ts person_manager_id); now
//   its homes save, and a save the database still refuses says what refused it instead of the generic line.
// Owns: these assertions only. Never: the network, real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { RESOURCES } from '../store/helpers.ts';
import { link, makePc, Net, record } from '../devices/sync-net.ts';

/** This PC "Tower" with the linked own PC "Notebook" and the real org. */
function rig() {
  const net = new Net();
  const tower = makePc(net, 'dev_t');
  const notebook = makePc(net, 'dev_n');
  link(tower, notebook);
  tower.repo.upsert(record('dev_t', { self: true, name: 'Tower' }));
  tower.repo.upsert({ ...tower.repo.get('dev_n')!, name: 'Notebook' });
  const org = new Org({ db: tower.h.db, bus: tower.h.bus, clock: tower.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  tower.h.services.org = org;
  const manager = org.ensureSeed()!;
  const tool = (name: string) => agentTools.find((item) => item.name === name)!;
  const ctx = (agentId = manager.id) => ({ agent: org.get(agentId)!, services: tower.h.services, runId: 'run_r', mode: 'manager', signal: new AbortController().signal, status: () => {} }) as unknown as ToolContext;
  return { org, manager, tool, ctx, db: tower.h.db };
}

type Row = { id: string; name: string; archivedAt?: number; untouched?: string };

test('R57: a retired first-run Manager is no second seed – a later start makes none – and agents.list names it, marked untouched', async () => {
  const { org, manager, tool, ctx, db } = rig();
  const real = org.create({ name: 'Konrad', role: 'Head of staff', createdBy: 'human' });
  org.archive(manager.id); // the joined PC retires its untouched first-run Manager (retireSeed)
  assert.equal(org.ensureSeed(), undefined, 'the next start: an archived Manager still counts');
  assert.equal(org.ensureSeed(), undefined, 'and the one after');
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agents WHERE name = 'Manager'")!.n, 1, 'one Manager row, ever');
  assert.deepEqual(org.list({ includeArchived: true }).map((agent) => agent.id), [real.id], 'F14: no "Archived" row for the person');

  const listed = async (args: object) => ((await tool('agents.list').run(args as never, ctx(real.id))).structured as Row[]);
  const all = await listed({ includeArchived: true });
  const seed = all.find((row) => row.id === manager.id);
  assert.ok(seed?.archivedAt, 'the agent behind the folder is named');
  assert.match(seed!.untouched!, /^never worked here: a first-run Manager retired when its PC joined/);
  assert.equal(all.find((row) => row.id === real.id)?.untouched, undefined);
  assert.deepEqual((await listed({})).map((row) => row.id), [real.id], 'without includeArchived: the active ones only');
});

test('R61: an agent with a person as manager and no homes takes homes; a save the database refuses says why', async () => {
  const { org, manager, tool, ctx, db } = rig();
  const lena = org.create({ name: 'Lena', role: 'Personal manager', createdBy: 'human' });
  org.update(lena.id, { managerId: 'owner' }); // a person form: the save that failed the foreign key before Einfach-Runde 2
  assert.equal(org.get(lena.id)?.homes, undefined, 'no homes yet');
  assert.equal(db.get<{ homes: string }>('SELECT homes FROM agents WHERE id = ?', [lena.id])!.homes, '[]');

  const self = await tool('agents.update').run({ homes: [2] } as never, ctx(lena.id));
  assert.equal(self.isError, undefined, (self.content[0] as { text: string }).text);
  assert.deepEqual(org.get(lena.id)?.homes, ['dev_t', 'dev_n']);
  const other = await tool('agents.update').run({ agentId: lena.id, homes: [] } as never, ctx(manager.id));
  assert.equal(other.isError, undefined, 'another agent may change it too');
  assert.equal(org.get(lena.id)?.homes, undefined);

  const update = org.update.bind(org);
  org.update = () => { throw new Error('FOREIGN KEY constraint failed'); };
  try {
    const refused = await tool('agents.update').run({ agentId: lena.id, homes: [2] } as never, ctx(manager.id));
    assert.equal(refused.isError, true);
    assert.equal((refused.content[0] as { text: string }).text, 'Nothing was saved: the record of Lena could not be written (FOREIGN KEY constraint failed). It was logged.');
  } finally {
    org.update = update;
  }
  assert.equal(org.get(lena.id)?.homes, undefined, 'nothing written');
});
