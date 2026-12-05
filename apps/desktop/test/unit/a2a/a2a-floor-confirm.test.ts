// A2A activation gate, Felix review #444 (05.12.2026): the handshake's protocol 4 alone is a claim, not a floor that stands. A PC
// that raised its floor releases a link for the sync, its tools, a takeover and its online status only after the other PC
// answered – on this very link, encrypted and authenticated – that it stored that floor durably. No answer in time, a lower or a
// wrong number, an error because its store failed, a frame that is not from the link's channel: the link stays update-only
// (ping, caps, addresses, bye, system.update). A link that closed and came back starts unconfirmed again. And a PC whose own
// raise did not reach its store makes no A2A request and creates nothing. Without A2A (floor 2) nothing of this applies.
// The rig is the real DeviceMesh over real encrypted channels (devices/mesh-nodes.ts); the PC that answers wrongly is one
// whose `device.floor` handler is replaced, the one that never answers is muted (its channel frames are dropped, its handshake
// goes). Not here: two real linked PCs, an older build, e2e – docs/A2A.md and fix-444/NACHWEIS.md name them.
// Owns: these assertions only. All names are invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { raiseA2aFloor } from '../../../src/runtime/a2a/floor.ts';
import { A2aCore } from '../../../src/runtime/a2a/core.ts';
import { idOf, settle, until, type Node } from '../devices/mesh-nodes.ts';
import { harness } from '../chat/harness.ts';
import { A2A, floorOf, gate, pair, pcs, raise, resetNet, statusAt, updateOnly } from './floor-rig.ts';

const ALL = ['ceo', 'employee', 'employer'] as const;
const storeOf = (node: Node) => node.db.get<{ value: string }>(`SELECT value FROM kv WHERE ns = 'devices' AND key = 'floor'`)?.value;
/** The floor's write fails on `node` (a full disk, a locked file) until `restore()`. */
function breakStore(node: Node, how: 'throws' | 'lies' = 'throws'): () => void {
  const run = node.db.run.bind(node.db);
  node.db.run = ((sql: string, params?: never) => {
    if (/INSERT INTO kv/.test(sql) && (params as unknown as unknown[] | undefined)?.[0] === 'devices') { if (how === 'throws') throw new Error('disk full'); return { changes: 0, lastInsertRowid: 0 }; }
    return run(sql, params);
  }) as typeof node.db.run;
  return () => { node.db.run = run as typeof node.db.run; };
}
/** Two linked PCs of this release, up and fully linked, no floor raised yet. */
async function linked(): Promise<[Node, Node]> {
  resetNet();
  const [a, b] = await pcs({ name: 'Annahme' }, { name: 'Buero' });
  await pair(a, b);
  await until(() => a.mesh.online(idOf(b)) && b.mesh.online(idOf(a)), 'the link');
  return [a, b];
}
/** Fires the retries of both PCs until both release the link – a retry is armed once its confirmation ran out, which a test cannot know the moment of. */
const retried = (a: Node, b: Node, what: string) => until(() => { a.timers.fire(); b.timers.fire(); return a.mesh.online(idOf(b)) && b.mesh.online(idOf(a)); }, what);
/** `a` has raised: its link to `b` is not released – not online, shown offline, only the update goes, its tools and sync are refused. */
async function held(a: Node, b: Node, label: string, answers = true): Promise<void> {
  assert.equal(a.mesh.online(idOf(b)), false, `${label}: not online – no sync, no tools, no takeover`);
  assert.equal(statusAt(a, b), 'offline', `${label}: shown offline`);
  await assert.rejects(a.mesh.call(idOf(b), 'echo', { unit: 'request' }), (error) => error instanceof WorkforceError && error.code === 'unavailable', `${label}: nothing goes to it`);
  if (answers) assert.deepEqual(await a.mesh.call(idOf(b), 'system.update', {}), { ok: true, status: 'downloading' }, `${label}: its update still goes`);
}

test('control – a PC that stored its floor and says so is confirmed: the link is released, both ways, and each PC holds the floor in its store', async () => {
  const [a, b] = await linked();
  assert.equal(raise(a), A2A);
  await until(() => a.mesh.online(idOf(b)) && b.mesh.online(idOf(a)), 'released after the confirmation');
  assert.deepEqual(await a.mesh.call(idOf(b), 'echo', { x: 1 }), { x: 1 });
  assert.deepEqual(await b.mesh.call(idOf(a), 'echo', { y: 1 }), { y: 1 });
  assert.equal(storeOf(a), '4');
  assert.equal(storeOf(b), '4', 'the other PC stored it before it answered');
});

test('no confirmation: a PC that never answers stays update-only; its late answer (the retry) releases it', async () => {
  const [a, b] = await linked();
  b.mute = true; // it hears, it never answers
  assert.equal(raise(a), A2A);
  await held(a, b, 'unanswered', false);
  await settle();
  assert.equal(a.mesh.online(idOf(b)), false, 'after the wait ran out it is still held');
  b.mute = false;
  await retried(a, b, 'released by the late confirmation');
  assert.deepEqual(await a.mesh.call(idOf(b), 'echo', { x: 2 }), { x: 2 });
});

