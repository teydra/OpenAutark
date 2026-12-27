// Wrong last four digits are typed again (remote/typed-code.ts foundWrong and judgeTyped, requests.ts reopen, join.ts wait): the new
// device keeps its request and says so, the same row shows again on the other one with the tries left, and nothing is added
// before the right ones. Three wrong codes per request in all, first or last four; each answer counts for its own try only, and
// the new device keeps its own count.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOT_ACCEPTED } from '../../../src/runtime/remote/join-parts.ts';
import { LAST_DIGITS_WRONG as LAST_FOUR, endedThere, thirdWrong } from '../../../src/runtime/remote/typed-code.ts';
import { ask as askPhone, type Body } from './phone.ts';
import { acceptOn, linkedIds, settle, type Dev } from './rig.ts';
import { failure, kinds, pair, request, untouched, wrongFor } from './typed-pair.ts';

const rows = (dev: Dev) => dev.remote.state().incoming;
const phonesOf = (dev: Dev) => dev.repo.list({ kinds: ['phone'] }).length;
/** The code with its last four typed wrong, and with its first four typed wrong. */
const lastWrong = (code: string) => code.slice(0, 4) + wrongFor(code.slice(4));
const firstWrong = (code: string) => wrongFor(code);
/** Types `code` into the row at `at`, and lets the two devices talk. */
const type = async (at: Dev, id: string, code: string) => { await at.remote.decide(id, true, { code }); await settle(20); };

test('the last four typed wrong and then right: one row, one notice, one device, and nothing of it before the right ones', async () => {
  const { at, fresh, sent, ask } = await pair();
  const row = await ask();
  const { code } = request(fresh);
  await type(at, row.id, lastWrong(code));
  assert.deepEqual([request(fresh).status, request(fresh).code], ['waiting', code], 'the same digits stay on its screen');
  assert.deepEqual(rows(at).map((open) => [open.id, open.left]), [[row.id, 2]], 'the same row, once');
  assert.deepEqual([linkedIds(at), at.notes, at.shown.length, at.joined], [[], [], 1, []]);
  assert.equal(at.numbers.deviceByKey(fresh.company.selfKey), undefined);
  untouched(fresh);

  await type(at, row.id, code);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
  assert.deepEqual([linkedIds(fresh), linkedIds(at)], [[at.identity.deviceId], [fresh.identity.deviceId]]);
  assert.deepEqual([rows(at), at.shown.length, at.notes.map((note) => note.title)], [[], 1, ['Beta is now in the company']]);
  const waits = sent.filter((body) => body.kind === 'remote3');
  assert.deepEqual(waits.map((body) => ['again' in body, 'proved' in body]), [[false, false], [true, false], [false, true]]);
  assert.ok(!kinds(sent).includes('remoteCancel'));
});

test('the last four typed wrong three times: the new device ends it, and neither side keeps anything', async () => {
  const { at, fresh, sent, ask } = await pair();
  const row = await ask();
  const { code } = request(fresh);
  for (const left of [2, 1]) {
    await type(at, row.id, lastWrong(code));
    assert.deepEqual([request(fresh).status, rows(at)[0]?.left], ['waiting', left]);
  }
  await type(at, row.id, lastWrong(code));
  assert.deepEqual([request(fresh).status, request(fresh).reason, kinds(sent).at(-1)], ['failed', LAST_FOUR, 'remoteCancel']);
  assert.ok(!sent.some((body) => 'proved' in body));
  untouched(fresh);
  assert.deepEqual([linkedIds(at), rows(at), at.notes, at.shown.length], [[], [], [endedThere('Beta')], 1]);
});

test('first and last four are one count of three, in any order', async () => {
  const one = await pair();
  const row = await one.ask();
  const { code } = request(one.fresh);
  assert.throws(() => one.at.remote.decide(row.id, true, { code: firstWrong(code) }), failure('forbidden', /2 tries left/));
  await type(one.at, row.id, lastWrong(code));
  assert.equal(rows(one.at)[0]!.left, 1);
  assert.throws(() => one.at.remote.decide(row.id, true, { code: firstWrong(code) }), failure('forbidden', /third wrong code/));
  await settle(20);

  const two = await pair();
  const other = await two.ask();
  const shown = request(two.fresh).code;
  for (const left of [2, 1]) {
    assert.throws(() => two.at.remote.decide(other.id, true, { code: firstWrong(shown) }), failure('forbidden', /left/));
    assert.equal(rows(two.at)[0]!.left, left);
  }
  await type(two.at, other.id, lastWrong(shown));

  for (const { at, fresh } of [one, two]) {
    assert.deepEqual([request(fresh).status, request(fresh).reason], ['declined', NOT_ACCEPTED]);
    untouched(fresh);
    assert.deepEqual([linkedIds(at), rows(at), at.notes], [[], [], [thirdWrong('Beta')]]);
  }
});

