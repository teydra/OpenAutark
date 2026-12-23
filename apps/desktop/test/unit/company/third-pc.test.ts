// 23.12.2026: what the other PCs of a company make of the three ways a device comes and goes with one tap – "Add to this device"
// on a PC and on a phone (remote/service.ts linkPc, linkPhone), "Delete from this device" (company/gone.ts) and the way back of
// a phone that deleted its only company (remote/service.ts back). The person's own PC lets the device in; a third PC, here the
// CEO's, was off meanwhile and hears of it afterwards from the signed row (company/trust.ts) or from the goodbye.
// Real companies (rig.ts, stage.ts). Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { backText, goneText, type Gone } from '../../../src/shared/company/index.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { silentLog } from '../devices/fakes.ts';
import { ask, phoneKeys, type PhoneKeys } from './phone.ts';
import { settle, type Dev } from './rig.ts';
import { off, Stage, until } from './stage.ts';

const pubOf = (keys: PhoneKeys): string => keys.publicKey.export({ format: 'jwk' }).x!;
const signed = (keys: PhoneKeys, text: string): string => b64url(sign(null, Buffer.from(text, 'utf8'), keys.privateKey));
/** The person of this device, by the name its own list has. */
const personOf = (dev: Dev): string => dev.numbers.user(dev.numbers.self()!.user)!.name;
const live = (on: Dev, key: string): boolean => on.numbers.devices().some((device) => device.key === key);

/** The CEO's PC and Mia's, in one company; the CEO's is off. */
async function company(t: TestContext): Promise<{ stage: Stage; ceo: Dev; mia: Dev }> {
  const stage = await Stage.open(t, true);
  const ceo = await stage.add('Alpha', 'http://10.0.0.1:47812');
  const mia = await stage.add('Beta', 'http://10.0.0.2:47812', ceo, ceo.company.ids().companyId!, 'Mia');
  return { stage, ceo, mia };
}

/** The device `key` that Mia's PC let in shows its row at the CEO's PC: it is taken there, as Mia's. */
async function takenAt(ceo: Dev, mia: Dev, key: string, kind: 'pc' | 'phone'): Promise<void> {
  assert.equal(live(ceo, key), false, 'the third PC has not heard of it');
  const row = mia.company.rowFor(key);
  assert.ok(row, 'Mia\'s PC has it in its list');
  assert.equal(await admitByRow({ db: ceo.db, numbers: ceo.numbers, log: silentLog }, [JSON.parse(JSON.stringify(row))], key, row.device.ref, kind), true);
  const listed = ceo.numbers.deviceByKey(key)!;
  assert.equal(listed.removedAt, undefined);
  assert.equal(ceo.numbers.user(listed.user)?.name, 'Mia');
}

test('a PC and a phone Mia adds with one tap are taken by the CEO\'s PC as hers', async (t) => {
  const { ceo, mia } = await company(t);
  off(ceo, mia);
  const [pc, phone] = [pubOf(phoneKeys()), pubOf(phoneKeys())];
  await mia.remote.linkPc({ pc: { id: 'dev_miaslaptop001', pub: pc, kind: 'pc', addresses: [], name: 'Laptop' }, person: personOf(mia) });
  await mia.remote.linkPhone({ id: 'dev_miaspixel0001', pub: phone, kind: 'phone', addresses: [], name: 'Pixel' }, { person: personOf(mia) });
  await takenAt(ceo, mia, pc, 'pc');
  await takenAt(ceo, mia, phone, 'phone');
});

test('a phone of Mia that comes back after its goodbye is taken by the CEO\'s PC as hers, and its old entry goes there', async (t) => {
  const { ceo, mia } = await company(t);
  const old = phoneKeys();
  await mia.remote.linkPhone({ id: 'dev_miaspixel0001', pub: pubOf(old), kind: 'phone', addresses: [], name: 'Pixel' }, { person: personOf(mia) });
  await settle(20);
  if (!live(ceo, pubOf(old))) await takenAt(ceo, mia, pubOf(old), 'phone');
  off(ceo, mia);
  mia.clock.advance(60_000);
  const body = { ref: mia.numbers.deviceByKey(pubOf(old))!.ref!, key: pubOf(old), at: mia.clock.now() };
  const gone: Gone = { ...body, sig: signed(old, goneText(body)) };
  const request = await ask(mia, { name: 'Mia', new: false }, false, phoneKeys(), { back: true });
  const answer = await request.wait({ have: [], back: { gone, sig: signed(old, backText(gone, request.pub)) } });
  assert.equal(answer.status, 'accepted');
  assert.equal(mia.shown.length, 0, 'nobody was asked');
  await takenAt(ceo, mia, request.pub, 'phone');

  ceo.clock.advance(60_000);
  ceo.off = false;
  await ceo.mesh.connect(mia.identity.deviceId).catch(() => undefined);
  await mia.company.linkUp(ceo.identity.deviceId);
  await until('the old entry goes', () => !live(ceo, pubOf(old)));
  assert.equal(live(ceo, request.pub), true, 'the new one stays');
});

test('a PC Mia deletes the company from goes off the list of the CEO\'s PC, which hears it from her other PC', async (t) => {
  const { stage, ceo, mia } = await company(t);
  const second = await stage.add('Gamma', 'http://10.0.0.3:47812', mia);
  await until('the CEO\'s PC knows it', () => live(ceo, second.company.selfKey));
  assert.equal(ceo.numbers.user(ceo.numbers.deviceByKey(second.company.selfKey)!.user)?.name, 'Mia');
  off(ceo, mia, second);
  for (const dev of [ceo, mia, second]) dev.clock.advance(60_000);
  await stage.pc(second).leaving.alone();
  second.off = true;
  await until('it is off Mia\'s list', () => !live(mia, second.company.selfKey));
  assert.equal(live(ceo, second.company.selfKey), true, 'the CEO\'s PC was off');

  ceo.off = false;
  await ceo.mesh.connect(mia.identity.deviceId).catch(() => undefined);
  await mia.company.linkUp(ceo.identity.deviceId);
  await until('it is off the CEO\'s list', () => !live(ceo, second.company.selfKey));
  assert.equal(ceo.company.wentItself(ceo.numbers.deviceByKey(second.company.selfKey)!), true, 'as one that went by itself');
  assert.equal(live(ceo, mia.company.selfKey), true, 'Mia\'s other PC stays');
});
