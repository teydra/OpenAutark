// The desktop wire's compatibility window: the previous sync.have shape has no caps, and a relay or a reused device
// id must not widen that window. Use the real sync handlers over Net's JSON wire, including range offers and claims.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import { FileRepo } from '../../../src/runtime/store/files.ts';
import { digestOf, DIGEST_METHOD } from '../../../src/runtime/devices/sync/digest.ts';
import { HAVE_METHOD, UNITS_METHOD } from '../../../src/runtime/devices/sync/engine.ts';
import { covers } from '../../../src/runtime/devices/sync/vector.ts';
import type { Wire } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const id = 'task_' + 'd'.repeat(24);
const second = 'task_' + 'e'.repeat(24);
const piece = { fileId: 'a'.repeat(64), name: 'unsent audio.m4a', mime: 'audio/mp4', size: 10 };
const putFile = (pc: Pc, fileId = piece.fileId) => new FileRepo(pc.h.db).insert({ ...piece, id: fileId, createdAt: pc.h.clock.now() });
const metadata = (pc: Pc) => new FileRepo(pc.h.db).get(piece.fileId);
const write = (pc: Pc, input: Parameters<typeof addLine>[1]) => addLine(pc.h.services as Parameters<typeof addLine>[0], input, 'human');
const draft = async (pc: Pc, taskId = id, text = 'Still composing', attachments = [piece]) => {
  const result = await write(pc, { draft: true, clientId: taskId, taskId, text, attachments });
  assert.equal(result.tasks[0].id, taskId);
};
const row = (pc: Pc, taskId = id) => pc.h.db.get<{ notes: string; status: string }>('SELECT notes, status FROM tasks WHERE id = ?', [taskId]);
const wires = (net: Net, target: Pc) => net.calls.filter(({ to, method }) => to === target.id && method === UNITS_METHOD)
  .flatMap(({ params }) => (params as { units: Wire[] }).units);

/** The actual older answer shape: vectors only. Restoring the handler stands for loading a newer PC or phone page. */
function oldHave(pc: Pc): () => void {
  const current = pc.handlers.get(HAVE_METHOD)!;
  pc.handlers.set(HAVE_METHOD, async (params, from) => {
    const { seen, all } = await current(params, from) as { seen: unknown; all: unknown };
    return { seen, all };
  });
  return () => { pc.handlers.set(HAVE_METHOD, current); };
}

async function reconnect(net: Net, a: Pc, b: Pc): Promise<void> {
  net.part(a, b);
  net.together(a, b);
  a.sync.engine.online(b.id);
  b.sync.engine.online(a.id);
  await settle();
  assert.ok(a.sync.engine.steady(b.id));
}

test('a vectors-only PC never gets draft metadata, even on a live push; it gets both at Send', async () => {
  const net = new Net(), a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  oldHave(b);
  link(a, b);
  await settle();
  putFile(a);
  await draft(a);
  const c = a.h.chats.create({ agentIds: [], createdBy: 'human' });
  a.h.chats.send({ conversationId: c.id, authorId: 'human', body: 'Ordinary sync still runs' });
  await settle();
  assert.equal(row(b), undefined);
  assert.equal(b.h.chats.messages(c.id)[0]?.body, 'Ordinary sync still runs');
  assert.ok(!wires(net, b).some((w) => w.id === piece.fileId), 'old PC must not be sent the attachment metadata');
  assert.equal(metadata(b), undefined);
  await write(a, { clientId: id, taskId: id, text: 'Ready to send' });
  await settle();
  assert.equal(row(b)?.status, 'open');
  assert.equal(metadata(b)?.name, piece.name);
});

test('old-PC range bounds, hashes and leaf offers describe only public units, for both tasks and files', async () => {
  const net = new Net(), a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  a.detach();
  b.detach();
  putFile(a);
  await draft(a);
  for (let i = 0; i < 20; i++) {
    await write(a, { clientId: 'public-' + i, text: 'Ordinary task ' + i });
    putFile(a, String(i + 16).padStart(64, '0'));
  }
  await write(b, { clientId: 'other', text: 'Different ordinary task' });
  putFile(b, 'f'.repeat(64));
  await a.restart().engine.stamped;
  await b.restart().engine.stamped;
  b.sync.engine.online = () => {}; // one-way catch-up: B answers ranges without changing A's index
  const cases = [['tasks', id], ['files', piece.fileId]].map(([kind, hidden]) => ({
    kind, hidden, expected: digestOf(a.sync.engine.units.inRange(kind, { lo: '', hi: null }).filter(({ key }) => key !== hidden)),
  }));
  oldHave(b);
  link(a, b);
  await settle();
  assert.ok(a.sync.engine.steady(b.id));
  type Range = [string, string | null, string, unknown[]?];
  for (const { kind, hidden, expected } of cases) {
    const calls = net.calls.filter(({ from, to, method, params }) => from === a.id && to === b.id && method === DIGEST_METHOD && (params as { k: string }).k === kind);
    const ranges = calls.flatMap(({ params }) => (params as { r: Range[] }).r);
    assert.ok(ranges.some((r) => r[3]?.length), 'descended to ' + kind + ' leaf offers');
    assert.equal(ranges[0]?.[2], expected, kind + ' range hash must not count the draft');
    assert.ok(!JSON.stringify(ranges).includes(hidden), kind + ' key kept out of bounds and leaves');
  }
});

