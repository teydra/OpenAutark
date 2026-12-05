// A2A activation gate (Felix #441, 05.12.2026): no Autark from before A2A ever gets a foreign agent's request. A PC that holds
// A2A or is about to raises its version floor to 4 for good (devices/mesh.ts raiseFloor, a2a/floor.ts); a linked PC below –
// the release before A2A (protocol 3), one that names no version, one that was offline, one paired later, one installed back
// to an older build – then links for its update only, in both directions, and the PCs at 4 hear the raised floor first on
// their link, before anything else from that PC. Without A2A nothing changes: a PC of the release before links fully.
// The rig is the real DeviceMesh over real encrypted channels (devices/mesh-nodes.ts): the handshake's `p` is what a PC of
// that protocol sends; the PC playing the older release runs this code with its floor never raised, which is what the older
// release does on its side (devices/floor.ts at 2). Not here: two real linked PCs, a real older build, the sync engine on top
// of the mesh (it reaches other PCs only through DeviceService.call, which this refuses), the e2e suite.
// Owns: these assertions only. All names are invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { LINK_PROTOCOL } from '../../../src/shared/api/protocol.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { DeviceMesh } from '../../../src/runtime/devices/mesh.ts';
import { idOf, makeNode, nodes, settle, until, type Node } from '../devices/mesh-nodes.ts';
import { silentLog } from '../devices/fakes.ts';
import { agent, harness } from '../chat/harness.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { A2aCore } from '../../../src/runtime/a2a/core.ts';

