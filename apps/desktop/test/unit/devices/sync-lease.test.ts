// The agent's lease (identity-sync P6c; devices/sync/takeover.ts, home.ts goesOn, agents/move.ts), on the rig's devices:
// with its holder out of reach here for a minute, the online PC with the smallest id among those the agent is at home on
// (home.ts homesOf: the ones its row names, none = all of the person's own PCs) writes itself as the agent's PC through the org service (the row travels), logs one line and the agent reads
// one line – with a wake due or nothing due, and no "settled" gate (the record merges by id, sync-ledger.test.ts); not under
// a minute, not on a PC that is none of the homes its row names; a PC that said goodbye for an update is given its install's time; the stored lists from before go once, when every own PC runs the version and its rows are here (bridge/homes-follow.ts); a PC holding the wake that is not the smallest hands it to
// that one, which takes her (review H3); her schedules fire where the lease is (review M4), also once the old PC is back. The
// old PC learns the new holder from the row when it is back and ends what it runs; the agent hears once that it stays.
// Owns: these assertions only. Never: real timers, network or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, FakeTimers } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { connectionVersion } from '../../../src/runtime/store/run-initiator.ts';
import { homeElsewhere, TAKEOVER_MS } from '../../../src/runtime/devices/sync/home.ts';
import { UPDATE_GRACE_MS } from '../../../src/shared/model/launch.ts';
import { placeSchedules } from '../../../src/runtime/devices/sync/tables.ts';
import { startMoves } from '../../../src/runtime/agents/move.ts';
import { clearStoredHomes } from '../../../src/runtime/bridge/homes-follow.ts';
import { takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { MemoryLogger } from '../fakes.ts';
import { RESOURCES } from '../store/helpers.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const MARA = 'ag_mara';

/** A fake PC with the real org (its agents rows travel), a log, a dispatcher whose leave is recorded, and the moves on fake timers. */
function pcOf(net: Net, id: string, home: string, extra: Partial<Agent> = {}) {
  const pc = makePc(net, id);
  pc.h.services.org = new Org({ db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  const log = new MemoryLogger();
  pc.h.services.log = log;
  const left: string[] = [];
  pc.h.services.dispatcher = { ...pc.h.services.dispatcher, leave: async (agentId: string) => { left.push(agentId); return true; } } as RuntimeServices['dispatcher'];
  new AgentRepo(pc.h.db).save(agent(MARA, 'Mara', { ...(home === id ? {} : { deviceId: home }), ...extra }));
  const timers = new FakeTimers();
  return Object.assign(pc, { log, left, timers, start: () => startMoves(pc.h.services, { timers }) });
}

const taken = (pc: Pc & { log: MemoryLogger }) => pc.log.entries.filter((entry) => entry.message === 'agent lease taken');
/** Mara is at home on these PCs. */
const HOMES = { homes: ['dev_h', 'dev_b', 'dev_c'] };
/** `ms` pass on `pc`. */
const pass = (pc: Pc, ms: number) => pc.h.clock.advance(ms);
/** `id` is out of reach for `pc`: the mesh says so (device.upserted offline). */
const offline = (net: Net, pc: Pc, id: string) => { net.pcs.delete(id); const repo = new DevicesRepo(pc.h.db); repo.patch(id, { status: 'offline', lastSeenAt: pc.h.clock.now() }); pc.h.bus.emit('device.upserted', { ...repo.get(id)!, status: 'offline' }); };
const away = (net: Net, id: string) => net.pcs.delete(id);

test('takeover: after a minute out of reach with a due wake, the smallest online PC she is at home on goes on with her; not before', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', { homes: ['dev_c'] });
  const c = pcOf(net, 'dev_c', 'dev_h', { homes: ['dev_c'] });
  link(h, c);
  const offs = [h.start(), c.start()];
  away(net, 'dev_h');
  c.h.wakes.wake({ agentId: MARA, reason: 'manual', note: 'the weekly report' });
  await settle();
  assert.equal(c.h.wakes.pending(MARA), 1, 'it waits here');
  pass(c, TAKEOVER_MS - 1_000);
  c.timers.fire();
  assert.equal(taken(c).length, 0, 'under a minute: nobody takes it');
  assert.equal(homeElsewhere(c.h.services, MARA), 'dev_h');

  pass(c, 1_000);
  c.timers.fire();
  await settle();
  assert.equal(homeElsewhere(c.h.services, MARA), undefined, 'it runs here now');
  assert.deepEqual(taken(c).map((entry) => entry.data), [{ agentId: MARA, from: 'dev_h' }]);
  assert.equal(c.h.wakes.pending(MARA), 1, 'its wake runs here');
  assert.equal(c.timers.pending.length, 0, 'nothing waits any more: no timer');
  const notes = takeRepairNotes(c.h.services, MARA, 'main');
  assert.equal(notes.length, 1, 'one line, the arrival\'s replaced');
  assert.match(notes[0], /^My PC dev_h has not been reachable since \d\d:\d\d, so I go on on dev_c; what I did there meanwhile joins my record once it is back\. Files and programs that only dev_h has are out of reach until it is back\.$/);
  assert.deepEqual(c.h.services.org.get(MARA)?.homes, ['dev_c', 'dev_h'], 'the PC she left stays one of her homes');
  for (const off of offs) off();
});

test('local takeover clears queued attribution before publishing the lease, without discarding the wake', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', { homes: ['dev_c'] });
  const c = pcOf(net, 'dev_c', 'dev_h', { homes: ['dev_c'] });
  link(h, c);
  const off = c.start();
  try {
    away(net, 'dev_h');
    c.h.wakes.wake({ agentId: MARA, reason: 'message', conversationId: 'test-chat' },
      { memberId: 'per_1a2b3c4d', messageId: 'test-message', messageSeq: 1, contentHash: 'a'.repeat(64),
        dbVersion: c.h.db.tx(() => connectionVersion(c.h.db)) });
    await settle();
    const evidenceCount = () => c.h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM temp.wake_initiator')?.n;
    assert.equal(evidenceCount(), 1, 'this wake has local evidence that never crossed a device');
    const org = c.h.services.org as Org;
    const update = org.update.bind(org);
    let atLeaseUpdate: number | undefined;
    org.update = (...args) => {
      if (args[0] === MARA && args[2]?.reason === 'takeover') atLeaseUpdate = evidenceCount();
      return update(...args);
    };

    pass(c, TAKEOVER_MS);
    c.timers.fire();
    await settle();
    assert.equal(homeElsewhere(c.h.services, MARA), undefined);
    assert.equal(atLeaseUpdate, 0, 'evidence was already cleared when the new lease was published');
    assert.equal(c.h.wakes.pending(MARA), 1, 'the wake itself still runs here');
    const claimed = c.h.wakes.claim(MARA);
    assert.equal(claimed.length, 1);
    assert.equal(c.h.wakes.takeRunInitiator(claimed.map(wake => wake.id), () => true), undefined);
  } finally { off(); }
});

test('08.12.2026: an agent whose row names no homes (made while the company had one PC) goes on on the other own PC a minute after hers is gone; one at home on that PC only waits', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h');
  const c = pcOf(net, 'dev_c', 'dev_h');
  for (const pc of [h, c]) new AgentRepo(pc.h.db).save(agent('ag_tom', 'Tom', { ...(pc.id === 'dev_h' ? {} : { deviceId: 'dev_h' }), homes: ['dev_h'] }));
  link(h, c);
  const off = c.start();
  offline(net, c, 'dev_h');
  assert.equal(c.timers.only()?.ms, 15_000, 'looked at every 15 s');
  pass(c, 59_000);
  c.timers.fire();
  assert.equal(taken(c).length, 0, 'under a minute: nobody takes anyone');
  pass(c, 1_000);
  c.timers.fire();
  await settle();
  assert.deepEqual(taken(c).map((entry) => entry.data), [{ agentId: MARA, from: 'dev_h' }], 'dev_c goes on with her, and only with her');
  assert.equal(homeElsewhere(c.h.services, MARA), undefined);
  assert.equal(c.h.services.org.get(MARA)?.homes, undefined, 'still no list: the links say where she is at home');
  assert.equal(homeElsewhere(c.h.services, 'ag_tom'), 'dev_h', 'a list that is named holds');
  off();
});

