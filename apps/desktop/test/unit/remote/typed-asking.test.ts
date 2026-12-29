// A device joins a company both ways at once (runtime/remote/join-lanes.ts, 29.12.2026): real companies over relays inside this
// process. `apart`: no server and no home network, so only the new way is there; else both answer. `old`: an Autark without it.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { joinOnStart } from '../../../src/runtime/remote/headless-join.ts';
import type { RemoteOutgoing } from '../../../src/shared/model/remote.ts';
import { settle, stopAll, World, type Dev } from '../company/rig.ts';
import { MINUTE, Net, SECOND } from '../link/find-net.ts';

let net: Net;
const devs: Dev[] = [];
afterEach(() => { for (const dev of devs.splice(0)) { dev.remote.stop(); dev.pairing?.stop(); } net.stop(); stopAll(); });
const world = (apart = true): World => { net = new Net(); return new World({ net, apart }); };
const add = async (at: World, name: string, n: number, options: Parameters<World['add']>[2] = {}): Promise<Dev> => {
  const dev = await at.add(name, `http://192.168.${n}.2:8${n}00`, options);
  devs.push(dev);
  await net.time.advance(5 * SECOND);
  return dev;
};
/** A company, and a new PC beside it. */
const two = async (apart = true, home: Parameters<World['add']>[2] = {}, eva: Parameters<World['add']>[2] = {}): Promise<{ at: World; home: Dev; eva: Dev }> => {
  const at = world(apart);
  return { at, home: await add(at, 'Home', 1, home), eva: await add(at, 'Laptop', 2, { setUp: false, ...eva }) };
};
const pass = async (ms: number): Promise<void> => { for (let left = ms; left > 0; left -= 5 * SECOND) { await net.time.advance(Math.min(left, 5 * SECOND)); await settle(); } };
/** What needs the other side's answer, with the time it takes. */
async function soon<T>(what: T): Promise<Awaited<T>> {
  let over = false;
  void Promise.resolve(what).then(() => { over = true; }, () => { over = true; });
  for (let i = 0; i < 12 && !over; i++) await pass(5 * SECOND);
  await pass(10 * SECOND);
  assert.ok(over, 'an answer within a minute');
  return await what;
}
const number = (dev: Dev): string => dev.company.ids().companyId!;
const rows = (dev: Dev) => dev.remote.state().incoming;
const out = (dev: Dev): RemoteOutgoing | undefined => dev.remote.state().outgoing;
const people = (dev: Dev) => dev.numbers.users().map(({ name }) => name);
const pcs = (dev: Dev) => dev.repo.list().filter((one) => !one.self && one.status !== 'revoked').map(({ name }) => name);
const join = async (dev: Dev, code: string, name?: string): Promise<RemoteOutgoing> => { const got = await soon(dev.remote.connect({ code, ...(name ? { name } : {}) })); return out(dev) ?? got; };
/** Digits typed on the company's side, then Accept. */
const letIn = async (home: Dev, digits: string): Promise<void> => {
  assert.equal(await soon(home.remote.decide(rows(home)[0]!.id, true, { code: digits })), 'accept');
  await soon(home.remote.decide(rows(home)[0]!.id, true, { byHand: true }));
};
const isIn = (home: Dev, dev: Dev): void => {
  assert.deepEqual([out(dev)?.status, pcs(home), pcs(dev)], ['accepted', [dev.name], [home.name]]);
  assert.equal(number(dev), number(home));
};

test('the number: four digits, read out and accepted, and both see it is done', async () => {
  const { home, eva } = await two();
  const asked = await join(eva, number(home), 'Eva');
  assert.match(asked.code, /^\d{4}$/);
  assert.deepEqual([asked.status, asked.types, asked.older, asked.right, asked.myName], ['waiting', true, undefined, undefined, 'Eva']);
  assert.deepEqual([rows(home).length, home.shown.length], [1, 1]);
  assert.equal(await soon(home.remote.decide(rows(home)[0]!.id, true, { code: asked.code })), 'accept');
  assert.deepEqual([out(eva)?.right, out(eva)?.status, pcs(home)], [true, 'waiting', []], 'the digits were right; Accept is left');
  await assert.rejects(eva.remote.joinAs('Eva M'), /has this request already/);
  await pass(MINUTE);
  await soon(home.remote.decide(rows(home)[0]!.id, true, { byHand: true }));
  isIn(home, eva);
  assert.deepEqual([rows(home), people(home).includes('Eva')], [[], true]);
});