test('after a wrong try only the right last four open the way: an "accepted" without them ends the request', async () => {
  let typed = 0;
  const { at, fresh, sent, ask } = await pair({ got: (reply) => {
    if (reply.status !== 'typed' || typed++ === 0) return reply;
    const { typed: _typed, ...rest } = reply;
    return { ...rest, status: 'accepted' };
  } });
  const row = await ask();
  const { code } = request(fresh);
  await type(at, row.id, lastWrong(code));
  assert.equal(request(fresh).status, 'waiting');
  await type(at, row.id, code);
  assert.deepEqual([typed, request(fresh).status, request(fresh).reason, kinds(sent).at(-1)], [2, 'failed', LAST_FOUR, 'remoteCancel']);
  untouched(fresh);
  assert.deepEqual(linkedIds(at), []);
});

test('the answer to a try that comes a second time costs the new device none', async () => {
  const { at, fresh, ask } = await pair();
  const road = fresh.via!;
  let first: Body | undefined;
  let repeated = 0;
  fresh.via = async (address, body) => {
    if (first && repeated++ === 0) return first;
    const reply = await road(address, body);
    if (reply.status === 'typed') first ??= reply;
    return reply;
  };
  const row = await ask();
  const { code } = request(fresh);
  await type(at, row.id, lastWrong(code));
  assert.deepEqual([repeated, request(fresh).status, rows(at)], [1, 'waiting', []], 'it waits a moment and asks again');
  for (const { fn, ms } of [...fresh.timers.pending.values()]) if (ms === 3_000) fn();
  await settle();
  assert.equal(rows(at)[0]?.left, 2);
  await type(at, row.id, lastWrong(code));
  assert.equal(rows(at)[0]?.left, 1, 'both sides still count the same');
  await type(at, row.id, code);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
});

test('the new device believes no count but its own: a device that answers wrong again and again gets three', async () => {
  const answered = async (tryOf: (n: number) => unknown) => {
    const { at, fresh, sent, ask } = await pair({ got: (reply, body) => reply });
    const road = fresh.via!;
    let n = 0;
    fresh.via = async (address, body) => (body.kind === 'remote3' && n < 9 ? (sent.push(body), { ok: true, status: 'typed', try: tryOf(++n), typed: 'A'.repeat(43) }) : road(address, body));
    await ask();
    await settle(20);
    untouched(fresh);
    assert.deepEqual(linkedIds(at), []);
    return [n, request(fresh).status, sent.some((body) => 'proved' in body)];
  };
  assert.deepEqual(await answered((n) => n), [3, 'failed', false]);
  assert.deepEqual(await answered(() => 1), [2, 'waiting', false], 'a second answer for the first try is not looked at');
  assert.deepEqual(await answered(() => undefined), [1, 'failed', false], 'an answer without a number is the only one');
});

test('a device of the company that numbers no tries: right ones join, wrong ones end the request as before', async () => {
  const older = { got: ({ try: _try, ...reply }: Body) => reply };
  const right = await pair(older);
  await acceptOn(right.at, (await right.ask()).id);
  await settle(20);
  assert.equal(request(right.fresh).status, 'accepted', request(right.fresh).reason);

  const wrong = await pair(older);
  const row = await wrong.ask();
  await type(wrong.at, row.id, lastWrong(request(wrong.fresh).code));
  assert.deepEqual([request(wrong.fresh).status, request(wrong.fresh).reason, kinds(wrong.sent).at(-1)], ['failed', LAST_FOUR, 'remoteCancel']);
  untouched(wrong.fresh);
  assert.deepEqual([linkedIds(wrong.at), rows(wrong.at), wrong.at.notes], [[], [], [endedThere('Beta')]]);
});

test('requests turned off after the Accept: the row does not come back', async () => {
  const { at, fresh, ask } = await pair({ got: (reply) => { if (reply.status === 'typed') at.findable = false; return reply; } });
  const row = await ask();
  await type(at, row.id, lastWrong(request(fresh).code));
  assert.deepEqual([rows(at), linkedIds(at), at.notes], [[], [], []]);
  assert.deepEqual([request(fresh).status, request(fresh).reason], ['declined', NOT_ACCEPTED]);
  untouched(fresh);
});

