// 23.1.110 (11.12.2026): a PC that comes back writes its old copy – on 11.12. teydra-notebook stamped 57 old task rows
// at the second it linked (its start-up passes mark old follow-ups sent, its takeover writes an agent's lease, its
// scheduler touches a note) – while the PC that stayed changed the same rows. A version's order is its logical time
// (stamp.ts compareVersions), not its clock: after the link-up every row keeps what the PC that stayed changed, an ended
// note stays ended, a read cursor stays where it was, and no agent moves; a change made after the link-up wins as before.
// Owns: these assertions only. The rig: sync-net.ts (two in-memory PCs on a fake mesh).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { homeElsewhere } from '../../../src/runtime/devices/sync/home.ts';
import { RESOURCES } from '../store/helpers.ts';
import { compareVersions } from '../../../src/shared/stamp.ts';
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
  const note = a.h.scheduler.create({ ownerId: 'human', kind: 'message', conversationId: 'ch_note', title: 'Call Meral', spec: { everyMs: 3_600_000 }, payload: { body: 'Call Meral' } });
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  for (const body of ['one', 'two', 'three']) a.h.chats.send({ conversationId: chat.id, authorId: 'ag_tom', authorKind: 'agent', body });
  await settle();
  assert.equal(b.h.tasks.get(task.id)?.title, 'Render the film', 'B holds the old copy');

  net.up = false; // B goes away
  const apart = a.h.clock.now();
  a.h.clock.set(apart + 60_000); // A goes on: Tom works, the person stops the work, ends the note, reads the chat
  for (const body of ['four', 'five', 'six', 'seven']) a.h.chats.send({ conversationId: chat.id, authorId: 'ag_tom', authorKind: 'agent', body });
  a.h.tasks.update(task.id, { title: 'Stopped: no render' }, 'human');
  a.h.tasks.finish(task.id, { status: 'done', summary: 'Stopped by the person', evidence: [] }, 'human');
  a.h.scheduler.update(note.id, { active: false }, 'human');
  const last = a.h.chats.messages(chat.id).at(-1)!;
  a.h.chats.markRead(chat.id, 'human', last.seq);
  a.h.services.org.update('ag_tom', { name: 'Tom Render' });

  b.h.clock.set(apart + 120_000); // later by the clock, on its old copy: B's start-up passes – twice on the task – and its takeover write
  b.h.tasks.update(task.id, { notes: 'Follow-up sent' }, 'system');
  b.h.tasks.update(task.id, { notes: 'Follow-up sent again' }, 'system');
  b.h.scheduler.update(note.id, { title: 'Call Meral (again)' }, 'system');
  b.h.services.org.update('ag_tom', { deviceId: undefined }, { by: 'system', reason: 'takeover' }); // takeover.ts: B writes itself as Tom's PC
  await settle();

  net.up = true; // B links up
  assert.ok(await a.sync.catchUp('dev_b'));
  assert.ok(await b.sync.catchUp('dev_a'));
  await settle();

  for (const pc of [a, b]) {
    const row = pc.h.tasks.get(task.id);
    assert.deepEqual([row?.title, row?.status], ['Stopped: no render', 'done'], `${pc.id}: the task keeps A's newer state`);
    assert.equal(pc.h.scheduler.get(note.id)?.active, false, `${pc.id}: the ended note stays ended`);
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

test('the version order: the larger logical time, then the later clock, then the stamp; a version from before counts as its clock', () => {
  const stayed = { v: '1.1.9', at: 2_000, l: 2_050 }; // the PC that stayed: many changes past the old copy
  const cameBack = { v: '1.5.3', at: 9_000, l: 1_003 }; // later by the clock, made knowing less
  assert.ok(compareVersions(cameBack, stayed) < 0 && compareVersions(stayed, cameBack) > 0, 'knowing more wins, both ways round');
  assert.ok(compareVersions({ v: '1.5.4', at: 9_100, l: 2_051 }, stayed) > 0, 'a successor wins');
  assert.ok(compareVersions({ v: '1.1.10', at: 1_500, l: 2_050 }, stayed) < 0, 'the same logical time: the later clock');
  assert.ok(compareVersions({ v: '1.1.2', at: 5_000 }, { v: '1.1.1', at: 4_000 }) > 0, 'two versions from before: the later one, as before');
  assert.ok(compareVersions({ v: '1.5.5', at: 9_000, l: 1_004 }, { v: '1.1.1', at: 1_200 }) < 0, 'a version from before at 1200 beats one made knowing up to 1003');
  assert.equal(compareVersions(stayed, { ...stayed }), 0);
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