test('#423: a PC that said goodbye for an update is not gone while it installs – its agents wait for it, up to the update grace; after any other goodbye a minute is enough', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h');
  const c = pcOf(net, 'dev_c', 'dev_h');
  link(h, c);
  const off = c.start();
  new DevicesRepo(c.h.db).patch('dev_h', { away: { reason: 'update', at: c.h.clock.now() } }); // device.bye, then the link closes
  offline(net, c, 'dev_h');
  pass(c, 90_000);
  c.timers.fire();
  assert.equal(taken(c).length, 0, '90 s into an install: nobody takes her');
  pass(c, UPDATE_GRACE_MS - 90_000 - 1_000);
  c.timers.fire();
  assert.equal(taken(c).length, 0, 'still within the grace');
  pass(c, 1_000);
  c.timers.fire(); // the look is still armed after the first minute
  await settle();
  assert.equal(taken(c).length, 1, 'the update did not bring its PC back: she goes on here');
  off();

  const net2 = new Net();
  const h2 = pcOf(net2, 'dev_h', 'dev_h');
  const c2 = pcOf(net2, 'dev_c', 'dev_h');
  link(h2, c2);
  const off2 = c2.start();
  new DevicesRepo(c2.h.db).patch('dev_h', { away: { reason: 'quit', at: c2.h.clock.now() } });
  offline(net2, c2, 'dev_h');
  pass(c2, TAKEOVER_MS);
  c2.timers.fire();
  await settle();
  assert.equal(taken(c2).length, 1, 'a quit is no update');
  off2();
});