test('nobody there, declined, cancelled, three times wrong: each says so', async () => {
  const { at, home, eva } = await two(), gone = await add(at, 'Gone', 3);
  gone.remote.stop();
  gone.pairing!.stop();
  await join(eva, number(gone), 'Eva');
  await pass(6 * MINUTE);
  assert.deepEqual([out(eva)?.status, out(eva)?.reason], ['failed', 'Nothing answered. Ask someone in the company to open Autark and check the number.']);

  const asked = await join(eva, number(home), 'Eva');
  await soon(home.remote.decide(rows(home)[0]!.id, true, { code: asked.code }));
  await soon(home.remote.decide(rows(home)[0]!.id, false));
  assert.deepEqual([out(eva)?.status, out(eva)?.reason, rows(home)], ['declined', 'The other device declined.', []]);

  await join(eva, number(home), 'Eva');
  assert.equal(rows(home).length, 1);
  eva.remote.cancel();
  await pass(45 * SECOND);
  assert.deepEqual([out(eva), rows(home)], [undefined, []], 'cancelled: the row goes');

  const last = await join(eva, number(home), 'Eva'), wrong = last.code === '0000' ? '1111' : '0000';
  for (let i = 0; i < 3; i++) await soon(assert.rejects(async () => home.remote.decide(rows(home)[0]!.id, true, { code: wrong })));
  assert.deepEqual([out(eva)?.status, out(eva)?.reason, pcs(home)], ['failed', 'The numbers typed there were wrong three times. Ask again, or use the QR code.', []]);
});

test('the QR code: no digits; the name can change until somebody there has it', async () => {
  const { home, eva } = await two();
  const text = (await home.remote.qrText())!;
  await pass(5 * SECOND);
  const asked = await join(eva, text, 'Eva');
  assert.deepEqual([asked.qr, asked.code, asked.right, asked.types], [true, '', true, undefined]);
  assert.deepEqual([rows(home)[0]?.typed, rows(home)[0]?.proposedName], ['accept', 'Eva']);
  await soon(home.remote.decide(rows(home)[0]!.id, true, {}));
  isIn(home, eva);
});

test('a name changed before the digits goes with the proof', async () => {
  const { home, eva } = await two();
  const { code } = await join(eva, number(home), 'Eva');
  await eva.remote.joinAs('Eva Maria');
  await soon(home.remote.decide(rows(home)[0]!.id, true, { code }));
  assert.equal(rows(home)[0]?.proposedName, 'Eva Maria');
});

test('an agent\'s request asks nobody before the person says yes', async () => {
  const { home, eva } = await two();
  const asked = await soon(eva.remote.connect({ code: number(home), name: 'Eva', agent: 'Manager' }));
  assert.deepEqual([asked.status, asked.code, rows(home)], ['confirm', '', []]);
  const sure = await soon(eva.remote.confirm());
  assert.deepEqual([sure.status, rows(home).length], ['waiting', 1]);
  await letIn(home, sure.code);
  isIn(home, eva);
});

test('a join code: in without a tap, also on a machine without a screen; used, it takes nobody else', async () => {
  const { at, home, eva } = await two();
  const { code } = await home.remote.invite({});
  await pass(5 * SECOND);
  const said: string[] = [];
  const headless = joinOnStart({ remote: eva.remote, line: (line) => said.push(line), now: () => net.time.at, sleep: (ms) => pass(ms) }, code);
  assert.equal(await soon(headless), 'joined', said.join('\n'));
  isIn(home, eva);
  assert.equal(rows(home).length, 0);
  assert.ok(!said.join('\n').includes(code));
  const late = await add(at, 'Late', 3, { setUp: false });
  await join(late, code);
  await pass(2 * MINUTE);
  assert.deepEqual([out(late)?.status, pcs(home)], ['failed', ['Laptop']]);
});

