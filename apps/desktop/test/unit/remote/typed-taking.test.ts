// A PC of the company lets devices in without the server (runtime/remote/typed-requests.ts, 29.12.2026): real companies over
// relays inside this process; no home network, no server.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { JoinerInfo } from '../../../src/runtime/devices/pair-proof.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { newDigits, type Asking, type To } from '../../../src/runtime/devices/typed.ts';
import { openGrant } from '../../../src/shared/company/index.ts';
import { readInvite } from '../../../src/shared/company/invite.ts';
import { readQr } from '../../../src/shared/link/find/links.ts';
import type { AskerEnd } from '../../../src/shared/link/typed/asker.ts';
import { stopAll, World, type Dev } from '../company/rig.ts';
import { MINUTE, Net, SECOND } from '../link/find-net.ts';

let net: Net;
const devs: Dev[] = [];
afterEach(() => { for (const dev of devs.splice(0)) { dev.remote.stop(); dev.pairing?.stop(); } net.stop(); stopAll(); });
const world = (): World => { net = new Net(); return new World({ net, apart: true }); };
const add = async (at: World, name: string, n: number, options: Parameters<World['add']>[2] = {}): Promise<Dev> => {
  const dev = await at.add(name, `http://192.168.${n}.2:8${n}00`, options);
  devs.push(dev);
  await net.time.advance(5 * SECOND);
  return dev;
};

interface Asks { asking: Asking; ended?: AskerEnd; grant?: Record<string, unknown>; grants: number }
/** A new device asks, as another app would: with its own key, a name and what it knows. */
async function ask(dev: Dev, to: To, name?: string, tell: Partial<JoinerInfo> = {}): Promise<Asks> {
  const self = { id: dev.identity.deviceId, name: dev.name, kind: 'pc' as const, pub: dev.mesh.selfInfo().pub, addresses: [dev.address] };
  const out = { grants: 0 } as Asks;
  out.asking = await dev.pairing!.ask({
    want: 'company', kind: 'pc', to, me: { key: self.pub, sign: (text) => b64url(dev.identity.sign(new TextEncoder().encode(text))) },
    about: { ...(name ? { name } : {}), dev: { ...self, ...tell } },
    keep: async (done, on) => { out.grant = await openGrant(on.session.session, on.q, done.grant) as Record<string, unknown>; out.grants++; },
  });
  void out.asking.end.then((end) => { out.ended = end; });
  await net.time.advance(5 * SECOND);
  return out;
}
/** What needs the other side's answer, with the time it takes. */
async function soon<T>(what: T): Promise<Awaited<T>> {
  let over = false;
  void Promise.resolve(what).then(() => { over = true; }, () => { over = true; });
  for (let i = 0; i < 12 && !over; i++) await net.time.advance(5 * SECOND);
  await net.time.advance(10 * SECOND); // and the other side hears of it
  assert.ok(over, 'an answer within a minute');
  return await what;
}
const rows = (dev: Dev) => dev.remote.state().incoming;
const people = (dev: Dev) => dev.numbers.users().map(({ name }) => name);
const pcs = (dev: Dev) => dev.repo.list().filter((one) => !one.self && one.status !== 'revoked').map(({ name }) => name);

test('the number: four digits say who asks, Accept lets it in, once', async () => {
  const at = world(), home = await add(at, 'Home', 1), eva = await add(at, 'Laptop', 2, { setUp: false });
  const digits = newDigits(), asked = await ask(eva, { number: home.company.ids().companyId!, digits }, 'Eva');
  const [row, ...more] = rows(home);
  assert.deepEqual([more.length, row!.typed, row!.name, row!.deviceId, row!.proposedName], [0, 'digits', 'A PC', '', undefined], 'before the digits it is only somebody');
  assert.equal(home.shown.length, 1, 'it rang once');
  assert.equal(await soon(home.remote.decide(row!.id, true, { code: digits })), 'accept');
  const known = rows(home)[0]!;
  assert.deepEqual([known.typed, known.name, known.proposedName, known.deviceId], ['accept', 'Laptop', 'Eva', eva.identity.deviceId]);
  assert.deepEqual([pcs(home), asked.ended], [[], undefined], 'nothing is stored before Accept');
  await net.time.advance(2 * MINUTE); // the person takes their time
  await soon(home.remote.decide(known.id, true, { byHand: true }));
  assert.deepEqual([asked.ended?.ok, asked.grants, typeof asked.grant?.companyKey !== 'undefined' || Object.keys(asked.grant ?? {}).length > 2], [true, 1, true]);
  assert.deepEqual([pcs(home), rows(home)], [['Laptop'], []]);
});

test('declined, and three times the wrong digits', async () => {
  const at = world(), home = await add(at, 'Home', 1), eva = await add(at, 'Laptop', 2, { setUp: false });
  const number = home.company.ids().companyId!;
  const first = await ask(eva, { number, digits: '1111' }, 'Eva');
  await soon(home.remote.decide(rows(home)[0]!.id, false));
  assert.deepEqual([first.ended, rows(home)], [undefined, []], 'nobody proved anything: it hears nothing, and does not come back');
  await net.time.advance(6 * MINUTE);
  assert.deepEqual([first.ended, rows(home)], [{ ok: false, why: 'silent' }, []]);

  const second = await ask(eva, { number, digits: '1111' }, 'Eva');
  await soon(home.remote.decide(rows(home)[0]!.id, true, { code: '1111' }));
  await soon(home.remote.decide(rows(home)[0]!.id, false));
  assert.deepEqual([second.ended, rows(home)], [{ ok: false, why: 'declined' }, []], 'also after the digits were right');

  const third = await ask(eva, { number, digits: '1111' }, 'Eva');
  for (const [left, said] of [[2, /2 tries left/], [1, /One try left/], [0, /three times.*QR code/]] as const) {
    await soon(assert.rejects(async () => home.remote.decide(rows(home)[0]!.id, true, { code: '2222' }), said));
    assert.equal(rows(home)[0]?.left ?? 0, left);
  }
  assert.deepEqual([third.ended?.ok, pcs(home)], [false, []]);
});