/** What `pc` hears from its linked PC `id` about the version it runs (device.caps). */
const runs = (pc: Pc, id: string, version: string) => { const repo = new DevicesRepo(pc.h.db); repo.patch(id, { caps: { version } }); pc.h.bus.emit('device.upserted', { ...repo.get(id)!, status: 'online' }); };
const cleared = (pc: Pc & { log: MemoryLogger }) => pc.log.entries.filter((entry) => entry.message === 'stored homes cleared').map((entry) => entry.data);

test('bridge 0.3.40: the stored homes lists stay while a PC of mine runs an older version, then go once, through the org – the cleared row travels; a list named afterwards stays', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', { homes: ['dev_h', 'dev_x'] });
  const c = pcOf(net, 'dev_c', 'dev_h', { homes: ['dev_h', 'dev_x'] });
  link(h, c);
  const off = clearStoredHomes(h.h.services, h.sync.engine);
  runs(h, 'dev_c', '0.3.39');
  await settle();
  assert.deepEqual(h.h.services.org.get(MARA)?.homes, ['dev_h', 'dev_x'], 'dev_c would read an empty list as "waits for its PC"');
  runs(h, 'dev_c', '0.3.40');
  assert.equal(h.h.services.org.get(MARA)?.homes, undefined);
  assert.deepEqual(cleared(h), [{ agentId: MARA, homes: ['dev_h', 'dev_x'] }]);
  await settle();
  assert.equal(c.h.services.org.get(MARA)?.homes, undefined, 'stamped, it reached the other PC');
  h.h.services.org.update(MARA, { homes: ['dev_h'] });
  off();
  clearStoredHomes(h.h.services, h.sync.engine)(); // the next start
  assert.deepEqual(h.h.services.org.get(MARA)?.homes, ['dev_h'], 'once: this list is a choice made since');
});

