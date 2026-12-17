// "Only me" hides nothing (owner 20.11.2026: "Only me" means the person does it themselves, it is no privacy – "wieso
// soll Only Me keine anderen PCs erreichen?"): a person reads an "Only me" task by the same rules as any other – by being
// in its room (its own or its quest's – rebuild tasks P3, 30.11.2026), as its maker, as a CEO – in code and in SQL alike,
// and it syncs to a colleague's PC like its neighbour (people/access.ts mayReadTask, readsTask, readableTasksSql;
// devices/sync/tables.ts); an employee's own unshared "Only me" to-do reaches her other PCs through her company, which
// only relays it (devices/sync/kinds/area.ts).
// Owns: these assertions only. Never: a real mesh or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { readsTask } from '../../../src/runtime/people/access.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, settle } from '../devices/sync-net.ts';
import { peopleRig } from './rig.ts';

test('a person reads an "Only me" task by the same rules as any other – in its room or its quest\'s, as its maker, in SQL alike', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const anna = (await r.join('Anna')).person.id;
  const ben = (await r.join('Ben')).person.id;
  const plain = r.tasks.create({ title: 'Draft the offer', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: HUMAN_ID });
  const own = r.tasks.create({ title: 'Sign the offer', assigneeKind: 'human', createdBy: HUMAN_ID, private: true });
  const quest = r.tasks.create({ kind: 'quest', title: 'Health', assigneeKind: 'human', createdBy: HUMAN_ID, private: true });
  const inside = r.tasks.create({ title: 'Find a clinic', parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: HUMAN_ID });
  const fromAnna = r.tasks.create({ title: 'Read my notes', assigneeKind: 'human', assigneeId: ben, createdBy: anna, private: true });
  for (const id of [plain.id, own.id, quest.id]) { threadOf(r.services as RuntimeServices, id, HUMAN_ID); r.chats.setMembers(id, { add: [anna] }, HUMAN_ID); } // the owner lets her in
  const reads = (person: string, id: string) => readsTask(r.db, person, r.tasks.get(id)!);
  for (const id of [plain.id, own.id, quest.id, inside.id, fromAnna.id]) assert.equal(reads(anna, id), true, id);
  assert.equal(reads(ben, fromAnna.id), true);
  assert.equal(reads(ben, own.id), false, 'not in its room: the usual rule, not "Only me"');
  const made = new Set([plain, own, quest, inside, fromAnna].map((task) => task.id)); // the rig's own join to-dos left out
  const listed = (person: string) => r.tasks.list({ readableByPerson: person, includeSteps: true, limit: 200 }).map((task) => task.id).filter((id) => made.has(id));
  assert.deepEqual(listed(anna).sort(), [...made].sort(), 'the SQL rule is the same');
});

// A person let into a task's room after the task travelled gets it on her own PC with its next change (the sync sends a row
// when it changes – devices/sync/rows.ts); her phone and browser, served by a CEO PC, read it at once.
test('an "Only me" task syncs to a colleague\'s PC whose person is in its room, like its neighbour', async () => {
  const LENA = 'per_lena000001';
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  link(a, e, LENA);
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  a.h.org.add(agent('ag_x', 'Xena'));
  const plain = a.h.tasks.create({ title: 'Draft the offer', assigneeKind: 'agent', assigneeId: 'ag_x', createdBy: HUMAN_ID });
  const own = a.h.tasks.create({ title: 'Sign the offer', assigneeKind: 'human', createdBy: HUMAN_ID, private: true });
  for (const id of [plain.id, own.id]) { threadOf(a.h.services, id, HUMAN_ID); a.h.chats.setMembers(id, { add: [LENA] }, HUMAN_ID); }
  for (const id of [plain.id, own.id]) a.h.tasks.update(id, { notes: 'Lena helps' }, HUMAN_ID); // their next change
  await settle();
  assert.ok(e.h.tasks.get(plain.id));
  assert.equal(e.h.tasks.get(own.id)?.private, true, 'it reaches her PC, marked "Only me"');
  a.h.tasks.update(own.id, { title: 'Sign the offer today' }, HUMAN_ID);
  await settle();
  assert.equal(e.h.tasks.get(own.id)?.title, 'Sign the offer today', 'and its changes follow');
});
// Her own unshared "Only me" to-do is not the company's work: the company PC only relays it, as her sealed area
// (devices/sync/kinds/area.ts), to her other PCs – there it is hers, marked "Only me", and its "done" follows.
test('an employee\'s own "Only me" to-do reaches her other PC through the company, and its "done" follows', async (t) => {
  const LENA = 'per_lena000001';
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const data = mkdtempSync(join(tmpdir(), 'autark-only-me-'));
  t.after(() => rmSync(data, { force: true, recursive: true }));
  a.h.services.paths = { data } as typeof a.h.services.paths;
  const e = makePc(net, 'dev_e');
  const f = makePc(net, 'dev_f');
  link(a, e, LENA);
  link(a, f, LENA);
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const own = e.h.tasks.create({ title: 'Renew my passport', assigneeKind: 'human', createdBy: HUMAN_ID, private: true });
  await settle();
  const there = f.h.tasks.get(own.id);
  assert.deepEqual([there?.title, there?.assigneeKind, there?.private], ['Renew my passport', 'human', true], 'hers on her other PC, marked "Only me"');
  assert.equal(a.h.tasks.get(own.id), undefined, 'the company PC relays it, it does not take it as its own');
  e.h.tasks.finish(own.id, { status: 'done', summary: 'Renewed' }, HUMAN_ID);
  await settle();
  assert.equal(f.h.tasks.get(own.id)?.status, 'done', 'her "done" follows');
});
