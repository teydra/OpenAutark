// What links a device over the meeting server, and what a device keeps of the words that reach it that way: a row signed by
// a listed device, a removal or a leave signed by one – never the server's word alone. The server is spoken by hand
// (by-hand.ts); each refusal has its control beside it, the same way with the one right signature.
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { connectSecure } from '../../../src/runtime/devices/channel.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { goneText, leaveText, removalText, rowText, type RowBody } from '../../../src/shared/company/index.ts';
import { linkedIds } from '../company/rig.ts';
import { actor, atServer, certOf, mateOf, until, type Actor } from './by-hand.ts';

const REF = 'dev_newcomer0000';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const body = (mate: Actor): RowBody => ({ device: { n: 9, user: 1, kind: 'pc', name: 'Guest', key: mate.pub, ref: REF, addedAt: Date.now() } });

test('a device of the company gets a link only with a row a listed device signed', async (t) => {
  const { dev, meeting, seat } = await atServer(t);
  const mate = await mateOf(dev, meeting, seat);
  const other = await actor();
  const row = body(mate);
  const signed = (who: Actor, by = who.pub) => ({ ...row, by, sig: who.sign(rowText(row, by)) });
  const tries: Array<[string, unknown[] | undefined]> = [
    ['no row', undefined],
    ['a row it signed itself', [signed(mate)]],
    ['a row signed by another unknown key', [signed(other)]],
    ['a row in the device\'s own name with another key\'s signature', [signed(other, dev.company.selfKey)]],
    ['the device\'s own row for itself, shown by another key', [dev.company.rowFor(dev.company.selfKey)].filter(Boolean)],
  ];
  for (const [what, rows] of tries) {
    const tunnel = await seat.tunnel(mate);
    await assert.rejects(connectSecure(tunnel, mate.signer(REF, rows), seat.fp, 6_000), () => true, what);
    tunnel.close();
    await pause(50);
    assert.deepEqual(linkedIds(dev), [], what);
    assert.equal(dev.repo.get(REF), undefined, what);
  }
});

/** The device of REF linked with its row signed by Alpha itself, over the server. */
async function linked(t: TestContext) {
  const all = await atServer(t);
  const mate = await mateOf(all.dev, all.meeting, all.seat);
  const row = JSON.parse(JSON.stringify(all.dev.company.sign(body(mate)))) as unknown;
  const channel = await connectSecure(await all.seat.tunnel(mate), mate.signer(REF, [row]), all.seat.fp, 6_000);
  await until(() => all.dev.repo.get(REF)?.publicKey, (key) => key === mate.pub, 'the new device in the list');
  return { ...all, mate, row, channel };
}

test('control: the same key with the same row, signed by the device itself, is linked', async (t) => {
  const { dev, channel } = await linked(t);
  assert.deepEqual(linkedIds(dev), [REF]);
  channel.close();
});

test('a removed device stays removed, whatever the server shows of it and with the row it once had', async (t) => {
  const { dev, meeting, seat, mate, row, channel } = await linked(t);
  channel.close();
  dev.mesh.revoke(REF);
  await until(() => dev.repo.get(REF)?.status, (status) => status === 'revoked', 'the removal');
  await until(() => meeting.relay.state().online, (list) => !list.includes(mate.fp), 'the removed device gone from the server\'s list');
  seat.present(mate, { cert: certOf(dev, mate) });
  const control = await mateOf(dev, meeting, seat);
  assert.deepEqual(meeting.relay.state().online, [control.fp], 'shown again it is not taken, another device of the company is');
  const tunnel = await seat.tunnel(mate);
  await assert.rejects(connectSecure(tunnel, mate.signer(REF, [row]), seat.fp, 3_000));
  assert.deepEqual([linkedIds(dev), dev.repo.get(REF)?.status], [[], 'revoked']);
});