const A2A = 4; // devices/floor.ts A2A_FLOOR, spelled out so this file loads on a head without the gate
type Gate = { raiseFloor?(floor: number, why: string): number; floor?(): number };
const gate = (node: Node) => node.mesh as unknown as Gate;
/** Raises `node`'s floor as a2a/floor.ts does – the mesh must be able to (red on a head without the gate, by assertion). */
function raise(node: Node, floor = A2A): number {
  const mesh = gate(node);
  assert.equal(typeof mesh.raiseFloor, 'function', 'the mesh can raise its version floor (A2A activation gate)');
  return mesh.raiseFloor!(floor, 'test');
}
const floorOf = (node: Node) => gate(node).floor?.() ?? 2;
const statusAt = (node: Node, other: Node) => node.mesh.list().find((device) => device.id === idOf(other))?.status;
const isOutdated = (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && /older than this PC links with/.test(error.message);
const isTooOld = (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && /links only with an Autark of its release or newer/.test(error.message);
let net = 0;

/** Fresh PCs (none linked yet); `protocol` 3 plays the release before A2A, `old` one that names no version at all. */
async function pcs(...specs: Array<{ name: string; protocol?: number; old?: boolean }>): Promise<Node[]> {
  if (net === 0) nodes.clear();
  const out: Node[] = [];
  for (const spec of specs) {
    const node = await makeNode(spec.name, `http://10.9.${++net}.1:47811`);
    if (spec.protocol !== undefined) node.protocol = spec.protocol;
    if (spec.old) node.old = true;
    node.mesh.updateSelf({ caps: { version: spec.old ? '0.3.21' : spec.protocol === 3 ? '0.3.29' : '0.3.30' } });
    node.mesh.register('echo', async (params) => params, ['ceo']);
    node.mesh.register('system.update', async () => ({ ok: true, status: 'downloading' }), ['ceo'], { floor: true });
    out.push(node);
  }
  return out;
}
/** `x` accepted `y`'s connect request; `y` dials (devices/mesh-nodes.ts linkedPair). */
async function pair(x: Node, y: Node): Promise<void> {
  x.mesh.add(y.mesh.selfInfo(), { side: 'inviter' });
  y.mesh.add(x.mesh.selfInfo(), { side: 'joiner' });
  await settle();
  for (const node of [x, y]) node.clock.advance(60_000); // an older pairing (its first minute: mesh-race.test.ts)
}
/** Both directions refused on an update-only link; the update still goes. */
async function updateOnly(raised: Node, older: Node, label: string): Promise<void> {
  assert.equal(raised.mesh.online(idOf(older)), false, `${label}: not online here – no sync, no tools, no takeover`);
  assert.equal(statusAt(raised, older), 'offline', `${label}: shown offline`);
  await assert.rejects(raised.mesh.call(idOf(older), 'echo', { unit: 'request' }), isOutdated, `${label}: nothing goes to it`);
  await assert.rejects(older.mesh.call(idOf(raised), 'echo', { unit: 'pull' }), isTooOld, `${label}: nothing it asks for is answered`);
  assert.deepEqual(await raised.mesh.call(idOf(older), 'system.update', {}), { ok: true, status: 'downloading' }, `${label}: its update still goes`);
}

test('control – without A2A nothing changes: the release before (3) links fully with this one, both ways', async () => {
  net = 0;
  const [b, c] = await pcs({ name: 'Buero' }, { name: 'Alt', protocol: 3 });
  await pair(b, c);
  await until(() => b.mesh.online(idOf(c)) && c.mesh.online(idOf(b)), 'the link');
  assert.deepEqual(await b.mesh.call(idOf(c), 'echo', { x: 1 }), { x: 1 });
  assert.deepEqual(await c.mesh.call(idOf(b), 'echo', { y: 1 }), { y: 1 });
  assert.equal(floorOf(b), 2, 'no floor raised without A2A');
  assert.equal(LINK_PROTOCOL, A2A, 'this code names protocol 4 – a PC of this release passes a raised floor');
});

test('raised before the link: the release before, and a PC that names no version, link for their update only; a PC of this release links fully and raises its own', async () => {
  net = 0;
  const [a, b, c, d] = await pcs({ name: 'Annahme' }, { name: 'Buero' }, { name: 'Alt', protocol: 3 }, { name: 'Uralt', old: true });
  assert.equal(raise(a), A2A);
  await pair(a, c);
  await updateOnly(a, c, 'protocol 3');
  await pair(a, d);
  await updateOnly(a, d, 'no version');
  await pair(a, b);
  await until(() => a.mesh.online(idOf(b)), 'the full link');
  assert.deepEqual(await a.mesh.call(idOf(b), 'echo', { z: 1 }), { z: 1 }, 'a PC of this release: a full link');
  await until(() => floorOf(b) === A2A, 'the floor told along the link');
});

test('raised while linked: a live link to the release before turns update-only at once, both ways; a link at 4 stays and is told', async () => {
  net = 0;
  const [a, b, c] = await pcs({ name: 'Annahme' }, { name: 'Buero' }, { name: 'Alt', protocol: 3 });
  await pair(a, c);
  await pair(a, b);
  await until(() => a.mesh.online(idOf(c)) && a.mesh.online(idOf(b)), 'both links');
  raise(a);
  assert.equal(a.mesh.online(idOf(c)), false, 'at once, before any await: the next unit of the sync finds it not online');
  await updateOnly(a, c, 'live link');
  assert.equal(a.mesh.online(idOf(b)), true, 'the PC of this release stays linked');
  await until(() => floorOf(b) === A2A, 'the floor told');
});

test('order: a PC of this release raises its floor before the first call from a raised PC reaches it – also when that call starts on the link-up event, and on a link that was up before the raise', async () => {
  net = 0;
  const [a, b, c] = await pcs({ name: 'Annahme' }, { name: 'Buero' }, { name: 'Alt', protocol: 3 });
  await pair(b, c); // the office PC already syncs fully with the older PC
  await until(() => b.mesh.online(idOf(c)) && c.mesh.online(idOf(b)), 'B–C');
  const seen: Array<{ floor: number; olderOnline: boolean }> = [];
  b.mesh.register('probe', async () => { seen.push({ floor: floorOf(b), olderOnline: b.mesh.online(idOf(c)) }); return { ok: true }; }, ['ceo']);
  raise(a);
  // As the sync does: its link-up starts on the 'device.upserted' event of the link coming online.
  const off = a.bus.on('device.upserted', (device) => { if (device.id === idOf(b) && device.status === 'online' && !seen.length) void a.mesh.call(idOf(b), 'probe', {}).catch(() => undefined); });
  await pair(a, b);
  await until(() => seen.length > 0, 'the first call');
  off();
  assert.deepEqual(seen[0], { floor: A2A, olderOnline: false }, 'B raised its floor (and dropped C to update-only) before A\'s first call ran');
  await updateOnly(b, c, 'B forwards nothing to the older PC');

  // A link that was up before the raise: the told floor goes before the next call.
  net = 0;
  const [x, y] = await pcs({ name: 'Annahme2' }, { name: 'Buero2' });
  await pair(x, y);
  await until(() => x.mesh.online(idOf(y)), 'X–Y');
  const floors: number[] = [];
  y.mesh.register('probe', async () => { floors.push(floorOf(y)); return { ok: true }; }, ['ceo']);
  raise(x);
  await x.mesh.call(idOf(y), 'probe', {});
  assert.deepEqual(floors, [A2A]);
});

test('offline and later: an older PC that was off when the floor rose, one paired afterwards, and a PC installed back to the release before all link for their update only', async () => {
  net = 0;
  const [a, b, c] = await pcs({ name: 'Annahme' }, { name: 'Buero' }, { name: 'Alt', protocol: 3 });
  await pair(a, c);
  await pair(a, b);
  await until(() => a.mesh.online(idOf(c)) && a.mesh.online(idOf(b)), 'links');
  c.down = true;
  c.silence?.(); a.silence?.(); // C goes away
  await settle();
  raise(a);
  c.down = false;
  await a.mesh.connect(idOf(c)).catch(() => undefined);
  await settle();
  await updateOnly(a, c, 'back from offline');

  const [late] = await pcs({ name: 'Neu-Alt', protocol: 3 });
  await pair(a, late);
  await updateOnly(a, late, 'paired after the raise');

  // B was at 4 and is installed back to the release before: its next link names 3.
  b.protocol = 3;
  for (const node of [a, b]) node.silence?.();
  await settle();
  await a.mesh.connect(idOf(b)).catch(() => undefined);
  await b.mesh.connect(idOf(a)).catch(() => undefined);
  await settle();
  await updateOnly(a, b, 'installed back');
});

test('the raised floor lasts, is never lowered, a store that cannot be read counts as raised, and a told floor is bounded by this code', async () => {
  net = 0;
  const [a, b] = await pcs({ name: 'Annahme' }, { name: 'Buero' });
  raise(a);
  assert.equal(raise(a, 2), A2A, 'never lowered');
  const again = new DeviceMesh({ db: a.db, identity: a.identity, clock: a.clock, log: silentLog, bus: new Bus(), timers: a.timers, dial: async () => { throw new Error('offline'); } }) as unknown as Gate;
  assert.equal(again.floor?.(), A2A, 'after a restart: from kv');
  a.db.run(`UPDATE kv SET value = 'x' WHERE ns = 'devices' AND key = 'floor'`);
  const broken = new DeviceMesh({ db: a.db, identity: a.identity, clock: a.clock, log: silentLog, bus: new Bus(), timers: a.timers, dial: async () => { throw new Error('offline'); } }) as unknown as Gate;
  assert.equal(broken.floor?.(), LINK_PROTOCOL, 'an unreadable value: raised to this code\'s own protocol (fail-closed)');
  assert.equal(raise(b, 99), LINK_PROTOCOL, 'a floor above this code would cut its own release off: bounded');
});

test('a2a/floor.ts: what counts as holding A2A, and the door stays closed when the floor cannot be raised', async () => {
  const floor = await import('../../../src/runtime/a2a/floor.ts').catch(() => undefined);
  assert.ok(floor, 'a2a/floor.ts exists');
  const { holdsA2a, raiseA2aFloor, raiseFloorAtStart } = floor;
  const h = harness();
  assert.equal(holdsA2a({ db: h.db }), false, 'a PC without A2A');
  assert.equal(holdsA2a({ db: h.db, settings: { get: () => ({ a2a: { inbound: true } }) } as never }), true, 'the switch on');
  assert.equal(holdsA2a({ db: h.db, settings: { get: () => { throw new Error('unreadable'); } } as never }), true, 'settings that cannot be read');
  assert.equal(holdsA2a({ db: { get: () => { throw new Error('locked'); } } as never }), true, 'a store that cannot be read');
  const marked = harness();
  new AgentRepo(marked.db).save(agent('ag_annahme', 'A2A-Annahme', { template: 'a2a-intake', createdAt: 1 }));
  assert.equal(holdsA2a({ db: marked.db }), true, 'an agent with the intake mark (synced here)');
  const withTask = harness();
  const task = withTask.tasks.create({ title: 'Erfundene Anfrage', assigneeKind: 'human', createdBy: SYSTEM_ID });
  withTask.db.run('UPDATE tasks SET source = ? WHERE id = ?', ['a2a:key_erfunden', task.id]);
  assert.equal(holdsA2a({ db: withTask.db }), true, 'a foreign agent\'s request (synced here)');
  const withKv = harness();
  withKv.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)', ['a2a', 'held:ag_x', '1', 1]);
  assert.equal(holdsA2a({ db: withKv.db }), true, 'a former holder in the A2A kv');

  assert.equal(raiseA2aFloor({}, 'test'), true, 'no device service: no linked PC can exist');
  assert.equal(raiseA2aFloor({ devices: { online: () => false } as never }, 'test'), false, 'a device service that cannot raise: closed');
  assert.equal(raiseA2aFloor({ devices: { raiseFloor: () => { throw new Error('x'); } } as never }, 'test'), false, 'a raise that fails: closed');
  assert.equal(raiseA2aFloor({ devices: { raiseFloor: () => 2 } as never }, 'test'), false, 'a floor that did not rise: closed');
  net = 0;
  const [pc] = await pcs({ name: 'Start' });
  assert.equal(raiseFloorAtStart({ db: withKv.db, devices: pc.mesh }), true, 'a PC that holds A2A raises at its start');
  assert.equal(floorOf(pc), A2A);
  const [plain] = await pcs({ name: 'Ohne' });
  assert.equal(raiseFloorAtStart({ db: h.db, devices: plain.mesh }), false, 'one that does not, does not');
  assert.equal(floorOf(plain), 2);
});

test('installed back on its own data: an Autark from before A2A (schema 128, v0.3.29) finds data of this release newer than itself and opens nothing', async () => {
  const { migrate, SCHEMA_VERSION } = await import('../../../src/runtime/db/migrate.ts');
  const PRE_A2A_SCHEMA = 128; // git show v0.3.29:apps/desktop/src/runtime/db/migrate.ts – its check: from > SCHEMA_VERSION throws
  assert.ok(SCHEMA_VERSION > PRE_A2A_SCHEMA, 'a schema step above the release before A2A');
  const h = harness(); // migrated by this code, as a PC of this release is
  const stored = Number(h.db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)?.value);
  assert.ok(stored > PRE_A2A_SCHEMA, 'the data names a schema the release before refuses ("newer than this app") – also as a backup or repair copy');
  assert.deepEqual(migrate(h.db), { from: SCHEMA_VERSION, to: SCHEMA_VERSION }, 'this release opens its own data again');
});

