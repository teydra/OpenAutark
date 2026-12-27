// Requests to join a person's devices (23.12.2026): what is passed on between the two, the few places a device has for them,
// and that neither one address nor many can keep the person's own new device out for good.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settle, type Client } from './clients.ts';
import { ask, online, person, server } from './people.ts';

const E = 'ZXBoZW1lcmFs';
const request = (to: string, more: object = {}) => ({ t: 'ask', to, e: E, c: 'aGVsbG8', ...more });
const count = (client: Client, type: string) => client.frames.filter((frame) => frame.t === type).length;

/** A person's device online, and `from` to come from any address. */
async function home(limits: object = {}) {
  const world = await server({ limits });
  const me = person();
  const pc = await online(world.from, '203.0.113.1', me.first, me.proof);
  return { ...world, me, pc, to: me.first.fp };
}

test('a request and what the two say reach the other side as they are; the end reaches it once', async (t) => {
  const { relay, from, pc, to } = await home();
  t.after(() => relay.close());
  const phone = await from('198.51.100.1');
  const { id } = await ask(phone, request(to));
  assert.deepEqual(await pc.next('ask'), { t: 'ask', id, from: phone.fp, e: E, c: 'aGVsbG8' });
  pc.send({ t: 'say', id, c: 'b25l' });
  assert.deepEqual(await phone.next('say'), { t: 'say', id, c: 'b25l' });
  phone.send({ t: 'say', id, c: 'dHdv' });
  assert.deepEqual(await pc.next('say'), { t: 'say', id, c: 'dHdv' });

  const stranger = await from('198.51.100.2');
  stranger.send({ t: 'say', id, c: 'bm8' });
  stranger.send({ t: 'end', id });
  await settle();
  assert.equal(count(pc, 'say') + count(pc, 'end') + count(phone, 'end'), 0, 'a third one has no part in it');

  pc.send({ t: 'end', id, code: 'declined' });
  assert.deepEqual(await phone.next('end'), { t: 'end', id, code: 'declined' });
  phone.send({ t: 'say', id, c: 'bGF0ZQ' });
  await settle();
  assert.equal(count(pc, 'say') + count(phone, 'error'), 0, 'a word after the end is no error');
});

test('fifty requests from one address: they hold one place, the device is not told, and my own new device gets in', async (t) => {
  const { relay, from, pc, to } = await home({ asksPerMinute: 1000 });
  t.after(() => relay.close());
  let yes = 0;
  for (let index = 0; index < 50; index++) {
    const answer = await ask(await from('2001:db8:1:4201::1'.replace('01::', `${(index % 32 + 16).toString(16)}::`)), request(to));
    if (answer.t === 'asked') yes++; else assert.deepEqual(answer, { t: 'error', code: 'same_address' });
  }
  assert.equal(yes, 1);
  assert.equal((await ask(await from('198.51.100.1'), request(to))).t, 'asked');
  await settle();
  assert.deepEqual([count(pc, 'ask'), count(pc, 'full')], [2, 0]);
});

test('both places taken: the next one is refused, the device hears of every one, and a scan still gets through', async (t) => {
  const { relay, from, pc, to } = await home();
  t.after(() => relay.close());
  const strangers = [await from('198.51.100.1'), await from('198.51.100.2')];
  const ids: number[] = [];
  for (const stranger of strangers) ids.push((await ask(stranger, request(to))).id);
  const mine = await from('192.0.2.1');
  assert.deepEqual(await ask(mine, request(to)), { t: 'error', code: 'full' });
  assert.deepEqual(await ask(mine, request(to)), { t: 'error', code: 'full' });
  for (let told = 0; told < 2; told++) assert.deepEqual(await pc.next('full'), { t: 'full' }, 'without who or where');
  await settle();
  assert.equal(count(pc, 'full'), 0, 'once for each');
  assert.equal(count(pc, 'ask'), 2, 'none of the two was pushed out');

  const scan = await ask(mine, request(to, { scanned: true }));
  assert.equal(scan.t, 'asked');
  assert.equal((await pc.next('ask', (frame) => frame.id === scan.id)).scanned, true);

  strangers[0].send({ t: 'end', id: ids[0] });
  await pc.next('end', (frame) => frame.id === ids[0]);
  assert.equal((await ask(mine, request(to))).t, 'asked', 'a place is free again');
  assert.equal((await ask(await from('192.0.2.2'), request(to))).code, 'full');
  await pc.next('full');
});

test('both places taken, and the next one shares its address with one of them: refused like any other, and the device hears of it', async (t) => {
  const { relay, from, pc, to } = await home();
  t.after(() => relay.close());
  const held = await from('198.51.100.1');
  const first = await ask(held, request(to));
  await ask(await from('198.51.100.2'), request(to));
  const mine = await from('198.51.100.1');
  assert.deepEqual(await ask(mine, request(to)), { t: 'error', code: 'full' });
  assert.deepEqual(await pc.next('full'), { t: 'full' });
  // The place beside the one of its own address is free again: its own code, and not a word to the device.
  held.send({ t: 'end', id: first.id });
  await pc.next('end');
  assert.equal((await ask(mine, request(to))).t, 'asked');
  mine.send({ t: 'end', id: (await pc.next('ask', (frame) => frame.from === mine.fp)).id });
  await pc.next('end');
  assert.deepEqual(await ask(await from('198.51.100.2'), request(to)), { t: 'error', code: 'same_address' });
  await settle();
  assert.equal(count(pc, 'full'), 0);
  assert.equal((await ask(await from('198.51.100.2'), request(to, { scanned: true }))).t, 'asked', 'a scan takes no place');
});