test('bridge 0.3.40: a PC that was off clears only once the other PC\'s changes are here – its old row never undoes them', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', { homes: ['dev_h', 'dev_c'] });
  const c = pcOf(net, 'dev_c', 'dev_h', { homes: ['dev_h', 'dev_c'] });
  link(h, c);
  await settle();
  net.part(h, c); // dev_c is off
  h.h.services.org.update(MARA, { name: 'Maria' });
  await settle();
  pass(c, 3_600_000); // it starts an hour later, on the new version, knowing dev_h runs it too
  new DevicesRepo(c.h.db).patch('dev_h', { caps: { version: '0.3.40' } });
  const off = clearStoredHomes(c.h.services, c.sync.engine);
  runs(c, 'dev_h', '0.3.40'); // the link is back: dev_h says its version before its rows arrived
  assert.deepEqual(cleared(c), [], 'not before its rows are here');
  net.together(h, c);
  assert.ok(await c.sync.catchUp('dev_h'));
  assert.ok(await h.sync.catchUp('dev_c'));
  await settle();
  assert.equal(cleared(c).length, 1);
  for (const pc of [h, c]) {
    assert.equal(pc.h.services.org.get(MARA)?.name, 'Maria', `${pc.id}: what changed while dev_c was off stays`);
    assert.equal(pc.h.services.org.get(MARA)?.homes, undefined);
  }
  off();
});
test('the lease goes after a minute with nothing due – no "settled" gate; her schedules follow it', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', HOMES);
  const c = pcOf(net, 'dev_c', 'dev_h', HOMES);
  link(h, c);
  const offs = [h.start(), c.start()];
  const daily = c.h.scheduler.create({ ownerId: MARA, kind: 'reminder', title: 'Daily report', spec: { everyMs: 86_400_000 }, payload: {} });
  await settle();
  placeSchedules(c.h.services);
  const due = () => c.h.db.get<{ next_at: number | null }>('SELECT next_at FROM schedules WHERE id = ?', [daily.id])?.next_at ?? null;
  assert.equal(due(), null, 'it fires on H while H holds her lease');
  offline(net, c, 'dev_h'); // she was at work there when the contact broke: the record merges later (kinds/record.ts)
  pass(c, TAKEOVER_MS - 1_000);
  c.timers.fire();
  assert.equal(taken(c).length, 0, 'under a minute: nobody takes it');
  pass(c, 1_000);
  c.timers.fire();
  await settle();
  assert.deepEqual(taken(c).map((entry) => entry.data), [{ agentId: MARA, from: 'dev_h' }], 'C, the smallest online home, holds her lease now');
  assert.equal(homeElsewhere(c.h.services, MARA), undefined);
  assert.notEqual(due(), null, 'her schedule fires where the lease is');
  assert.equal(c.timers.pending.length, 0, 'nothing more to look at');
  for (const off of offs) off();
});
test('part 2: a PC she is not at home on never takes her, even with her whole record', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', { homes: ['dev_h', 'dev_x'] });
  const c = pcOf(net, 'dev_c', 'dev_h', { homes: ['dev_h', 'dev_x'] });
  link(h, c);
  const off = c.start();
  away(net, 'dev_h');
  pass(c, TAKEOVER_MS * 2);
  c.h.wakes.wake({ agentId: MARA, reason: 'manual' });
  await settle();
  assert.equal(taken(c).length, 0);
  assert.equal(c.h.wakes.pending(MARA), 1);
  assert.equal(c.timers.pending.length, 0);
  off();
});

test('identity-sync P9: a communication-only home never takes the lease – B is one, so C goes on with her', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', HOMES);
  const b = pcOf(net, 'dev_b', 'dev_h', HOMES);
  const c = pcOf(net, 'dev_c', 'dev_h', HOMES);
  link(h, b); link(h, c); link(b, c);
  for (const pc of [b, c]) pc.h.db.run(`UPDATE devices SET comm_only = 1 WHERE id = 'dev_b'`); // the flag travels with the devices list
  const offs = [b.start(), c.start()];
  away(net, 'dev_h');
  c.h.wakes.wake({ agentId: MARA, reason: 'manual', note: 'the person wrote on C' });
  await settle();
  pass(b, TAKEOVER_MS);
  pass(c, TAKEOVER_MS);
  c.timers.fire();
  await settle();
  assert.equal(taken(b).length, 0, 'B has the smaller id, but no agent runs on a communication-only device – C hands it nothing');
  assert.deepEqual(taken(c).map((entry) => entry.data), [{ agentId: MARA, from: 'dev_h' }], 'C, the smallest home that may run her, goes on');
  assert.equal(c.h.wakes.pending(MARA), 1, 'her wake runs on C');
  for (const off of offs) off();
});

