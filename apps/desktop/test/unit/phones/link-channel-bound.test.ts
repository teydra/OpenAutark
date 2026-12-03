// Countertest for the phone link (Juri #192/#193, 03.12.2026, local experiment – no CI): a call of this PC to a phone belongs
// to the channel it went out on. Ordering of Juri's native repro: the list call went out on the older channel, a second channel
// of the same phone came up (its control reply arrives), and the older channel closed before the page's reply was sent.
// Expected: only that channel's call ends (LINK_DROPPED, once, at once), the call on the surviving channel is untouched and
// answered, the link stays up, and nothing is sent again (the phone's handlers run once per call). Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { link, pairedPhone, pc, settle, until, PHONE_ID } from './rig.ts';

test('an older channel closing ends only the calls it carried – the survivor\'s call is answered, nothing is replayed', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);

  const seen: Array<{ channel: string; params: unknown }> = [];
  const held: Array<() => void> = [];
  const handlers = (channel: string) => ({
    'sync.units': (params: unknown) => { seen.push({ channel, params }); return new Promise<string>((resolve) => held.push(() => resolve(`answer from ${channel}`))); },
    ping: () => `pong from ${channel}`,
  });

  const older = await link(desk, handset, handlers('A'));
  const lost = desk.links.call(PHONE_ID, 'sync.units', { n: 'x' });
  const lostOutcome = lost.then((value) => ({ value }), (error: Error) => ({ error }));
  await until(() => seen.length === 1, 'the call reached the older channel');

  const newer = await link(desk, handset, handlers('B')); // a second way of the same phone; the link stays the one link
  assert.equal(desk.links.devices().length, 1);
  assert.equal(await newer.call('test.who').then(() => 'control reply'), 'control reply', 'the control reply on the newer channel arrives');
  const survivor = desk.links.call(PHONE_ID, 'sync.units', { n: 'y' });
  await until(() => seen.length === 2, 'the call reached the newer channel');
  assert.equal(seen[1].channel, 'B', 'a call goes on the newest channel');

  const changes: Array<[string, boolean]> = [];
  desk.links.onChange((id, online) => changes.push([id, online]));
  older.channel.close(); // before the page's reply for the first call was sent

  const ended = await Promise.race([lostOutcome, settle(500).then(() => 'still waiting' as const)]);
  assert.notEqual(ended, 'still waiting', 'the call of the closed channel ends when its channel does, not at its 120 s deadline');
  assert.match(String((ended as { error?: Error }).error?.message), /link dropped/, 'it ends with LINK_DROPPED – once');
  assert.equal(desk.links.online(PHONE_ID), true, 'the survivor keeps the link up');
  assert.deepEqual(changes, [], 'no offline/online flip');

  let survivorSettled = false;
  void survivor.then(() => { survivorSettled = true; }, () => { survivorSettled = true; });
  await settle(60);
  assert.equal(survivorSettled, false, 'the survivor\'s call is still waiting');
  held[1]();
  assert.equal(await survivor, 'answer from B', 'and is answered on its channel');
  assert.equal(await desk.links.call(PHONE_ID, 'ping', {}), 'pong from B', 'new calls go on the survivor');

  await settle(60);
  assert.deepEqual(seen.map((entry) => `${entry.channel}:${(entry.params as { n: string }).n}`), ['A:x', 'B:y'], 'no replay: the lost call was not sent again on the survivor');
});

test('the last channel closing still ends every call that waits (nothing hangs on a link that is gone)', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const hold = () => new Promise<string>(() => undefined);
  const a = await link(desk, handset, { slow: hold });
  const b = await link(desk, handset, { slow: hold });
  const first = desk.links.call(PHONE_ID, 'slow', {}).catch((error: Error) => error);
  const second = desk.links.call(PHONE_ID, 'slow', {}).catch((error: Error) => error);
  await settle(30);
  a.channel.close();
  b.channel.close();
  for (const outcome of await Promise.all([first, second])) assert.match(String((outcome as Error).message), /link dropped/);
  await until(() => !desk.links.online(PHONE_ID), 'offline');
});
