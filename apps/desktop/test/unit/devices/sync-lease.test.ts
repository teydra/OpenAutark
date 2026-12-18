// The agent's lease (identity-sync P6c; devices/sync/home.ts, agents/move.ts), on the rig's devices. 17.12.2026 (owner): no
// takeover – an agent whose PC is out of reach, however long, stays on it; its wakes wait, no other PC writes itself as its PC.
// A move by command (agents.update device, the app's "Works on") travels with the row; the PC it names stores itself as none.
// Owns: these assertions only. Never: real timers, network or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { homeElsewhere } from '../../../src/runtime/devices/sync/home.ts';
import { startMoves } from '../../../src/runtime/agents/move.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { MemoryLogger } from '../fakes.ts';
import { RESOURCES } from '../store/helpers.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const MARA = 'ag_mara';

/** A fake PC with the real org (its agents rows travel), a log, a dispatcher whose leave is recorded, and the moves. */
function pcOf(net: Net, id: string, home: string, extra: Partial<Agent> = {}) {
  const pc = makePc(net, id);
  pc.h.services.org = new Org({ db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  const log = new MemoryLogger();
  pc.h.services.log = log;
  const left: string[] = [];
  pc.h.services.dispatcher = { ...pc.h.services.dispatcher, leave: async (agentId: string) => { left.push(agentId); return true; } } as RuntimeServices['dispatcher'];
  new AgentRepo(pc.h.db).save(agent(MARA, 'Mara', { ...(home === id ? {} : { deviceId: home }), ...extra }));
  return Object.assign(pc, { log, left, start: () => startMoves(pc.h.services) });
}

/** `id` is out of reach for `pc`: the mesh says so (device.upserted offline). */
const offline = (net: Net, pc: Pc, id: string) => { net.pcs.delete(id); const repo = new DevicesRepo(pc.h.db); repo.patch(id, { status: 'offline', lastSeenAt: pc.h.clock.now() }); pc.h.bus.emit('device.upserted', { ...repo.get(id)!, status: 'offline' }); };

test('no takeover: her PC out of reach for long, a wake due on another PC she is at home on – she stays on her PC, the wake waits', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', { homes: ['dev_h', 'dev_c'] });
  const c = pcOf(net, 'dev_c', 'dev_h', { homes: ['dev_h', 'dev_c'] });
  link(h, c);
  const offs = [h.start(), c.start()];
  offline(net, c, 'dev_h');
  c.h.wakes.wake({ agentId: MARA, reason: 'manual', note: 'the weekly report' });
  await settle();
  for (let i = 0; i < 10; i++) { c.h.clock.advance(60_000); c.h.bus.emit('device.upserted', { ...new DevicesRepo(c.h.db).get('dev_h')!, status: 'offline' }); await settle(); }
  assert.equal(homeElsewhere(c.h.services, MARA), 'dev_h', 'she still runs on H');
  assert.equal(c.h.services.org.get(MARA)?.deviceId, 'dev_h', 'C never wrote itself as her PC');
  assert.equal(c.h.wakes.pending(MARA), 1, 'the wake waits for H');
  assert.deepEqual(c.left, [], 'nothing left C');
  assert.deepEqual(takeRepairNotes(c.h.services, MARA, 'main'), [], 'no move line on C');
  assert.equal(c.log.entries.filter((entry) => /lease|takeover/.test(entry.message)).length, 0, 'no takeover logged');
  for (const off of offs) off();
});

test('a move by command while her PC is out of reach: agents.update device on C moves her there at once, she reads that H cannot be reached, her wake runs on C', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h');
  const c = pcOf(net, 'dev_c', 'dev_h');
  link(h, c);
  const off = c.start();
  offline(net, c, 'dev_h');
  c.h.wakes.wake({ agentId: MARA, reason: 'manual', note: 'the weekly report' });
  await settle();
  const lead = agent('ag_lead', 'Lead');
  new AgentRepo(c.h.db).save(lead);
  const list = c.h.services.devices.list; // the rig's list has no PC numbers: each PC gets its number on the net
  c.h.services.devices.list = () => list().map((device) => ({ ...device, n: net.devices.get(device.id)?.n }));
  const update = agentTools.find((tool) => tool.name === 'agents.update')!;
  const ctx = { agent: lead, services: c.h.services, runId: 'run_c', mode: 'manager', signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
  const out = await update.run({ agentId: MARA, device: c.device.n } as never, ctx);
  assert.match(JSON.stringify(out.content), /\\"ok\\":true/, JSON.stringify(out.content));
  await settle();
  assert.equal(homeElsewhere(c.h.services, MARA), undefined, 'she runs on C now');
  assert.equal(c.h.wakes.pending(MARA), 1, 'her waiting wake runs here');
  assert.match(takeRepairNotes(c.h.services, MARA, 'main').join('\n'), /moved from .+; .+ cannot be reached now – what I did there arrives once it is back\./);
  off();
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

test('part 2 (18.12.2026): a move leaves the agent\'s homes as they were – the PC it left is not added back; one that names none stays without a list', async () => {
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', { homes: ['dev_c'] });
  const c = pcOf(net, 'dev_c', 'dev_h', { homes: ['dev_c'] });
  link(h, c);
  const off = h.start();
  h.h.services.org.update(MARA, { deviceId: 'dev_c' }); // the app's "Works on", made on H
  await settle();
  assert.deepEqual(h.left, [MARA]);
  assert.deepEqual(h.h.services.org.get(MARA)?.homes, ['dev_c'], 'her homes stay as set');
  await settle();
  assert.deepEqual(c.h.services.org.get(MARA)?.homes, ['dev_c'], 'on both PCs');
  assert.equal(homeElsewhere(c.h.services, MARA), undefined, 'and she runs on C');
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

test('an agents row whose homes are null, or that has none (an older PC), is written: null is no homes, a missing list changes none', () => {
  const agents = TABLE.get('agents')!;
  const net = new Net();
  const h = pcOf(net, 'dev_h', 'dev_h', { homes: ['dev_h', 'dev_c'] });
  const c = pcOf(net, 'dev_c', 'dev_h', { homes: ['dev_h', 'dev_c'] });
  link(h, c);
  const { homes: _homes, ...older } = readRow(h.h.services, agents, MARA, 'dev_h')!;
  const homes = () => new AgentRepo(c.h.db).get(MARA)?.homes;
  const write = (row: Record<string, unknown>) => agents.write!(row, { s: c.h.services, first: false }, true);
  const newer = Number(older.updated_at) + 1;

  write({ ...older, name: 'Mara B.', updated_at: newer });
  assert.equal(new AgentRepo(c.h.db).get(MARA)?.name, 'Mara B.');
  assert.deepEqual(homes(), ['dev_h', 'dev_c']);
  write({ ...older }); // the older profile: the row here is kept
  assert.deepEqual(homes(), ['dev_h', 'dev_c']);
  write({ ...older, homes: null, updated_at: newer });
  assert.equal(homes(), undefined);
  write({ ...older, homes: null }); // older profile, null homes
  assert.equal(homes(), undefined);
});
