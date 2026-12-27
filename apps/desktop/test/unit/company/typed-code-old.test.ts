// The typed code between versions. A device in the company that takes no typed code shows four digits instead: this one asks
// for them (remote/join.ts check), tells nobody which ones it expects and stores nothing until they are typed. An older new
// device shows its four, and they are typed as ever. Among the company's own devices the one that holds the request compares:
// an older one that decides from afar sends no code and is refused, and a request an older one holds is accepted only there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeLink } from '../../../src/shared/company/index.ts';
import { REQUEST_TTL_MS } from '../../../src/runtime/remote/requests.ts';
import { ask as askPhone } from './phone.ts';
import { acceptOn, linkedIds, settle, type Dev } from './rig.ts';
import { failure, kinds, leaves, pair, request, untouched, wrongFor } from './typed-pair.ts';

/** The code an older device in the company shows beside the request. */
const ownCode = (at: Dev, id: string): string =>
  [...(at.remote as unknown as { target: { bySession: Map<string, { id: string; code: string }> } }).target.bySession.values()].find((entry) => entry.id === id)!.code;

/** A new device whose other device answers as one from before the typed code. */
async function older() {
  const all = await pair({ got: (reply, body) => { if (body.kind !== 'remote1') return reply; const { types: _types, ...rest } = reply; return rest; } });
  const shown = async (code?: string) => { const row = await all.ask(code); return { id: row.id, code: ownCode(all.at, row.id) }; };
  /** Its person compares and presses Accept: no code is asked there. */
  const accept = (row: { id: string; code: string }) => all.at.remote.decide(row.id, true, { code: row.code });
  return { ...all, shown, accept };
}

test('an older device in the company: this one asks for the code it shows, and shows, keeps and logs none', async () => {
  const { at, fresh, sent, log, shown, accept } = await older();
  const row = await shown();
  assert.deepEqual([request(fresh).status, request(fresh).check, request(fresh).code, request(fresh).types], ['waiting', { left: 3 }, '', undefined]);
  const known = [...leaves(fresh.remote.state()), ...leaves(log), ...leaves(fresh.db.all('SELECT * FROM kv'))];
  assert.ok(!known.includes(row.code), 'it stands nowhere on this side');
  assert.deepEqual([kinds(sent), sent[1]!.digits], [['remote1', 'remote2', 'remoteName'], undefined], 'no answer is fetched yet, no eight digits said');
  untouched(fresh);

  const out = fresh.remote.check(` ${row.code.slice(0, 2)} ${row.code.slice(2)} `);
  assert.deepEqual([out.code, out.check], [row.code, undefined], 'now both show it');
  accept(row);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
  assert.equal(fresh.company.keys.pub(), at.company.keys.pub());
  assert.deepEqual([linkedIds(fresh), linkedIds(at)], [[at.identity.deviceId], [fresh.identity.deviceId]]);
  assert.throws(() => fresh.remote.check(row.code), failure('not_found', /waits for a code/));
});

test('its Accept that comes first waits: nothing is kept or linked before the code is typed here', async () => {
  const { at, fresh, sent, shown, accept } = await older();
  const row = await shown();
  accept(row);
  await settle(20);
  assert.deepEqual([request(fresh).status, request(fresh).check], ['waiting', { left: 3 }]);
  untouched(fresh);
  assert.deepEqual([linkedIds(at), kinds(sent).includes('remote3')], [[], false]);

  fresh.remote.check(row.code);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
  assert.deepEqual([linkedIds(fresh), linkedIds(at)], [[at.identity.deviceId], [fresh.identity.deviceId]]);
});

for (const early of [false, true]) {
  test(`three wrong codes typed here end the request on both sides${early ? ', also after its Accept' : ''}`, async () => {
    const { at, fresh, sent, shown, accept } = await older();
    const row = await shown();
    if (early) accept(row);
    for (const left of [2, 1]) {
      assert.throws(() => fresh.remote.check(wrongFor(row.code)), failure('bad_request', 'That is not the code of this request. Look again.'));
      assert.deepEqual([request(fresh).status, request(fresh).check, request(fresh).code], ['waiting', { left }, '']);
    }
    const out = fresh.remote.check(wrongFor(row.code));
    assert.deepEqual([out.status, out.reason, out.check], ['failed', 'Not the same code. The device that answered is not yours. Try the QR code.', undefined]);
    await settle(20);
    assert.throws(() => fresh.remote.check(row.code), failure('not_found', /waits for a code/), 'the right one comes too late');
    assert.deepEqual([at.remote.state().incoming, linkedIds(at), kinds(sent).at(-1), kinds(sent).includes('remote3')], [[], [], 'remoteCancel', false]);
    untouched(fresh);
  });
}

