// Only the answer over the last four digits opens the way for the new device (remote/join.ts wait): an "accepted" without it
// ends the request for good, also when the right one would follow. A wrong one changed on the road costs one of the three
// tries, and the person types again. And `proved`, which no MAC covers, opens nothing by itself: taken away or added on the
// road, the new device ends with nothing stored.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAST_DIGITS_WRONG as LAST_FOUR, endedThere, notFinished } from '../../../src/runtime/remote/typed-code.ts';
import type { Body } from './phone.ts';
import { acceptOn, linkedIds, settle } from './rig.ts';
import { kinds, pair, request, untouched } from './typed-pair.ts';


/** The first answer over the last four, bent on the road. */
const firstBent = async (bend: (reply: Body) => Body) => {
  let bent = 0;
  const all = await pair({ got: (reply) => (reply.status === 'typed' && bent++ === 0 ? bend(reply) : reply) });
  const row = await all.ask();
  await acceptOn(all.at, row.id);
  await settle(20);
  assert.equal(bent, 1, 'one answer came, and it was the bent one');
  assert.ok(!all.sent.some((body) => 'proved' in body));
  untouched(all.fresh);
  assert.deepEqual(linkedIds(all.at), []);
  return { ...all, row };
};

test('an "accepted" without it first, the right one ready behind it: the new device does not ask again', async () => {
  const { fresh, sent } = await firstBent(({ typed: _typed, ...rest }) => ({ ...rest, status: 'accepted' }));
  assert.deepEqual([request(fresh).status, request(fresh).reason], ['failed', LAST_FOUR]);
  assert.deepEqual(kinds(sent), ['remote1', 'remote2', 'remoteName', 'remote3', 'remoteCancel']);
});

test('a wrong one first: the same code is typed once more, and the right answer is taken then', async () => {
  const { at, fresh, row } = await firstBent((reply) => ({ ...reply, typed: 'A'.repeat(43) }));
  assert.deepEqual([request(fresh).status, at.remote.state().incoming[0]?.left], ['waiting', 2]);
  await acceptOn(at, row.id);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
});

test('`proved` taken away on the road: no answer goes out, neither side stores anything, and both hear that it ended', async () => {
  let taken = 0;
  const { at, fresh, sent, got, ask } = await pair({ sent: (body) => {
    if (!('proved' in body)) return body;
    taken++;
    const { proved: _proved, ...rest } = body;
    return rest;
  } });
  await acceptOn(at, (await ask()).id);
  await settle(20);
  assert.ok(taken > 0, 'the new device had said it');
  assert.ok(!got.some((reply) => reply.status === 'accepted' || 'grant' in reply || 'parts' in reply));
  assert.deepEqual([request(fresh).status, request(fresh).reason], ['expired', 'Nobody accepted it in time.']);
  assert.deepEqual([taken, kinds(sent).at(-1)], [1, 'remoteCancel'], 'a second "typed" ends it, and the other device is told');
  untouched(fresh);
  assert.deepEqual([linkedIds(at), at.remote.state().incoming, at.notes], [[], [], [endedThere('Beta')]]);
});

test('an answer it does not know ends the request, and the other device is told', async () => {
  const { at, fresh, sent, ask } = await pair({ got: (reply, body) => (body.kind === 'remote3' ? { ok: true, status: 'later' } : reply) });
  await acceptOn(at, (await ask()).id); // the other device answers once its person has typed the code
  await settle(20);
  assert.deepEqual([request(fresh).status, kinds(sent).at(-1)], ['expired', 'remoteCancel']);
  untouched(fresh);
  assert.deepEqual([linkedIds(at), at.remote.state().incoming, at.notes], [[], [], [endedThere('Beta')]], 'its row goes at once');
});

test('`proved` added on the road: the new device does not take the answer that comes too early, and the person in the company hears of the row it left', async () => {
  const { at, fresh, sent, got, ask } = await pair({ sent: (body) => (body.kind === 'remote3' ? { ...body, proved: true } : body) });
  await acceptOn(at, (await ask()).id);
  await settle(20);
  assert.ok(got.some((reply) => reply.status === 'accepted'), 'the answer came');
  assert.deepEqual([request(fresh).status, request(fresh).reason], ['failed', LAST_FOUR]);
  assert.equal(kinds(sent).at(-1), 'remoteCancel');
  untouched(fresh);
  assert.deepEqual(at.notes.at(-1), notFinished('Beta'));
});
