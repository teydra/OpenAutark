// What the person in the company hears when a device they accepted does not finish (remote/requests.ts expire, onCancel): it
// never came back to say that the last four digits were right, or it took the company's answer and gave up. And an older row of
// the same phone is still found when the phone's name shows as dots (remote/service.ts incomingHere).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DELIVERY_MAX_MS } from '../../../src/runtime/remote/request-limits.ts';
import { noMoreWord, notFinished } from '../../../src/runtime/remote/typed-code.ts';
import { ask as askPhone } from './phone.ts';
import { acceptOn, linkedIds, settle, type Dev } from './rig.ts';
import { kinds, pair, request, untouched } from './typed-pair.ts';

/** The time of every request at `dev` runs out. */
const runOut = (dev: Dev) => {
  dev.clock.advance(DELIVERY_MAX_MS + 1);
  for (const [id, timer] of [...dev.timers.pending]) { dev.timers.pending.delete(id); timer.fn(); }
};

test('accepted with eight digits, and the device never says that they were right: the person hears that it was not added', async () => {
  const { at } = await pair({}, { realNumbers: true });
  const phone = await askPhone(at, { name: 'Jamie', new: true }, false, undefined, { digits: 8 });
  at.remote.decide(at.remote.state().incoming[0]!.id, true, { code: `${phone.code}8127` });
  assert.equal((await phone.wait()).status, 'typed');
  assert.deepEqual(at.notes, []);
  runOut(at);
  assert.deepEqual([at.notes, at.repo.list({ kinds: ['phone'] }).length], [[noMoreWord('Pixel')], 0]);
});

test('cancelled on the new device after the Accept, though the last four were right: the person hears that it ended there', async () => {
  const { at } = await pair({}, { realNumbers: true });
  const phone = await askPhone(at, { name: 'Jamie', new: true }, false, undefined, { digits: 8 });
  at.remote.decide(at.remote.state().incoming[0]!.id, true, { code: `${phone.code}8127` });
  const { status, typed } = await phone.wait();
  assert.deepEqual([status, typed], ['typed', await phone.typed('8127')]);
  await phone.cancel();
  assert.deepEqual(at.notes, [{ title: 'Pixel was not added', body: 'It ended the request before it was added. If the last 4 digits were typed wrong, ask again there.' }]);
  assert.equal(at.repo.list({ kinds: ['phone'] }).length, 0);
});

test('nobody accepted it, or it came in: its time runs out without a word', async () => {
  const { at } = await pair({}, { realNumbers: true });
  await askPhone(at, { name: 'Jamie', new: true }, false, undefined, { digits: 8 });
  runOut(at);
  const phone = await askPhone(at, { name: 'Jamie', new: true }, false, undefined, { digits: 8 });
  at.remote.decide(at.remote.state().incoming[0]!.id, true, { code: `${phone.code}8127` });
  assert.equal((await phone.wait(undefined, { proved: true })).status, 'accepted');
  runOut(at);
  assert.ok(!at.notes.some((note) => /not added|not finish/.test(note.title)), JSON.stringify(at.notes));
});

test('the new device cannot take the company\'s answer: it says so, and the person in the company hears of the row it left', async () => {
  const { at, fresh, sent, ask } = await pair();
  fresh.numbers.join = () => { throw new Error('disk full'); };
  await acceptOn(at, (await ask()).id);
  await settle(20);
  assert.equal(request(fresh).status, 'failed');
  assert.match(request(fresh).reason!, /disk full/);
  assert.equal(kinds(sent).at(-1), 'remoteCancel');
  assert.deepEqual(linkedIds(fresh), [], 'it is linked to nobody');
  assert.equal(at.repo.get(fresh.identity.deviceId)?.id, fresh.identity.deviceId, 'the company has it in its list');
  assert.deepEqual(at.notes.at(-1), notFinished('Beta'));
  assert.deepEqual(linkedIds(at), [fresh.identity.deviceId]);
});

test('older rows of the same phone are looked up by the name it sent, not by the dots it shows', async () => {
  const { at } = await pair({}, { realNumbers: true });
  const asked: string[] = [];
  (at.remote as unknown as { deps: { twins?: (name: string) => unknown[] } }).deps.twins = (name) => { asked.push(name); return []; };
  const { target } = at.remote as unknown as { target: { bySession: Map<string, { info: { name: string }; label: string }> } };
  await askPhone(at, { name: 'Jamie', new: true }, false, undefined, { digits: 8 });
  const [entry] = target.bySession.values();
  entry!.info.name = 'Pixel 4821 1234';
  entry!.label = 'Pixel •••• ••••';
  asked.length = 0;
  assert.equal(at.remote.state().incoming[0]!.name, 'Pixel •••• ••••');
  assert.deepEqual([...new Set(asked)], ['Pixel 4821 1234']);
});