test('core: no request is made – no task, no room, no intake agent – unless the floor stands; with a mesh it is raised before the first row', async () => {
  const P = { keyId: 'key_erfunden', memberId: 'ext:api:key_erfunden:Probe', label: 'Probe', skills: ['ask'] };
  const send = { message: { messageId: 'm1', role: 'ROLE_USER', parts: [{ text: 'Erfundene Testfrage' }] }, configuration: { returnImmediately: true } };
  const config = () => ({ name: 'Probe', description: '', version: '1', skills: [{ id: 'ask', name: 'Ask', description: '', tags: [] }] });
  const closed = harness();
  (closed.services as { devices?: unknown }).devices = { online: () => false }; // a device service that cannot raise its floor
  const shut = new A2aCore({ services: () => closed.services as never, config, blockMs: 20, streamMs: 1_000 });
  await assert.rejects(shut.call(P as never, 'SendMessage', send), /does not take requests right now/, 'refused');
  assert.equal(closed.db.get(`SELECT 1 FROM tasks WHERE source LIKE 'a2a:%'`), undefined, 'no request row');
  assert.equal(closed.db.get(`SELECT 1 FROM kv WHERE ns = 'a2a'`), undefined, 'no intake agent made');

  net = 0;
  const [pc] = await pcs({ name: 'Annahme' });
  const open = harness();
  open.org.add(agent('ag_annahme', 'A2A-Annahme', { template: 'a2a-intake' })); // the rig's Org makes no agent: the intake agent is there
  open.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)', ['a2a', 'intake', 'ag_annahme', 1]);
  (open.services as { devices?: unknown }).devices = pc.mesh;
  const core = new A2aCore({ services: () => open.services as never, config, blockMs: 20, streamMs: 1_000 });
  await core.call(P as never, 'SendMessage', send);
  assert.ok(open.db.get(`SELECT 1 FROM tasks WHERE source LIKE 'a2a:%'`), 'the request is made');
  assert.equal(floorOf(pc), A2A, 'and the floor stood before it');
});