test('"you were removed" is believed when a device of the company signed it', async (t) => {
  const { dev } = await atServer(t); // takeOwn is what a refusal over a link reaches (mesh.setCompany)
  const stranger = await actor();
  const claim = { key: dev.company.selfKey, at: Date.now() + 1_000, by: stranger.pub };
  const inName = { ...claim, by: dev.company.selfKey };
  const take = (value: unknown) => dev.company.state.takeOwn(dev.numbers, value as Parameters<typeof dev.company.state.takeOwn>[1]);
  assert.equal(await take({ ...claim, sig: stranger.sign(removalText(claim)) }), false, 'signed by an unknown key');
  assert.equal(await take({ ...inName, sig: stranger.sign(removalText(inName)) }), false, 'a listed device named, an unknown key signed');
  assert.equal(await take({ ...inName, sig: b64url(dev.identity.sign(Buffer.from(removalText(inName), 'utf8'))) }), true, 'control: signed by a listed device');
});

test('a "this person left" is kept only when a listed device signed it', async (t) => {
  const { dev, meeting, seat } = await atServer(t);
  const state = () => JSON.stringify([dev.company.relay(), dev.repo.list().map((record) => [record.id, record.status]), dev.company.leaves.list()]);
  const before = state();
  const mate = await mateOf(dev, meeting, seat);
  // The person's real id: with any other the leave is refused for its form, before anyone looks at who signed it.
  const leave = { user: dev.numbers.user(dev.numbers.self()!.user)!.ref, keys: [dev.company.selfKey], at: Date.now(), by: mate.pub };
  const inName = { ...leave, by: dev.company.selfKey };
  const gone = { ref: dev.identity.deviceId, key: dev.company.selfKey, at: Date.now() };
  const carried: unknown[] = [
    { t: 'left', left: { ...leave, sig: mate.sign(leaveText(leave)) }, rows: [], told: [] },
    { t: 'left', left: { ...leave, sig: mate.sign(leaveText(leave)) }, rows: [{ ...body(mate), by: mate.pub, sig: mate.sign(rowText(body(mate), mate.pub)) }], told: [] },
    { t: 'left', left: { ...inName, sig: mate.sign(leaveText(inName)) }, rows: [], told: [] },
    { t: 'left', left: { ...gone, sig: mate.sign(goneText(gone)) }, rows: [], told: [] },
    { t: 'left', left: null, rows: 'x', told: 5 },
  ];
  for (const frame of carried) {
    const tunnel = await seat.tunnel(mate);
    const said: string[] = [];
    tunnel.onMessage((data) => { said.push(Buffer.from(data).toString('utf8')); });
    const closed = new Promise<void>((resolve) => tunnel.onClose(() => resolve()));
    tunnel.send(JSON.stringify(frame));
    await Promise.race([closed, pause(6_000).then(() => { throw new Error('the device kept the tunnel open'); })]);
    assert.deepEqual(said, [], 'no answer, so nothing counts as heard');
    tunnel.close();
    await pause(50);
  }
  assert.equal(state(), before);

  const right = { ...inName, sig: b64url(dev.identity.sign(Buffer.from(leaveText(inName), 'utf8'))) };
  (await seat.tunnel(mate)).send(JSON.stringify({ t: 'left', left: right, rows: [], told: [] }));
  await until(() => dev.company.leaves.list(), (list) => list.length > 0, 'control: the same leave, signed by a listed device');
  assert.deepEqual(dev.company.leaves.list(), [right]);
});