test('in the name of another CEO who has a device: not accepted here, but declined', async () => {
  const at = world(), home = await add(at, 'Home', 1), eva = await add(at, 'Laptop', 2, { setUp: false }), next = await add(at, 'Second', 3, { setUp: false });
  const number = home.company.ids().companyId!;
  await ask(eva, { number, digits: '1111' }, 'Eva');
  await soon(home.remote.decide(rows(home)[0]!.id, true, { code: '1111' }));
  await soon(home.remote.decide(rows(home)[0]!.id, true, { byHand: true }));
  home.numbers.users().find((user) => user.name === 'Eva')!.role = 'ceo';
  const asked = await ask(next, { number, digits: '2222' }, 'Eva');
  await soon(home.remote.decide(rows(home)[0]!.id, true, { code: '2222' }));
  await soon(assert.rejects(async () => home.remote.decide(rows(home)[0]!.id, true, { byHand: true }), /Eva is a CEO and adds their own devices/));
  assert.equal(rows(home).length, 1, 'still open');
  await soon(home.remote.decide(rows(home)[0]!.id, false));
  assert.deepEqual([asked.ended, rows(home), pcs(home)], [{ ok: false, why: 'declined' }, [], ['Laptop']]);
});

test('the QR code: no digits, Accept stays; after it was used the screen has a new one', async () => {
  const at = world(), home = await add(at, 'Home', 1), eva = await add(at, 'Laptop', 2, { setUp: false }), mia = await add(at, 'Tablet', 3, { setUp: false });
  const text = await home.remote.qrText(), qr = readQr(text!)!;
  assert.equal(await home.remote.qrText(), text, 'the same one while nobody used it');
  assert.deepEqual([qr.want, qr.at], ['company', ['192.168.1.2:8100']]);
  await net.time.advance(5 * SECOND);
  const to = { qr: qr.value, fingerprint: qr.fingerprint };
  const asked = await ask(eva, to, 'Eva');
  const [row] = rows(home);
  assert.deepEqual([row!.typed, row!.name, row!.proposedName, asked.ended, home.shown.length], ['accept', 'Laptop', 'Eva', undefined, 1]);
  assert.notEqual(await home.remote.qrText(), text);
  const late = await ask(mia, to, 'Mia');
  assert.equal(rows(home).length, 1, 'a used code brings nobody else');
  await soon(home.remote.decide(row!.id, true, {}));
  assert.deepEqual([asked.ended?.ok, asked.grants, pcs(home)], [true, 1, ['Laptop']]);
  await net.time.advance(MINUTE);
  assert.notEqual(late.ended?.ok, true);
});

test('a join code lets one device in by itself, also after a restart of nothing but that device', async () => {
  const at = world(), home = await add(at, 'Home', 1), box = await add(at, 'Box', 2, { setUp: false }), other = await add(at, 'Other', 3, { setUp: false });
  const { code } = await home.remote.invite({});
  await net.time.advance(5 * SECOND);
  const to = { code: code.slice(-43) };
  assert.ok(readInvite(code));
  const first = await ask(box, to);
  assert.deepEqual([first.ended?.ok, first.grants, pcs(home), rows(home)], [true, 1, ['Box'], []]);
  const again = await ask(box, to);
  await net.time.advance(10 * SECOND);
  assert.deepEqual([again.ended?.ok, again.grants, pcs(home).length], [true, 1, 1], 'the same key gets its answer again');
  const wrong = await ask(other, to);
  await net.time.advance(MINUTE);
  assert.deepEqual([wrong.ended?.ok, pcs(home).length], [false, 1]);
});

test('a hundred ask at once: eight rows, one sound, and the code on the screen still works', async () => {
  const at = world(), home = await add(at, 'Home', 1), eva = await add(at, 'Laptop', 2, { setUp: false }), flood = await add(at, 'Flood', 3, { setUp: false });
  const number = home.company.ids().companyId!;
  for (let i = 0; i < 100; i++) void flood.pairing!.ask({ want: 'company', kind: 'pc', to: { number, digits: '0000' }, me: { key: flood.mesh.selfInfo().pub, sign: () => '' }, about: {}, keep: async () => {} }).catch(() => {});
  await net.time.advance(15 * SECOND);
  assert.ok(rows(home).length <= 8, `${rows(home).length} rows`);
  assert.equal(home.shown.length, 1);
  assert.deepEqual([pcs(home), people(home).length], [[], 1]);
  const qr = readQr((await home.remote.qrText())!)!;
  await net.time.advance(5 * SECOND);
  const asked = await ask(eva, { qr: qr.value, fingerprint: qr.fingerprint }, 'Eva');
  const row = rows(home).find(({ typed }) => typed === 'accept')!;
  await soon(home.remote.decide(row.id, true, {}));
  assert.equal(asked.ended?.ok, true);
});
