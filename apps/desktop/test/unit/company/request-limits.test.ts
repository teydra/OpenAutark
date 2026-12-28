// How many requests to join a device takes (remote/request-limits.ts): from the local network five per address and twelve
// altogether, through the meeting server eight altogether, in any ten minutes. Accepted ones do not count in a total, and join
// codes count on their own. Three may be open at a time, for each of these ways apart; one that does not ask for its answer
// within a minute gives its place up, and one that gets no place does not count.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADDRESS_WINDOW_MS, COMMIT_TTL_MS, LOCAL_MAX, MAX_OPEN, PER_ADDRESS, RequestHits, SERVER_MAX, TOO_MANY, TOO_MANY_LOCAL, TOO_MANY_SERVER } from '../../../src/runtime/remote/request-limits.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { sas } from '../../../src/shared/link/index.ts';
import { ask, phoneInfo, phoneKeys, type Body } from './phone.ts';
import { acceptOn, settle, World, type Dev } from './rig.ts';

const desk = () => new World({ realNumbers: true }).add('Desk', 'http://10.0.0.1:47812');
const NO_PLACE = 'Other devices are already asking here. Try again in a few minutes.';
let sources = 0;
/** Another source each time, as the meeting server names them. */
const source = () => `relay:src${++sources}`;

/** The first message of a new device, taken back at once: undefined, or why it was refused. */
async function knock(dev: Dev, address: string, more: Body = {}): Promise<string | undefined> {
  const reply = await dev.remote.handle({ kind: 'remote1', v: 2, device: phoneInfo(phoneKeys()), eph: b64url((await sas.newEphemeral()).pub), code: dev.company.ids().companyId, ...more }, { address }) as Body;
  if (reply.ok !== true) return (reply.error as { message: string }).message;
  await dev.remote.handle({ kind: 'remoteCancel', session: reply.session }, { address });
  return undefined;
}

test('through the meeting server all requests count together, whatever source is named; the local network counts per address', async () => {
  const dev = await desk();
  for (let n = 0; n < SERVER_MAX; n++) assert.equal(await knock(dev, source()), undefined, `request ${n + 1}`);
  assert.equal(await knock(dev, source()), TOO_MANY_SERVER, 'one more from a source never seen');
  for (let n = 0; n < PER_ADDRESS; n++) assert.equal(await knock(dev, '10.0.2.1'), undefined, 'the network at home is not concerned');
  assert.equal(await knock(dev, '10.0.2.1'), TOO_MANY);
  assert.equal(await knock(dev, '10.0.2.2'), undefined);
});

test('from the local network twelve altogether, each from another address; the meeting server and join codes keep their own count', async () => {
  const dev = await desk();
  const { invite } = await dev.remote.invite({});
  const near = (n: number) => `10.0.3.${n}`;
  for (let n = 0; n < LOCAL_MAX; n++) assert.equal(await knock(dev, near(n)), undefined, `request ${n + 1}`);
  for (let n = LOCAL_MAX; n < 20; n++) assert.equal(await knock(dev, near(n)), TOO_MANY_LOCAL, `request ${n + 1}, from an address never seen`);
  for (let n = 0; n < SERVER_MAX; n++) assert.equal(await knock(dev, source()), undefined, 'the meeting server counts alone');
  assert.equal(await knock(dev, source()), TOO_MANY_SERVER);
  assert.equal(await knock(dev, near(30), { invite: invite.id }), undefined, 'a join code still works');
  dev.clock.advance(ADDRESS_WINDOW_MS);
  assert.equal(await knock(dev, near(40)), undefined, 'ten minutes later');
});

test('from the local network too, accepted requests do not count: more than twelve devices one after the other', async () => {
  const dev = await desk();
  for (let n = 0; n < LOCAL_MAX + 2; n++) {
    const phone = await ask(dev, { name: `Person ${n}`, new: true }, false, phoneKeys(), {}, `10.0.4.${n}`);
    assert.equal(phone.second.ok, true, `device ${n + 1}`);
    await acceptOn(dev, dev.remote.state().incoming[0]!.id);
    assert.equal((await phone.wait()).status, 'accepted', `device ${n + 1}`);
  }
});

test('the ten minutes run with each request, so there are never more than eight in any ten minutes', async () => {
  const dev = await desk();
  assert.equal(await knock(dev, source()), undefined);
  dev.clock.advance(ADDRESS_WINDOW_MS / 2);
  for (let n = 1; n < SERVER_MAX; n++) assert.equal(await knock(dev, source()), undefined);
  dev.clock.advance(ADDRESS_WINDOW_MS / 2 - 1);
  assert.equal(await knock(dev, source()), TOO_MANY_SERVER);
  dev.clock.advance(1);
  assert.equal(await knock(dev, source()), undefined, 'the first one is ten minutes old');
  assert.equal(await knock(dev, source()), TOO_MANY_SERVER, 'the others are not');
});

test('a request that shows nowhere counts as any other', async () => {
  const dev = await desk();
  for (let n = 0; n < SERVER_MAX; n++) {
    const phone = await ask(dev, undefined, false, phoneKeys(), { back: true }, source());
    assert.equal(phone.second.ok, true, `request ${n + 1}`);
    await phone.cancel();
  }
  assert.equal(dev.shown.length, 0);
  assert.equal(await knock(dev, source()), TOO_MANY_SERVER);
});

test('accepted requests do not count: a dozen devices one after the other, with some attempts that came to nothing', async () => {
  const dev = await desk();
  for (let n = 0; n < 12; n++) {
    if (n % 2) assert.equal(await knock(dev, source()), undefined, 'given up on the new device');
    const phone = await ask(dev, { name: `Person ${n}`, new: true }, false, phoneKeys(), {}, source());
    assert.equal(phone.second.ok, true, `device ${n + 1}`);
    await acceptOn(dev, dev.remote.state().incoming[0]!.id);
    assert.equal((await phone.wait()).status, 'accepted', `device ${n + 1}`);
  }
});