test('what is no 4-digit code costs no try here', async () => {
  const { fresh, shown } = await older();
  const row = await shown();
  for (const typed of ['', '12', '12345', 'abcd', `${row.code}1`]) assert.throws(() => fresh.remote.check(typed), failure('bad_request', /^Type the 4 digits/), typed);
  assert.deepEqual(request(fresh).check, { left: 3 });
});

test('a link that names the company asks for nothing here: both show the code, as before', async () => {
  const { at, fresh, shown, accept } = await older();
  const row = await shown(codeLink(at.company.ids().companyId!, at.company.keys.pub()!));
  assert.deepEqual([request(fresh).code, request(fresh).check, request(fresh).types], [row.code, undefined, undefined]);
  accept(row);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
});

test('nobody types it: the request ends after five minutes, and the other device\'s row closes', async () => {
  const { at, fresh, shown } = await older();
  await shown();
  const over = [...fresh.timers.pending.values()].filter((timer) => timer.ms === REQUEST_TTL_MS);
  assert.equal(over.length, 1);
  over[0]!.fn();
  await settle();
  assert.deepEqual([request(fresh).status, request(fresh).reason], ['expired', 'Nobody typed the code in time.']);
  assert.deepEqual(at.remote.state().incoming, []);
  untouched(fresh);
});

test('an older phone: its four digits are typed here, and its answer comes at once', async () => {
  const { at } = await pair({}, { realNumbers: true });
  const phone = await askPhone(at, { name: 'Jamie', new: true });
  const row = at.remote.state().incoming[0]!;
  assert.deepEqual([row.digits, row.types], [undefined, true]);
  assert.throws(() => at.remote.decide(row.id, true, { code: wrongFor(phone.code) }), failure('forbidden', /2 tries left/));
  at.remote.decide(row.id, true, { code: phone.code });
  const answer = await phone.wait({});
  assert.deepEqual([answer.status, typeof answer.grant], ['accepted', 'string']);
});

/** Alpha and Beta in one company, a third device asks Alpha; Beta sees the row through its link. */
async function three() {
  const { world, at: a, fresh: b, ask } = await pair();
  await acceptOn(a, (await ask(a.company.ids().myId!)).id);
  await settle(20);
  b.findable = false;
  b.remote.refresh();
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, a.company.ids().companyId!, 'Cid');
  await settle();
  const { id } = a.remote.state().incoming[0]!;
  const seen = () => b.remote.state().incoming.find((row) => row.id === id);
  assert.deepEqual([seen()?.via?.name, seen()?.types, seen()?.digits], ['Alpha', true, 8]);
  return { a, b, c, id, seen };
}

test('typed on another device of the company: it goes to the one that holds the request, which counts for everybody', async () => {
  const { a, b, c, id } = await three();
  const { code } = request(c);
  await assert.rejects(async () => b.remote.decide(id, true, { code: wrongFor(code) }), failure('forbidden', 'That is not the code Charlie shows. 2 tries left.'));
  assert.throws(() => a.remote.decide(id, true, { code: wrongFor(code) }), failure('forbidden', 'That is not the code Charlie shows. 1 try left.'));
  await b.remote.decide(id, true, { code });
  await settle(20);
  assert.equal(request(c).status, 'accepted', request(c).reason);
  assert.ok(linkedIds(a).includes(c.identity.deviceId));
});

test('an older device of the company decides without a code: its Accept is refused, its Decline counts', async () => {
  const { a, b, c, id } = await three();
  const decide = (accept: boolean) => b.mesh.call(a.identity.deviceId, 'remote.decide', { id, accept });
  await assert.rejects(decide(true), failure('conflict', 'Type the code on Alpha, or update this device.'));
  await settle();
  assert.deepEqual([a.remote.state().incoming.length, request(c).status], [1, 'waiting']);
  await decide(false);
  await settle();
  assert.deepEqual([a.remote.state().incoming.length, request(c).status], [0, 'declined']);
});

test('a request an older device of the company holds is accepted only there; Decline works here', async () => {
  const { a, b, c, id, seen } = await three();
  const { via: _via, types: _types, ...row } = a.remote.state().incoming[0]!;
  await a.mesh.call(b.identity.deviceId, 'remote.requests', { at: a.clock.now(), requests: [{ ...row, code: '1234' }] });
  assert.deepEqual([seen()?.types, leaves(seen()).includes('1234')], [undefined, false]);
  await assert.rejects(async () => b.remote.decide(id, true, { code: request(c).code }), failure('conflict', 'Accept it on Alpha, or update Alpha.'));
  assert.equal(request(c).status, 'waiting');
  await b.remote.decide(id, false);
  await settle();
  assert.equal(request(c).status, 'declined');
});
