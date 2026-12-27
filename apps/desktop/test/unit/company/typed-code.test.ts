// The code a new device shows is typed on the device that lets it in (remote/typed-code.ts, requests.ts decide, join.ts wait).
// Nine typed digits: eight digits, the exchange's four and four the new device made itself. The device in the company takes
// it by the first four and says the last four back; wrong ones are typed again (typed-again.test.ts). Before that the new device has told what a request holds, also the name its
// person typed; until the four were right it says nothing more, opens no answer and stores nothing, and the company stores
// nothing either. A QR code names the company: four digits are enough.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeLink } from '../../../src/shared/company/index.ts';
import { NOT_ACCEPTED } from '../../../src/runtime/remote/join-parts.ts';
import { LAST_DIGITS_WRONG as LAST_FOUR } from '../../../src/runtime/remote/typed-code.ts';
import { ask as askPhone } from './phone.ts';
import { acceptOn, linkedIds, settle, type Dev } from './rig.ts';
import { failure, kinds, leaves, pair, request, untouched, wrongFor } from './typed-pair.ts';


const NOT_ITS_DIGITS = { title: 'Beta was not added', body: 'It ended the request before it was added. If the last 4 digits were typed wrong, ask again there.' };
const THREE_TIMES = { title: 'Beta was declined', body: 'The code was typed wrong three times. Ask again there.' };
const phonesOf = (dev: Dev) => dev.repo.list({ kinds: ['phone'] }).length;

test('nine typed digits: the new device shows eight, they are typed on the other one, and both are linked', async () => {
  const { at, fresh, sent, got, log, ask } = await pair();
  const row = await ask();
  const { code, types, check, status } = request(fresh);
  assert.match(code, /^\d{8}$/);
  assert.deepEqual([types, check, status], [true, undefined, 'waiting']);
  assert.deepEqual([got[0]!.types, sent[1]!.digits, row.types, row.digits], [true, 8, true, 8]);
  assert.deepEqual(kinds(sent), ['remote1', 'remote2', 'remoteName', 'remote3']);

  const last = code.slice(4);
  assert.ok(![...leaves(sent), ...leaves(log), ...leaves(fresh.db.all('SELECT * FROM kv'))].includes(last), 'its own four stay on its screen');
  const there = [...leaves(at.remote.state()), ...leaves(at.shown), ...leaves(at.db.all('SELECT * FROM kv'))];
  assert.ok(!there.includes(code.slice(0, 4)) && !there.includes(code), 'the other device names no code');

  at.remote.decide(row.id, true, { code: ` ${code.slice(0, 4)} ${last} ` });
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
  assert.equal(fresh.company.keys.pub(), at.company.keys.pub());
  assert.deepEqual([linkedIds(fresh), linkedIds(at)], [[at.identity.deviceId], [fresh.identity.deviceId]]);
  assert.deepEqual(at.notes.map((note) => note.title), ['Beta is now in the company']);
});

test('after Accept the last four come back first: no answer, no word about the device and nothing stored before they were right', async () => {
  const steps: unknown[] = [];
  let there: () => number = () => -1;
  const { at, fresh, sent, ask } = await pair({ got: (reply, body) => {
    if (body.kind === 'remote3') steps.push([reply.status, body.proved === true, 'grant' in reply, there()]);
    return reply;
  } });
  there = () => linkedIds(at).length;
  const row = await ask();
  await acceptOn(at, row.id);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
  assert.deepEqual(steps, [['typed', false, false, 0], ['accepted', true, true, 1]]);
  const waits = sent.filter((body) => body.kind === 'remote3');
  assert.deepEqual(waits.map((body) => ['about' in body, 'back' in body]), [[false, false], [false, false]]);
});

for (const [what, typed] of [['none', undefined], ['an empty one', ''], ['one over other digits', 'q83vASNFZ4mrze8BI0VniavN7wEjRWeJq83vASNFZ4k'], ['no text', 8127]] as const) {
  test(`an answer to the last four that is not theirs (${what}) opens nothing, and the third ends the request`, async () => {
    const { at, fresh, sent, ask } = await pair({ got: (reply) => (reply.status === 'typed' ? { ...reply, typed } : reply) });
    const row = await ask();
    for (const status of ['waiting', 'waiting', 'failed']) { // typed-again.test.ts has the way of a person who typed them wrong
      await acceptOn(at, row.id);
      await settle(20);
      assert.equal(request(fresh).status, status);
    }
    assert.equal(request(fresh).reason, LAST_FOUR);
    assert.ok(!sent.some((body) => 'proved' in body));
    untouched(fresh);
    assert.deepEqual([linkedIds(at), at.notes], [[], [NOT_ITS_DIGITS]]);
  });
}

test('a company\'s answer that comes without the last four is not taken', async () => {
  const { at, fresh, got, ask } = await pair({ sent: (body) => { const { digits: _digits, ...rest } = body; return rest; } });
  const row = await ask();
  assert.equal(row.digits, undefined, 'the other device does not hear of eight');
  at.remote.decide(row.id, true, { code: request(fresh).code.slice(0, 4) });
  await settle(20);
  assert.ok(got.some((reply) => reply.status === 'accepted' && typeof reply.grant === 'string'), 'the answer came');
  assert.deepEqual([request(fresh).status, request(fresh).reason], ['failed', LAST_FOUR]);
  untouched(fresh);
});