test('an answer that is not "stored, at least this floor" confirms nothing: a lower number, a refusal, no number, an error', async () => {
  const answers: Array<[string, () => Promise<unknown>]> = [
    ['lower number', async () => ({ ok: true, floor: 3 })],
    ['ok false', async () => ({ ok: false, floor: 4 })],
    ['no number', async () => ({ ok: true })],
    ['a text number', async () => ({ ok: true, floor: '4' })],
    ['plain yes', async () => true],
    ['an error', async () => { throw new WorkforceError('unavailable', 'not stored'); }],
  ];
  for (const [label, answer] of answers) {
    const [a, b] = await linked();
    b.mesh.register('device.floor', answer, ALL);
    raise(a);
    await held(a, b, label);
    await settle();
    assert.equal(a.mesh.online(idOf(b)), false, `${label}: still held after its answer arrived`);
  }
});

test('a statement is no confirmation: the other PC calling "device.floor" itself, or a forged or unencrypted frame, releases nothing', async () => {
  const [a, b] = await linked();
  b.mesh.register('device.floor', () => new Promise(() => undefined), ALL); // it never answers A's tell
  raise(a);
  assert.deepEqual(await b.mesh.call(idOf(a), 'device.floor', { floor: A2A, ok: true }), { ok: true, floor: A2A }, 'its own raise is answered');
  await held(a, b, 'its own statement');

  for (const [label, frame] of [
    ['text', JSON.stringify({ id: 1, result: { ok: true, floor: A2A } })],
    ['unencrypted frame', Buffer.from(JSON.stringify({ id: 1, result: { ok: true, floor: A2A } }))],
    ['forged frame', Buffer.alloc(64, 7)],
  ] as Array<[string, string | Buffer]>) {
    const [x, y] = await linked();
    y.mesh.register('device.floor', () => new Promise(() => undefined), ALL);
    raise(x);
    assert.equal(x.mesh.online(idOf(y)), false, `${label}: held before the frame`);
    // the dialer of the link hears "the other PC" – whichever side that is
    (x.forge ?? y.forge)![x.forge ? 'toDialer' : 'toAccepter'](frame);
    await settle();
    assert.equal(x.mesh.online(idOf(y)), false, `${label}: no release by a frame that is not the channel's`);
  }
});

test('the other PC cannot store: it answers with an error, stays held, and its store taking the floor later releases it', async () => {
  const [a, b] = await linked();
  const restore = breakStore(b);
  raise(a);
  await held(a, b, 'peer store failed');
  await settle();
  assert.equal(floorOf(b), A2A, 'it holds the floor in memory – and does not call it stored');
  assert.equal(a.mesh.online(idOf(b)), false);
  assert.equal(b.mesh.online(idOf(a)), false, 'and it does not release the first PC either: that one is not confirmed at its side');
  restore();
  await retried(a, b, 'released once the other PC stored it');
  assert.equal(storeOf(b), '4');
});

test('reconnect: a link that closed and comes back is not confirmed by the old confirmation', async () => {
  const [a, b] = await linked();
  raise(a);
  await until(() => a.mesh.online(idOf(b)) && b.mesh.online(idOf(a)), 'confirmed');
  b.mute = true;
  for (const node of [a, b]) node.silence?.();
  await settle();
  await a.mesh.connect(idOf(b)).catch(() => undefined);
  await b.mesh.connect(idOf(a)).catch(() => undefined);
  await settle();
  await held(a, b, 'link back, not confirmed', false);
  b.mute = false;
  await retried(a, b, 'confirmed on the new link');
});

test('this PC cannot store its own raise: the raise does not count, no request is made, nothing is created, a later store makes it count', async () => {
  const [a] = await pcs({ name: 'Annahme' });
  const restore = breakStore(a);
  assert.ok(raise(a) < A2A, 'a raise that did not reach the store reports that it did not');
  assert.equal(floorOf(a), A2A, 'the floor holds in memory – links are held to it');
  assert.equal(raiseA2aFloor({ devices: a.mesh as never }, 'test'), false, 'the door and the request stay closed');
  const P = { keyId: 'key_erfunden', memberId: 'ext:api:key_erfunden:Probe', label: 'Probe', skills: ['ask'] };
  const send = { message: { messageId: 'm1', role: 'ROLE_USER', parts: [{ text: 'Erfundene Testfrage' }] }, configuration: { returnImmediately: true } };
  const h = harness();
  (h.services as { devices?: unknown }).devices = a.mesh;
  const core = new A2aCore({ services: () => h.services as never, config: () => ({ name: 'Probe', description: '', version: '1', skills: [{ id: 'ask', name: 'Ask', description: '', tags: [] }] }), blockMs: 20, streamMs: 1_000 });
  await assert.rejects(core.call(P as never, 'SendMessage', send), /does not take requests right now/, 'refused');
  assert.equal(h.db.get(`SELECT 1 FROM tasks WHERE source LIKE 'a2a:%'`), undefined, 'no request row');
  assert.equal(h.db.get(`SELECT 1 FROM kv WHERE ns = 'a2a'`), undefined, 'nothing made');
  assert.equal(storeOf(a), undefined);
  restore();
  assert.equal(raiseA2aFloor({ devices: a.mesh as never }, 'test'), true, 'with the store back it counts');
  assert.equal(storeOf(a), '4');
});

test('a write that reports success and stores nothing does not count either; and the floor a restart reads is what the store holds', async () => {
  const [a] = await pcs({ name: 'Annahme' });
  const restore = breakStore(a, 'lies');
  assert.ok(raise(a) < A2A, 'read back: the store does not hold it');
  assert.equal(raiseA2aFloor({ devices: a.mesh as never }, 'test'), false);
  restore();
  assert.equal(raise(a), A2A);
  assert.equal(gate(a).floor?.(), A2A);
  assert.equal(storeOf(a), '4');
});