test('takeover (review H3): the wake sits on C, B has the smaller id – C hands it to B, which goes on with her; never when her PC is her only home', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', HOMES);
  const b = pcOf(net, 'dev_b', 'dev_h', HOMES);
  const c = pcOf(net, 'dev_c', 'dev_h', HOMES);
  link(h, b); link(h, c); link(b, c);
  const offs = [b.start(), c.start()];
  away(net, 'dev_h');
  c.h.wakes.wake({ agentId: MARA, reason: 'manual', note: 'the person wrote on C' });
  await settle();
  assert.equal(c.h.wakes.pending(MARA), 1, 'under a minute it waits on C');
  pass(b, TAKEOVER_MS);
  pass(c, TAKEOVER_MS);
  c.timers.fire();
  await settle();
  assert.equal(taken(c).length, 0, 'C does not take her: B has the smaller id and is online');
  assert.equal(c.h.wakes.pending(MARA), 0, 'C handed the wake to B');
  assert.deepEqual(taken(b).map((entry) => entry.data), [{ agentId: MARA, from: 'dev_h' }], 'B goes on with her');
  assert.ok(b.h.wakeRows().some((wake) => wake.agent_id === MARA && wake.note === 'the person wrote on C'), 'with the wake');
  assert.equal(homeElsewhere(b.h.services, MARA), undefined);
  assert.equal(homeElsewhere(c.h.services, MARA), 'dev_b', 'the row reached C');
  assert.equal(c.timers.pending.length, 0, 'C waits for nothing any more');
  for (const off of offs) off();

  const net2 = new Net(); // her row names her PC only
  const h2 = pcOf(net2, 'dev_h', 'dev_h', { homes: ['dev_h'] });
  const c2 = pcOf(net2, 'dev_c', 'dev_h', { homes: ['dev_h'] });
  link(h2, c2);
  const off2 = c2.start();
  away(net2, 'dev_h');
  pass(c2, TAKEOVER_MS * 2);
  c2.h.wakes.wake({ agentId: MARA, reason: 'manual' });
  await settle();
  assert.equal(taken(c2).length, 0, 'at home on no other PC: she waits for her PC');
  assert.equal(c2.h.wakes.pending(MARA), 1);
  assert.equal(c2.timers.pending.length, 0, 'and nothing looks again');
  off2();
});

test('takeover (review M4): her schedule alone – armed on the PC that goes on with her once her PC is away a minute, not before, not after it is back', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', HOMES);
  const c = pcOf(net, 'dev_c', 'dev_h', HOMES);
  link(h, c);
  const off = c.start();
  const daily = c.h.scheduler.create({ ownerId: MARA, kind: 'reminder', title: 'Daily report', spec: { everyMs: 86_400_000 }, payload: {} });
  await settle();
  placeSchedules(c.h.services);
  const due = () => c.h.db.get<{ next_at: number | null }>('SELECT next_at FROM schedules WHERE id = ?', [daily.id])?.next_at ?? null;
  assert.equal(due(), null, 'it fires on H while H is there');

  away(net, 'dev_h');
  const repo = new DevicesRepo(c.h.db);
  repo.patch('dev_h', { status: 'offline', lastSeenAt: c.h.clock.now() });
  c.h.bus.emit('device.upserted', { ...repo.get('dev_h')!, status: 'offline' });
  assert.equal(due(), null, 'under a minute: not yet');
  pass(c, TAKEOVER_MS);
  c.timers.fire();
  assert.notEqual(due(), null, 'C fires it now: its wake makes C go on with her');
  assert.equal(c.timers.pending.length, 0, 'placed once, nothing more to look at');

  net.pcs.set('dev_h', h);
  repo.patch('dev_h', { status: 'online', lastSeenAt: c.h.clock.now() });
  placeSchedules(c.h.services); // a link that comes up places them again (service.ts)
  assert.notEqual(due(), null, 'H is back: the lease stays with C, so does her schedule');
  off();
});