test('a replacement phone page without caps does not inherit the previous page’s capability', async () => {
  const net = new Net(), a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b', 0, { kind: 'phone' });
  link(a, b);
  await settle();
  putFile(a);
  await draft(a);
  await settle();
  assert.equal(row(b)?.status, 'draft', 'first page knows drafts');
  oldHave(b);
  await reconnect(net, a, b);
  net.calls.length = 0;
  await draft(a, second, 'What the replacement page must not get', []);
  await settle();
  assert.equal(row(b, second), undefined);
  assert.ok(!wires(net, b).some((w) => w.id === second));
});

test('an old PC’s claim stops below the withheld versions', async () => {
  const net = new Net(), a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  oldHave(b);
  putFile(a);
  await draft(a);
  const stamp = a.sync.engine.units.get('files', piece.fileId)!.v;
  link(a, b);
  await settle();
  assert.ok(!covers(b.sync.engine.own(), stamp), 'its vector does not claim the held-back file');
  const draftStamp = a.sync.engine.units.get('tasks', id)!.v;
  assert.ok(!covers(b.sync.engine.own(), draftStamp), 'nor the held-back draft row');
});

test('an upgraded peer gets even unchanged drafts and files its vector incorrectly covered before', async () => {
  const net = new Net(), a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  const upgrade = oldHave(b);
  putFile(a);
  await draft(a, id, 'Old words');
  link(a, b);
  await settle();
  assert.equal(row(b), undefined);
  // Simulate the already-issued claim from a build that held the row back but did not cut its claim.
  b.sync.engine.vectors.raise(b.device.n, a.sync.engine.own());
  upgrade();
  await reconnect(net, a, b);
  assert.equal(row(b)?.notes, 'Old words');
  assert.equal(metadata(b)?.name, piece.name);
  await draft(a, id, 'Later changes go too');
  await settle();
  assert.equal(row(b)?.notes, 'Later changes go too');
});

test('a relay protects the file even when it arrives before the draft; an old PC cannot pass it on', async () => {
  const net = new Net(), a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b'), c = makePc(net, 'dev_c'), d = makePc(net, 'dev_d');
  oldHave(c);
  net.part(a, c);
  net.part(a, d);
  net.part(b, d);
  link(b, c);
  link(c, d);
  await settle();
  const receive = b.handlers.get(UNITS_METHOD)!;
  let gap = false;
  b.handlers.set(UNITS_METHOD, async (params, from) => {
    if (!gap && from === a.id && (params as { units: Wire[] }).units.some((w) => w.k === 'tasks' && w.id === id)) {
      gap = metadata(b) !== undefined && row(b) === undefined;
      // The relay can flush the file while the next RPC (the draft) is still on its way.
      await b.sync.engine.flush();
    }
    return receive(params, from);
  });
  putFile(a);
  await draft(a);
  link(a, b);
  await settle();
  assert.ok(gap, 'B held the file alone before receiving the draft');
  assert.equal(row(b)?.status, 'draft');
  assert.equal(metadata(b)?.name, piece.name);
  for (const pc of [c, d]) {
    assert.equal(row(pc), undefined);
    assert.ok(!wires(net, pc).some((w) => w.id === id || w.id === piece.fileId), 'no private metadata offered through the relay');
    assert.equal(metadata(pc), undefined);
  }
  await write(b, { clientId: id, taskId: id, text: 'Sent through B' });
  await settle();
  for (const pc of [c, d]) {
    assert.equal(row(pc)?.status, 'open');
    assert.equal(metadata(pc)?.name, piece.name);
  }
});

test('draft support is not writer identity: another CEO gets neither row nor file until Send', async () => {
  const net = new Net();
  const other = net.member('per_other');
  other.role = 'ceo';
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b', 0, { user: other.n });
  link(a, b);
  await settle();
  putFile(a);
  await draft(a);
  await settle();
  assert.equal(row(b), undefined);
  assert.equal(metadata(b), undefined);
  assert.ok(!wires(net, b).some(w => w.id === id || w.id === piece.fileId));
  await write(a, { clientId: id, taskId: id, text: 'Ready to send' });
  await settle();
  assert.equal(row(b)?.status, 'open');
  assert.equal(metadata(b)?.name, piece.name);
});

test('a guest writer’s private row, attachment and removal never travel to the host’s other device', async () => {
  const net = new Net(), host = makePc(net, 'dev_host'), paired = makePc(net, 'dev_paired');
  link(host, paired);
  await settle();
  host.sync.engine.drafts.holdFile(piece.fileId, false);
  putFile(host);
  await addLine(host.h.services as Parameters<typeof addLine>[0],
    { draft: true, clientId: id, taskId: id, text: 'Not the host', attachments: [piece] }, 'per_guest123');
  await settle();
  assert.equal(row(host)?.status, 'draft');
  assert.equal(row(paired), undefined);
  assert.equal(metadata(paired), undefined);
  host.h.tasks.remove(id, 'per_guest123', { drafts: true });
  await settle();
  assert.ok(!wires(net, paired).some(w => w.id === id || w.id === piece.fileId));
});
