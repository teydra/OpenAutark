// Ownership safety on synthetic PCs; no live devices or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, FakeTimers } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { homeElsewhere, TAKEOVER_MS } from '../../../src/runtime/devices/sync/home.ts';
import { startMoves } from '../../../src/runtime/agents/move.ts';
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

test('three PCs: a partition never transfers ownership, even if the old holder keeps running', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', HOMES);
  const b = pcOf(net, 'dev_b', 'dev_h', HOMES);
  const c = pcOf(net, 'dev_c', 'dev_h', HOMES);
  link(h, b); link(h, c); link(b, c);
  const offs = [h.start(), b.start(), c.start()];
  offline(net, b, 'dev_h');
  offline(net, c, 'dev_h');
  pass(b, TAKEOVER_MS * 10); pass(c, TAKEOVER_MS * 10);
  b.timers.fire(); c.timers.fire();
  await settle();
  assert.equal(homeElsewhere(h.h.services, MARA), undefined, 'A remains the holder');
  assert.equal(homeElsewhere(b.h.services, MARA), 'dev_h');
  assert.equal(homeElsewhere(c.h.services, MARA), 'dev_h');
  assert.equal(taken(b).length + taken(c).length, 0);
  // Revocation or deletion is not fencing either.
  b.h.db.run("UPDATE devices SET status = 'revoked' WHERE id = 'dev_h'");
  c.h.db.run("DELETE FROM devices WHERE id = 'dev_h'");
  assert.equal(homeElsewhere(b.h.services, MARA), 'dev_h');
  assert.equal(homeElsewhere(c.h.services, MARA), 'dev_h');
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

test('part 2: an agent with homes that moves keeps the PC it left as one of them; one without homes gets none', async () => {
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