for (const by of ['number', 'code'] as const) test(`both ways answer at once (${by}): one row, one sound, one device`, async () => {
  const { home, eva } = await two(false);
  const code = by === 'number' ? number(home) : (await home.remote.invite({})).code;
  await pass(5 * SECOND);
  const asked = await join(eva, code, by === 'number' ? 'Eva' : undefined);
  if (by === 'number') {
    await pass(15 * SECOND);
    assert.deepEqual([rows(home).length, home.shown.length], [1, 1]);
    await letIn(home, asked.code);
  }
  isIn(home, eva);
  await pass(MINUTE);
  assert.deepEqual([rows(home), pcs(home), eva.joined.length <= 1], [[], ['Laptop'], true]);
});

test('an older company PC: its eight digits come up beside the four and let the new PC in', async () => {
  const { home, eva } = await two(false, { old: true });
  const asked = await join(eva, number(home), 'Eva');
  assert.match(asked.older ?? '', /^\d{8}$/);
  assert.equal(asked.older!.slice(-4), asked.code);
  await soon(home.remote.decide(rows(home)[0]!.id, true, { code: asked.older! }));
  if (rows(home)[0]) await soon(home.remote.decide(rows(home)[0]!.id, true, { byHand: true }));
  isIn(home, eva);
});

test('an older new PC is let in as today', async () => {
  const { home, eva } = await two(false, {}, { old: true });
  const asked = await join(eva, number(home), 'Eva');
  assert.match(asked.code, /^\d{8}$/);
  await pass(15 * SECOND);
  await soon(home.remote.decide(rows(home)[0]!.id, true, { code: asked.code }));
  if (rows(home)[0]) await soon(home.remote.decide(rows(home)[0]!.id, true, { byHand: true }));
  isIn(home, eva);
});

for (const first of [true, false]) test(`a stranger's old request that names the honest one gets nothing from it (${first ? 'before' : 'after'} it)`, async () => {
  const { home, eva, at } = await two(false);
  const mal = await add(at, 'Stranger', 3, { setUp: false, old: true });
  const digits = '4821', key = eva.mesh.selfInfo().pub;
  const honest = await eva.pairing!.ask({
    want: 'company', kind: 'pc', to: { number: number(home), digits }, keep: async () => {},
    me: { key, sign: (text) => b64url(eva.identity.sign(new TextEncoder().encode(text))) }, about: { name: 'Eva', dev: { id: eva.identity.deviceId, name: eva.name, kind: 'pc', pub: key, addresses: [eva.address] } },
  });
  void honest.end.catch(() => {});
  const ask2 = `${honest.q}|${honest.rk}`;
  // the stranger's app: everything as an older app does it, with the other's marks in it
  const post = at.post.bind(at);
  at.post = (from, target, body) => post(from, target, from === mal ? { ...body, ask2 } : body);
  if (first) { await mal.remote.connect({ code: number(home), name: 'Eva' }).catch(() => {}); await pass(15 * SECOND); }
  else { await pass(5 * SECOND); await mal.remote.connect({ code: number(home), name: 'Eva' }).catch(() => {}); await pass(15 * SECOND); }
  const seen = rows(home);
  assert.deepEqual([seen.length, seen[0]?.typed], [1, 'digits'], 'the marks only hide it');
  assert.equal(await soon(home.remote.decide(seen[0]!.id, true, { code: digits })), 'accept');
  const row = rows(home).find(({ typed }) => typed === 'accept')!;
  assert.equal(row.deviceId, eva.identity.deviceId, 'Accept is about the device that knew the digits');
  await soon(home.remote.decide(row.id, false));
  assert.deepEqual([rows(home), pcs(home), out(mal)?.status === 'accepted'], [[], [], false], 'nor does it step into the place of the declined one');
});