test('a row that comes back late still leaves a minute to type', async () => {
  // Accept itself extends the deadline. The return trip must give the person a full minute again.
  const { at, fresh, ask } = await pair({ sent: (body) => {
    if (body.again !== undefined) at.clock.advance(15_000);
    return body;
  } });
  const row = await ask();
  at.clock.advance(row.expiresAt - at.clock.now() - 1_000);
  await type(at, row.id, lastWrong(request(fresh).code));
  assert.ok(rows(at)[0]!.expiresAt - at.clock.now() >= 60_000, String(rows(at)[0]!.expiresAt - at.clock.now()));
});

test('wrong tries near the end give the new device time as well: a call lost after the first end does not end the request', async () => {
  const { at, fresh, ask } = await pair();
  const row = await ask();
  const { code } = request(fresh);
  const pass = (ms: number) => { for (const dev of [at, fresh]) dev.clock.advance(ms); };
  pass(row.expiresAt - at.clock.now() - 1_000);
  await type(at, row.id, lastWrong(code));
  pass(50_000);
  const road = fresh.via!;
  let lost = 0;
  fresh.via = async (address, body) => { // its word about the second wrong one gets lost, 20 s later
    if (body.again === undefined || lost++ > 0) return road(address, body);
    pass(20_000);
    throw new Error('The connection ended.');
  };
  await type(at, row.id, lastWrong(code));
  assert.deepEqual([lost, request(fresh).status, rows(at)], [1, 'waiting', []], request(fresh).reason);
  for (const { fn, ms } of [...fresh.timers.pending.values()]) if (ms === 1_000) fn(); // PACE.link, the first pause
  await settle(20);
  assert.equal(rows(at)[0]?.left, 1, 'said once more, the row is back');
  await type(at, row.id, code);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
});

test('a phone says that the last four were wrong: said twice, late or for another try it costs nothing more', async () => {
  const { at } = await pair({}, { realNumbers: true });
  const phone = await askPhone(at, { name: 'Jamie', new: true }, false, undefined, { digits: 8 });
  const { id } = rows(at)[0]!;
  const shape = (answer: Body) => [answer.status, answer.try, answer.typed];
  at.remote.decide(id, true, { code: `${phone.code}1111` });
  assert.deepEqual(shape(await phone.wait()), ['typed', 1, await phone.typed('1111')]);
  for (const other of [await phone.again(2), { again: 'A'.repeat(43) }, { again: 1 }]) {
    assert.deepEqual(shape(await phone.wait(undefined, other)), ['typed', 1, await phone.typed('1111')], 'not about this try');
  }
  assert.deepEqual(rows(at), []);

  const twice = [phone.wait(undefined, await phone.again(1)), phone.wait(undefined, await phone.again(1))];
  await settle();
  assert.equal(rows(at)[0]?.left, 2);
  at.remote.decide(id, true, { code: `${phone.code}2222` });
  const second = ['typed', 2, await phone.typed('2222', 2)];
  assert.deepEqual((await Promise.all(twice)).map(shape), [second, second]);
  assert.deepEqual(shape(await phone.wait(undefined, await phone.again(1))), second, 'the first one, late');
  assert.equal(phonesOf(at), 0);

  const last = phone.wait(undefined, await phone.again(2));
  await settle();
  assert.equal(rows(at)[0]?.left, 1);
  at.remote.decide(id, true, { code: `${phone.code}3333` });
  assert.deepEqual(shape(await last), ['typed', 3, await phone.typed('3333', 3)]);
  assert.equal((await phone.wait(undefined, { proved: true })).status, 'accepted');
  assert.equal((await phone.wait(undefined, await phone.again(3))).status, 'accepted', 'once proven it stays');
  assert.deepEqual([phonesOf(at), rows(at), at.shown.length], [1, [], 1]);
});

test('typed on another device of the company: the row comes back there too, with the tries left', async () => {
  const { world, at: a, fresh: b, ask } = await pair();
  await acceptOn(a, (await ask(a.company.ids().myId!)).id);
  await settle(20);
  b.findable = false;
  b.remote.refresh();
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, a.company.ids().companyId!, 'Cid');
  await settle();
  const { id } = rows(a)[0]!;
  const { code } = request(c);
  assert.deepEqual([rows(b)[0]?.id, rows(b)[0]?.left], [id, undefined]);
  await type(b, id, lastWrong(code));
  assert.deepEqual([rows(a)[0]?.left, rows(b)[0]?.left, b.shown.length], [2, 2, 0]);
  assert.throws(() => a.remote.decide(id, true, { code: firstWrong(code) }), failure('forbidden', /1 try left/));
  await settle();
  assert.equal(rows(b)[0]?.left, 1, 'a wrong first four shows there as well');
  await type(b, id, code);
  assert.equal(request(c).status, 'accepted', request(c).reason);
});