test('a join code still works through the server when the other requests used theirs up; it has the same limit of its own', async () => {
  const dev = await desk();
  const { invite } = await dev.remote.invite({});
  for (let n = 0; n < SERVER_MAX; n++) await knock(dev, source());
  assert.equal(await knock(dev, source()), TOO_MANY_SERVER);
  for (let n = 0; n < SERVER_MAX; n++) assert.equal(await knock(dev, source(), { invite: invite.id }), undefined, `join code ${n + 1}`);
  assert.equal(await knock(dev, source(), { invite: invite.id }), TOO_MANY_SERVER);
});

for (const [what, more] of [['shown', {}], ['that show nowhere', { back: true }]] as Array<[string, Body]>) {
  test(`three requests ${what} left open through the meeting server: the local network and join codes still get in`, async () => {
    const dev = await desk();
    const { invite } = await dev.remote.invite({});
    for (let n = 0; n < MAX_OPEN; n++) assert.equal((await ask(dev, undefined, false, phoneKeys(), more, source())).second.ok, true, `request ${n + 1}`);
    assert.equal(dev.remote.state().incoming.length, more.back ? 0 : MAX_OPEN);
    assert.equal(await knock(dev, source()), NO_PLACE);
    assert.equal(await knock(dev, '10.0.6.1'), undefined, 'the local network');
    assert.equal(await knock(dev, '10.0.6.2', { invite: invite.id }), undefined, 'a join code there');
    assert.equal(await knock(dev, source(), { invite: invite.id }), undefined, 'a join code through the server');
  });
}

test('a request whose device does not ask for its answer within a minute goes; one that does stays for its five minutes', async () => {
  const dev = await desk();
  const others = new Set(dev.timers.pending.keys());
  await ask(dev, undefined, false, phoneKeys(), {}, source());
  const second = await ask(dev, undefined, false, phoneKeys(), {}, source());
  const answer = second.wait();
  await settle(2);
  assert.equal(dev.remote.state().incoming.length, 2);
  dev.clock.advance(COMMIT_TTL_MS);
  for (const [id, { fn, ms }] of [...dev.timers.pending]) if (!others.has(id) && ms <= COMMIT_TTL_MS) { dev.timers.pending.delete(id); fn(); }
  assert.equal((await answer).status, 'pending');
  assert.deepEqual(dev.remote.state().incoming.map((row) => row.deviceId), [second.id]);
});

test('a request that gets no place does not count, whether the same device already asks or three others do', async () => {
  const dev = await desk();
  const keys = phoneKeys();
  const open = [await ask(dev, undefined, false, keys, {}, source())];
  for (let n = 0; n < SERVER_MAX; n++) assert.equal(await knock(dev, source(), { device: phoneInfo(keys) }), 'A request from this device already waits for an answer.');
  while (open.length < MAX_OPEN) open.push(await ask(dev, undefined, false, phoneKeys(), {}, source()));
  for (let n = 0; n < SERVER_MAX; n++) assert.equal(await knock(dev, source()), NO_PLACE);
  for (const phone of open) await phone.cancel();
  for (let n = MAX_OPEN; n < SERVER_MAX; n++) assert.equal(await knock(dev, source()), undefined, `request ${n + 1}`);
  assert.equal(await knock(dev, source()), TOO_MANY_SERVER);
});

test('the count alone: a refused request adds nothing, an accepted one leaves, a request without an address is counted', () => {
  const hits = new RequestHits();
  for (let n = 0; n < SERVER_MAX; n++) assert.equal(hits.take(`rr_${n}`, `relay:${n}`, false, n), undefined);
  assert.equal(hits.take('rr_x', 'relay:x', false, 100), TOO_MANY_SERVER);
  hits.accepted('rr_x');
  assert.equal(hits.take('rr_y', 'relay:y', false, 100), TOO_MANY_SERVER);
  hits.accepted('rr_3');
  assert.equal(hits.take('rr_z', 'relay:z', false, 100), undefined);
  for (let n = 0; n < PER_ADDRESS; n++) assert.equal(hits.take(`rr_l${n}`, '', false, 100), undefined);
  assert.equal(hits.take('rr_l', '', false, 100), TOO_MANY);
  for (let n = PER_ADDRESS; n < LOCAL_MAX; n++) assert.equal(hits.take(`rr_l${n}`, `10.0.5.${n}`, false, 100), undefined);
  for (let n = 0; n <= PER_ADDRESS; n++) assert.equal(hits.take('rr_m', '10.0.5.99', false, 100), TOO_MANY_LOCAL);
  hits.accepted('rr_l0');
  assert.equal(hits.take('rr_m', '10.0.5.99', false, 100), undefined, 'what the total refused did not count for its address either');
});

test('a company that stops keeps no timer of an open request, and whoever waits for its answer hears at once', async () => {
  const dev = await desk();
  const before = dev.timers.pending.size;
  const phone = await ask(dev, { name: 'Person', new: true }, false, phoneKeys(), {}, '10.0.5.1');
  assert.equal(phone.second.ok, true);
  const answer = phone.wait();
  await settle();
  assert.ok(dev.timers.pending.size > before, 'the request and its wait would end by themselves');
  dev.remote.stop();
  assert.equal(dev.timers.pending.size, before);
  assert.equal((await answer).status, 'pending', 'no decision was made');
  assert.equal((await phone.wait()).status, 'expired');
});