test('three wrong codes decline the request', async () => {
  const { at, fresh, ask } = await pair();
  const row = await ask();
  const { code } = request(fresh);
  for (const left of ['2 tries', '1 try']) {
    assert.throws(() => at.remote.decide(row.id, true, { code: wrongFor(code) }), failure('forbidden', `That is not the code Beta shows. ${left} left.`));
    await settle();
    assert.deepEqual([at.remote.state().incoming.length, request(fresh).status], [1, 'waiting']);
  }
  assert.throws(() => at.remote.decide(row.id, true, { code: wrongFor(code) }), failure('forbidden', 'That was the third wrong code, so Beta was declined. Ask again there.'));
  await settle(20);
  assert.throws(() => at.remote.decide(row.id, true, { code }), failure('not_found', /no longer open/), 'the right one comes too late');
  assert.deepEqual([request(fresh).status, request(fresh).reason], ['declined', NOT_ACCEPTED]);
  untouched(fresh);
  assert.deepEqual([at.remote.state().incoming, linkedIds(at), at.notes], [[], [], [THREE_TIMES]]);
});

test('no code or one of another length is refused and costs no try', async () => {
  const { at, fresh, ask } = await pair();
  const row = await ask();
  const { code } = request(fresh);
  assert.throws(() => at.remote.decide(row.id, true), failure('conflict', 'Type the code Beta shows.'));
  for (const typed of ['', '12', code.slice(0, 4), code.slice(0, 7), `${code}1`, 'abcdefgh']) {
    assert.throws(() => at.remote.decide(row.id, true, { code: typed }), failure('bad_request', 'Beta shows 8 digits. Type all of them.'), typed);
  }
  assert.throws(() => at.remote.decide(row.id, true, { code: wrongFor(code) }), failure('forbidden', /2 tries left/), 'the first try');
  await acceptOn(at, row.id);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
});

test('Decline needs no code', async () => {
  const { at, fresh, ask } = await pair();
  at.remote.decide((await ask()).id, false);
  await settle();
  assert.deepEqual([request(fresh).status, at.notes], ['declined', []]);
});

test('My ID, "@ address" and a link without the company: eight digits too, the last four new each time', async () => {
  const { at, fresh, ask } = await pair();
  const { companyId, myId } = at.company.ids();
  const own = new Set<string>();
  for (const code of [myId!, `${companyId} @ 10.0.0.1`, codeLink(companyId!)]) {
    assert.equal((await ask(code)).digits, 8, code);
    assert.match(request(fresh).code, /^\d{8}$/, code);
    own.add(request(fresh).code.slice(4));
  }
  assert.ok(own.size > 1);
});

test('a link that names the company: four digits, and the answer comes at once', async () => {
  const { at, fresh, sent, got, ask } = await pair();
  const row = await ask(codeLink(at.company.ids().companyId!, at.company.keys.pub()!));
  const { code } = request(fresh);
  assert.match(code, /^\d{4}$/);
  assert.deepEqual([sent[1]!.digits, row.digits, row.types], [undefined, undefined, true]);
  for (const typed of ['123', '12345', '1234567']) assert.throws(() => at.remote.decide(row.id, true, { code: typed }), failure('bad_request', 'Type the 4 or 8 digits Beta shows.'), typed);
  assert.throws(() => at.remote.decide(row.id, true, { code: wrongFor(code) }), failure('forbidden', /2 tries left/));
  await acceptOn(at, row.id);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
  assert.ok(!got.some((reply) => reply.status === 'typed'));
});

test('an agent\'s request: the person here says yes, then the code shows', async () => {
  const { at, fresh } = await pair();
  const out = await fresh.remote.connect({ code: at.company.ids().companyId!, name: 'Jamie', agent: true });
  assert.deepEqual([out.status, out.code, at.shown.length], ['confirm', '', 0]);
  assert.match((await fresh.remote.confirm()).code, /^\d{8}$/);
  await settle();
  await acceptOn(at, at.shown[0]!.id);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
});

test('a phone with eight digits: the last four come back until it says they were right, and only then it is stored', async () => {
  const { at } = await pair({}, { realNumbers: true });
  const phone = await askPhone(at, { name: 'Jamie', new: true }, false, undefined, { digits: 8 });
  const row = at.remote.state().incoming[0]!;
  assert.equal(row.digits, 8);
  const first = phone.wait();
  at.remote.decide(row.id, true, { code: `${phone.code}8127` });
  const answer = { ok: true, status: 'typed', try: 1, typed: await phone.typed('8127') };
  assert.deepEqual(await first, answer, 'and nothing of the company');
  assert.deepEqual(await phone.wait(), answer, 'asked again, the same');
  assert.equal(phonesOf(at), 0);
  const done = await phone.wait(undefined, { proved: true });
  assert.deepEqual([done.status, typeof done.grant, phonesOf(at)], ['accepted', 'string', 1]);
  assert.equal((await phone.wait()).status, 'accepted', 'once said it stays');
  await phone.cancel();
  assert.ok(!at.notes.some((note) => /not added/.test(note.title)));
});

test('a phone that ends it after Accept is not stored, and the person hears why; one that ends it before says nothing', async () => {
  const { at } = await pair();
  const early = await askPhone(at, { name: 'Jamie', new: true }, false, undefined, { digits: 8 });
  await early.cancel();
  assert.deepEqual([at.remote.state().incoming, at.notes], [[], []]);

  const phone = await askPhone(at, { name: 'Jamie', new: true }, false, undefined, { digits: 8 });
  at.remote.decide(at.remote.state().incoming[0]!.id, true, { code: `${phone.code}0000` });
  assert.equal((await phone.wait()).status, 'typed');
  await phone.cancel();
  assert.equal((await phone.wait(undefined, { proved: true })).status, 'expired', 'over is over');
  assert.deepEqual([phonesOf(at), at.notes], [0, [{ title: 'Pixel was not added', body: 'It ended the request before it was added. If the last 4 digits were typed wrong, ask again there.' }]]);
});