test('the old PC back: it learns the new PC from the row and ends what it runs; the agent hears once that it stays', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', HOMES);
  const c = pcOf(net, 'dev_c', 'dev_h', HOMES);
  link(h, c);
  const offs = [h.start(), c.start()];
  away(net, 'dev_h');
  pass(c, TAKEOVER_MS);
  c.h.wakes.wake({ agentId: MARA, reason: 'manual' });
  await settle();
  assert.equal(taken(c).length, 1);

  net.pcs.set('dev_h', h); // back
  assert.ok(await c.sync.catchUp('dev_h', undefined));
  await settle();
  assert.equal(homeElsewhere(h.h.services, MARA), 'dev_c', 'H knows she runs on C now');
  assert.deepEqual(h.left, [MARA], 'H ends what it runs of her');
  const record = new DevicesRepo(c.h.db).get('dev_h')!;
  c.h.bus.emit('device.upserted', { ...record, status: 'online' });
  const notes = takeRepairNotes(c.h.services, MARA, 'main');
  assert.equal(notes.length, 2, 'the takeover line and the back line stand together (two kinds)');
  assert.match(notes[0], /^My PC dev_h has not been reachable since/);
  assert.equal(notes[1], 'dev_h is reachable again; I stay on dev_c.');
  c.h.bus.emit('device.upserted', { ...record, status: 'online' });
  assert.deepEqual(takeRepairNotes(c.h.services, MARA, 'main'), [], 'once');
  for (const off of offs) off();
});

test('one spelling for "this PC": an agents row that names this PC\'s own id is stored without one', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h');
  const c = pcOf(net, 'dev_c', 'dev_h');
  link(h, c);
  h.h.services.org.update(MARA, { deviceId: 'dev_c' }); // the move is made on H
  await settle();
  assert.equal(c.h.db.get<{ device_id: string | null }>('SELECT device_id FROM agents WHERE id = ?', [MARA])?.device_id, null, 'C stores it as itself (NULL)');
  assert.equal(homeElsewhere(c.h.services, MARA), undefined);
  assert.equal(homeElsewhere(h.h.services, MARA), 'dev_c');
  await settle();
  assert.equal(net.calls.filter((call) => call.from === 'dev_c' && call.method === 'sync.rows' && JSON.stringify(call.params).includes(MARA)).length, 0, 'no echo back to H');
});

test('part 2: an agent with homes that moves keeps the PC it left as one of them; one that names none stays without a list', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', { homes: ['dev_c'] });
  const c = pcOf(net, 'dev_c', 'dev_h', { homes: ['dev_c'] });
  link(h, c);
  const off = h.start();
  h.h.services.org.update(MARA, { deviceId: 'dev_c' }); // the app's "Works on", made on H
  await settle();
  assert.deepEqual(h.left, [MARA]);
  assert.deepEqual(h.h.services.org.get(MARA)?.homes, ['dev_c', 'dev_h'], 'the set of her homes stays the same');
  await settle();
  assert.deepEqual(c.h.services.org.get(MARA)?.homes, ['dev_c', 'dev_h'], 'and it travels');
  off();

  const net2 = new Net();
  const h2 = pcOf(net2, 'dev_h', 'dev_h');
  const c2 = pcOf(net2, 'dev_c', 'dev_h');
  link(h2, c2);
  const off2 = h2.start();
  h2.h.services.org.update(MARA, { deviceId: 'dev_c' });
  await settle();
  assert.equal(h2.h.services.org.get(MARA)?.homes, undefined);
  off2();
});