test('places that change hands one after the other: the device still hears of a request that is refused later', async (t) => {
  const { relay, from, pc, to } = await home();
  t.after(() => relay.close());
  let last = 0;
  const hold = async () => {
    const client = await from(`198.51.100.${++last}`);
    return { client, id: (await ask(client, request(to))).id };
  };
  const held = [await hold(), await hold()];
  assert.equal((await ask(await from('192.0.2.1'), request(to))).code, 'full');
  await pc.next('full');
  for (let place = 0; place < 2; place++) { // the device never holds none
    held[place].client.send({ t: 'end', id: held[place].id });
    await pc.next('end', (frame) => frame.id === held[place].id);
    held[place] = await hold();
    assert.ok(held[place].id);
  }
  assert.equal((await ask(await from('192.0.2.2'), request(to))).code, 'full');
  await pc.next('full'); // from here on its five minutes count anew
});
test('"New numbers": a new request takes the place of its own old one, never of another', async (t) => {
  const { relay, from, pc, to } = await home();
  t.after(() => relay.close());
  const stranger = await from('198.51.100.1');
  const his = await ask(stranger, request(to));
  const phone = await from('192.0.2.1');
  const first = await ask(phone, request(to));
  const second = await ask(phone, request(to));
  assert.deepEqual([his.t, first.t, second.t], ['asked', 'asked', 'asked']);
  assert.deepEqual(await pc.next('end'), { t: 'end', id: first.id, code: 'replaced' });
  await settle();
  assert.equal(count(pc, 'end') + count(stranger, 'end') + count(pc, 'full'), 0);
});

test('who may be asked: a device that answers for a number; a scan reaches it also when it is not listed', async (t) => {
  const { relay, from, pc, to } = await home();
  t.after(() => relay.close());
  const phone = await from('198.51.100.1');
  const plain = await from('203.0.113.9', undefined, { findable: true });
  for (const other of [plain.fp, 'f'.repeat(64), phone.fp]) assert.equal((await ask(phone, request(other, { scanned: true }))).code, 'unavailable');
  assert.equal((await ask(phone, { t: 'pair', to, e: E, c: 'Yw' })).code, 'unavailable', 'the old request does not reach it');
  pc.send({ t: 'update', peers: [], findable: false });
  await settle();
  assert.equal((await ask(phone, request(to))).code, 'unavailable');
  assert.equal((await ask(phone, request(to, { scanned: true }))).t, 'asked');
  for (const bad of [{ to: 'x' }, { e: '' }, { c: 'not base64!' }, { c: 'a'.repeat(15_001) }]) assert.equal((await ask(phone, { ...request(to), ...bad })).code, 'bad_request');
});

test('a request ends with its time, with either side, and when the device takes another number', async (t) => {
  const { relay, from, pc, to } = await home({ askMs: 150 });
  t.after(() => relay.close());
  const phone = await from('198.51.100.1');
  const late = await ask(phone, request(to));
  for (const side of [phone, pc]) assert.deepEqual(await side.next('end'), { t: 'end', id: late.id, code: 'timeout' });

  const gone = await ask(phone, request(to));
  phone.ws.close();
  assert.deepEqual(await pc.next('end'), { t: 'end', id: gone.id, code: 'unavailable' });

  const other = await from('198.51.100.2');
  const old = await ask(other, request(to));
  const next = person();
  const proof = { root: next.root.pub, links: [{ pub: pc.pub, sig: next.root.sign(`wf-person-open-v1|${next.root.pub}|${pc.pub}`) }] };
  await ask(pc, { t: 'take', person: proof });
  assert.equal((await ask(pc, { t: 'have', person: proof })).yes, true);
  assert.deepEqual(await other.next('end'), { t: 'end', id: old.id, code: 'unavailable' });
});

test('limits: requests per address and minute, and words, few of them before the device said anything', async (t) => {
  const { relay, clock, from, pc, to } = await home({ asksPerMinute: 3 });
  t.after(() => relay.close());
  const phone = await from('198.51.100.1');
  for (let index = 0; index < 3; index++) await ask(phone, request(to));
  const held = await ask(await from('198.51.100.1'), request(to, { scanned: true }));
  assert.deepEqual([held.code, held.wait], ['blocked', 60]);
  clock.now += 60_000;

  const pushy = await ask(phone, request(to));
  for (let index = 0; index < 5; index++) phone.send({ t: 'say', id: pushy.id, c: 'eA' });
  assert.equal((await phone.next('end', (frame) => frame.id === pushy.id)).code, 'limit');
  await pc.next('end', (frame) => frame.id === pushy.id);
  assert.equal(count(pc, 'say'), 4);

  const long = await ask(phone, request(to));
  pc.send({ t: 'say', id: long.id, c: 'eA' });
  await phone.next('say');
  for (let index = 0; index < 65; index++) phone.send({ t: 'say', id: long.id, c: 'eA' });
  assert.equal((await phone.next('end', (frame) => frame.id === long.id)).code, 'limit');
  assert.equal(count(pc, 'say'), 4 + 64);
});