test('broken and oversized frames leave the device running and at the server', async (t) => {
  const faults: unknown[] = [];
  const fault = (error: unknown) => { faults.push(error); };
  process.on('unhandledRejection', fault);
  process.on('uncaughtException', fault);
  t.after(() => { process.off('unhandledRejection', fault); process.off('uncaughtException', fault); });
  const { server, dev, meeting, seat } = await atServer(t);
  const mate = await mateOf(dev, meeting, seat);

  const first: Array<string | Uint8Array> = [
    'null', '[]', '{}', '"hello"', '{"t":"rtc-pc","v":1,"op":"offer"}', '{"t":"rtc-pc","v":1,"op":"offer","sdp":{"a":1}}', '{"t":"left"}',
    '{"t":"hello"}', '{"t":"hello","kind":"phone"}', '{"t":"hello","v":1,"id":5,"pub":[],"eph":{},"n":null,"rows":"x"}',
    JSON.stringify({ t: 'hello', v: 1, id: REF, pub: mate.pub, eph: 'AA', n: 'AA', rows: [null, 1, { device: null }, { device: { key: mate.pub, ref: REF }, by: '', sig: '' }] }),
    '{'.repeat(3_000), 'x'.repeat(200_000), new Uint8Array(70_000),
  ];
  for (const frame of first) (await seat.tunnel(await mateOf(dev, meeting, seat))).send(frame); // its own key each: two tunnels per key is the device's limit
  await until(() => seat.closed.length, (count) => count >= first.length, 'every tunnel with a broken first frame closed by the device', 30_000);

  const control: unknown[] = [
    'null', '[]', '"x"', '{', '{"t":"presence"}', { t: 'presence', online: true, fp: 5, pub: {}, box: [], boxSig: null, addrs: 'x' },
    { t: 'presence', online: true, fp: 'a'.repeat(1_000_000) }, { t: 'presence', online: true, fp: mate.fp, pub: mate.pub, box: mate.box, boxSig: mate.boxSig, addrs: [null, 5, {}, 'x'.repeat(10_000)], cert: seat.hello.cert },
    { t: 'presence', online: true, fp: mate.fp, pub: mate.pub, box: mate.box, boxSig: mate.boxSig, cert: { company: 'x', device: {}, user: -1, key: [], sig: 'y'.repeat(100_000) } },
    { t: 'presence', fp: null, online: false }, { t: 'incoming' }, { t: 'incoming', tid: 'x', from: null, e: 5, es: {} }, { t: 'incoming', tid: -1, from: mate.fp, e: '!!', es: '!!' },
    { t: 'incoming', tid: 2 ** 40, from: mate.fp, e: 'AA', es: 'AA' }, { t: 'closed' }, { t: 'closed', tid: 'x' }, { t: 'pair' }, { t: 'pair', ref: 1, from: 'zz', src: 5, e: 1, c: 2 },
    { t: 'pair', ref: 2, from: mate.fp, src: '0123456789abcdef', e: 'AA', c: 'AA' }, { t: 'pairReply', ref: 'x' }, { t: 'opened', ref: 1 }, { t: 'opened', ref: 1, tid: 'x' },
    { t: 'found', ref: 99, list: 'x' }, { t: 'turn', ref: 0, urls: 5 }, { t: 'error', code: {} }, { t: 'nothing-known' }, '['.repeat(5_000) + ']'.repeat(5_000), JSON.stringify({ t: 'x', big: 'y'.repeat(4_000_000) }),
  ];
  for (const frame of control) seat.send(frame);
  for (const frame of [Buffer.alloc(0), Buffer.alloc(3), Buffer.alloc(5), Buffer.alloc(70_000, 7), Buffer.from([0, 0, 0, 100, 3, 1, 2, 3])]) seat.ws.send(frame, { binary: true });
  seat.send({ t: 'ready', online: [null, 5, { fp: 1 }, { fp: mate.fp, pub: 5 }] });
  seat.send({ t: 'challenge', n: 5 });
  await pause(1_500);

  await until(() => meeting.relay.state().status, (status) => status === 'connected', 'the device at the server again', 40_000);
  const now = server.seats[server.seats.length - 1];
  const answer = await Promise.race([now.pair(mate.fp, { op: 'wellKnown' }), pause(8_000).then(() => 'no answer')]) as { deviceId?: string };
  assert.equal(answer.deviceId, dev.identity.deviceId, 'the device still answers');
  assert.deepEqual(faults.map(String), []);
});
