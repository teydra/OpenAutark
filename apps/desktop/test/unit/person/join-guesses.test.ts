// Against which requests the two digits are tried, and how often, also after one was refused that may be the person's own.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OPEN_MS } from '../../../src/runtime/person/join/words.ts';
import { asks, comes, ended, first, guesses, holds, someKey, talks, types, word, type Asker, type DeskRig } from './join-rig.ts';
import { until } from './homes.ts';
import { pc } from './pcs.ts';

const [NEAR, NEXT_DOOR] = ['192.168.1.66', '192.168.1.67'];
const MINUTE = 60_000;

/** Both places of the server are held, and one more was refused. */
async function crowded(rig: DeskRig): Promise<Asker[]> {
  const held = [await asks(rig, { digits: '11' }), await asks(rig, { digits: '12' })];
  await holds(rig, 2);
  assert.equal(await ended(await asks(rig, { digits: '47' })), 'full');
  return held;
}
async function letGo(rig: DeskRig, held: Asker[]): Promise<void> {
  for (const one of held) one.talk.end('cancelled');
  await holds(rig, 0);
}
/** More at once than the desk even opens. */
async function flood(rig: DeskRig, address?: string): Promise<void> {
  let over = 0;
  for (let i = 0; i < 80; i++) {
    const [mine, theirs] = talks();
    mine.hear({ word: () => {}, end: () => { over++; } });
    rig.desk.hear({ talk: theirs, e: someKey(), c: 'x', ...(address === undefined ? {} : { address }) });
  }
  await until('all of them are over', () => over === 80);
}

test('places of the server that were let go and taken again: the refusal still counts, and the digits go to nobody', async (t) => {
  const rig = await first(t);
  const stranger = await pc(t, 'stranger');
  await letGo(rig, await crowded(rig));
  const { asker } = await comes(stranger, rig, { digits: '47' });
  const other = await asks(rig, { digits: '48' });
  await holds(rig, 2);
  assert.equal(rig.desk.state()?.full, true);
  assert.deepEqual(await types(rig, '47'), { no: 'full' });
  assert.deepEqual([asker, other].map(guesses), [0, 0]);
  assert.deepEqual([asker, other].map(({ over }) => over), [false, false], 'and that was no entry');
});

test('a refusal at the server counts for five minutes after the last one, whether anything is held or not', async (t) => {
  const rig = await first(t);
  await letGo(rig, await crowded(rig));
  rig.time.run(3 * MINUTE);
  await letGo(rig, await crowded(rig));
  rig.time.run(OPEN_MS - 1);
  const phone = await pc(t, 'phone');
  const { asker, in: come } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  assert.deepEqual(await types(rig, '47'), { no: 'full' }, 'the last one counts, not the first');
  assert.equal(guesses(asker), 0);
  rig.time.run(1);
  assert.equal(rig.desk.state()?.full, undefined);
  assert.equal((await types(rig, '47', come) as { ok?: true }).ok, true);
});

test('what the server itself refused counts the same, also when it came before anything was held', async (t) => {
  const rig = await first(t);
  rig.desk.full();
  const stranger = await asks(rig, { digits: '47' });
  await holds(rig, 1);
  assert.equal(rig.desk.state()?.full, true);
  assert.deepEqual(await types(rig, '47'), { no: 'full' });
  assert.equal(guesses(stranger), 0);
});

test('a refusal on the own network leaves nobody out: the request the server holds is tried too, and the screen says nothing', async (t) => {
  const rig = await first(t);
  const [stranger, phone] = [await pc(t, 'stranger'), await pc(t, 'phone')];
  const own = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  await comes(stranger, rig, { digits: '47', address: NEAR });
  await holds(rig, 2);
  assert.equal(await ended(await asks(rig, { address: NEXT_DOOR })), 'full');
  assert.equal(rig.desk.state()?.full, undefined);
  assert.deepEqual(await rig.desk.enter('47'), { no: 'two' });
  assert.equal(guesses(own.asker), 1);
});

test('and with a wrong guess beside it the own device is the one that comes in', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const own = await comes(phone, rig, { digits: '47' });
  const wrong = await asks(rig, { digits: '48', address: NEAR });
  void word(wrong, 'answer').then(() => wrong.talk.end());
  await holds(rig, 2);
  assert.equal(await ended(await asks(rig, { address: NEXT_DOOR })), 'full');
  assert.equal((await types(rig, '47', own.in) as { key?: string }).key, phone.me);
});

test('refused at the server and on the own network: the digits go to nobody, until one of the two is five minutes old', async (t) => {
  const rig = await first(t);
  const [phone, near] = [await pc(t, 'phone'), NEAR];
  await letGo(rig, [await asks(rig, { address: near })].concat(await crowdedBeside(rig)));
  rig.time.run(1 * MINUTE);
  await crowded(rig); // the refusal at the server is a minute younger
  const { asker, in: come } = await comes(phone, rig, { digits: '47', address: near });
  await holds(rig, 3);
  assert.deepEqual(await types(rig, '47'), { no: 'full' });
  assert.equal(guesses(asker), 0);
  rig.time.run(4 * MINUTE);
  assert.equal(rig.desk.state()?.full, true);
  assert.equal((await types(rig, '47', come) as { key?: string }).key, phone.me, 'the own network is free of doubt again');
});
/** The near place is held; both of the server's too, and one more was refused at each. */
async function crowdedBeside(rig: DeskRig): Promise<Asker[]> {
  await holds(rig, 1);
  assert.equal(await ended(await asks(rig, { address: NEXT_DOOR })), 'full');
  const held = [await asks(rig, { digits: '11' }), await asks(rig, { digits: '12' })];
  await holds(rig, 3);
  assert.equal(await ended(await asks(rig, { digits: '47' })), 'full');
  return held;
}

test('a device that asks twice on the own network is one device: its second request leaves no doubt about the first', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { in: come } = await comes(phone, rig, { digits: '47', address: NEAR });
  await holds(rig, 1);
  assert.equal(await ended(await asks(rig, { address: NEAR })), 'full');
  rig.desk.full(); // and the server's places are taken
  assert.equal((await types(rig, '47', come) as { key?: string }).key, phone.me);
});

test('a flood counts where it comes from: from the own network it takes nothing from the server\'s requests', async (t) => {
  const rig = await first(t);
  await flood(rig, NEAR);
  const one = await asks(rig, { digits: '11' });
  await holds(rig, 1);
  assert.equal(rig.desk.state()?.full, undefined);
  await flood(rig);
  assert.equal(rig.desk.state()?.full, true);
  assert.deepEqual(await types(rig, '47'), { no: 'full' });
  assert.equal(guesses(one), 0);
});

test('a desk that ends leaves nothing running', async (t) => {
  const rig = await first(t);
  await asks(rig, { address: NEAR });
  await crowdedBeside(rig);
  rig.desk.stop();
  assert.equal(rig.time.waiting(), 0);
});
