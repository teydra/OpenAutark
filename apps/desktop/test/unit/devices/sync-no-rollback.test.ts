// 23.1.110 (11.12.2026): a PC that comes back writes its old copy – on 11.12. teydra-notebook stamped 57 old task rows
// at the second it linked (its start-up passes mark old follow-ups sent, its takeover writes an agent's lease) – while the PC that stayed changed the same rows. A version's order is its logical time
// (sync/apply.ts newer), not its clock: after the link-up every row keeps what the PC that stayed changed, a read cursor stays where it was, and no agent moves; a change made after the link-up wins as before.
// Owns: these assertions only. The rig: sync-net.ts (two in-memory PCs on a fake mesh).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { homeElsewhere } from '../../../src/runtime/devices/sync/home.ts';
import { RESOURCES } from '../store/helpers.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

test('a PC that comes back with an old copy never rolls back what the other PC changed meanwhile', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a'); // the PC that stays (teydra-server)
  const b = makePc(net, 'dev_b'); // the PC that was away (teydra-notebook)
  link(a, b);
  for (const pc of [a, b]) { // the real org: its agents rows travel; Tom runs on A
    pc.h.services.org = new Org({ db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
    new AgentRepo(pc.h.db).save(agent('ag_tom', 'Tom', pc === a ? {} : { deviceId: 'dev_a' }));
  }
  const task = a.h.tasks.create({ title: 'Render the film', createdBy: 'human' });
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  for (const body of ['one', 'two', 'three']) a.h.chats.send({ conversationId: chat.id, authorId: 'ag_tom', authorKind: 'agent', body });
  await settle();
  assert.equal(b.h.tasks.get(task.id)?.title, 'Render the film', 'B holds the old copy');

  net.up = false; // B goes away
  const apart = a.h.clock.now();
  a.h.clock.set(apart + 60_000); // A goes on: Tom works, the person stops the work, reads the chat
  for (const body of ['four', 'five', 'six', 'seven']) a.h.chats.send({ conversationId: chat.id, authorId: 'ag_tom', authorKind: 'agent', body });
  a.h.tasks.update(task.id, { title: 'Stopped: no render' }, 'human');
  a.h.tasks.finish(task.id, { status: 'done', summary: 'Stopped by the person', evidence: [] }, 'human');
  const last = a.h.chats.messages(chat.id).at(-1)!;
  a.h.chats.markRead(chat.id, 'human', last.seq);
  a.h.services.org.update('ag_tom', { name: 'Tom Render' });

  b.h.clock.set(apart + 120_000); // later by the clock, on its old copy: B's start-up passes – twice on the task – and a move to B
  b.h.tasks.update(task.id, { notes: 'Follow-up sent' }, 'system');
  b.h.tasks.update(task.id, { notes: 'Follow-up sent again' }, 'system');
  b.h.services.org.update('ag_tom', { deviceId: undefined }, { by: 'agent', reason: 'move' }); // agents.update device on B: B writes itself as Tom's PC
  await settle();

  net.up = true; // B links up
  assert.ok(await a.sync.catchUp('dev_b'));
  assert.ok(await b.sync.catchUp('dev_a'));
  await settle();

  for (const pc of [a, b]) {
    const row = pc.h.tasks.get(task.id);
    assert.deepEqual([row?.title, row?.status], ['Stopped: no render', 'done'], `${pc.id}: the task keeps A's newer state`);
    assert.equal(pc.h.services.org.get('ag_tom')?.name, 'Tom Render', `${pc.id}: the agent keeps A's newer profile`);
  }
  assert.equal(homeElsewhere(a.h.services, 'ag_tom'), undefined, 'Tom did not move away from A');
  assert.equal(homeElsewhere(b.h.services, 'ag_tom'), 'dev_a', 'B knows Tom runs on A');
  assert.equal(a.h.chats.summary(chat.id).unread, 0, 'the unread counter on A did not go back');
  assert.equal(b.h.chats.summary(chat.id).unread, 0, 'and B took the read');

  b.h.tasks.update(task.id, { title: 'Reopened on B' }, 'human'); // made on what B now holds: it wins everywhere
  await settle();
  for (const pc of [a, b]) assert.equal(pc.h.tasks.get(task.id)?.title, 'Reopened on B', `${pc.id}: a change after the link-up wins`);
});

// Feedback 116E0DB2 (task 23.4.114): an outdated PC takes over the company on its frozen copy. A takeover is the newer row,
// but when the agent's PC ran a turn of it after that change, it never stopped holding it: the agent stays there.
test('a PC that was cut off and takes an agent over does not get it while its own PC went on working with it', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a'); // Mara runs here
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) {
    pc.h.services.org = new Org({ db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
    new AgentRepo(pc.h.db).save(agent('ag_mara', 'Mara', pc === a ? {} : { deviceId: 'dev_a' }));
  }
  await settle();
  const home = (pc: typeof a) => pc.h.db.get<{ device_id: string | null }>(`SELECT device_id FROM agents WHERE id = 'ag_mara'`)!.device_id;

  net.part(a, b);
  b.h.db.run(`UPDATE agents SET device_id = NULL WHERE id = 'ag_mara'`); // B: "A is gone, she runs here now"
  a.h.clock.advance(5 * 60_000);
  a.h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at) VALUES ('run_on_a', 'ag_mara', 'message', 'done', ?)`, [a.h.clock.now()]);

  net.together(a, b);
  a.sync.core.online('dev_b');
  b.sync.core.online('dev_a');
  await settle();
  await settle();
  assert.equal(home(a), null, 'A keeps her');
  assert.equal(home(b), 'dev_a', 'and B learns that she is still on A');
});
